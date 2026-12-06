import type { ClipItem, TextCleanupMode } from '../types/ocr';

export function formatExtractedText(raw: string, mode: TextCleanupMode): string {
  const normalizedLineEndings = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  if (mode === 'single-line') {
    return normalizedLineEndings
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .join(' ')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
  }

  if (mode === 'trimmed') {
    return normalizedLineEndings
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
      .trim();
  }

  return normalizedLineEndings
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function createClipItem(params: {
  id: string;
  rawText: string;
  cleanupMode: TextCleanupMode;
  sourceLabel: string;
  profileId: string;
  profileName: string;
  confidence: number;
  createdAt?: number;
}): ClipItem {
  const formatted = formatExtractedText(params.rawText, params.cleanupMode);
  return {
    id: params.id,
    text: formatted,
    rawText: params.rawText,
    sourceLabel: params.sourceLabel,
    profileId: params.profileId,
    profileName: params.profileName,
    confidence: Math.round(Math.max(0, Math.min(100, params.confidence))),
    createdAt: params.createdAt ?? Date.now(),
    pinned: false,
    charCount: formatted.length,
    wordCount: countWords(formatted),
  };
}

export function prependClipWithDedupe(
  history: ClipItem[],
  nextClip: ClipItem,
  maxItems = 50
): ClipItem[] {
  if (!nextClip.text.trim()) {
    return history;
  }

  const existingIndex = history.findIndex(
    (item) => item.text === nextClip.text && item.profileId === nextClip.profileId
  );

  if (existingIndex === 0) {
    const updated = {
      ...history[0],
      createdAt: nextClip.createdAt,
      confidence: nextClip.confidence,
    };
    return [updated, ...history.slice(1)];
  }

  const existingClip = existingIndex >= 0 ? history[existingIndex] : null;
  const mergedClip = existingClip
    ? {
        ...nextClip,
        id: existingClip.id,
        pinned: existingClip.pinned,
        correction: nextClip.correction ?? existingClip.correction,
      }
    : nextClip;

  const filtered =
    existingIndex > 0
      ? [...history.slice(0, existingIndex), ...history.slice(existingIndex + 1)]
      : history;

  const combined = [mergedClip, ...filtered];
  if (combined.length <= maxItems) {
    return combined;
  }

  const pinned = combined.filter((item) => item.pinned);
  const unpinned = combined.filter((item) => !item.pinned);
  const allowedUnpinned = Math.max(0, maxItems - pinned.length);
  const keptSet = new Set([...pinned, ...unpinned.slice(0, allowedUnpinned)].map((i) => i.id));
  return combined.filter((item) => keptSet.has(item.id));
}

export function filterClips(
  clips: ClipItem[],
  options: {
    query: string;
    profileId: string | 'all';
    pinnedOnly: boolean;
  }
): ClipItem[] {
  const q = options.query.trim().toLowerCase();

  return [...clips]
    .filter((clip) => {
      if (options.pinnedOnly && !clip.pinned) return false;
      if (options.profileId !== 'all' && clip.profileId !== options.profileId) return false;
      if (!q) return true;
      return (
        clip.text.toLowerCase().includes(q) ||
        (clip.correction?.correctedText?.toLowerCase().includes(q) ?? false) ||
        clip.sourceLabel.toLowerCase().includes(q) ||
        clip.profileName.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.createdAt - a.createdAt;
    });
}
