/**
 * Dice coefficient string similarity (same algorithm as deprecated string-similarity package)
 */
function compareTwoStrings(str1: string, str2: string): number {
  if (str1 === str2) return 1;
  if (str1.length < 2 || str2.length < 2) return 0;

  const bigrams = new Map<string, number>();
  for (let i = 0; i < str1.length - 1; i++) {
    const bigram = str1.substring(i, i + 2);
    const count = bigrams.get(bigram) || 0;
    bigrams.set(bigram, count + 1);
  }

  let intersectionSize = 0;
  for (let i = 0; i < str2.length - 1; i++) {
    const bigram = str2.substring(i, i + 2);
    const count = bigrams.get(bigram) || 0;
    if (count > 0) {
      bigrams.set(bigram, count - 1);
      intersectionSize++;
    }
  }

  return (2.0 * intersectionSize) / (str1.length + str2.length - 2);
}

export interface SimilarityResult {
  maxSimilarity: number;
  mostSimilarItem: string | null;
  allSimilarities: Array<{ item: string; similarity: number }>;
  passed: boolean;
}

export function checkSimilarity(
  input: string,
  comparisons: string[],
  maxThreshold: number = 0.8
): SimilarityResult {
  if (comparisons.length === 0) {
    return {
      maxSimilarity: 0,
      mostSimilarItem: null,
      allSimilarities: [],
      passed: true,
    };
  }

  const inputNormalized = normalizeForComparison(input);
  const allSimilarities: Array<{ item: string; similarity: number }> = [];

  let maxSimilarity = 0;
  let mostSimilarItem: string | null = null;

  for (const item of comparisons) {
    const itemNormalized = normalizeForComparison(item);
    const similarity = compareTwoStrings(inputNormalized, itemNormalized);

    allSimilarities.push({ item, similarity });

    if (similarity > maxSimilarity) {
      maxSimilarity = similarity;
      mostSimilarItem = item;
    }
  }

  return {
    maxSimilarity,
    mostSimilarItem,
    allSimilarities: allSimilarities.sort((a, b) => b.similarity - a.similarity).slice(0, 5),
    passed: maxSimilarity < maxThreshold,
  };
}

export function checkTitleSimilarity(
  title: string,
  previousTitles: string[],
  threshold: number = 0.8
): SimilarityResult {
  // Additional title-specific normalization
  const normalizedTitle = normalizeTitleForComparison(title);
  const normalizedPrevious = previousTitles.map(normalizeTitleForComparison);

  return checkSimilarity(normalizedTitle, normalizedPrevious, threshold);
}

export function checkHookSimilarity(
  hook: string,
  previousHooks: string[],
  threshold: number = 0.75
): SimilarityResult {
  return checkSimilarity(hook, previousHooks, threshold);
}

export function checkScriptSimilarity(
  script: string,
  previousScripts: string[],
  threshold: number = 0.7
): SimilarityResult {
  // For scripts, use chunked comparison for efficiency
  const scriptChunks = chunkText(script, 500);
  const previousChunks = previousScripts.map(s => chunkText(s, 500).slice(0, 3));

  let maxOverallSimilarity = 0;
  let mostSimilarScript: string | null = null;

  for (let i = 0; i < previousScripts.length; i++) {
    const chunks = previousChunks[i];
    let totalSimilarity = 0;
    let comparisonCount = 0;

    for (const inputChunk of scriptChunks.slice(0, 3)) {
      for (const prevChunk of chunks) {
        totalSimilarity += compareTwoStrings(inputChunk, prevChunk);
        comparisonCount++;
      }
    }

    const avgSimilarity = comparisonCount > 0 ? totalSimilarity / comparisonCount : 0;

    if (avgSimilarity > maxOverallSimilarity) {
      maxOverallSimilarity = avgSimilarity;
      mostSimilarScript = previousScripts[i];
    }
  }

  return {
    maxSimilarity: maxOverallSimilarity,
    mostSimilarItem: mostSimilarScript,
    allSimilarities: [],
    passed: maxOverallSimilarity < threshold,
  };
}

function normalizeForComparison(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, '') // Remove punctuation
    .replace(/\s+/g, ' ') // Normalize whitespace
    .trim();
}

function normalizeTitleForComparison(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\w\s]/g, '')
    .replace(/\b(the|a|an|in|on|at|to|for|of|with|by)\b/g, '') // Remove common words
    .replace(/\b\d+\b/g, 'NUM') // Normalize numbers
    .replace(/\s+/g, ' ')
    .trim();
}

function chunkText(text: string, chunkSize: number): string[] {
  const chunks: string[] = [];
  const words = text.split(/\s+/);
  let currentChunk: string[] = [];
  let currentLength = 0;

  for (const word of words) {
    if (currentLength + word.length > chunkSize && currentChunk.length > 0) {
      chunks.push(currentChunk.join(' '));
      currentChunk = [];
      currentLength = 0;
    }
    currentChunk.push(word);
    currentLength += word.length + 1;
  }

  if (currentChunk.length > 0) {
    chunks.push(currentChunk.join(' '));
  }

  return chunks;
}

export function findDiverseAlternative(
  input: string,
  existing: string[],
  candidates: string[],
  threshold: number = 0.7
): string | null {
  // Find a candidate that is sufficiently different from all existing items
  for (const candidate of candidates) {
    const similarity = checkSimilarity(candidate, existing, threshold);
    if (similarity.passed) {
      return candidate;
    }
  }
  return null;
}
