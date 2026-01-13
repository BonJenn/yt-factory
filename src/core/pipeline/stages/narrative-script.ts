/**
 * Narrative Script Generation Stage
 *
 * Uses an LLM to generate engaging narrative scripts for story-based content
 * like true crime, mysteries, historical events, etc.
 */

import { resolve } from 'path';
import { mkdirSync, writeFileSync } from 'fs';
import { logger } from '../../../utils/logger.js';
import { LLMProvider } from '../../../providers/interfaces/llm.js';
import {
  NarrativeContent,
  NarrativeScriptConfig,
  ScriptSegment,
  ScriptOutput,
} from '../../blueprint/schema-narrative.js';

export interface NarrativeScriptInput {
  jobId: string;
  topic: string;
  style: NarrativeContent['style'];
  targetDurationMinutes: number;
  scriptConfig: NarrativeScriptConfig;
  outputDir: string;
}

/**
 * Generate a narrative script using LLM
 */
export async function runNarrativeScriptStage(
  input: NarrativeScriptInput,
  llmProvider: LLMProvider
): Promise<ScriptOutput> {
  const {
    jobId,
    topic,
    style,
    targetDurationMinutes,
    scriptConfig,
    outputDir,
  } = input;

  logger.info({ jobId, topic, style }, 'Starting narrative script generation');

  // Create output directory
  const scriptDir = resolve(outputDir, 'script');
  mkdirSync(scriptDir, { recursive: true });

  // Calculate target word count based on duration
  const wordsPerMinute = scriptConfig.wordsPerMinute || 150;
  const targetWordCount = targetDurationMinutes * wordsPerMinute;

  // Generate the script using LLM
  const prompt = buildScriptPrompt({
    topic,
    style,
    targetWordCount,
    tone: scriptConfig.tone,
    narratorStyle: scriptConfig.narratorStyle,
    includeHook: scriptConfig.includeHook,
    includeCallToAction: scriptConfig.includeCallToAction,
  });

  logger.debug({ targetWordCount, topic }, 'Generating script with LLM');

  // Calculate needed tokens: ~1.3 tokens per word, plus formatting overhead
  const estimatedTokensNeeded = Math.ceil(targetWordCount * 1.5) + 2000;
  const maxTokens = Math.max(8000, estimatedTokensNeeded);

  const response = await llmProvider.complete(
    [{ role: 'user', content: prompt }],
    {
      temperature: 0.8,
      maxTokens,
    }
  );

  // Parse the LLM response into structured script
  const scriptOutput = parseScriptResponse(response.content, topic, targetWordCount);

  // Save the script to file
  const scriptPath = resolve(scriptDir, 'script.json');
  writeFileSync(scriptPath, JSON.stringify(scriptOutput, null, 2));

  // Also save plain text version
  const textPath = resolve(scriptDir, 'script.txt');
  writeFileSync(textPath, scriptOutput.fullScript);

  logger.info(
    {
      jobId,
      wordCount: scriptOutput.wordCount,
      segments: scriptOutput.segments.length,
      estimatedDuration: scriptOutput.estimatedDuration,
    },
    'Narrative script generation completed'
  );

  return scriptOutput;
}

interface ScriptPromptParams {
  topic: string;
  style: NarrativeContent['style'];
  targetWordCount: number;
  tone: NarrativeScriptConfig['tone'];
  narratorStyle: NarrativeScriptConfig['narratorStyle'];
  includeHook: boolean;
  includeCallToAction: boolean;
}

function buildScriptPrompt(params: ScriptPromptParams): string {
  const {
    topic,
    style,
    targetWordCount,
    tone,
    narratorStyle,
    includeHook,
    includeCallToAction,
  } = params;

  const styleGuides: Record<string, string> = {
    true_crime: 'Focus on facts, timeline of events, investigation details, and unanswered questions. Be respectful of victims.',
    mystery: 'Build suspense, present clues, explore theories, and leave viewers thinking.',
    horror_fiction: 'Create atmosphere, build tension, use vivid descriptions, and deliver a satisfying scary climax.',
    historical: 'Present historical context, key figures, significant events, and lasting impact.',
    documentary: 'Be objective, present multiple perspectives, use evidence, and inform viewers.',
    conspiracy: 'Present the official story, then explore alternative theories with evidence. Be balanced.',
  };

  const toneGuides: Record<string, string> = {
    suspenseful: 'Use short sentences for tension, rhetorical questions, and dramatic pauses (marked with ...).',
    documentary: 'Be factual, measured, and professional. Present information clearly.',
    dramatic: 'Use emotional language, vivid descriptions, and powerful statements.',
    eerie: 'Create an unsettling atmosphere, use ominous foreshadowing.',
    serious: 'Maintain gravitas, respect the subject matter, avoid sensationalism.',
    conversational: 'Speak directly to the viewer, use "you" and "we", be engaging.',
  };

  const minSegments = Math.ceil(targetWordCount / 100);

  return `You are a professional YouTube script writer specializing in ${style.replace('_', ' ')} content.

Write a COMPLETE, DETAILED narrative script about: "${topic}"

## CRITICAL WORD COUNT REQUIREMENT ##
YOU MUST write AT LEAST ${targetWordCount} words. This is a ${Math.round(targetWordCount / 150)}-minute video.
- Minimum word count: ${targetWordCount} words
- Minimum segments: ${minSegments} segments
- Average words per segment: 80-120 words

DO NOT write a short summary. Write a FULL, DETAILED script that deeply explores the topic.

REQUIREMENTS:
- Tone: ${tone} - ${toneGuides[tone] || ''}
- Style: ${styleGuides[style] || ''}
- Narrator style: ${narratorStyle}

STRUCTURE:
${includeHook ? '1. HOOK (first 15-30 seconds): Start with the most intriguing aspect to grab attention immediately.' : ''}
2. INTRODUCTION (2-3 minutes): Set the scene thoroughly, introduce the subject with rich context.
3. MAIN NARRATIVE (${Math.round(targetWordCount / 150) - 4} minutes): Tell the story in COMPLETE detail. Include:
   - Full timeline of events with specific dates and details
   - Background on all key people involved
   - Detailed descriptions of locations and settings
   - Evidence and clues discovered
   - Multiple theories and their supporting evidence
   - Quotes or statements from witnesses/investigators
   - Twists and surprising revelations
4. CONCLUSION (1-2 minutes): Summarize key points, reflect on significance, what remains unknown.
${includeCallToAction ? '5. CALL TO ACTION: Ask viewers to like, subscribe, comment with their thoughts.' : ''}

## VISUAL CONTINUITY GUIDELINES - CRITICAL ##
Create a CONSISTENT visual world across ALL segments. Every image must feel like it belongs to the same story:

1. **COLOR PALETTE**: Choose 2-3 dominant colors for ALL images (e.g., "cold blue tones with amber highlights", "sepia and muted browns", "dark teal and warm candlelight")

2. **TIME PERIOD**: All images must reflect the SAME era - if it's 1950s, every image should have that vintage feel

3. **RECURRING VISUAL MOTIFS**: Use repeating elements across images:
   - Same weather conditions (rain, fog, snow)
   - Same lighting style (moonlight, street lamps, overcast)
   - Same architectural style for buildings
   - Same film grain/photography style

4. **HUMAN FIGURES**: Include people in images as silhouettes, shadows, or figures seen from behind. This adds emotional weight. Never show faces directly.
   - Examples: "silhouette of a man walking away", "shadowy figures in doorway", "person from behind looking at scene"

5. **STORY FLOW**: Each image should visually connect to the narrative moment:
   - Introduction: Wide establishing shots, setting the scene
   - Investigation/Details: Close-ups of evidence, documents, locations
   - Emotional moments: Atmospheric shots with human silhouettes
   - Conclusion: Reflective, wide shots suggesting mystery remains

At the start of your response, define:
VISUAL_STYLE: [Detailed description - MUST include: color palette, era, lighting style, weather/atmosphere, recurring motifs]

FORMAT YOUR RESPONSE AS:
---TITLE---
[Engaging title for the video]

---DESCRIPTION---
[2-3 sentence description for YouTube]

---TAGS---
[Comma-separated tags]

---VISUAL_STYLE---
[Define the consistent visual aesthetic: color palette, era, recurring motifs, atmosphere]

---SCRIPT---
[Full narration script - write it EXACTLY as it should be spoken. This MUST be at least ${targetWordCount} words.]

---SEGMENTS---
[Break the script into ${minSegments}+ segments. EVERY image must match the VISUAL_STYLE]

SEGMENT 1 (HOOK/INTRODUCTION):
TEXT: [Opening hook - 80-120 words]
IMAGE: [Wide establishing shot using VISUAL_STYLE - set the scene, show the location]
MOOD: [tense/mysterious/dramatic]

SEGMENT 2:
TEXT: [Continue story - 80-120 words]
IMAGE: [Maintain VISUAL_STYLE - same colors, era, lighting. Include human silhouette if relevant]
MOOD: [mood matching content]

[Continue for middle segments...]

FINAL SEGMENT (CONCLUSION):
TEXT: [Reflective conclusion - 80-120 words. End with a thought-provoking statement, not abruptly.]
IMAGE: [Reflective wide shot - maintain VISUAL_STYLE. Could show empty location, distant silhouette, or symbolic image suggesting the mystery continues]
MOOD: [somber/reflective/haunting]

CRITICAL REMINDERS:
- Write naturally as if speaking to the viewer
- Avoid overly complex sentences
- Include natural pauses (use "..." for longer pauses)
- Don't use phrases like "in this video" or "today we're going to"
- Start strong - no slow buildups
- ENDING: The final segment MUST provide closure. Don't end mid-thought. Use phrases like "And so..." or "To this day..." to signal the conclusion
- YOU MUST write at least ${minSegments} segments with 80-120 words each
- EVERY IMAGE prompt MUST reference specific elements from VISUAL_STYLE (colors, lighting, era)
- Include human silhouettes or figures from behind in at least 30% of images
- Total script MUST be at least ${targetWordCount} words - COUNT YOUR WORDS`;
}

function parseScriptResponse(
  response: string,
  topic: string,
  targetWordCount: number
): ScriptOutput {
  const sections: Record<string, string> = {};

  // Parse sections
  const sectionPatterns = [
    { name: 'title', pattern: /---TITLE---\s*([\s\S]*?)(?=---[A-Z]|$)/i },
    { name: 'description', pattern: /---DESCRIPTION---\s*([\s\S]*?)(?=---[A-Z]|$)/i },
    { name: 'tags', pattern: /---TAGS---\s*([\s\S]*?)(?=---[A-Z]|$)/i },
    { name: 'visualStyle', pattern: /---VISUAL_STYLE---\s*([\s\S]*?)(?=---[A-Z]|$)/i },
    { name: 'script', pattern: /---SCRIPT---\s*([\s\S]*?)(?=---[A-Z]|$)/i },
    { name: 'segments', pattern: /---SEGMENTS---\s*([\s\S]*?)$/i },
  ];

  for (const { name, pattern } of sectionPatterns) {
    const match = response.match(pattern);
    if (match) {
      sections[name] = match[1].trim();
    }
  }

  // Parse segments
  const segments: ScriptSegment[] = [];
  if (sections.segments) {
    const segmentPattern = /SEGMENT\s*(\d+):\s*TEXT:\s*([\s\S]*?)IMAGE:\s*([\s\S]*?)MOOD:\s*(\w+)/gi;
    let match;

    while ((match = segmentPattern.exec(sections.segments)) !== null) {
      const text = match[2].trim();
      const wordCount = text.split(/\s+/).length;

      segments.push({
        id: parseInt(match[1], 10),
        text,
        imagePrompt: match[3].trim(),
        mood: match[4].trim().toLowerCase(),
        wordCount,
        estimatedDuration: (wordCount / 150) * 60, // seconds
      });
    }
  }

  // If no segments parsed, create them from the full script
  if (segments.length === 0 && sections.script) {
    const sentences = sections.script.split(/(?<=[.!?])\s+/);
    let currentSegment: string[] = [];
    let segmentId = 1;
    let currentWordCount = 0;
    const targetSegmentWords = 100;

    for (const sentence of sentences) {
      const sentenceWords = sentence.split(/\s+/).length;
      currentSegment.push(sentence);
      currentWordCount += sentenceWords;

      if (currentWordCount >= targetSegmentWords) {
        const text = currentSegment.join(' ');
        segments.push({
          id: segmentId++,
          text,
          imagePrompt: `Scene depicting: ${text.substring(0, 100)}...`,
          mood: 'neutral',
          wordCount: currentWordCount,
          estimatedDuration: (currentWordCount / 150) * 60,
        });
        currentSegment = [];
        currentWordCount = 0;
      }
    }

    // Add remaining text as final segment
    if (currentSegment.length > 0) {
      const text = currentSegment.join(' ');
      segments.push({
        id: segmentId,
        text,
        imagePrompt: `Scene depicting: ${text.substring(0, 100)}...`,
        mood: 'neutral',
        wordCount: currentWordCount,
        estimatedDuration: (currentWordCount / 150) * 60,
      });
    }
  }

  const fullScript = sections.script || segments.map(s => s.text).join('\n\n');
  const wordCount = fullScript.split(/\s+/).length;

  // Parse tags
  const tags = sections.tags
    ? sections.tags.split(',').map(t => t.trim()).filter(Boolean)
    : [topic, 'mystery', 'true crime', 'documentary'];

  return {
    title: sections.title || topic,
    description: sections.description || `The story of ${topic}`,
    fullScript,
    segments,
    wordCount,
    estimatedDuration: (wordCount / 150) * 60,
    tags,
    visualStyle: sections.visualStyle || undefined,
  };
}

/**
 * Estimate cost of script generation
 */
export function estimateScriptCost(targetWordCount: number): number {
  // Approximate tokens: input ~1000, output ~targetWordCount * 1.5
  const inputTokens = 1000;
  const outputTokens = targetWordCount * 1.5;

  // GPT-4 pricing: $0.03/1K input, $0.06/1K output
  return (inputTokens / 1000) * 0.03 + (outputTokens / 1000) * 0.06;
}
