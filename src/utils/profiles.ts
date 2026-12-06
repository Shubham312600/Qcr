import type { AppProfile, OcrLanguage, TextCleanupMode } from '../types/ocr';

export const DEFAULT_APP_PROFILES: AppProfile[] = [
  {
    id: 'youtube',
    name: 'YouTube Video',
    targetHint: 'Tutorial code, timestamps, and on-screen notes while watching videos',
    autoCopyToClipboard: true,
    autoStopOnWindowClose: true,
    pauseWhenTabHidden: true,
    cleanupMode: 'preserve-lines',
    language: 'eng',
    isDefault: true,
  },
  {
    id: 'slides',
    name: 'Slides & Meetings',
    targetHint: 'Clean paragraph extraction from presentation decks and shared screens',
    autoCopyToClipboard: true,
    autoStopOnWindowClose: true,
    pauseWhenTabHidden: true,
    cleanupMode: 'single-line',
    language: 'eng',
    isDefault: true,
  },
  {
    id: 'terminal',
    name: 'Code & Terminal',
    targetHint: 'Exact line preservation for CLI commands, stack traces, and configs',
    autoCopyToClipboard: true,
    autoStopOnWindowClose: true,
    pauseWhenTabHidden: false,
    cleanupMode: 'preserve-lines',
    language: 'eng',
    isDefault: true,
  },
];

export const OCR_LANGUAGE_LABELS: Record<OcrLanguage, string> = {
  eng: 'English',
  spa: 'Spanish',
  fra: 'French',
  deu: 'German',
};

export const CLEANUP_MODE_LABELS: Record<TextCleanupMode, string> = {
  'preserve-lines': 'Preserve Lines',
  'single-line': 'Single Line',
  trimmed: 'Compact Lines',
};

export function createCustomProfile(input: {
  name: string;
  targetHint: string;
  cleanupMode: TextCleanupMode;
  language: OcrLanguage;
  autoCopyToClipboard: boolean;
  pauseWhenTabHidden: boolean;
}): AppProfile | null {
  const cleanName = input.name.trim();
  if (!cleanName) return null;

  const slug = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  return {
    id: `${slug || 'profile'}-${Date.now().toString(36)}`,
    name: cleanName,
    targetHint:
      input.targetHint.trim() || `Capture session preset for ${cleanName}`,
    autoCopyToClipboard: input.autoCopyToClipboard,
    autoStopOnWindowClose: true,
    pauseWhenTabHidden: input.pauseWhenTabHidden,
    cleanupMode: input.cleanupMode,
    language: input.language,
    isDefault: false,
  };
}

export function updateProfileById(
  profiles: AppProfile[],
  profileId: string,
  patch: Partial<Omit<AppProfile, 'id' | 'isDefault'>>
): AppProfile[] {
  return profiles.map((profile) =>
    profile.id === profileId ? { ...profile, ...patch } : profile
  );
}

export function deleteProfileById(
  profiles: AppProfile[],
  profileId: string
): AppProfile[] {
  const target = profiles.find((p) => p.id === profileId);
  if (!target || target.isDefault || profiles.length <= 1) {
    return profiles;
  }
  return profiles.filter((p) => p.id !== profileId);
}
