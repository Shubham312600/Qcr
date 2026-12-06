export interface DiffSegment {
  text: string;
  changed: boolean;
}

/**
 * Tokenizes text into alternating non-whitespace tokens and whitespace runs
 * so original spacing and line breaks are preserved verbatim.
 */
function tokenizePreservingWhitespace(text: string): string[] {
  return text.match(/\S+|\s+/g) ?? [];
}

/**
 * Computes a lightweight LCS-based diff highlighting corrected segments in
 * `corrected` relative to `original`. Safe for React rendering (no HTML injection).
 */
export function computeCorrectionDiff(
  original: string,
  corrected: string
): DiffSegment[] {
  if (!corrected) return [];
  if (original === corrected) {
    return [{ text: corrected, changed: false }];
  }

  const a = tokenizePreservingWhitespace(original);
  const b = tokenizePreservingWhitespace(corrected);

  // Guard against quadratic cost on very long texts
  if (a.length * b.length > 60_000) {
    return [{ text: corrected, changed: false }];
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const rawSegments: DiffSegment[] = [];
  let i = 0;
  let j = 0;

  while (j < n) {
    if (i < m && a[i] === b[j]) {
      rawSegments.push({ text: b[j], changed: false });
      i += 1;
      j += 1;
    } else if (i < m && dp[i + 1][j] >= dp[i][j + 1]) {
      i += 1;
    } else {
      const token = b[j];
      // Don't highlight pure whitespace tokens unless they're adjacent
      const isPureWhitespace = /^\s+$/.test(token);
      rawSegments.push({ text: token, changed: !isPureWhitespace });
      j += 1;
    }
  }

  // Merge adjacent segments with identical `changed` flags
  const merged: DiffSegment[] = [];
  for (const seg of rawSegments) {
    const prev = merged[merged.length - 1];
    if (prev && prev.changed === seg.changed) {
      prev.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }

  return merged;
}
