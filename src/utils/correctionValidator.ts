import type { CorrectionConfidence } from '../types/ocr';

export interface AiCorrectionRawPayload {
  hasDistortion?: unknown;
  correctedText?: unknown;
  confidence?: unknown;
}

export interface ValidatedCorrectionResult {
  correctedText: string;
  hasChanges: boolean;
  confidence: CorrectionConfidence;
  rejectedReason?: string;
}

/**
 * Symbols prohibited as synthetic replacement / placeholder characters (Rule 4).
 * Legitimate occurrences already present in the original text are allowed;
 * introducing NEW instances of these symbols is strictly forbidden.
 */
const PROHIBITED_REPLACEMENT_SYMBOLS = [
  '*',
  '?',
  '#',
  '@',
  '_',
  '[',
  ']',
  '{',
  '}',
  '~',
  '^',
  '|',
  '•',
  '□',
  '■',
  '\uFFFD',
  '<',
  '>',
];

const CONVERSATIONAL_PREFIX_PATTERN =
  /^(?:sure[,!.:]?|here(?:'s| is)\b|i(?:'ve| have)?\s+(?:corrected|fixed|updated|restored)|could you\b|can you\b|would you\b|please\s+(?:clarify|provide|explain|confirm)|what\s+(?:do|did|would)\s+you|why\s+(?:did|are)\s+you|note:|explanation:|corrected text:)/i;

function countChar(str: string, target: string): number {
  let count = 0;
  for (let i = 0; i < str.length; i += 1) {
    if (str[i] === target) {
      count += 1;
    }
  }
  return count;
}

/**
 * Returns true if the candidate text introduces ANY prohibited placeholder or
 * decorative symbol that did not already exist at that frequency in the original.
 * Preserves legitimate punctuation/symbols that already belonged to the original.
 */
export function containsProhibitedSymbolFixes(
  original: string,
  candidate: string
): boolean {
  for (const sym of PROHIBITED_REPLACEMENT_SYMBOLS) {
    const origCount = countChar(original, sym);
    const nextCount = countChar(candidate, sym);
    if (nextCount > origCount) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if the model output looks conversational or asks a question
 * that did not exist in the original text.
 */
export function isConversationalOrQuestioning(
  original: string,
  candidate: string
): boolean {
  const trimmedCandidate = candidate.trim();
  const trimmedOriginal = original.trim();
  if (!trimmedCandidate) return true;

  if (
    CONVERSATIONAL_PREFIX_PATTERN.test(trimmedCandidate) &&
    !CONVERSATIONAL_PREFIX_PATTERN.test(trimmedOriginal)
  ) {
    return true;
  }

  // Model added a question mark when original had none
  if (countChar(trimmedCandidate, '?') > countChar(trimmedOriginal, '?')) {
    return true;
  }

  return false;
}

function normalizeConfidence(value: unknown): CorrectionConfidence {
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'high' || lower === 'medium' || lower === 'low') {
      return lower;
    }
  }
  return 'low';
}

/**
 * Computes normalized character length ratio to guard against hallucinated
 * rewrites, expansions, or summaries.
 */
function isLengthWithinConservativeBounds(
  original: string,
  candidate: string,
  confidence: CorrectionConfidence
): boolean {
  const origLen = original.trim().length;
  const candLen = candidate.trim().length;
  if (origLen === 0) return candLen === 0;
  if (candLen === 0) return false;

  // Short texts (< 16 chars) can legitimately shift by a few characters (e.g. spaced "C o u r t" -> "Court")
  if (origLen < 16) {
    return candLen <= origLen + 6 && candLen >= Math.max(1, Math.floor(origLen * 0.45));
  }

  const ratio = candLen / origLen;
  if (confidence === 'medium') {
    return ratio >= 0.75 && ratio <= 1.2;
  }
  return ratio >= 0.65 && ratio <= 1.3;
}

/**
 * Validates and sanitizes Gemini's structured correction response against all
 * strict preservation, confidence, non-conversational, and no-symbol rules.
 */
export function sanitizeAiCorrectionResponse(
  originalText: string,
  payload: AiCorrectionRawPayload | null | undefined
): ValidatedCorrectionResult {
  if (!payload || typeof payload !== 'object') {
    return {
      correctedText: originalText,
      hasChanges: false,
      confidence: 'low',
      rejectedReason: 'empty_payload',
    };
  }

  const confidence = normalizeConfidence(payload.confidence);
  const rawCorrected =
    typeof payload.correctedText === 'string' ? payload.correctedText : '';

  if (!rawCorrected.trim()) {
    return {
      correctedText: originalText,
      hasChanges: false,
      confidence: 'low',
      rejectedReason: 'empty_corrected_text',
    };
  }

  // Low confidence MUST preserve original text rather than guessing (Rule 8)
  if (confidence === 'low') {
    return {
      correctedText: originalText,
      hasChanges: false,
      confidence: 'low',
    };
  }

  // Preserve original leading/trailing line-ending style while comparing trimmed core
  const candidate = rawCorrected.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  if (candidate === originalText) {
    return {
      correctedText: originalText,
      hasChanges: false,
      confidence,
    };
  }

  if (isConversationalOrQuestioning(originalText, candidate)) {
    return {
      correctedText: originalText,
      hasChanges: false,
      confidence: 'low',
      rejectedReason: 'conversational_output_blocked',
    };
  }

  if (containsProhibitedSymbolFixes(originalText, candidate)) {
    return {
      correctedText: originalText,
      hasChanges: false,
      confidence: 'low',
      rejectedReason: 'prohibited_symbol_fix_blocked',
    };
  }

  if (!isLengthWithinConservativeBounds(originalText, candidate, confidence)) {
    return {
      correctedText: originalText,
      hasChanges: false,
      confidence: 'low',
      rejectedReason: 'excessive_rewrite_blocked',
    };
  }

  return {
    correctedText: candidate,
    hasChanges: candidate !== originalText,
    confidence,
  };
}
