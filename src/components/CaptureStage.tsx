import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ArrowUpRight,
  Check,
  ClipboardCopy,
  Crop,
  ImageUp,
  Monitor,
  MousePointerClick,
  Pause,
  Play,
  ScanText,
  ShieldCheck,
  Smartphone,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  AppProfile,
  CaptureInteractionMode,
  CaptureSourceKind,
  ClipCorrectionState,
  ClipItem,
  DetectedTextRegion,
  InstalledAndroidApp,
  NativeOverlayStatus,
  OcrProgressState,
  SelectionRect,
  SessionAutomationSettings,
  TextCleanupMode,
} from '../types/ocr';
import {
  isSelectionValid,
  mapDisplayRectToSourcePixels,
  normalizeDragRect,
} from '../utils/selectionMath';
import { CLEANUP_MODE_LABELS, OCR_LANGUAGE_LABELS } from '../utils/profiles';
import { SAMPLE_FRAMES, type SampleFramePreset } from '../utils/sampleFrames';
import { formatExtractedText } from '../utils/ocrFormatting';
import { SessionAutomationCard } from './SessionAutomationCard';
import {
  CorrectionStatusBadge,
  HighlightedCorrectedText,
} from './CorrectionTextView';

interface CaptureStageProps {
  profiles: AppProfile[];
  activeProfile: AppProfile;
  onSelectProfile: (profileId: string) => void;
  onToggleAutoCopy: (enabled: boolean) => void;
  sourceKind: CaptureSourceKind;
  sourceLabel: string;
  imageUrl: string | null;
  mediaStream: MediaStream | null;
  isFrozen: boolean;
  isPausedByVisibility: boolean;
  nativeStatus: NativeOverlayStatus;
  onRequestNativeOverlayPermission: () => void;
  onStartScreenSession: () => void;
  onStopSession: () => void;
  onFreezeFrame: (dataUrl: string) => void;
  onResumeLiveFeed: () => void;
  onLoadImageFile: (file: File) => void;
  onLoadSampleFrame: (sample: SampleFramePreset) => void;
  ocrProgress: OcrProgressState;
  detectedRegions: DetectedTextRegion[];
  onScanFullFrame: (
    source: HTMLImageElement | HTMLVideoElement,
    label: string,
    autoCopyWholeText: boolean
  ) => Promise<void>;
  onRunCropOcr: (
    source: HTMLImageElement | HTMLVideoElement,
    cropRect: SelectionRect,
    regionLabel: string
  ) => Promise<void>;
  onSelectDetectedRegion: (region: DetectedTextRegion) => Promise<void>;
  extractedText: string;
  rawExtractedText: string;
  activeCorrection: ClipCorrectionState | null;
  onRetryActiveCorrection: () => void;
  lastConfidence: number | null;
  onChangeExtractedText: (nextText: string) => void;
  onCopyText: (text: string) => Promise<boolean>;
  copiedNotice: boolean;
  recentClips: ClipItem[];
  onOpenHistory: () => void;
  sessionError: string | null;
  sessionSettings: SessionAutomationSettings;
  onUpdateSessionSettings: (patch: Partial<SessionAutomationSettings>) => void;
  installedApps: InstalledAndroidApp[];
  onRefreshInstalledApps: () => void;
  onOpenAccessibilitySettings: () => void;
}

export function CaptureStage({
  profiles,
  activeProfile,
  onSelectProfile,
  onToggleAutoCopy,
  sourceKind,
  sourceLabel,
  imageUrl,
  mediaStream,
  isFrozen,
  isPausedByVisibility,
  nativeStatus,
  onRequestNativeOverlayPermission,
  onStartScreenSession,
  onStopSession,
  onFreezeFrame,
  onResumeLiveFeed,
  onLoadImageFile,
  onLoadSampleFrame,
  ocrProgress,
  detectedRegions,
  onScanFullFrame,
  onRunCropOcr,
  onSelectDetectedRegion,
  extractedText,
  rawExtractedText,
  activeCorrection,
  onRetryActiveCorrection,
  lastConfidence,
  onChangeExtractedText,
  onCopyText,
  copiedNotice,
  recentClips,
  onOpenHistory,
  sessionError,
  sessionSettings,
  onUpdateSessionSettings,
  installedApps,
  onRefreshInstalledApps,
  onOpenAccessibilitySettings,
}: CaptureStageProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const mediaSurfaceRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastAutoScannedUrlRef = useRef<string | null>(null);

  const [interactionMode, setInteractionMode] =
    useState<CaptureInteractionMode>('tap-block');
  const [selection, setSelection] = useState<SelectionRect | null>(null);
  const [dragOrigin, setDragOrigin] = useState<{ x: number; y: number } | null>(
    null
  );
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [copiedClipId, setCopiedClipId] = useState<string | null>(null);
  const [flashedRegionId, setFlashedRegionId] = useState<string | null>(null);
  const [overlayDismissed, setOverlayDismissed] = useState(false);
  const [lastTappedPreview, setLastTappedPreview] = useState<string | null>(null);
  const [activeCleanupMode, setActiveCleanupMode] = useState<TextCleanupMode>(
    activeProfile.cleanupMode
  );

  useEffect(() => {
    setActiveCleanupMode(activeProfile.cleanupMode);
  }, [activeProfile.cleanupMode, rawExtractedText]);

  const isBusy =
    ocrProgress.status === 'loading' || ocrProgress.status === 'recognizing';

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (sourceKind === 'screen' && mediaStream && !isFrozen) {
      videoEl.srcObject = mediaStream;
      void videoEl.play().catch(() => {});
    } else {
      videoEl.srcObject = null;
    }
  }, [sourceKind, mediaStream, isFrozen]);

  useEffect(() => {
    setSelection(null);
    setDragOrigin(null);
    setOverlayDismissed(false);
    setLastTappedPreview(null);
    setFlashedRegionId(null);
    if (!imageUrl) {
      lastAutoScannedUrlRef.current = null;
    }
  }, [imageUrl, sourceKind, isFrozen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelection(null);
        setDragOrigin(null);
        if (detectedRegions.length > 0 && !overlayDismissed) {
          setOverlayDismissed(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [detectedRegions.length, overlayDismissed]);

  const getActiveMediaElement = useCallback((): {
    element: HTMLImageElement | HTMLVideoElement;
    naturalWidth: number;
    naturalHeight: number;
  } | null => {
    if (sourceKind === 'screen' && !isFrozen && videoRef.current) {
      const v = videoRef.current;
      if (v.videoWidth > 0 && v.videoHeight > 0) {
        return {
          element: v,
          naturalWidth: v.videoWidth,
          naturalHeight: v.videoHeight,
        };
      }
      return null;
    }
    if (imgRef.current && imgRef.current.naturalWidth > 0) {
      return {
        element: imgRef.current,
        naturalWidth: imgRef.current.naturalWidth,
        naturalHeight: imgRef.current.naturalHeight,
      };
    }
    return null;
  }, [sourceKind, isFrozen]);

  const handleImageLoaded = useCallback(() => {
    if (
      interactionMode !== 'tap-block' ||
      !imageUrl ||
      lastAutoScannedUrlRef.current === imageUrl
    ) {
      return;
    }
    const imgEl = imgRef.current;
    if (!imgEl || imgEl.naturalWidth === 0) return;
    lastAutoScannedUrlRef.current = imageUrl;
    setOverlayDismissed(false);
    void onScanFullFrame(imgEl, `${sourceLabel} (Selectable Blocks)`, false);
  }, [imageUrl, interactionMode, onScanFullFrame, sourceLabel]);

  const handleScanBlocksClick = useCallback(async () => {
    if (isBusy) return;
    const media = getActiveMediaElement();
    if (!media) return;
    setOverlayDismissed(false);
    await onScanFullFrame(
      media.element,
      `${sourceLabel} (Selectable Blocks)`,
      interactionMode === 'drag-crop'
    );
  }, [getActiveMediaElement, interactionMode, isBusy, onScanFullFrame, sourceLabel]);

  const extractRect = useCallback(
    async (rect: SelectionRect | null) => {
      if (isBusy) return;
      const media = getActiveMediaElement();
      const surface = mediaSurfaceRef.current;
      if (!media || !surface) return;

      const displayBounds = surface.getBoundingClientRect();

      if (rect && isSelectionValid(rect)) {
        const cropPixels = mapDisplayRectToSourcePixels(
          rect,
          { width: displayBounds.width, height: displayBounds.height },
          { width: media.naturalWidth, height: media.naturalHeight }
        );
        await onRunCropOcr(
          media.element,
          cropPixels,
          `${sourceLabel} (Region ${cropPixels.width}×${cropPixels.height})`
        );
      } else {
        setOverlayDismissed(false);
        await onScanFullFrame(
          media.element,
          `${sourceLabel} (Full Frame)`,
          true
        );
      }
    },
    [getActiveMediaElement, isBusy, onRunCropOcr, onScanFullFrame, sourceLabel]
  );

  const handleRegionTap = async (region: DetectedTextRegion) => {
    if (isBusy) return;
    setFlashedRegionId(region.id);
    await onSelectDetectedRegion(region);
    setLastTappedPreview(region.text);
    // Brief cobalt confirmation flash before immediately dismissing highlight overlay
    window.setTimeout(() => {
      setFlashedRegionId(null);
      setOverlayDismissed(true);
    }, 180);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (isBusy || sourceKind === 'idle' || interactionMode !== 'drag-crop') {
      return;
    }
    const surface = mediaSurfaceRef.current;
    if (!surface) return;

    event.currentTarget.setPointerCapture(event.pointerId);
    const bounds = surface.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;

    setDragOrigin({ x, y });
    setSelection({ x: Math.round(x), y: Math.round(y), width: 0, height: 0 });
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragOrigin || interactionMode !== 'drag-crop') return;
    const surface = mediaSurfaceRef.current;
    if (!surface) return;

    const bounds = surface.getBoundingClientRect();
    const nextRect = normalizeDragRect(
      dragOrigin.x,
      dragOrigin.y,
      event.clientX - bounds.left,
      event.clientY - bounds.top,
      { width: bounds.width, height: bounds.height }
    );
    setSelection(nextRect);
  };

  const handlePointerUp = async (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragOrigin || interactionMode !== 'drag-crop') return;
    const surface = mediaSurfaceRef.current;
    setDragOrigin(null);
    if (!surface) return;

    const bounds = surface.getBoundingClientRect();
    const finalRect = normalizeDragRect(
      dragOrigin.x,
      dragOrigin.y,
      event.clientX - bounds.left,
      event.clientY - bounds.top,
      { width: bounds.width, height: bounds.height }
    );

    if (isSelectionValid(finalRect)) {
      setSelection(finalRect);
      await extractRect(finalRect);
    } else {
      setSelection(null);
    }
  };

  const handleFreezeClick = () => {
    const v = videoRef.current;
    if (!v || v.videoWidth === 0 || v.videoHeight === 0) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    onFreezeFrame(canvas.toDataURL('image/png'));
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onLoadImageFile(file);
    }
    event.target.value = '';
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDraggingFile(false);
    const file = event.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      onLoadImageFile(file);
    }
  };

  const handleReformat = (mode: TextCleanupMode) => {
    setActiveCleanupMode(mode);
    const base = rawExtractedText || extractedText;
    if (!base) return;
    onChangeExtractedText(formatExtractedText(base, mode));
  };

  const handleCopyRecent = async (clip: ClipItem) => {
    const textToCopy =
      clip.correction?.status === 'completed' && clip.correction.hasChanges
        ? clip.correction.correctedText
        : clip.text;
    const ok = await onCopyText(textToCopy);
    if (ok) {
      setCopiedClipId(clip.id);
      window.setTimeout(() => {
        setCopiedClipId((current) => (current === clip.id ? null : current));
      }, 1800);
    }
  };

  const hasVisualMedia =
    (sourceKind === 'screen' && (Boolean(mediaStream) || Boolean(imageUrl))) ||
    ((sourceKind === 'image' || sourceKind === 'sample') && Boolean(imageUrl));

  const showHighlightOverlay =
    hasVisualMedia &&
    interactionMode === 'tap-block' &&
    detectedRegions.length > 0 &&
    !overlayDismissed &&
    !isBusy;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_390px] gap-6 items-start">
      {/* Left Column: Primary Interactive Capture Stage */}
      <section
        aria-label="Capture Stage"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        {/* Stage Controls Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 bg-slate-50/70">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label
                htmlFor="active-profile-select"
                className="text-xs font-medium text-slate-600 whitespace-nowrap"
              >
                App Profile
              </label>
              <select
                id="active-profile-select"
                value={activeProfile.id}
                onChange={(e) => onSelectProfile(e.target.value)}
                className="h-10 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {profiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.name}
                  </option>
                ))}
              </select>
            </div>

            <div
              className="inline-flex items-center p-1 rounded-lg bg-slate-200/75"
              role="group"
              aria-label="Selection mode"
            >
              <button
                type="button"
                aria-pressed={interactionMode === 'tap-block'}
                onClick={() => {
                  setInteractionMode('tap-block');
                  setSelection(null);
                  setOverlayDismissed(false);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  interactionMode === 'tap-block'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <MousePointerClick className="h-3.5 w-3.5" />
                Tap Block
              </button>
              <button
                type="button"
                aria-pressed={interactionMode === 'drag-crop'}
                onClick={() => setInteractionMode('drag-crop')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  interactionMode === 'drag-crop'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Crop className="h-3.5 w-3.5" />
                Drag Crop
              </button>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={activeProfile.autoCopyToClipboard}
                onChange={(e) => onToggleAutoCopy(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              Auto-copy
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {sourceKind === 'screen' && !isFrozen && (
              <button
                type="button"
                onClick={handleFreezeClick}
                className="inline-flex items-center gap-1.5 px-3 min-h-[36px] py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                <Pause className="h-3.5 w-3.5" />
                Freeze Frame
              </button>
            )}

            {sourceKind === 'screen' && isFrozen && (
              <button
                type="button"
                onClick={onResumeLiveFeed}
                className="inline-flex items-center gap-1.5 px-3 min-h-[36px] py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5" />
                Resume Live Feed
              </button>
            )}

            {hasVisualMedia && (
              <>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    interactionMode === 'tap-block'
                      ? void handleScanBlocksClick()
                      : void extractRect(selection)
                  }
                  className="inline-flex items-center gap-1.5 px-3 min-h-[36px] py-1.5 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  <ScanText className="h-3.5 w-3.5" />
                  {interactionMode === 'tap-block'
                    ? detectedRegions.length > 0 && overlayDismissed
                      ? 'Show Highlights'
                      : 'Scan Text Blocks'
                    : isSelectionValid(selection)
                      ? 'Extract Selection'
                      : 'Extract Full Frame'}
                </button>

                {selection && interactionMode === 'drag-crop' && (
                  <button
                    type="button"
                    onClick={() => setSelection(null)}
                    className="inline-flex items-center gap-1 px-2.5 min-h-[36px] py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors whitespace-nowrap"
                  >
                    Clear Box
                  </button>
                )}

                <button
                  type="button"
                  onClick={onStopSession}
                  className="inline-flex items-center gap-1.5 px-2.5 min-h-[36px] py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap"
                >
                  <Square className="h-3 w-3" />
                  Stop
                </button>
              </>
            )}
          </div>
        </div>

        {/* Native Android Overlay Permission Prompt (only shown on Android APK when not yet granted) */}
        {nativeStatus.supported && !nativeStatus.hasOverlayPermission && (
          <div className="px-4 py-3 bg-blue-50 border-b border-blue-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-blue-950">
              <ShieldCheck className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
              <span>
                Allow <strong>Display over other apps</strong> once so ClipLens can place the floating capture handle over YouTube and other Android apps.
              </span>
            </div>
            <button
              type="button"
              onClick={onRequestNativeOverlayPermission}
              className="px-3 min-h-[36px] py-1.5 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
            >
              Enable Overlay
            </button>
          </div>
        )}

        {/* Session Error Banner */}
        {sessionError && (
          <div
            role="alert"
            className="px-4 py-3 bg-red-50 border-b border-red-200 text-xs text-red-800 flex items-center justify-between gap-4"
          >
            <span>{sessionError}</span>
          </div>
        )}

        {/* Visibility Pause Notice */}
        {isPausedByVisibility && sourceKind === 'screen' && (
          <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 text-xs text-amber-900">
            Capture paused automatically while ClipLens was in the background. Tap Scan Text Blocks or drag to continue.
          </div>
        )}

        {/* Interactive Canvas / Native Android Live State / Empty State Viewport */}
        <div
          data-testid="capture-viewport"
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingFile(true);
          }}
          onDragLeave={() => setIsDraggingFile(false)}
          onDrop={handleDrop}
          className={`relative min-h-[460px] flex flex-col items-center justify-center p-4 sm:p-6 transition-colors ${
            isDraggingFile ? 'bg-blue-50/70' : 'bg-slate-100/70'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
            aria-label="Upload image file for OCR"
          />

          {sourceKind === 'native-android' ? (
            <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-5">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700">
                <Smartphone className="h-6 w-6" />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-lg font-semibold text-slate-900">
                  Floating Edge Trigger Active
                </h1>
                <p className="text-sm text-slate-600 leading-relaxed">
                  {sessionSettings.autoStopAfterCopy
                    ? 'Switch to YouTube or any other app on your phone. Tap the floating edge handle to highlight text, then tap any line to copy it and automatically end the session.'
                    : 'Switch to YouTube or any other app on your phone. Tap the floating edge handle on the side of your screen to highlight every text block, then tap any block to copy the full line.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={onStopSession}
                  className="inline-flex items-center gap-2 px-5 min-h-[44px] py-2.5 rounded-xl bg-slate-900 text-sm font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  <Square className="h-4 w-4" />
                  Stop Floating Session
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 min-h-[44px] py-2.5 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                >
                  <ImageUp className="h-4 w-4" />
                  Upload Screenshot
                </button>
              </div>
            </div>
          ) : !hasVisualMedia ? (
            <div className="w-full max-w-2xl text-center space-y-6 py-4 sm:py-6">
              <div className="space-y-2">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-white border border-slate-200 text-blue-600">
                  <MousePointerClick className="h-6 w-6" />
                </div>
                <h1 className="text-xl font-semibold text-slate-900">
                  Tap any highlighted text block to copy instantly
                </h1>
                <p className="text-sm text-slate-600 max-w-lg mx-auto">
                  {nativeStatus.supported
                    ? 'Start a live screen session to dock a floating edge trigger over YouTube and other apps. Tap any detected line or block to copy it completely and return to your app.'
                    : 'Start a screen session, paste a screenshot, or load a sample frame. Every detected text line is highlighted so a single tap copies the full block immediately.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={onStartScreenSession}
                  className="inline-flex items-center gap-2 px-5 min-h-[44px] py-2.5 rounded-xl bg-blue-600 text-sm font-medium text-white hover:bg-blue-700 transition-colors whitespace-nowrap"
                >
                  <Monitor className="h-4 w-4" />
                  {nativeStatus.supported
                    ? 'Start Floating Screen Session'
                    : 'Start Screen Session'}
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 min-h-[44px] py-2.5 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                >
                  <ImageUp className="h-4 w-4" />
                  Upload Screenshot
                </button>
              </div>

              {!nativeStatus.supported && (
                <p className="text-xs text-slate-500">
                  Tip: Press{' '}
                  <kbd className="font-mono px-1.5 py-0.5 bg-white border border-slate-200 rounded text-slate-700">
                    Ctrl+V
                  </kbd>{' '}
                  anywhere to paste a screenshot directly.
                </p>
              )}

              <div className="pt-4 border-t border-slate-200">
                <p className="text-xs font-medium text-slate-600 mb-3">
                  Or try tap-to-copy highlights right now with a sample frame
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-left">
                  {SAMPLE_FRAMES.map((sample) => (
                    <button
                      key={sample.id}
                      type="button"
                      onClick={() => onLoadSampleFrame(sample)}
                      className="group p-3.5 rounded-xl bg-white border border-slate-200 hover:border-blue-400 hover:bg-blue-50/30 transition-colors min-h-[72px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900 group-hover:text-blue-700">
                          {sample.label}
                        </span>
                        <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 group-hover:text-blue-600 shrink-0" />
                      </div>
                      <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                        {sample.description}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="w-full space-y-3">
              {/* Status Bar Above Frame */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="font-medium text-slate-900 truncate">
                    {sourceLabel}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{OCR_LANGUAGE_LABELS[activeProfile.language]}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {interactionMode === 'tap-block'
                      ? showHighlightOverlay
                        ? `${detectedRegions.length} selectable blocks — tap any block to copy & dismiss`
                        : overlayDismissed && lastTappedPreview
                          ? 'Copied & dismissed highlights'
                          : 'Tap Scan Text Blocks to highlight selectable lines'
                      : 'Drag a box over any text region'}
                  </span>
                </div>

                {interactionMode === 'tap-block' &&
                  overlayDismissed &&
                  detectedRegions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setOverlayDismissed(false)}
                      className="text-xs font-medium text-blue-600 hover:text-blue-700 underline underline-offset-2 whitespace-nowrap"
                    >
                      Show Highlights Again
                    </button>
                  )}

                {interactionMode === 'drag-crop' &&
                  selection &&
                  isSelectionValid(selection) && (
                    <span className="font-mono tabular-nums text-blue-700 font-medium">
                      Selection: {selection.width} × {selection.height} px
                    </span>
                  )}
              </div>

              {/* Dismissal / Copied Toast Bar */}
              {overlayDismissed && lastTappedPreview && (
                <div
                  role="status"
                  data-testid="tap-copied-banner"
                  className="px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Check className="h-4 w-4 text-emerald-600 shrink-0" />
                    <span className="truncate">
                      Copied full block:{' '}
                      <strong className="font-mono">{lastTappedPreview}</strong>
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setOverlayDismissed(false)}
                    className="font-medium text-emerald-800 hover:text-emerald-950 underline underline-offset-2 whitespace-nowrap"
                  >
                    Highlight Again
                  </button>
                </div>
              )}

              {/* Media Surface + OS 15 Full-Line Highlight Overlay / Drag Box */}
              <div
                ref={mediaSurfaceRef}
                data-testid="media-selection-surface"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={(e) => void handlePointerUp(e)}
                className={`relative mx-auto w-full overflow-hidden rounded-lg border border-slate-300 bg-slate-950 select-none ${
                  interactionMode === 'drag-crop'
                    ? 'touch-none cursor-crosshair'
                    : 'cursor-default'
                }`}
              >
                {sourceKind === 'screen' && !isFrozen ? (
                  <video
                    ref={videoRef}
                    autoPlay
                    muted
                    playsInline
                    className="block w-full h-auto max-h-[560px] object-contain pointer-events-none"
                  />
                ) : (
                  imageUrl && (
                    <img
                      ref={imgRef}
                      src={imageUrl}
                      alt={`Loaded capture source: ${sourceLabel}`}
                      referrerPolicy="no-referrer"
                      draggable={false}
                      onLoad={handleImageLoaded}
                      className="block w-full h-auto max-h-[560px] object-contain pointer-events-none"
                    />
                  )
                )}

                {/* OS 15–Style Tap-to-Copy Full-Line/Block Highlight Layer */}
                {showHighlightOverlay && (
                  <div
                    data-testid="text-blocks-overlay"
                    className="absolute inset-0 bg-slate-950/20"
                  >
                    {detectedRegions.map((region) => {
                      const isFlashed = flashedRegionId === region.id;
                      return (
                        <button
                          key={region.id}
                          type="button"
                          data-testid="detected-text-region"
                          aria-label={`Copy text block: ${region.text}`}
                          title={`Tap to copy full block: ${region.text}`}
                          onClick={() => void handleRegionTap(region)}
                          style={{
                            left: `${region.x * 100}%`,
                            top: `${region.y * 100}%`,
                            width: `${region.width * 100}%`,
                            height: `${region.height * 100}%`,
                          }}
                          className={`absolute rounded-md border-[1.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                            isFlashed
                              ? 'bg-blue-600/55 border-blue-300'
                              : 'bg-white/25 border-white/85 hover:bg-blue-500/35 hover:border-blue-300 active:bg-blue-600/50'
                          }`}
                        />
                      );
                    })}
                  </div>
                )}

                {/* Drag Selection Box Overlay (Drag Crop mode) */}
                {interactionMode === 'drag-crop' &&
                  selection &&
                  (selection.width > 2 || selection.height > 2) && (
                    <div
                      data-testid="selection-overlay"
                      style={{
                        left: `${selection.x}px`,
                        top: `${selection.y}px`,
                        width: `${selection.width}px`,
                        height: `${selection.height}px`,
                      }}
                      className="absolute border-2 border-blue-500 bg-blue-500/15 pointer-events-none"
                    >
                      <span className="absolute -top-6 left-0 px-1.5 py-0.5 rounded bg-slate-900 text-white text-[11px] font-mono tabular-nums whitespace-nowrap">
                        {selection.width} × {selection.height}
                      </span>
                    </div>
                  )}

                {/* OCR Progress Overlay */}
                {isBusy && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="absolute inset-0 bg-slate-900/55 flex flex-col items-center justify-center p-6"
                  >
                    <div className="w-full max-w-xs bg-white rounded-xl p-4 border border-slate-200 space-y-2.5 text-center">
                      <p className="text-sm font-semibold text-slate-900">
                        {ocrProgress.message || 'Scanning selectable text...'}
                      </p>
                      <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-blue-600 transition-all duration-150"
                          style={{ width: `${Math.max(8, ocrProgress.progress)}%` }}
                        />
                      </div>
                      <p className="text-xs font-mono tabular-nums text-slate-500">
                        {ocrProgress.progress}%
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* Quick Sample Switcher Footer Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-500">
                <div className="flex flex-wrap items-center gap-2">
                  <span>Switch sample:</span>
                  {SAMPLE_FRAMES.map((sample) => (
                    <button
                      key={sample.id}
                      type="button"
                      onClick={() => onLoadSampleFrame(sample)}
                      className="text-slate-700 hover:text-blue-600 underline underline-offset-2 transition-colors whitespace-nowrap"
                    >
                      {sample.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="text-slate-700 hover:text-blue-600 underline underline-offset-2 transition-colors whitespace-nowrap"
                >
                  Load another image
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Right Column: Extracted Text & Quick Clipboard Panel */}
      <aside aria-label="Extracted text and clipboard" className="space-y-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Extracted Text
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                {extractedText.trim()
                  ? `${extractedText.trim().split(/\s+/).length} words · ${extractedText.length} chars${
                      lastConfidence !== null ? ` · ${lastConfidence}% confidence` : ''
                    }`
                  : 'Tap any highlighted block or extract a frame'}
              </p>
            </div>

            <button
              type="button"
              disabled={!extractedText.trim()}
              onClick={() =>
                void onCopyText(
                  activeCorrection?.status === 'completed' &&
                    activeCorrection.hasChanges
                    ? activeCorrection.correctedText
                    : extractedText
                )
              }
              className={`inline-flex items-center gap-1.5 px-3.5 min-h-[38px] py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 ${
                copiedNotice
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-900 text-white hover:bg-slate-800'
              }`}
            >
              {copiedNotice ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  Copied
                </>
              ) : (
                <>
                  <ClipboardCopy className="h-3.5 w-3.5" />
                  {activeCorrection?.status === 'completed' &&
                  activeCorrection.hasChanges
                    ? 'Copy Corrected'
                    : 'Copy Text'}
                </>
              )}
            </button>
          </div>

          {activeCorrection && extractedText.trim() && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CorrectionStatusBadge
                  status={activeCorrection.status}
                  confidence={activeCorrection.confidence}
                />
                {activeCorrection.status === 'unavailable' && (
                  <button
                    type="button"
                    onClick={onRetryActiveCorrection}
                    className="text-[11px] font-medium text-blue-600 hover:text-blue-700 underline underline-offset-2"
                  >
                    Retry check
                  </button>
                )}
              </div>

              {activeCorrection.status === 'completed' &&
                activeCorrection.hasChanges &&
                activeCorrection.correctedText !== extractedText && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                        AI-Corrected Text
                      </span>
                      <button
                        type="button"
                        onClick={() => void onCopyText(extractedText)}
                        className="text-[11px] font-medium text-slate-500 hover:text-slate-900 underline underline-offset-2"
                      >
                        Copy Original
                      </button>
                    </div>
                    <HighlightedCorrectedText
                      originalText={extractedText}
                      correctedText={activeCorrection.correctedText}
                    />
                  </div>
                )}
            </div>
          )}

          <textarea
            aria-label="Extracted OCR text output"
            data-testid="extracted-text-output"
            value={extractedText}
            onChange={(e) => onChangeExtractedText(e.target.value)}
            rows={7}
            placeholder="Tap any highlighted line/block on the canvas or switch to Drag Crop. Selected text appears here and copies to your clipboard automatically."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 resize-y"
          />

          <div className="space-y-2.5">
            <div
              className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100"
              role="group"
              aria-label="Text formatting mode"
            >
              {(['preserve-lines', 'single-line', 'trimmed'] as TextCleanupMode[]).map(
                (mode) => {
                  const isModeActive =
                    activeCleanupMode === mode && Boolean(extractedText.trim());
                  return (
                    <button
                      key={mode}
                      type="button"
                      disabled={!extractedText.trim()}
                      aria-pressed={isModeActive}
                      onClick={() => handleReformat(mode)}
                      className={`px-2 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-45 ${
                        isModeActive
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {CLEANUP_MODE_LABELS[mode]}
                    </button>
                  );
                }
              )}
            </div>

            {extractedText && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500">
                  {copiedNotice
                    ? 'Saved to system clipboard'
                    : 'Editable before copying'}
                </span>
                <button
                  type="button"
                  onClick={() => onChangeExtractedText('')}
                  aria-label="Clear extracted text"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear
                </button>
              </div>
            )}
          </div>

          {ocrProgress.status === 'error' && (
            <p
              role="alert"
              className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
            >
              {ocrProgress.message}
            </p>
          )}
        </div>

        {/* Session Automation Settings */}
        <SessionAutomationCard
          settings={sessionSettings}
          onChange={onUpdateSessionSettings}
          isAndroidNative={nativeStatus.supported}
          hasAccessibilityPermission={nativeStatus.hasAccessibilityPermission}
          installedApps={installedApps}
          onRefreshInstalledApps={onRefreshInstalledApps}
          onOpenAccessibilitySettings={onOpenAccessibilitySettings}
          compact
        />

        {/* Recent Clipboard Snippets */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              Recent Clipboard Saves
            </h3>
            <button
              type="button"
              onClick={onOpenHistory}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap"
            >
              View all
            </button>
          </div>

          {recentClips.length === 0 ? (
            <p className="text-xs text-slate-500 py-3">
              Your latest extracted snippets will appear here for quick re-copying while switching apps.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {recentClips.slice(0, 4).map((clip) => (
                <li
                  key={clip.id}
                  className="py-2.5 first:pt-1 last:pb-0 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="font-mono text-xs text-slate-800 line-clamp-2 break-words">
                      {clip.correction?.status === 'completed' &&
                      clip.correction.hasChanges
                        ? clip.correction.correctedText
                        : clip.text}
                    </p>
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      {clip.profileName} ·{' '}
                      {clip.correction?.status === 'completed' &&
                      clip.correction.hasChanges
                        ? 'AI corrected · '
                        : ''}
                      {new Date(clip.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyRecent(clip)}
                    aria-label={`Copy clip from ${clip.sourceLabel}`}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 min-h-[36px] py-1.5 rounded-md border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                  >
                    {copiedClipId === clip.id ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <ClipboardCopy className="h-3 w-3 text-slate-500" />
                        Copy
                      </>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
