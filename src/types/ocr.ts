export type WorkspaceTab = 'capture' | 'history' | 'profiles';

export type TextCleanupMode = 'preserve-lines' | 'single-line' | 'trimmed';

export type OcrLanguage = 'eng' | 'spa' | 'fra' | 'deu';

export type CaptureSourceKind = 'idle' | 'screen' | 'image' | 'sample' | 'native-android';

export type CaptureInteractionMode = 'tap-block' | 'drag-crop';

export interface SelectionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Dimensions {
  width: number;
  height: number;
}

export interface DetectedTextRegion {
  id: string;
  text: string;
  confidence: number;
  /** Normalized 0..1 coordinates relative to source frame */
  x: number;
  y: number;
  width: number;
  height: number;
  level: 'line' | 'block';
}

export interface NativeCapturedClip {
  id: string;
  text: string;
  sourceLabel: string;
  createdAt: number;
}

export interface NativeOverlayStatus {
  supported: boolean;
  hasOverlayPermission: boolean;
  hasAccessibilityPermission: boolean;
  isSessionActive: boolean;
  autoStartOnLaunch?: boolean;
  autoStopAfterCopy?: boolean;
  appTriggerEnabled?: boolean;
}

export interface WatchedAppRule {
  packageName: string;
  appName: string;
  enabled: boolean;
}

export interface InstalledAndroidApp {
  packageName: string;
  appName: string;
}

export interface SessionAutomationSettings {
  autoStartOnLaunch: boolean;
  autoStopAfterCopy: boolean;
  appTriggerEnabled: boolean;
  watchedApps: WatchedAppRule[];
}

export interface AppProfile {
  id: string;
  name: string;
  targetHint: string;
  autoCopyToClipboard: boolean;
  autoStopOnWindowClose: boolean;
  pauseWhenTabHidden: boolean;
  cleanupMode: TextCleanupMode;
  language: OcrLanguage;
  isDefault?: boolean;
}

export interface ClipItem {
  id: string;
  text: string;
  rawText: string;
  sourceLabel: string;
  profileId: string;
  profileName: string;
  confidence: number;
  createdAt: number;
  pinned: boolean;
  charCount: number;
  wordCount: number;
}

export interface OcrProgressState {
  status: 'idle' | 'loading' | 'recognizing' | 'done' | 'error';
  progress: number;
  message: string;
}
