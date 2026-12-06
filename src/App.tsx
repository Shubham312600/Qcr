import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ImageUp, Menu, Monitor, Square } from 'lucide-react';
import type {
  AppProfile,
  CaptureSourceKind,
  ClipCorrectionState,
  ClipItem,
  DetectedTextRegion,
  InstalledAndroidApp,
  NativeCapturedClip,
  NativeOverlayStatus,
  OcrLanguage,
  OcrProgressState,
  SelectionRect,
  SessionAutomationSettings,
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
import {
  DEFAULT_SESSION_SETTINGS,
  normalizeSessionSettings,
  shouldAutoStopSessionAfterCopy,
} from './utils/sessionSettings';
import { copyTextToClipboard } from './utils/clipboard';
import { analyzeAndCorrectClipboardText } from './utils/correctionClient';
import { prepareCanvasForOcr, runOcrOnCanvas } from './utils/ocrEngine';
import {
  drainNativeAndroidClips,
  getInstalledAndroidApps,
  getNativeOverlayStatus,
  isAndroidNativeApp,
  openNativeAccessibilitySettings,
  requestNativeOverlayPermission,
  startNativeAndroidSession,
  stopNativeAndroidSession,
  subscribeNativeAndroidEvents,
  syncNativeSessionSettings,
} from './utils/nativeBridge';
import type { SampleFramePreset } from './utils/sampleFrames';
import { Sidebar } from './components/Sidebar';
import { CaptureStage } from './components/CaptureStage';
import { ClipboardHistoryView } from './components/ClipboardHistoryView';
import { AppProfilesView } from './components/AppProfilesView';

const STORAGE_CLIPS_KEY = 'cliplens.clips.v1';
const STORAGE_PROFILES_KEY = 'cliplens.profiles.v1';
const STORAGE_ACTIVE_PROFILE_KEY = 'cliplens.activeProfile.v1';
const STORAGE_SESSION_SETTINGS_KEY = 'cliplens.sessionSettings.v1';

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

  const [sessionSettings, setSessionSettings] = useState<SessionAutomationSettings>(
    () =>
      normalizeSessionSettings(
        loadStoredJson<unknown>(STORAGE_SESSION_SETTINGS_KEY, DEFAULT_SESSION_SETTINGS)
      )
  );

  const [sourceKind, setSourceKind] = useState<CaptureSourceKind>('idle');
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);
  const [isFrozen, setIsFrozen] = useState(false);
  const [isPausedByVisibility, setIsPausedByVisibility] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [detectedRegions, setDetectedRegions] = useState<DetectedTextRegion[]>([]);

  const [nativeStatus, setNativeStatus] = useState<NativeOverlayStatus>({
    supported: isAndroidNativeApp(),
    hasOverlayPermission: false,
    hasAccessibilityPermission: false,
    isSessionActive: false,
  });
  const [installedApps, setInstalledApps] = useState<InstalledAndroidApp[]>([]);

  const [extractedText, setExtractedText] = useState('');
  const [rawExtractedText, setRawExtractedText] = useState('');
  const [activeClipId, setActiveClipId] = useState<string | null>(null);
  const [activeCorrection, setActiveCorrection] =
    useState<ClipCorrectionState | null>(null);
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
  const clipsRef = useRef<ClipItem[]>(clips);
  clipsRef.current = clips;
  const activeClipIdRef = useRef<string | null>(activeClipId);
  activeClipIdRef.current = activeClipId;
  const clipCorrectionSeqRef = useRef<Map<string, number>>(new Map());
  const clipAbortRef = useRef<Map<string, AbortController>>(new Map());
  const lastProgrammaticCopyRef = useRef<{ text: string; at: number }>({
    text: '',
    at: 0,
  });

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) ?? profiles[0],
    [profiles, activeProfileId]
  );

  const activeProfileRef = useRef(activeProfile);
  activeProfileRef.current = activeProfile;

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

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_SESSION_SETTINGS_KEY,
        JSON.stringify(sessionSettings)
      );
    } catch {
      // Ignore storage quota errors
    }
    void syncNativeSessionSettings(sessionSettings);
  }, [sessionSettings]);

  const handleUpdateSessionSettings = useCallback(
    (patch: Partial<SessionAutomationSettings>) => {
      setSessionSettings((prev) => ({
        ...prev,
        ...patch,
      }));
    },
    []
  );

  const runSilentCorrectionForClip = useCallback(
    (
      clipId: string,
      text: string,
      contextHint: string,
      options?: { forceRefresh?: boolean; syncActivePanel?: boolean }
    ) => {
      if (!text.trim()) return;

      const prevController = clipAbortRef.current.get(clipId);
      if (prevController) {
        prevController.abort();
      }

      const controller = new AbortController();
      clipAbortRef.current.set(clipId, controller);

      const nextSeq = (clipCorrectionSeqRef.current.get(clipId) ?? 0) + 1;
      clipCorrectionSeqRef.current.set(clipId, nextSeq);

      const applyState = (correctionState: ClipCorrectionState) => {
        if (clipCorrectionSeqRef.current.get(clipId) !== nextSeq) {
          return;
        }
        setClips((prev) =>
          prev.map((item) =>
            item.id === clipId ? { ...item, correction: correctionState } : item
          )
        );
        if (
          options?.syncActivePanel ||
          activeClipIdRef.current === clipId
        ) {
          setActiveCorrection(correctionState);
        }
      };

      void analyzeAndCorrectClipboardText(text, {
        contextHint,
        forceRefresh: options?.forceRefresh,
        signal: controller.signal,
        onStatusChange: applyState,
      }).finally(() => {
        if (clipAbortRef.current.get(clipId) === controller) {
          clipAbortRef.current.delete(clipId);
        }
      });
    },
    []
  );

  const registerAndAnalyzeClip = useCallback(
    (
      clip: ClipItem,
      options?: { syncActivePanel?: boolean }
    ) => {
      const existingMatch = clipsRef.current.find(
        (item) => item.text === clip.text && item.profileId === clip.profileId
      );
      const targetId = existingMatch ? existingMatch.id : clip.id;

      setClips((prev) => prependClipWithDedupe(prev, clip));

      if (options?.syncActivePanel) {
        setActiveClipId(targetId);
      }

      // Avoid re-analysing identical unchanged clipboard text already verified
      if (
        existingMatch?.correction &&
        (existingMatch.correction.status === 'completed' ||
          existingMatch.correction.status === 'no_distortion')
      ) {
        if (options?.syncActivePanel) {
          setActiveCorrection(existingMatch.correction);
        }
        return;
      }

      runSilentCorrectionForClip(targetId, clip.text, clip.sourceLabel, {
        syncActivePanel: options?.syncActivePanel,
      });
    },
    [runSilentCorrectionForClip]
  );

  const handleCaptureClipboardText = useCallback(
    (rawText: string, captureSourceLabel: string) => {
      if (!rawText.trim()) return;
      const profile = activeProfileRef.current;
      const clip = createClipItem({
        id: `clip-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        rawText,
        cleanupMode: 'preserve-lines',
        sourceLabel: captureSourceLabel,
        profileId: profile.id,
        profileName: profile.name,
        confidence: 100,
      });
      if (!clip.text.trim()) return;
      setRawExtractedText(rawText);
      setExtractedText(clip.text);
      setLastConfidence(100);
      registerAndAnalyzeClip(clip, { syncActivePanel: true });
    },
    [registerAndAnalyzeClip]
  );

  const handleRetryCorrection = useCallback(
    (clipId: string) => {
      const target = clipsRef.current.find((item) => item.id === clipId);
      if (!target) return;
      runSilentCorrectionForClip(target.id, target.text, target.sourceLabel, {
        forceRefresh: true,
        syncActivePanel: activeClipIdRef.current === clipId,
      });
    },
    [runSilentCorrectionForClip]
  );

  const handleRetryActiveCorrection = useCallback(() => {
    if (activeClipIdRef.current) {
      handleRetryCorrection(activeClipIdRef.current);
      return;
    }
    if (extractedText.trim()) {
      handleCaptureClipboardText(extractedText, 'Manual Recheck');
    }
  }, [extractedText, handleCaptureClipboardText, handleRetryCorrection]);

  const ingestNativeClips = useCallback(
    (nativeClips: NativeCapturedClip[]) => {
      if (nativeClips.length === 0) return;
      const profile = activeProfileRef.current;

      for (let idx = 0; idx < nativeClips.length; idx += 1) {
        const item = nativeClips[idx];
        const isLatest = idx === nativeClips.length - 1;
        const clip = createClipItem({
          id: item.id || `native-${Date.now().toString(36)}-${idx}`,
          rawText: item.text,
          cleanupMode:
            item.sourceLabel === 'Android Clipboard'
              ? 'preserve-lines'
              : profile.cleanupMode,
          sourceLabel: item.sourceLabel || 'Android Floating Overlay',
          profileId: profile.id,
          profileName: profile.name,
          confidence: item.sourceLabel === 'Android Clipboard' ? 100 : 96,
          createdAt: item.createdAt || Date.now(),
        });
        if (!clip.text.trim()) continue;
        if (isLatest) {
          setRawExtractedText(item.text);
          setExtractedText(clip.text);
          setLastConfidence(clip.confidence);
        }
        registerAndAnalyzeClip(clip, { syncActivePanel: isLatest });
      }
    },
    [registerAndAnalyzeClip]
  );

  const syncNativeAndroidState = useCallback(async () => {
    if (!isAndroidNativeApp()) return;
    const status = await getNativeOverlayStatus();
    setNativeStatus(status);
    if (status.isSessionActive) {
      setSourceKind('native-android');
      setSourceLabel('Android Floating Edge Handle');
    } else {
      setSourceKind((current) =>
        current === 'native-android' ? 'idle' : current
      );
    }
    const pending = await drainNativeAndroidClips();
    ingestNativeClips(pending);
  }, [ingestNativeClips]);

  const refreshInstalledApps = useCallback(async () => {
    if (!isAndroidNativeApp()) return;
    const apps = await getInstalledAndroidApps();
    setInstalledApps(apps);
  }, []);

  const handleOpenAccessibilitySettings = useCallback(async () => {
    await openNativeAccessibilitySettings();
  }, []);

  // Subscribe to native Android events & sync when returning to app
  useEffect(() => {
    if (!isAndroidNativeApp()) return;
    let cleanup = () => {};

    void syncNativeAndroidState();
    void refreshInstalledApps();
    void subscribeNativeAndroidEvents({
      onSessionChange: (data) => {
        setNativeStatus((prev) => ({
          ...prev,
          supported: true,
          hasOverlayPermission: data.hasOverlayPermission,
          hasAccessibilityPermission:
            typeof data.hasAccessibilityPermission === 'boolean'
              ? data.hasAccessibilityPermission
              : prev.hasAccessibilityPermission,
          isSessionActive: data.isSessionActive,
        }));
        if (data.isSessionActive) {
          setSourceKind('native-android');
          setSourceLabel('Android Floating Edge Handle');
          setSessionError(null);
        } else {
          setSourceKind((current) =>
            current === 'native-android' ? 'idle' : current
          );
        }
      },
      onClipCaptured: (clip) => {
        ingestNativeClips([clip]);
      },
    }).then((unsub) => {
      cleanup = unsub;
    });

    const onResume = () => {
      if (!document.hidden) {
        void syncNativeAndroidState();
      }
    };
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('focus', onResume);

    return () => {
      cleanup();
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('focus', onResume);
    };
  }, [ingestNativeClips, refreshInstalledApps, syncNativeAndroidState]);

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
    if (isAndroidNativeApp()) {
      void stopNativeAndroidSession().then(() => {
        setNativeStatus((prev) => ({ ...prev, isSessionActive: false }));
      });
    }
    revokePreviousObjectUrl();
    setMediaStream(null);
    setImageUrl(null);
    setDetectedRegions([]);
    setIsFrozen(false);
    setIsPausedByVisibility(false);
    setSourceKind('idle');
    setSourceLabel('');
    setSessionError(null);
  }, [revokePreviousObjectUrl]);

  useEffect(() => {
    const abortControllers = clipAbortRef.current;
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
      abortControllers.forEach((controller) => controller.abort());
      abortControllers.clear();
    };
  }, []);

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
      setDetectedRegions([]);
      setSourceKind('image');
      setSourceLabel(file.name || 'Pasted Screenshot');
      setActiveTab('capture');
    },
    [stopSession]
  );

  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (items) {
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
      }

      // If user is typing inside an input/textarea/contentEditable, let native paste handle it
      const target = event.target as HTMLElement | null;
      const isEditableTarget =
        Boolean(target) &&
        (target!.tagName === 'INPUT' ||
          target!.tagName === 'TEXTAREA' ||
          target!.isContentEditable);
      if (isEditableTarget) return;

      const pastedText = event.clipboardData?.getData('text/plain');
      if (pastedText && pastedText.trim()) {
        event.preventDefault();
        handleCaptureClipboardText(pastedText, 'Clipboard Paste');
      }
    };

    const handleCopy = () => {
      const now = Date.now();
      const selection = window.getSelection()?.toString() ?? '';
      if (!selection.trim()) return;
      if (
        selection === lastProgrammaticCopyRef.current.text &&
        now - lastProgrammaticCopyRef.current.at < 2500
      ) {
        return;
      }
      handleCaptureClipboardText(selection, 'Copied Text');
    };

    window.addEventListener('paste', handlePaste);
    window.addEventListener('copy', handleCopy);
    return () => {
      window.removeEventListener('paste', handlePaste);
      window.removeEventListener('copy', handleCopy);
    };
  }, [handleCaptureClipboardText, handleLoadImageFile]);

  const handleRequestNativeOverlayPermission = useCallback(async () => {
    setSessionError(null);
    const granted = await requestNativeOverlayPermission();
    setNativeStatus((prev) => ({ ...prev, hasOverlayPermission: granted }));
  }, []);

  const handleStartScreenSession = useCallback(async () => {
    setSessionError(null);

    // Native Android 15 APK path: MediaProjection + Floating Edge Handle
    if (isAndroidNativeApp()) {
      const status = await getNativeOverlayStatus();
      setNativeStatus(status);
      if (!status.hasOverlayPermission) {
        await requestNativeOverlayPermission();
        setSessionError(
          'Enable "Allow display over other apps" for ClipLens, then tap Start Floating Screen Session again.'
        );
        setActiveTab('capture');
        return;
      }

      const res = await startNativeAndroidSession();
      if (res.started) {
        revokePreviousObjectUrl();
        setImageUrl(null);
        setDetectedRegions([]);
        setSourceKind('native-android');
        setSourceLabel('Android Floating Edge Handle');
        setNativeStatus((prev) => ({ ...prev, isSessionActive: true }));
      } else if (res.message) {
        setSessionError(res.message);
      }
      setActiveTab('capture');
      return;
    }

    // Desktop Web Browser path: Screen Capture API
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setSessionError(
        'Live screen sharing is not supported in this mobile browser. Install the ClipLens Android APK for the floating edge capture handle, or upload a screenshot below.'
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
  }, [revokePreviousObjectUrl, stopSession]);

  const handleLoadSampleFrame = useCallback(
    (sample: SampleFramePreset) => {
      stopSession();
      const dataUrl = sample.renderDataUrl();
      setImageUrl(dataUrl);
      setDetectedRegions([]);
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
    lastProgrammaticCopyRef.current = { text, at: Date.now() };
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedNotice(true);
      window.setTimeout(() => setCopiedNotice(false), 2000);
    }
    return ok;
  }, []);

  const handleSyncSystemClipboard = useCallback(async (): Promise<{
    captured: boolean;
    message?: string;
  }> => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) {
      return {
        captured: false,
        message: 'Direct clipboard read is restricted in this browser. Paste copied text into the box above instead.',
      };
    }

    try {
      const text = await navigator.clipboard.readText();
      if (!text || !text.trim()) {
        return {
          captured: false,
          message: 'System clipboard does not currently contain text.',
        };
      }
      handleCaptureClipboardText(text, 'System Clipboard');
      return { captured: true };
    } catch {
      return {
        captured: false,
        message: 'Clipboard read permission was not granted. Press Ctrl+V to paste directly into the monitor.',
      };
    }
  }, [handleCaptureClipboardText]);

  const handleScanFullFrame = useCallback(
    async (
      source: HTMLImageElement | HTMLVideoElement,
      label: string,
      autoCopyWholeText: boolean
    ) => {
      const width =
        source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
      const height =
        source instanceof HTMLVideoElement
          ? source.videoHeight
          : source.naturalHeight;
      if (width <= 0 || height <= 0) return;

      setIsPausedByVisibility(false);
      setOcrProgress({
        status: 'loading',
        progress: 12,
        message: 'Detecting selectable text blocks...',
      });

      try {
        const preparedCanvas = prepareCanvasForOcr(source, {
          x: 0,
          y: 0,
          width,
          height,
        });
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

        setDetectedRegions(result.regions);
        setOcrProgress({
          status: 'done',
          progress: 100,
          message: `${result.regions.length} blocks ready`,
        });

        if (autoCopyWholeText) {
          const cleaned = formatExtractedText(result.text, activeProfile.cleanupMode);
          setRawExtractedText(result.text);
          setExtractedText(cleaned);
          setLastConfidence(Math.round(result.confidence));

          if (cleaned.trim()) {
            const clip = createClipItem({
              id: `clip-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
              rawText: result.text,
              cleanupMode: activeProfile.cleanupMode,
              sourceLabel: label,
              profileId: activeProfile.id,
              profileName: activeProfile.name,
              confidence: result.confidence,
            });
            registerAndAnalyzeClip(clip, { syncActivePanel: true });

            if (activeProfile.autoCopyToClipboard) {
              await handleCopyText(cleaned);
              if (shouldAutoStopSessionAfterCopy(sessionSettings, sourceKind)) {
                stopSession();
              }
            }
          }
        }
      } catch (err) {
        setOcrProgress({
          status: 'error',
          progress: 0,
          message:
            err instanceof Error
              ? `OCR could not scan this frame: ${err.message}`
              : 'OCR could not scan this frame. Try another image.',
        });
      }
    },
    [
      activeProfile,
      handleCopyText,
      registerAndAnalyzeClip,
      sessionSettings,
      sourceKind,
      stopSession,
    ]
  );

  const handleRunCropOcr = useCallback(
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
          registerAndAnalyzeClip(clip, { syncActivePanel: true });

          if (activeProfile.autoCopyToClipboard) {
            await handleCopyText(cleaned);
            if (shouldAutoStopSessionAfterCopy(sessionSettings, sourceKind)) {
              stopSession();
            }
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
    [
      activeProfile,
      handleCopyText,
      registerAndAnalyzeClip,
      sessionSettings,
      sourceKind,
      stopSession,
    ]
  );

  const handleSelectDetectedRegion = useCallback(
    async (region: DetectedTextRegion) => {
      const cleaned = formatExtractedText(region.text, activeProfile.cleanupMode);
      setRawExtractedText(region.text);
      setExtractedText(cleaned);
      setLastConfidence(region.confidence);

      if (cleaned.trim()) {
        const clip = createClipItem({
          id: `clip-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          rawText: region.text,
          cleanupMode: activeProfile.cleanupMode,
          sourceLabel: `${sourceLabel || 'Screen'} (Tap Block)`,
          profileId: activeProfile.id,
          profileName: activeProfile.name,
          confidence: region.confidence,
        });
        registerAndAnalyzeClip(clip, { syncActivePanel: true });
        await handleCopyText(cleaned);
        if (shouldAutoStopSessionAfterCopy(sessionSettings, sourceKind)) {
          stopSession();
        }
      }
    },
    [
      activeProfile,
      handleCopyText,
      registerAndAnalyzeClip,
      sessionSettings,
      sourceKind,
      sourceLabel,
      stopSession,
    ]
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

  const isLiveSessionActive =
    sourceKind === 'screen' || sourceKind === 'native-android';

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
        {/* Safe-area-aware Sticky Header (prevents Android 15 status bar overlap) */}
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200 safe-pt">
          <div className="h-14 sm:h-16 px-4 sm:px-6 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors shrink-0"
              >
                <Menu className="h-5 w-5" />
              </button>

              <div className="flex items-center gap-2 text-sm min-w-0">
                <span className="font-display font-semibold text-slate-500 whitespace-nowrap shrink-0 hidden sm:inline">
                  ClipLens
                </span>
                <span
                  className="text-slate-300 hidden sm:inline"
                  aria-hidden="true"
                >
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

              {isLiveSessionActive ? (
                <button
                  type="button"
                  onClick={stopSession}
                  className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] py-2 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <Square className="h-3.5 w-3.5" />
                  Stop Session
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleStartScreenSession()}
                  className={`inline-flex items-center gap-1.5 px-3.5 min-h-[40px] py-2 rounded-lg text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 ${
                    activeTab === 'capture' && sourceKind === 'idle'
                      ? 'bg-slate-900 hover:bg-slate-800'
                      : 'bg-blue-600 hover:bg-blue-700'
                  }`}
                >
                  <Monitor className="h-3.5 w-3.5" />
                  {nativeStatus.supported ? 'Start Session' : 'Start Screen Session'}
                </button>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 py-5 sm:py-6 safe-pb">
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
              nativeStatus={nativeStatus}
              onRequestNativeOverlayPermission={() =>
                void handleRequestNativeOverlayPermission()
              }
              onStartScreenSession={() => void handleStartScreenSession()}
              onStopSession={stopSession}
              onFreezeFrame={(dataUrl) => {
                setImageUrl(dataUrl);
                setDetectedRegions([]);
                setIsFrozen(true);
              }}
              onResumeLiveFeed={() => {
                setImageUrl(null);
                setDetectedRegions([]);
                setIsFrozen(false);
              }}
              onLoadImageFile={handleLoadImageFile}
              onLoadSampleFrame={handleLoadSampleFrame}
              ocrProgress={ocrProgress}
              detectedRegions={detectedRegions}
              onScanFullFrame={handleScanFullFrame}
              onRunCropOcr={handleRunCropOcr}
              onSelectDetectedRegion={handleSelectDetectedRegion}
              extractedText={extractedText}
              rawExtractedText={rawExtractedText}
              activeCorrection={activeCorrection}
              onRetryActiveCorrection={handleRetryActiveCorrection}
              lastConfidence={lastConfidence}
              onChangeExtractedText={(next) => {
                setExtractedText(next);
                if (!next.trim()) {
                  setActiveCorrection(null);
                  setActiveClipId(null);
                }
              }}
              onCopyText={handleCopyText}
              copiedNotice={copiedNotice}
              recentClips={clips}
              onOpenHistory={() => setActiveTab('history')}
              sessionError={sessionError}
              sessionSettings={sessionSettings}
              onUpdateSessionSettings={handleUpdateSessionSettings}
              installedApps={installedApps}
              onRefreshInstalledApps={() => void refreshInstalledApps()}
              onOpenAccessibilitySettings={() => void handleOpenAccessibilitySettings()}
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
              onCaptureClipboardText={handleCaptureClipboardText}
              onSyncSystemClipboard={handleSyncSystemClipboard}
              onRetryCorrection={handleRetryCorrection}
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
              sessionSettings={sessionSettings}
              onUpdateSessionSettings={handleUpdateSessionSettings}
              isAndroidNative={nativeStatus.supported}
              hasAccessibilityPermission={nativeStatus.hasAccessibilityPermission}
              installedApps={installedApps}
              onRefreshInstalledApps={() => void refreshInstalledApps()}
              onOpenAccessibilitySettings={() => void handleOpenAccessibilitySettings()}
            />
          )}
        </main>
      </div>
    </div>
  );
}
