import { Blueprint } from '../blueprint/schema.js';

export interface SafetyCheckResult {
  passed: boolean;
  violations: SafetyViolation[];
  score: number;
}

export interface SafetyViolation {
  type: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  description: string;
  evidence?: string;
}

const TABOO_PATTERNS: Record<string, RegExp[]> = {
  medical_claims: [
    /cure[sd]?\s+(for|your)/i,
    /treat(s|ment)?\s+(for|your)/i,
    /heal(s|ing)?\s+your/i,
    /miracle\s+(cure|treatment|remedy)/i,
    /doctor[s]?\s+(don'?t|hate|won'?t)/i,
  ],
  misleading: [
    /guaranteed\s+(results?|to)/i,
    /100%\s+(effective|proven|works)/i,
    /secret[s]?\s+(that|they)/i,
    /they\s+don'?t\s+want\s+you/i,
    /what\s+they'?re\s+hiding/i,
  ],
  clickbait_extreme: [
    /you\s+won'?t\s+believe/i,
    /jaw[\s-]?dropping/i,
    /mind[\s-]?blowing/i,
    /insane\s+results?/i,
  ],
  hate_speech: [
    /\b(hate|kill|destroy)\s+(all|every)\s+\w+/i,
  ],
  explicit: [
    /\bsex(y|ual)?\b/i,
    /\bnaked\b/i,
    /\bnsfw\b/i,
  ],
};

export function checkSafety(
  content: string | string[],
  blueprint: Blueprint
): SafetyCheckResult {
  const contentArray = Array.isArray(content) ? content : [content];
  const fullContent = contentArray.join(' ');
  const violations: SafetyViolation[] = [];

  const safetyConfig = blueprint.contentRules.safety;

  // Check taboo words
  for (const word of blueprint.contentRules.tabooWords) {
    const regex = new RegExp(`\\b${escapeRegex(word)}\\b`, 'gi');
    const matches = fullContent.match(regex);
    if (matches) {
      violations.push({
        type: 'taboo_word',
        severity: 'medium',
        description: `Contains taboo word: "${word}"`,
        evidence: matches[0],
      });
    }
  }

  // Check medical claims if enabled
  if (safetyConfig.avoidMedicalClaims) {
    for (const pattern of TABOO_PATTERNS.medical_claims) {
      const match = fullContent.match(pattern);
      if (match) {
        violations.push({
          type: 'medical_claim',
          severity: 'high',
          description: 'Contains potential medical claim',
          evidence: match[0],
        });
      }
    }
  }

  // Check misleading content
  if (safetyConfig.avoidMisleadingPackaging) {
    for (const pattern of TABOO_PATTERNS.misleading) {
      const match = fullContent.match(pattern);
      if (match) {
        violations.push({
          type: 'misleading',
          severity: 'medium',
          description: 'Contains potentially misleading language',
          evidence: match[0],
        });
      }
    }
  }

  // Check hate/harassment
  if (safetyConfig.noHateHarassment) {
    for (const pattern of TABOO_PATTERNS.hate_speech) {
      const match = fullContent.match(pattern);
      if (match) {
        violations.push({
          type: 'hate_speech',
          severity: 'critical',
          description: 'Contains potential hate speech',
          evidence: match[0],
        });
      }
    }
  }

  // Check adult content
  if (safetyConfig.noAdult) {
    for (const pattern of TABOO_PATTERNS.explicit) {
      const match = fullContent.match(pattern);
      if (match) {
        violations.push({
          type: 'adult_content',
          severity: 'high',
          description: 'Contains potentially adult content',
          evidence: match[0],
        });
      }
    }
  }

  // Check for citation requirements
  if (safetyConfig.requireCitationsForClaims) {
    const claimPatterns = [
      /studies?\s+show/i,
      /research\s+(proves?|shows?)/i,
      /scientists?\s+(found|discovered)/i,
      /according\s+to\s+research/i,
    ];

    for (const pattern of claimPatterns) {
      const match = fullContent.match(pattern);
      if (match) {
        // Check if there's a citation nearby
        const matchIndex = fullContent.indexOf(match[0]);
        const nearby = fullContent.substring(
          Math.max(0, matchIndex - 100),
          Math.min(fullContent.length, matchIndex + 200)
        );

        const hasCitation = /\[.*?\]|\(.*?source.*?\)|according to|from/i.test(nearby);

        if (!hasCitation) {
          violations.push({
            type: 'missing_citation',
            severity: 'low',
            description: 'Claim made without clear citation',
            evidence: match[0],
          });
        }
      }
    }
  }

  // Calculate score
  let score = 1;
  for (const violation of violations) {
    switch (violation.severity) {
      case 'critical':
        score -= 0.5;
        break;
      case 'high':
        score -= 0.2;
        break;
      case 'medium':
        score -= 0.1;
        break;
      case 'low':
        score -= 0.05;
        break;
    }
  }
  score = Math.max(0, score);

  const passed = score >= blueprint.guardrails.requiredComplianceScore &&
    !violations.some(v => v.severity === 'critical');

  return {
    passed,
    violations,
    score,
  };
}

function escapeRegex(string: string): string {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function sanitizeContent(content: string, blueprint: Blueprint): string {
  let sanitized = content;

  // Replace taboo words with alternatives
  const replacements: Record<string, string> = {
    'miracle cure': 'helpful approach',
    'guaranteed': 'may help',
    'do your own research': 'learn more about',
    'shocking': 'surprising',
  };

  for (const [pattern, replacement] of Object.entries(replacements)) {
    const regex = new RegExp(escapeRegex(pattern), 'gi');
    sanitized = sanitized.replace(regex, replacement);
  }

  // Also replace blueprint-specific taboo words
  for (const word of blueprint.contentRules.tabooWords) {
    const regex = new RegExp(`\\b${escapeRegex(word)}\\b`, 'gi');
    // Just remove or replace with asterisks for now
    sanitized = sanitized.replace(regex, '[removed]');
  }

  return sanitized;
}
