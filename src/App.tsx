import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ImageUp, Menu, Monitor, Square } from 'lucide-react';
import type {
  AppProfile,
  CaptureSourceKind,
  ClipItem,
  OcrLanguage,
  OcrProgressState,
  SelectionRect,
  TextCleanupMode,
  WorkspaceTab,
} from './types/ocr';
import {
  createCustomProfile,
  DEFAULT_APP_PROFILES,
  deleteProfileById,
  updateProfileById,
} from './utils/profiles';
import {
  createClipItem,
  formatExtractedText,
  prependClipWithDedupe,
} from './utils/ocrFormatting';
import { copyTextToClipboard } from './utils/clipboard';
import { prepareCanvasForOcr, runOcrOnCanvas } from './utils/ocrEngine';
import type { SampleFramePreset } from './utils/sampleFrames';
import { Sidebar } from './components/Sidebar';
import { CaptureStage } from './components/CaptureStage';
import { ClipboardHistoryView } from './components/ClipboardHistoryView';
import { AppProfilesView } from './components/AppProfilesView';

const STORAGE_CLIPS_KEY = 'cliplens.clips.v1';
const STORAGE_PROFILES_KEY = 'cliplens.profiles.v1';
const STORAGE_ACTIVE_PROFILE_KEY = 'cliplens.activeProfile.v1';

function loadStoredJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const TAB_TITLES: Record<WorkspaceTab, string> = {
  capture: 'Capture Stage',
  history: 'Clipboard History',
  profiles: 'App Profiles',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('capture');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [profiles, setProfiles] = useState<AppProfile[]>(() => {
    const stored = loadStoredJson<AppProfile[]>(STORAGE_PROFILES_KEY, []);
    return stored.length > 0 ? stored : DEFAULT_APP_PROFILES;
  });

  const [activeProfileId, setActiveProfileId] = useState<string>(() => {
    const saved = window.localStorage.getItem(STORAGE_ACTIVE_PROFILE_KEY);
    return saved || DEFAULT_APP_PROFILES[0].id;
  });

  const [clips, setClips] = useState<ClipItem[]>(() =>
    loadStoredJson<ClipItem[]>(STORAGE_CLIPS_KEY, [])
  );

  const [sourceKind, setSourceKind] = useState<CaptureSourceKind>('idle');
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);
  const [isFrozen, setIsFrozen] = useState(false);
  const [isPausedByVisibility, setIsPausedByVisibility] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const [extractedText, setExtractedText] = useState('');
  const [rawExtractedText, setRawExtractedText] = useState('');
  const [lastConfidence, setLastConfidence] = useState<number | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<OcrProgressState>({
    status: 'idle',
    progress: 0,
    message: '',
  });

  const headerFileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) ?? profiles[0],
    [profiles, activeProfileId]
  );

  // Persist profiles, active profile, and clips
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_PROFILES_KEY, JSON.stringify(profiles));
    } catch {
      // Ignore storage quota errors
    }
  }, [profiles]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_ACTIVE_PROFILE_KEY, activeProfile.id);
    } catch {
      // Ignore storage quota errors
    }
  }, [activeProfile.id]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_CLIPS_KEY, JSON.stringify(clips));
    } catch {
      // Ignore storage quota errors
    }
  }, [clips]);

  const revokePreviousObjectUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  const stopSession = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    revokePreviousObjectUrl();
    setMediaStream(null);
    setImageUrl(null);
    setIsFrozen(false);
    setIsPausedByVisibility(false);
    setSourceKind('idle');
    setSourceLabel('');
    setSessionError(null);
  }, [revokePreviousObjectUrl]);

  // Clean up media stream on unmount
  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
    };
  }, []);

  // Automatically pause live screen capture when browser tab loses visibility if profile requests it
  useEffect(() => {
    const handleVisibility = () => {
      if (sourceKind !== 'screen') return;
      if (document.hidden && activeProfile.pauseWhenTabHidden) {
        setIsPausedByVisibility(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [sourceKind, activeProfile.pauseWhenTabHidden]);

  const handleLoadImageFile = useCallback(
    (file: File) => {
      stopSession();
      const nextUrl = URL.createObjectURL(file);
      objectUrlRef.current = nextUrl;
      setImageUrl(nextUrl);
      setSourceKind('image');
      setSourceLabel(file.name || 'Pasted Screenshot');
      setActiveTab('capture');
    },
    [stopSession]
  );

  // Global Ctrl+V / Cmd+V screenshot paste handler
  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            handleLoadImageFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [handleLoadImageFile]);

  const handleStartScreenSession = useCallback(async () => {
    setSessionError(null);

    if (!navigator.mediaDevices?.getDisplayMedia) {
      setSessionError(
        'Screen sharing is not available in this browser context. You can still upload or paste screenshots (Ctrl+V), or test with the built-in sample frames.'
      );
      setActiveTab('capture');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });

      stopSession();
      streamRef.current = stream;

      const [videoTrack] = stream.getVideoTracks();
      const trackLabel = videoTrack?.label || 'Shared Window';

      // Automatically turn off OCR session when the user closes the shared tab/window or clicks Stop Sharing
      if (videoTrack) {
        videoTrack.addEventListener('ended', () => {
          stopSession();
        });
      }

      setMediaStream(stream);
      setSourceKind('screen');
      setSourceLabel(trackLabel);
      setIsFrozen(false);
      setIsPausedByVisibility(false);
      setActiveTab('capture');
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Screen share was cancelled. Choose a window or tab whenever you want to start a live OCR session.'
          : 'Could not start screen sharing in this browser window. Try uploading or pasting a screenshot instead.';
      setSessionError(message);
      setActiveTab('capture');
    }
  }, [stopSession]);

  const handleLoadSampleFrame = useCallback(
    (sample: SampleFramePreset) => {
      stopSession();
      const dataUrl = sample.renderDataUrl();
      setImageUrl(dataUrl);
      setSourceKind('sample');
      setSourceLabel(sample.label);
      const matchingProfile = profiles.find((p) => p.id === sample.profileId);
      if (matchingProfile) {
        setActiveProfileId(matchingProfile.id);
      }
      setActiveTab('capture');
    },
    [profiles, stopSession]
  );

  const handleCopyText = useCallback(async (text: string): Promise<boolean> => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedNotice(true);
      window.setTimeout(() => setCopiedNotice(false), 2000);
    }
    return ok;
  }, []);

  const handleRunOcr = useCallback(
    async (
      source: HTMLImageElement | HTMLVideoElement,
      cropRect: SelectionRect,
      regionLabel: string
    ) => {
      setIsPausedByVisibility(false);
      setOcrProgress({
        status: 'loading',
        progress: 12,
        message: 'Preparing region...',
      });

      try {
        const preparedCanvas = prepareCanvasForOcr(source, cropRect);
        const result = await runOcrOnCanvas(
          preparedCanvas,
          activeProfile.language,
          (progress, message) => {
            setOcrProgress({
              status: 'recognizing',
              progress,
              message,
            });
          }
        );

        const cleaned = formatExtractedText(result.text, activeProfile.cleanupMode);
        setRawExtractedText(result.text);
        setExtractedText(cleaned);
        setLastConfidence(Math.round(result.confidence));
        setOcrProgress({
          status: 'done',
          progress: 100,
          message: 'Text extracted',
        });

        if (cleaned.trim()) {
          const clip = createClipItem({
            id: `clip-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            rawText: result.text,
            cleanupMode: activeProfile.cleanupMode,
            sourceLabel: regionLabel,
            profileId: activeProfile.id,
            profileName: activeProfile.name,
            confidence: result.confidence,
          });
          setClips((prev) => prependClipWithDedupe(prev, clip));

          if (activeProfile.autoCopyToClipboard) {
            await handleCopyText(cleaned);
          }
        }
      } catch (err) {
        setOcrProgress({
          status: 'error',
          progress: 0,
          message:
            err instanceof Error
              ? `OCR could not process this region: ${err.message}`
              : 'OCR could not process this region. Try selecting a clearer area of text.',
        });
      }
    },
    [activeProfile, handleCopyText]
  );

  const handleUpdateProfile = (
    profileId: string,
    patch: Partial<Omit<AppProfile, 'id' | 'isDefault'>>
  ) => {
    setProfiles((prev) => updateProfileById(prev, profileId, patch));
  };

  const handleCreateProfile = (input: {
    name: string;
    targetHint: string;
    cleanupMode: TextCleanupMode;
    language: OcrLanguage;
    autoCopyToClipboard: boolean;
    pauseWhenTabHidden: boolean;
  }): boolean => {
    const created = createCustomProfile(input);
    if (!created) return false;
    setProfiles((prev) => [...prev, created]);
    setActiveProfileId(created.id);
    return true;
  };

  const handleDeleteProfile = (profileId: string) => {
    setProfiles((prev) => {
      const next = deleteProfileById(prev, profileId);
      if (activeProfileId === profileId && next.length > 0) {
        setActiveProfileId(next[0].id);
      }
      return next;
    });
  };

  const handleTogglePin = (clipId: string) => {
    setClips((prev) =>
      prev.map((clip) =>
        clip.id === clipId ? { ...clip, pinned: !clip.pinned } : clip
      )
    );
  };

  const handleDeleteClip = (clipId: string) => {
    setClips((prev) => prev.filter((clip) => clip.id !== clipId));
  };

  const handleClearUnpinned = () => {
    setClips((prev) => prev.filter((clip) => clip.pinned));
  };

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        clipCount={clips.length}
        profileCount={profiles.length}
        sourceKind={sourceKind}
        sourceLabel={sourceLabel}
        onStopSession={stopSession}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb on Left, Primary Actions on Right */}
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors shrink-0"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-display font-semibold text-slate-500 whitespace-nowrap shrink-0 hidden sm:inline">
                ClipLens
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-display font-semibold text-slate-900 truncate">
                {TAB_TITLES[activeTab]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <input
              ref={headerFileInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleLoadImageFile(file);
                e.target.value = '';
              }}
              className="hidden"
              aria-label="Upload screenshot image"
            />
            <button
              type="button"
              onClick={() => headerFileInputRef.current?.click()}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <ImageUp className="h-3.5 w-3.5" />
              Upload Image
            </button>

            {sourceKind === 'screen' ? (
              <button
                type="button"
                onClick={stopSession}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Square className="h-3.5 w-3.5" />
                Stop Session
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleStartScreenSession()}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === 'capture' && sourceKind === 'idle'
                    ? 'bg-slate-900 hover:bg-slate-800'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
                Start Screen Session
              </button>
            )}
          </div>
        </header>

        {/* Main Content Viewport */}
        <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 py-6">
          {activeTab === 'capture' && (
            <CaptureStage
              profiles={profiles}
              activeProfile={activeProfile}
              onSelectProfile={setActiveProfileId}
              onToggleAutoCopy={(enabled) =>
                handleUpdateProfile(activeProfile.id, {
                  autoCopyToClipboard: enabled,
                })
              }
              sourceKind={sourceKind}
              sourceLabel={sourceLabel}
              imageUrl={imageUrl}
              mediaStream={mediaStream}
              isFrozen={isFrozen}
              isPausedByVisibility={isPausedByVisibility}
              onStartScreenSession={() => void handleStartScreenSession()}
              onStopSession={stopSession}
              onFreezeFrame={(dataUrl) => {
                setImageUrl(dataUrl);
                setIsFrozen(true);
              }}
              onResumeLiveFeed={() => {
                setImageUrl(null);
                setIsFrozen(false);
              }}
              onLoadImageFile={handleLoadImageFile}
              onLoadSampleFrame={handleLoadSampleFrame}
              ocrProgress={ocrProgress}
              onRunOcr={handleRunOcr}
              extractedText={extractedText}
              rawExtractedText={rawExtractedText}
              lastConfidence={lastConfidence}
              onChangeExtractedText={setExtractedText}
              onCopyText={handleCopyText}
              copiedNotice={copiedNotice}
              recentClips={clips}
              onOpenHistory={() => setActiveTab('history')}
              sessionError={sessionError}
            />
          )}

          {activeTab === 'history' && (
            <ClipboardHistoryView
              clips={clips}
              profiles={profiles}
              onCopyText={handleCopyText}
              onTogglePin={handleTogglePin}
              onDeleteClip={handleDeleteClip}
              onClearUnpinned={handleClearUnpinned}
              onGoToCapture={() => setActiveTab('capture')}
            />
          )}

          {activeTab === 'profiles' && (
            <AppProfilesView
              profiles={profiles}
              activeProfileId={activeProfile.id}
              onActivateProfile={(profileId) => {
                setActiveProfileId(profileId);
                setActiveTab('capture');
              }}
              onUpdateProfile={handleUpdateProfile}
              onCreateProfile={handleCreateProfile}
              onDeleteProfile={handleDeleteProfile}
            />
          )}
        </main>
      </div>
    </div>
  );
}
