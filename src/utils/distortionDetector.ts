export interface DistortionDetectionResult {
  needsAiCorrection: boolean;
  signals: string[];
  localNormalizedText: string;
  hasLocalOnlyCleanup: boolean;
  tooLongForAi: boolean;
}

export const MAX_CORRECTION_INPUT_CHARS = 12000;

/**
 * Known legitimate alphanumeric tokens that should NOT trigger digit/letter
 * confusion heuristics on their own (e.g., UTF-8, MP4, B2B, 3D, H2O, v2.4, A4).
 */
const SAFE_ALPHANUMERIC_PATTERN =
  /^(?:v\d+(?:\.\d+)*|UTF-?\d+|ISO-?\d+|SHA-?\d+|MD5|MP[34]|H2O|CO2|COVID-?19|B2B|B2C|P2P|O2O|2D|3D|4K|8K|5G|4G|3G|2G|1080p|720p|480p|A[0-6]|B[0-6]|F[1-9]|F1[0-2]|Q[1-4]|FY\d{2,4}|HTTP\/?\d(?:\.\d)?|TLS\d(?:\.\d)?|IPv[46]|ES20\d{2}|CS\d{2,4}|CRPC|IPC|CPC|\d+(?:st|nd|rd|th|ms|px|em|rem|kb|mb|gb|tb|kg|km|cm|mm|ml|hr|hrs|min|sec|am|pm))$/i;

const URL_OR_EMAIL_PATTERN =
  /^(?:https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+\.[\w.-]+)$/i;

/**
 * Common OCR confusions where `rn` replaces `m`, `vv` replaces `w`, or `cl` replaces `d`
 * inside recognizable English/legal/administrative stems.
 */
const OCR_DIGRAPH_CONFUSION_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  {
    pattern:
      /\b\w*(?:goverrn|docurnent|infortn|inforrn|cornmittee|nurnber|rnatter|judgrnent|stater?rnent|departrnent|arner?nd|payrnent|agreernent|elernent|arnount|surnrn|cornpany|cor?rn|prirnary|custorn|inforrnation|rnernorandum|rninistry|adrrin|rnedical|rnonth|rnanager|rnodel|systern|problern|exarnple|narnes?|sarne|tirne|horne|corne|sorne|frorn|thernselves|rnore|rnost|rnake|rnade|rnay|rnust|rnuch|rnany|rnight|rnind|rnain)\w*\b/i,
    label: 'rn-for-m ligature confusion',
  },
  {
    pattern: /\b(?:vv[a-z]{2,}|[a-z]*vv[aeiou][a-z]*)\b/i,
    label: 'vv-for-w character split',
  },
  {
    pattern:
      /\b(?:tlie|tlle|tbe|witb|frorn|tbat|wbich|wben|wbere|sball|couit|c0urt|petiti0n|indla|lndia|lndla|suprer?ne|highc0urt|adv0cate|resp0ndent|appe1lant|judger?nent|affidavlt|tribuna1|secti0n|artic1e|constituti0n)\b/i,
    label: 'known OCR word distortion',
  },
];

/**
 * Strips invisible zero-width characters and normalizes line endings safely.
 */
export function normalizeClipboardControlChars(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u200B\u200C\u200D\uFEFF]/g, '');
}

function isTokenDigitInWordConfusion(token: string): boolean {
  const cleaned = token.replace(/^[^A-Za-z0-9|]+|[^A-Za-z0-9|]+$/g, '');
  if (cleaned.length < 2) return false;
  if (SAFE_ALPHANUMERIC_PATTERN.test(cleaned)) return false;

  // Contains a pipe '|' inside letters (e.g. "lND|A", "f|le")
  if (/[A-Za-z]\|[A-Za-z]/.test(cleaned) || /^\|[A-Za-z]{2,}$/.test(cleaned)) {
    return true;
  }

  // Digits embedded inside letters: e.g. C0URT, Petiti0n, 0F, N0, lNDlA, 5tate, 8ank, f1le, SUPR3ME
  // Require at least one confused digit (0, 1, 3, 5, 6, 8) adjacent to letters
  const hasLetters = /[A-Za-z]/.test(cleaned);
  const hasDigits = /\d/.test(cleaned);
  if (!hasLetters || !hasDigits) return false;

  // Ignore standard short identifiers like "Section302" or "No.105" handled separately,
  // or uppercase alphanumeric reference codes like "AB1234", "WP402", "IN2026"
  if (/^[A-Z]{1,4}\d{2,}$/.test(cleaned)) {
    return false;
  }
  // Ignore pure number + unit/ordinal suffix already caught above, or hyphenated codes like "ISO-9001", "A-12"
  if (/^[A-Za-z]{1,3}-\d+$/.test(cleaned)) {
    return false;
  }

  // Strong OCR digit-for-letter patterns:
  // 1) Letter + [013568] + Letter (e.g., C0URT, Petiti0n, SUPR3ME, f1le, c1aim, 0F)
  if (/[A-Za-z][013568][A-Za-z]/.test(cleaned)) {
    return true;
  }
  // 2) [0158] followed by 2+ letters at start of word (e.g., 0F, 0N, 1egal, 5tate, 8ank, 0rder)
  if (/^[0158][A-Za-z]{1,}/.test(cleaned) && /[A-Za-z]{2,}|^0[fFnNrR]$/.test(cleaned)) {
    return true;
  }
  // 3) 2+ letters ending with 0 or 1 where 0/1 looks like O/l (e.g., N0, T0, D0, Al1, Wil1, Cr1)
  if (/^[A-Za-z]{1,}[01]$/.test(cleaned)) {
    // Allow common real tokens like "v1", "p1", "h1", "s1", "x1"
    if (/^[a-zA-Z]\d$/.test(cleaned) && !/^[NnTtDdSs][0]$/.test(cleaned)) {
      return false;
    }
    return true;
  }

  return false;
}

function isTokenLetterInNumberConfusion(token: string): boolean {
  const cleaned = token.replace(/^[^A-Za-z0-9/.,:-]+|[^A-Za-z0-9/.,:-]+$/g, '');
  if (cleaned.length < 2) return false;
  if (SAFE_ALPHANUMERIC_PATTERN.test(cleaned)) return false;

  // Numeric-looking token (dates, case numbers, petition numbers, amounts, years)
  // containing visually confused letters O, o, l, I, S, B next to digits
  // Examples: 1O5/2O26, 2O26, 12/O4/2O26, 5O,OOO, l05/2026, I05, 3O2, 199B, 202S
  if (/\d[OoIlSB]\d/.test(cleaned)) {
    return true;
  }
  if (/(?:^|[/-])[OoIl]\d{2,}/.test(cleaned)) {
    return true;
  }
  if (/\d{2,}[OoIl](?:$|[/-])/.test(cleaned)) {
    return true;
  }
  // Comma-grouped amounts with O instead of 0: e.g. 5O,OOO or 1,0O0
  if (/\d[0-9Oo,]*,[0-9Oo]*[Oo][0-9Oo,]*/.test(cleaned)) {
    return true;
  }
  // Slash-separated numbers like 1O5/2026 or 105/2O26 or 12/04/2O26
  if (
    /^[0-9OoIlSB]+(?:\/[0-9OoIlSB]+)+$/.test(cleaned) &&
    /[0-9]/.test(cleaned) &&
    /[OoIlSB]/.test(cleaned)
  ) {
    return true;
  }

  return false;
}

function hasLowercaseLInAllCapsWord(token: string): boolean {
  const cleaned = token.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
  if (cleaned.length < 3) return false;
  // e.g. "lNDlA", "HlGH", "ClVlL", "APPlCATlON", "lN"
  if (/^[A-Z]*l[A-Z]+$/.test(cleaned) || /^[A-Z]+l[A-Z]*$/.test(cleaned)) {
    // Exclude legitimate plural abbreviations like "URLs" or "API" (those use 's', not 'l')
    // Exclude "McDonald" etc. (which have multiple lowercase letters)
    const upperCount = (cleaned.match(/[A-Z]/g) || []).length;
    const lowerLCount = (cleaned.match(/l/g) || []).length;
    const otherLowerCount = (cleaned.match(/[a-km-z]/g) || []).length;
    if (upperCount >= 2 && lowerLCount >= 1 && otherLowerCount === 0) {
      return true;
    }
  }
  return false;
}

function hasBrokenWordSpacing(text: string): boolean {
  // Pattern 1: Spaced-out single letters forming a broken word: "C o u r t" or "P e t i t i o n"
  if (/(?:^|\s)[A-Za-z]\s[A-Za-z]\s[A-Za-z]\s[A-Za-z](?:\s|$)/.test(text)) {
    return true;
  }
  // Pattern 2: Single uppercase letter split from rest of capitalized word: "P etition", "S upreme", "C ourt"
  // Exclude valid standalone "A" or "I" followed by a normal word!
  if (/(?:^|\s)[B-HJ-Z]\s[a-z]{3,}\b/.test(text)) {
    return true;
  }
  // Pattern 3: Word broken mid-word by space + 1-2 lowercase suffix letters that aren't standalone words
  if (
    /\b[A-Za-z]{3,}\s+(?:tion|ment|ness|able|ible|ship|ward|eous|ious|cial|tial|ally|ing|ed)\b/.test(
      text
    )
  ) {
    return true;
  }
  return false;
}

function hasAbnormalSpacingOrPunctuation(text: string): boolean {
  // Multiple internal spaces between words on the same line (not indentation)
  if (/[^\s\n][ ]{2,}[^\s\n]/.test(text)) {
    return true;
  }
  // Missing space after sentence-ending punctuation followed by a capitalized word (ignore URLs/abbreviations like W.P.(C) or U.S.A. or e.g. or Dr.)
  if (/[a-z]{3,}[.,;:][A-Z][a-z]{2,}/.test(text)) {
    return true;
  }
  // Stray space before comma/period/semicolon/colon (e.g. "Court , India")
  if (/[A-Za-z0-9]\s+[,;:]/.test(text)) {
    return true;
  }
  return false;
}

function hasCorruptedCharacterSequence(text: string): boolean {
  // Suspicious non-standard OCR garbage characters mixed into words (e.g. "Cou~rt", "Pe^tition", "judg€ment", "§ection" -> keep § legal section symbol safe!)
  if (/[A-Za-z][~^`¬¦¤¢£¥][A-Za-z]/.test(text)) {
    return true;
  }
  // Replacement glyph U+FFFD or broken PDF mojibake sequences
  if (/\uFFFD|Ã[\u0080-\u00BF]|â€[™œ\u009D]/.test(text)) {
    return true;
  }
  // Standalone digit 0 used as word "O" or "OF" -> "0F" handled above; also standalone "1" between capitalized words like "COURT 1 INDIA" is ambiguous so don't flag blindly
  // Mixed case glitch inside a single lowercase word (e.g. "petiTion", "cOurt", "appIication", "judgMent")
  // Exclude camelCase/PascalCase code identifiers when code-like punctuation is present
  const looksLikeCode = /(?:=>|\{\s*\}|function\s|const\s|let\s|import\s|export\s|console\.|use[A-Z]|className=)/.test(
    text
  );
  if (!looksLikeCode) {
    const tokens = text.split(/\s+/);
    for (const rawTok of tokens) {
      if (URL_OR_EMAIL_PATTERN.test(rawTok)) continue;
      const tok = rawTok.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
      if (tok.length < 4) continue;
      // e.g. "cOurt", "appIication", "petiTion", "jUdge" (lowercase followed by single uppercase I/O/L followed by lowercase)
      if (/^[a-z]{1,}[IOL][a-z]{2,}$/.test(tok)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Inspects copied clipboard text locally to determine whether it contains
 * possible OCR / copying distortion that warrants sending to Gemini.
 *
 * Clean, already-correct English, numerical, legal, code, or Hindi-English
 * mixed text returns `needsAiCorrection: false` to avoid unnecessary API calls.
 */
export function detectClipboardDistortion(rawText: string): DistortionDetectionResult {
  const localNormalizedText = normalizeClipboardControlChars(rawText);
  const trimmed = localNormalizedText.trim();
  const hasLocalOnlyCleanup = localNormalizedText !== rawText;

  if (!trimmed || trimmed.length < 2) {
    return {
      needsAiCorrection: false,
      signals: [],
      localNormalizedText,
      hasLocalOnlyCleanup,
      tooLongForAi: false,
    };
  }

  const tooLongForAi = localNormalizedText.length > MAX_CORRECTION_INPUT_CHARS;
  const signals = new Set<string>();

  const tokens = trimmed.split(/\s+/);
  for (const token of tokens) {
    if (!token || URL_OR_EMAIL_PATTERN.test(token)) {
      continue;
    }

    // Skip pure Devanagari or non-Latin tokens cleanly (Hindi script is preserved)
    if (!/[A-Za-z0-9|]/.test(token)) {
      continue;
    }

    if (isTokenDigitInWordConfusion(token)) {
      signals.add('digit-in-word confusion');
    }

    if (isTokenLetterInNumberConfusion(token)) {
      signals.add('letter-in-number confusion');
    }

    if (hasLowercaseLInAllCapsWord(token)) {
      signals.add('uppercase/lowercase I-l confusion');
    }
  }

  for (const rule of OCR_DIGRAPH_CONFUSION_PATTERNS) {
    if (rule.pattern.test(trimmed)) {
      signals.add(rule.label);
    }
  }

  if (hasBrokenWordSpacing(trimmed)) {
    signals.add('broken word spacing');
  }

  if (hasAbnormalSpacingOrPunctuation(trimmed)) {
    signals.add('unusual spacing or punctuation join');
  }

  if (hasCorruptedCharacterSequence(trimmed)) {
    signals.add('corrupted character sequence');
  }

  return {
    needsAiCorrection: signals.size > 0,
    signals: Array.from(signals),
    localNormalizedText,
    hasLocalOnlyCleanup,
    tooLongForAi,
  };
}
