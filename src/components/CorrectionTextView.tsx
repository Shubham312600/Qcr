import { useMemo } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { ClipCorrectionState, CorrectionStatus } from '../types/ocr';
import { computeCorrectionDiff } from '../utils/textDiff';

export const CORRECTION_STATUS_LABELS: Record<CorrectionStatus, string> = {
  checking: 'Checking text...',
  distortion_detected: 'Distortion detected.',
  completed: 'AI correction completed.',
  no_distortion: 'No distortion detected.',
  unavailable: 'Correction unavailable.',
};

interface StatusBadgeProps {
  status: CorrectionStatus;
  confidence?: ClipCorrectionState['confidence'];
}

export function CorrectionStatusBadge({ status, confidence }: StatusBadgeProps) {
  const label = CORRECTION_STATUS_LABELS[status];

  const toneClass =
    status === 'completed'
      ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
      : status === 'distortion_detected' || status === 'checking'
        ? 'text-blue-700 bg-blue-50 border-blue-200'
        : status === 'unavailable'
          ? 'text-amber-800 bg-amber-50 border-amber-200'
          : 'text-slate-600 bg-slate-100 border-slate-200';

  return (
    <span
      data-testid="correction-status-badge"
      data-status={status}
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap ${toneClass}`}
    >
      {(status === 'checking' || status === 'distortion_detected') && (
        <Loader2 className="h-3 w-3 animate-spin shrink-0" aria-hidden="true" />
      )}
      {status === 'completed' && (
        <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      {status === 'no_distortion' && (
        <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      {status === 'unavailable' && (
        <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      <span>{label}</span>
      {status === 'completed' && confidence === 'medium' && (
        <span className="text-emerald-700/80 font-normal">· Conservative</span>
      )}
    </span>
  );
}

interface HighlightedCorrectedTextProps {
  originalText: string;
  correctedText: string;
}

export function HighlightedCorrectedText({
  originalText,
  correctedText,
}: HighlightedCorrectedTextProps) {
  const segments = useMemo(
    () => computeCorrectionDiff(originalText, correctedText),
    [originalText, correctedText]
  );

  return (
    <pre
      data-testid="ai-corrected-text"
      className="font-mono text-xs sm:text-[13px] leading-relaxed text-slate-900 whitespace-pre-wrap break-words bg-emerald-50/45 border border-emerald-200 rounded-lg p-3"
    >
      {segments.map((seg, idx) =>
        seg.changed ? (
          <mark
            key={idx}
            data-testid="corrected-highlight"
            className="bg-emerald-200/80 text-emerald-950 rounded px-0.5 font-semibold"
          >
            {seg.text}
          </mark>
        ) : (
          <span key={idx}>{seg.text}</span>
        )
      )}
    </pre>
  );
}

interface CorrectionComparisonBlockProps {
  originalText: string;
  correction?: ClipCorrectionState;
  copiedTarget: 'corrected' | 'original' | null;
  onCopyOriginal: () => void;
  onRetryCorrection?: () => void;
  sourceLabel: string;
}

export function CorrectionComparisonBlock({
  originalText,
  correction,
  copiedTarget,
  onCopyOriginal,
  onRetryCorrection,
  sourceLabel,
}: CorrectionComparisonBlockProps) {
  const status: CorrectionStatus = correction?.status ?? 'no_distortion';
  const showCorrectedPanel =
    Boolean(correction) &&
    correction!.status === 'completed' &&
    correction!.hasChanges &&
    correction!.correctedText !== originalText;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <CorrectionStatusBadge
            status={status}
            confidence={correction?.confidence}
          />
          {status === 'unavailable' && correction?.errorDetail && (
            <span className="text-[11px] text-slate-500">
              {correction.errorDetail}
            </span>
          )}
        </div>

        {status === 'unavailable' && onRetryCorrection && (
          <button
            type="button"
            onClick={onRetryCorrection}
            aria-label={`Retry AI correction for ${sourceLabel}`}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap"
          >
            <RefreshCw className="h-3 w-3" />
            Retry
          </button>
        )}
      </div>

      {showCorrectedPanel ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Original Copied Text
              </span>
              <button
                type="button"
                onClick={onCopyOriginal}
                aria-label={`Copy original text from ${sourceLabel}`}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 transition-colors whitespace-nowrap"
              >
                {copiedTarget === 'original' ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600" />
                    Copied original
                  </>
                ) : (
                  <>
                    <ClipboardCopy className="h-3 w-3" />
                    Copy Original
                  </>
                )}
              </button>
            </div>
            <pre
              data-testid="original-copied-text"
              className="font-mono text-xs sm:text-[13px] leading-relaxed text-slate-700 whitespace-pre-wrap break-words bg-slate-50 border border-slate-200/80 rounded-lg p-3"
            >
              {originalText}
            </pre>
          </div>

          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                AI-Corrected Text
              </span>
              <span className="text-[11px] text-emerald-700/80 whitespace-nowrap">
                {correction!.confidence === 'medium'
                  ? 'Conservative fix'
                  : 'Highlighted fixes'}
              </span>
            </div>
            <HighlightedCorrectedText
              originalText={originalText}
              correctedText={correction!.correctedText}
            />
          </div>
        </div>
      ) : (
        <div className="space-y-1">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Original Copied Text
          </span>
          <pre
            data-testid="original-copied-text"
            className="font-mono text-xs sm:text-[13px] leading-relaxed text-slate-900 whitespace-pre-wrap break-words bg-slate-50 border border-slate-200/80 rounded-lg p-3"
          >
            {originalText}
          </pre>
        </div>
      )}
    </div>
  );
}
