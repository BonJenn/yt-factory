# YT-Factory SaaS Architecture

## Overview

Transform yt-factory from a single-user CLI tool into a multi-tenant SaaS platform where users can create and manage automated YouTube channels.

## Current vs SaaS Architecture

```
CURRENT (Single User CLI)
========================
[CLI] → [Local SQLite] → [FFmpeg] → [YouTube API]
           ↓
    [AI APIs: Runway, OpenAI]


SAAS (Multi-Tenant)
==================
                         ┌─────────────────┐
                         │  Web Dashboard  │
                         │   (Next.js)     │
                         └────────┬────────┘
                                  │
                         ┌────────▼────────┐
                         │   API Server    │
                         │   (Express)     │
                         └────────┬────────┘
                                  │
        ┌─────────────────────────┼─────────────────────────┐
        │                         │                         │
┌───────▼───────┐       ┌────────▼────────┐       ┌───────▼───────┐
│   PostgreSQL  │       │   Redis Queue   │       │  Stripe API   │
│  (Multi-tent) │       │  (Bull/BullMQ)  │       │   (Billing)   │
└───────────────┘       └────────┬────────┘       └───────────────┘
                                 │
                    ┌────────────┼────────────┐
                    │            │            │
              ┌─────▼─────┐ ┌────▼────┐ ┌────▼────┐
              │  Worker 1 │ │ Worker 2│ │ Worker N│
              │  (Video)  │ │ (Video) │ │ (Video) │
              └─────┬─────┘ └────┬────┘ └────┬────┘
                    │            │            │
                    └────────────┼────────────┘
                                 │
              ┌──────────────────┼──────────────────┐
              │                  │                  │
        ┌─────▼─────┐    ┌──────▼──────┐    ┌─────▼─────┐
        │    S3     │    │   AI APIs   │    │  YouTube  │
        │ (Storage) │    │(Runway/DALL-E)│  │   API     │
        └───────────┘    └─────────────┘    └───────────┘
```

## Database Schema (PostgreSQL)

```sql
-- Users & Auth
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255),
  name VARCHAR(255),
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- Subscription/Billing
CREATE TABLE subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id),
  stripe_customer_id VARCHAR(255),
  stripe_subscription_id VARCHAR(255),
  plan VARCHAR(50) NOT NULL, -- 'starter', 'pro', 'enterprise'
  status VARCHAR(50) NOT NULL, -- 'active', 'cancelled', 'past_due'
  videos_per_month INT NOT NULL,
  videos_used_this_month INT DEFAULT 0,
  current_period_start TIMESTAMP,
  current_period_end TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW()
);

-- YouTube OAuth tokens (per user)
CREATE TABLE youtube_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id),
  channel_id VARCHAR(255),
  channel_name VARCHAR(255),
  access_token TEXT,
  refresh_token TEXT,
  token_expiry TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW()
);

-- Channels (user's automated channels)
CREATE TABLE channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id),
  youtube_credential_id UUID REFERENCES youtube_credentials(id),
  slug VARCHAR(100) NOT NULL,
  display_name VARCHAR(255) NOT NULL,
  channel_type VARCHAR(50) NOT NULL, -- 'sleep_ambient', 'educational', etc.
  blueprint JSONB NOT NULL, -- Store blueprint config as JSON
  status VARCHAR(50) DEFAULT 'active', -- 'active', 'paused', 'suspended'
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(user_id, slug)
);

-- Jobs (video generation jobs)
CREATE TABLE jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID REFERENCES channels(id),
  user_id UUID REFERENCES users(id),
  status VARCHAR(50) NOT NULL, -- 'pending', 'running', 'completed', 'failed'
  job_type VARCHAR(50) NOT NULL, -- 'longform', 'short'
  prompt TEXT,
  video_id VARCHAR(255), -- YouTube video ID after upload
  cost_cents INT DEFAULT 0, -- Track AI costs
  error_message TEXT,
  started_at TIMESTAMP,
  completed_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW()
);

-- Usage tracking for billing
CREATE TABLE usage_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id),
  job_id UUID REFERENCES jobs(id),
  event_type VARCHAR(50) NOT NULL, -- 'ai_generation', 'video_upload', 'storage'
  cost_cents INT NOT NULL,
  metadata JSONB,
  created_at TIMESTAMP DEFAULT NOW()
);
```

## API Endpoints

```
Authentication
--------------
POST   /api/auth/signup          - Create account
POST   /api/auth/login           - Login
POST   /api/auth/logout          - Logout
GET    /api/auth/me              - Get current user

YouTube OAuth
-------------
GET    /api/youtube/auth         - Start OAuth flow
GET    /api/youtube/callback     - OAuth callback
GET    /api/youtube/channels     - List connected channels
DELETE /api/youtube/channels/:id - Disconnect channel

Channels
--------
GET    /api/channels             - List user's channels
POST   /api/channels             - Create channel
GET    /api/channels/:id         - Get channel details
PUT    /api/channels/:id         - Update channel config
DELETE /api/channels/:id         - Delete channel
POST   /api/channels/:id/pause   - Pause scheduler
POST   /api/channels/:id/resume  - Resume scheduler

Jobs
----
GET    /api/channels/:id/jobs    - List jobs for channel
POST   /api/channels/:id/jobs    - Trigger manual job
GET    /api/jobs/:id             - Get job details
GET    /api/jobs/:id/logs        - Get job logs

Billing
-------
GET    /api/billing/plans        - List available plans
POST   /api/billing/checkout     - Create Stripe checkout session
POST   /api/billing/portal       - Create Stripe portal session
GET    /api/billing/usage        - Get current usage stats
POST   /api/billing/webhook      - Stripe webhook handler
```

## Worker Architecture

```typescript
// worker/video-worker.ts
import { Worker, Queue } from 'bullmq';

const videoQueue = new Queue('video-generation');

const worker = new Worker('video-generation', async (job) => {
  const { channelId, userId, jobId, prompt } = job.data;

  try {
    // 1. Update job status
    await db.jobs.update(jobId, { status: 'running', started_at: new Date() });

    // 2. Load channel blueprint from DB
    const channel = await db.channels.findById(channelId);
    const blueprint = channel.blueprint;

    // 3. Run the pipeline (existing yt-factory code)
    const result = await runPipeline({
      channelSlug: channel.slug,
      blueprint,
      prompt,
      outputDir: `/tmp/jobs/${jobId}`,
    });

    // 4. Upload to S3 (temporary storage)
    const s3Url = await uploadToS3(result.videoPath, `${userId}/${jobId}/video.mp4`);

    // 5. Upload to YouTube using user's OAuth token
    const credentials = await db.youtubeCredentials.findById(channel.youtube_credential_id);
    const youtubeVideoId = await uploadToYouTube(s3Url, result.metadata, credentials);

    // 6. Track costs
    await db.usageEvents.create({
      user_id: userId,
      job_id: jobId,
      event_type: 'ai_generation',
      cost_cents: result.aiCosts * 100,
    });

    // 7. Update job as complete
    await db.jobs.update(jobId, {
      status: 'completed',
      video_id: youtubeVideoId,
      cost_cents: result.aiCosts * 100,
      completed_at: new Date(),
    });

    // 8. Cleanup temp files
    await cleanup(`/tmp/jobs/${jobId}`);

  } catch (error) {
    await db.jobs.update(jobId, {
      status: 'failed',
      error_message: error.message,
      completed_at: new Date(),
    });
    throw error;
  }
});
```

## Scheduler Service

```typescript
// services/scheduler.ts
// Runs as a separate process, checks all active channels

import cron from 'node-cron';

// Check every 5 minutes
cron.schedule('*/5 * * * *', async () => {
  // Get all active channels that need content
  const channels = await db.channels.findMany({
    where: {
      status: 'active',
      // Join with subscriptions to check quota
    }
  });

  for (const channel of channels) {
    // Check if channel is due for new content
    if (await shouldCreateContent(channel)) {
      // Check user's subscription quota
      const subscription = await db.subscriptions.findByUserId(channel.user_id);

      if (subscription.videos_used_this_month >= subscription.videos_per_month) {
        continue; // Skip - quota exceeded
      }

      // Queue the job
      await videoQueue.add('generate', {
        channelId: channel.id,
        userId: channel.user_id,
        prompt: await generatePrompt(channel),
      });

      // Increment usage
      await db.subscriptions.incrementUsage(subscription.id);
    }
  }
});
```

## Billing Plans

```typescript
const PLANS = {
  starter: {
    price_monthly: 4900, // $49/mo
    videos_per_month: 10,
    channels: 1,
    features: ['sleep_ambient'],
  },
  pro: {
    price_monthly: 9900, // $99/mo
    videos_per_month: 50,
    channels: 3,
    features: ['sleep_ambient', 'educational', 'shorts'],
  },
  enterprise: {
    price_monthly: 29900, // $299/mo
    videos_per_month: 200,
    channels: 10,
    features: ['all'],
    priority_support: true,
  },
};

// Usage-based pricing for overages
const OVERAGE_PRICING = {
  video_generation: 200, // $2 per video over quota
  storage_gb_month: 10,  // $0.10 per GB/month
};
```

## Frontend Pages (Next.js)

```
/                     - Landing page
/login                - Login
/signup               - Signup + plan selection
/dashboard            - Overview (channels, recent jobs, usage)
/channels             - List channels
/channels/new         - Create channel wizard
/channels/:id         - Channel detail (jobs, settings)
/channels/:id/edit    - Edit channel blueprint
/billing              - Subscription management
/settings             - Account settings
```

## Infrastructure (AWS Example)

```
┌─────────────────────────────────────────────────────────┐
│                        AWS                               │
│                                                         │
│  ┌─────────────┐    ┌─────────────┐    ┌────────────┐  │
│  │   Route 53  │───▶│ CloudFront  │───▶│    S3      │  │
│  │   (DNS)     │    │   (CDN)     │    │ (Frontend) │  │
│  └─────────────┘    └─────────────┘    └────────────┘  │
│                            │                            │
│                     ┌──────▼──────┐                     │
│                     │     ALB     │                     │
│                     └──────┬──────┘                     │
│                            │                            │
│         ┌──────────────────┼──────────────────┐        │
│         │                  │                  │        │
│  ┌──────▼──────┐    ┌──────▼──────┐    ┌─────▼─────┐  │
│  │  ECS/Fargate│    │  ECS/Fargate│    │ECS/Fargate│  │
│  │  (API x2)   │    │ (Worker x4) │    │(Scheduler)│  │
│  └──────┬──────┘    └──────┬──────┘    └───────────┘  │
│         │                  │                           │
│         └────────┬─────────┘                           │
│                  │                                     │
│  ┌───────────────┼───────────────┐                    │
│  │               │               │                    │
│  ▼               ▼               ▼                    │
│ ┌────┐    ┌───────────┐    ┌──────────┐              │
│ │RDS │    │ElastiCache│    │    S3    │              │
│ │Postgres│ │  (Redis)  │    │ (Videos) │              │
│ └────┘    └───────────┘    └──────────┘              │
│                                                       │
└───────────────────────────────────────────────────────┘
```

## Cost Estimates (Per Customer)

```
Per Video Generated:
- Runway AI generation:     $0.50
- DALL-E image:             $0.04
- Compute (10 min):         $0.05
- Storage (6GB, 1 month):   $0.15
- Bandwidth (upload):       $0.05
-------------------------------
Total per video:            ~$0.80

Monthly Infrastructure (base):
- RDS (db.t3.medium):       $60
- ElastiCache (small):      $15
- ECS (API + scheduler):    $50
- ECS (2 workers):          $100
- S3 + bandwidth:           $50
- Misc (logs, monitoring):  $25
-------------------------------
Total base:                 ~$300/mo

Break-even Analysis:
- At $49/mo starter plan (10 videos)
- Cost per customer: 10 * $0.80 = $8
- Gross margin: $41/customer
- Need ~8 customers to cover base infra
```

## Migration Path

### Phase 1: Multi-tenancy (2 weeks)
- [ ] Set up PostgreSQL, migrate schema
- [ ] Add user_id to all operations
- [ ] Move blueprints to database
- [ ] Basic auth (email/password)

### Phase 2: API Layer (2 weeks)
- [ ] Express API server
- [ ] YouTube OAuth flow
- [ ] Job queue with BullMQ
- [ ] Worker process separation

### Phase 3: Billing (1 week)
- [ ] Stripe integration
- [ ] Plan limits enforcement
- [ ] Usage tracking

### Phase 4: Frontend (2 weeks)
- [ ] Next.js dashboard
- [ ] Channel management UI
- [ ] Job monitoring
- [ ] Billing portal

### Phase 5: Infrastructure (1 week)
- [ ] Docker containers
- [ ] AWS deployment
- [ ] CI/CD pipeline
- [ ] Monitoring/alerting

### Phase 6: Polish (1 week)
- [ ] Onboarding flow
- [ ] Email notifications
- [ ] Documentation
- [ ] Landing page

**Total: ~9 weeks to MVP**

## Security Considerations

1. **OAuth Tokens** - Encrypt YouTube refresh tokens at rest
2. **API Keys** - Use your own AI API keys, not users'
3. **Isolation** - Users can only access their own data
4. **Rate Limiting** - Prevent abuse
5. **Input Validation** - Sanitize all blueprint inputs
6. **Audit Logging** - Track all actions for compliance

## Future Features

- [ ] Team accounts / collaboration
- [ ] Custom AI models / fine-tuning
- [ ] Analytics dashboard (YouTube API)
- [ ] A/B testing framework
- [ ] White-label option
- [ ] API access for power users
- [ ] Webhook integrations
