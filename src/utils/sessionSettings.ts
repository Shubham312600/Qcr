import type {
  CaptureSourceKind,
  InstalledAndroidApp,
  SessionAutomationSettings,
  WatchedAppRule,
} from '../types/ocr';

export const POPULAR_ANDROID_APPS: InstalledAndroidApp[] = [
  { packageName: 'com.google.android.youtube', appName: 'YouTube' },
  { packageName: 'com.android.chrome', appName: 'Google Chrome' },
  { packageName: 'com.whatsapp', appName: 'WhatsApp' },
  { packageName: 'com.instagram.android', appName: 'Instagram' },
  { packageName: 'org.telegram.messenger', appName: 'Telegram' },
  { packageName: 'com.adobe.reader', appName: 'Adobe Acrobat' },
];

export const DEFAULT_SESSION_SETTINGS: SessionAutomationSettings = {
  autoStartOnLaunch: false,
  autoStopAfterCopy: true,
  appTriggerEnabled: false,
  watchedApps: [],
};

export function normalizeWatchedApps(raw: unknown): WatchedAppRule[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const normalized: WatchedAppRule[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const pkg = typeof rec.packageName === 'string' ? rec.packageName.trim() : '';
    const name = typeof rec.appName === 'string' ? rec.appName.trim() : '';
    if (!pkg || seen.has(pkg)) continue;
    seen.add(pkg);
    normalized.push({
      packageName: pkg,
      appName: name || pkg,
      enabled: typeof rec.enabled === 'boolean' ? rec.enabled : true,
    });
  }

  return normalized;
}

/**
 * Safely normalizes persisted session automation preferences with defaults.
 */
export function normalizeSessionSettings(raw: unknown): SessionAutomationSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SESSION_SETTINGS, watchedApps: [] };
  }
  const obj = raw as Record<string, unknown>;
  return {
    autoStartOnLaunch:
      typeof obj.autoStartOnLaunch === 'boolean'
        ? obj.autoStartOnLaunch
        : DEFAULT_SESSION_SETTINGS.autoStartOnLaunch,
    autoStopAfterCopy:
      typeof obj.autoStopAfterCopy === 'boolean'
        ? obj.autoStopAfterCopy
        : DEFAULT_SESSION_SETTINGS.autoStopAfterCopy,
    appTriggerEnabled:
      typeof obj.appTriggerEnabled === 'boolean'
        ? obj.appTriggerEnabled
        : DEFAULT_SESSION_SETTINGS.appTriggerEnabled,
    watchedApps: normalizeWatchedApps(obj.watchedApps),
  };
}

export function addWatchedApp(
  existing: WatchedAppRule[],
  app: InstalledAndroidApp
): WatchedAppRule[] {
  const pkg = app.packageName.trim();
  const name = app.appName.trim() || pkg;
  if (!pkg) return existing;

  const found = existing.find((item) => item.packageName === pkg);
  if (found) {
    return existing.map((item) =>
      item.packageName === pkg ? { ...item, appName: name, enabled: true } : item
    );
  }
  return [...existing, { packageName: pkg, appName: name, enabled: true }];
}

export function toggleWatchedApp(
  existing: WatchedAppRule[],
  packageName: string
): WatchedAppRule[] {
  return existing.map((item) =>
    item.packageName === packageName ? { ...item, enabled: !item.enabled } : item
  );
}

export function removeWatchedApp(
  existing: WatchedAppRule[],
  packageName: string
): WatchedAppRule[] {
  return existing.filter((item) => item.packageName !== packageName);
}

export function getEnabledWatchedPackages(
  settings: SessionAutomationSettings
): string[] {
  if (!settings.appTriggerEnabled) return [];
  return settings.watchedApps
    .filter((app) => app.enabled)
    .map((app) => app.packageName);
}

/**
 * Determines whether copying extracted text should immediately stop an active live session.
 */
export function shouldAutoStopSessionAfterCopy(
  settings: SessionAutomationSettings,
  sourceKind: CaptureSourceKind
): boolean {
  if (!settings.autoStopAfterCopy) return false;
  return sourceKind === 'screen' || sourceKind === 'native-android';
}
