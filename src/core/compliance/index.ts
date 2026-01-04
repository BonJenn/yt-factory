import { JobContext } from '../pipeline/job.js';
import { classifyContent, reframeToNiche, ClassificationResult } from './niche-classifier.js';
import { checkSafety, SafetyCheckResult } from './safety-filter.js';
import { verifyClaim, verifyBatch, FactVerificationResult } from './fact-verifier.js';

export * from './niche-classifier.js';
export * from './safety-filter.js';
export * from './fact-verifier.js';

export type ComplianceStage = 'prompt' | 'plan' | 'script' | 'packaging';

export interface ComplianceResult {
  stage: ComplianceStage;
  passed: boolean;
  score: number;
  nicheCheck?: ClassificationResult;
  safetyCheck?: SafetyCheckResult;
  reasons: string[];
  suggestions: string[];
}

export async function runComplianceCheck(
  context: JobContext,
  stage: ComplianceStage,
  content: Record<string, unknown>
): Promise<ComplianceResult> {
  const { blueprint, providers, job, logger } = context;

  // Check if this stage should be enforced
  if (!blueprint.guardrails.enforceAtStages.includes(stage)) {
    return {
      stage,
      passed: true,
      score: 1,
      reasons: ['Stage not in enforcement list'],
      suggestions: [],
    };
  }

  const reasons: string[] = [];
  const suggestions: string[] = [];
  let totalScore = 1;

  // Extract content to check
  const contentPieces: string[] = [];
  for (const value of Object.values(content)) {
    if (typeof value === 'string') {
      contentPieces.push(value);
    } else if (Array.isArray(value)) {
      contentPieces.push(...value.filter((v): v is string => typeof v === 'string'));
    }
  }

  const fullContent = contentPieces.join('\n');

  // 1. Niche classification
  logger.debug({ stage }, 'Running niche classification');
  const nicheCheck = await classifyContent(fullContent, blueprint, providers);

  if (!nicheCheck.inNiche) {
    reasons.push(`Content out of niche: ${nicheCheck.reasons.join(', ')}`);
    totalScore *= nicheCheck.complianceScore;

    if (blueprint.guardrails.outOfNicheBehavior === 'auto_reframe') {
      suggestions.push('Content will be auto-reframed to fit niche');
    } else if (blueprint.guardrails.outOfNicheBehavior === 'allow_with_warning') {
      suggestions.push('Consider adjusting content to better fit niche');
    }
  }

  // 2. Safety filter
  logger.debug({ stage }, 'Running safety filter');
  const safetyCheck = checkSafety(fullContent, blueprint);

  if (!safetyCheck.passed) {
    for (const violation of safetyCheck.violations) {
      reasons.push(`${violation.type}: ${violation.description}`);
    }
    totalScore *= safetyCheck.score;
  }

  // 3. Fact verification (for script stage)
  if (stage === 'script' && blueprint.factVerification.enabled) {
    const facts = content.facts || content.segments;
    if (Array.isArray(facts)) {
      logger.debug({ stage, factCount: facts.length }, 'Running fact verification');

      // Extract fact claims
      const claims = facts
        .filter((f): f is string => typeof f === 'string')
        .slice(0, 10);

      if (claims.length > 0) {
        const verification = await verifyBatch(
          claims,
          blueprint,
          providers,
          job.channelSlug
        );

        if (!verification.allVerified && blueprint.factVerification.blockIfUnverified) {
          reasons.push(`Unverified claims: ${verification.blockedClaims.join(', ')}`);
          totalScore *= verification.overallConfidence;
        }
      }
    }
  }

  const passed = totalScore >= blueprint.guardrails.requiredComplianceScore;

  return {
    stage,
    passed,
    score: totalScore,
    nicheCheck,
    safetyCheck,
    reasons,
    suggestions,
  };
}

export async function attemptAutoReframe(
  context: JobContext,
  content: string
): Promise<{ content: string; success: boolean }> {
  const { blueprint, providers } = context;

  if (blueprint.guardrails.outOfNicheBehavior !== 'auto_reframe') {
    return { content, success: false };
  }

  const result = await reframeToNiche(content, blueprint, providers);
  return { content: result.reframed, success: result.success };
}
