export type WorkspaceTab = 'capture' | 'history' | 'profiles';

export type TextCleanupMode = 'preserve-lines' | 'single-line' | 'trimmed';

export type OcrLanguage = 'eng' | 'spa' | 'fra' | 'deu';

export type CaptureSourceKind = 'idle' | 'screen' | 'image' | 'sample';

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
