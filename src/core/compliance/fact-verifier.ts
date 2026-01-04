import { Blueprint } from '../blueprint/schema.js';
import { Providers } from '../../providers/index.js';
import { getDatabase } from '../../db/sqlite.js';

export interface FactVerificationResult {
  claim: string;
  verified: boolean;
  confidence: number;
  sources: VerificationSource[];
  requiresMoreSources: boolean;
}

export interface VerificationSource {
  url: string;
  title: string;
  domain: string;
  isPreferred: boolean;
  credibilityScore: number;
}

export interface VerificationBatchResult {
  claims: FactVerificationResult[];
  allVerified: boolean;
  overallConfidence: number;
  blockedClaims: string[];
}

export async function verifyClaim(
  claim: string,
  blueprint: Blueprint,
  providers: Providers,
  channelSlug: string
): Promise<FactVerificationResult> {
  const rules = blueprint.factVerification.rules;

  // Check if already in fact bank
  const cached = getCachedVerification(channelSlug, claim);
  if (cached) {
    return cached;
  }

  // Use research provider to verify
  const verification = await providers.research.verifyClaim(
    claim,
    rules.preferredDomainsHint
  );

  const sources: VerificationSource[] = verification.sources.map(s => ({
    url: s.url,
    title: s.title,
    domain: s.domain,
    isPreferred: rules.preferredDomainsHint.some(d =>
      s.domain.includes(d) || d.includes(s.domain)
    ),
    credibilityScore: s.credibilityScore || calculateCredibility(s.domain, rules.preferredDomainsHint),
  }));

  // Check if we have enough sources
  const preferredSourceCount = sources.filter(s => s.isPreferred).length;
  const totalSourceCount = sources.length;

  const meetsMinSources = totalSourceCount >= rules.requireMinSourcesPerClaim;

  // For non-common claims, require more sources
  const isCommonClaim = isCommonKnowledge(claim);
  const needsTwoSources = rules.requireTwoSourcesForNonCommonClaims && !isCommonClaim;
  const meetsTwoSourceRequirement = !needsTwoSources || totalSourceCount >= 2;

  const verified = verification.verified &&
    meetsMinSources &&
    meetsTwoSourceRequirement;

  const result: FactVerificationResult = {
    claim,
    verified,
    confidence: verification.confidence,
    sources,
    requiresMoreSources: !meetsMinSources || !meetsTwoSourceRequirement,
  };

  // Cache the result
  cacheVerification(channelSlug, result);

  return result;
}

export async function verifyBatch(
  claims: string[],
  blueprint: Blueprint,
  providers: Providers,
  channelSlug: string
): Promise<VerificationBatchResult> {
  const results: FactVerificationResult[] = [];
  const blockedClaims: string[] = [];

  for (const claim of claims) {
    const result = await verifyClaim(claim, blueprint, providers, channelSlug);
    results.push(result);

    if (!result.verified && blueprint.factVerification.blockIfUnverified) {
      blockedClaims.push(claim);
    }

    // Rate limiting
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  const allVerified = results.every(r => r.verified);
  const overallConfidence = results.reduce((sum, r) => sum + r.confidence, 0) / results.length;

  return {
    claims: results,
    allVerified,
    overallConfidence,
    blockedClaims,
  };
}

function getCachedVerification(
  channelSlug: string,
  claim: string
): FactVerificationResult | null {
  const db = getDatabase();

  const stmt = db.prepare(`
    SELECT * FROM fact_bank
    WHERE channel_slug = ? AND claim = ?
    AND datetime(updated_at) > datetime('now', '-7 days')
  `);

  const row = stmt.get(channelSlug, claim) as Record<string, unknown> | undefined;

  if (!row) return null;

  return {
    claim: row.claim as string,
    verified: row.verified === 1,
    confidence: row.confidence as number,
    sources: row.sources ? JSON.parse(row.sources as string) : [],
    requiresMoreSources: false,
  };
}

function cacheVerification(
  channelSlug: string,
  result: FactVerificationResult
): void {
  const db = getDatabase();

  const stmt = db.prepare(`
    INSERT INTO fact_bank (channel_slug, claim, verified, confidence, sources, updated_at)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(id) DO UPDATE SET
      verified = excluded.verified,
      confidence = excluded.confidence,
      sources = excluded.sources,
      updated_at = excluded.updated_at
  `);

  stmt.run(
    channelSlug,
    result.claim,
    result.verified ? 1 : 0,
    result.confidence,
    JSON.stringify(result.sources)
  );
}

function calculateCredibility(
  domain: string,
  preferredDomains: string[]
): number {
  let score = 0.5;

  // Check preferred domains
  if (preferredDomains.some(d => domain.includes(d))) {
    score += 0.3;
  }

  // Check known credible TLDs
  if (domain.endsWith('.gov')) score += 0.2;
  if (domain.endsWith('.edu')) score += 0.15;
  if (domain.endsWith('.org')) score += 0.1;

  // Known credible sources
  const credibleDomains = [
    'wikipedia.org',
    'britannica.com',
    'nature.com',
    'science.org',
    'smithsonianmag.com',
  ];

  if (credibleDomains.some(d => domain.includes(d))) {
    score += 0.15;
  }

  return Math.min(1, score);
}

function isCommonKnowledge(claim: string): boolean {
  const commonPatterns = [
    /sun\s+rises?\s+in\s+the\s+east/i,
    /water\s+is\s+(wet|h2o)/i,
    /earth\s+(is\s+round|orbits|rotates)/i,
    /humans?\s+need\s+(oxygen|water|food)/i,
    /\d+\s*\+\s*\d+\s*=\s*\d+/,
  ];

  return commonPatterns.some(p => p.test(claim));
}
