import { useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  ClipboardCheck,
  ClipboardCopy,
  ClipboardPaste,
  Download,
  Pin,
  Search,
  Trash2,
} from 'lucide-react';
import type { AppProfile, ClipItem } from '../types/ocr';
import { filterClips } from '../utils/ocrFormatting';
import { CorrectionComparisonBlock } from './CorrectionTextView';

interface ClipboardHistoryViewProps {
  clips: ClipItem[];
  profiles: AppProfile[];
  onCopyText: (text: string) => Promise<boolean>;
  onTogglePin: (clipId: string) => void;
  onDeleteClip: (clipId: string) => void;
  onClearUnpinned: () => void;
  onGoToCapture: () => void;
  onCaptureClipboardText: (text: string, sourceLabel: string) => void;
  onSyncSystemClipboard: () => Promise<{ captured: boolean; message?: string }>;
  onRetryCorrection: (clipId: string) => void;
}

export function ClipboardHistoryView({
  clips,
  profiles,
  onCopyText,
  onTogglePin,
  onDeleteClip,
  onClearUnpinned,
  onGoToCapture,
  onCaptureClipboardText,
  onSyncSystemClipboard,
  onRetryCorrection,
}: ClipboardHistoryViewProps) {
  const [query, setQuery] = useState('');
  const [profileFilter, setProfileFilter] = useState<string>('all');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [copiedState, setCopiedState] = useState<{
    clipId: string;
    target: 'corrected' | 'original';
  } | null>(null);
  const [clipboardInput, setClipboardInput] = useState('');
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const visibleClips = useMemo(
    () =>
      filterClips(clips, {
        query,
        profileId: profileFilter,
        pinnedOnly,
      }),
    [clips, query, profileFilter, pinnedOnly]
  );

  const handleCopyVersion = async (
    clip: ClipItem,
    target: 'corrected' | 'original'
  ) => {
    const textToCopy =
      target === 'corrected' &&
      clip.correction?.status === 'completed' &&
      clip.correction.hasChanges
        ? clip.correction.correctedText
        : clip.text;

    const ok = await onCopyText(textToCopy);
    if (ok) {
      setCopiedState({ clipId: clip.id, target });
      window.setTimeout(() => {
        setCopiedState((current) =>
          current?.clipId === clip.id && current.target === target ? null : current
        );
      }, 1800);
    }
  };

  const handleManualSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = clipboardInput.trim();
    if (!text) return;
    onCaptureClipboardText(clipboardInput, 'Clipboard Paste');
    setClipboardInput('');
    setSyncNotice(null);
  };

  const handleSyncClipboardClick = async () => {
    const result = await onSyncSystemClipboard();
    if (result.message) {
      setSyncNotice(result.message);
      window.setTimeout(() => setSyncNotice(null), 3500);
    }
  };

  const handleExportTxt = () => {
    if (visibleClips.length === 0) return;
    const content = visibleClips
      .map((c) => {
        const hasCorrected =
          c.correction?.status === 'completed' &&
          c.correction.hasChanges &&
          c.correction.correctedText !== c.text;
        const body = hasCorrected
          ? `Original:\n${c.text}\n\nAI-Corrected:\n${c.correction!.correctedText}`
          : c.text;
        return `[${new Date(c.createdAt).toLocaleString()}] ${c.profileName} — ${c.sourceLabel}\n${body}`;
      })
      .join('\n\n---\n\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `cliplens-history-${new Date().toISOString().slice(0, 10)}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const hasActiveFilters =
    query.trim().length > 0 || profileFilter !== 'all' || pinnedOnly;

  const correctedCount = useMemo(
    () =>
      clips.filter(
        (c) => c.correction?.status === 'completed' && c.correction.hasChanges
      ).length,
    [clips]
  );

  return (
    <section aria-label="Clipboard History" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            Clipboard History
          </h1>
          <p className="mt-1 text-sm text-slate-600 tabular-nums">
            {clips.length} saved {clips.length === 1 ? 'clip' : 'clips'}
            {correctedCount > 0 ? ` · ${correctedCount} AI-corrected` : ''} ·
            Automatic distortion detection active
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSyncClipboardClick()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 transition-colors whitespace-nowrap"
          >
            <ClipboardPaste className="h-3.5 w-3.5" />
            Sync System Clipboard
          </button>

          <button
            type="button"
            disabled={visibleClips.length === 0}
            onClick={handleExportTxt}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 transition-colors whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export .txt
          </button>

          <button
            type="button"
            disabled={!clips.some((c) => !c.pinned)}
            onClick={onClearUnpinned}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-red-50 hover:text-red-700 hover:border-red-200 disabled:opacity-45 transition-colors whitespace-nowrap"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear Unpinned
          </button>
        </div>
      </div>

      {/* Silent Auto-Correction Clipboard Intake Bar (same screen, non-conversational) */}
      <form
        onSubmit={handleManualSubmit}
        aria-label="Paste or capture copied clipboard text"
        className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="clipboard-intake-input"
            className="text-xs font-semibold text-slate-800 flex items-center gap-1.5"
          >
            <ClipboardCheck className="h-3.5 w-3.5 text-blue-600" />
            Smart Clipboard Distortion Monitor
          </label>
          <span className="text-[11px] text-slate-500">
            Copies and pastes are checked silently; clean text is never sent to AI
          </span>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <textarea
            id="clipboard-intake-input"
            data-testid="clipboard-intake-input"
            rows={2}
            value={clipboardInput}
            onChange={(e) => setClipboardInput(e.target.value)}
            onPaste={(e) => {
              const pasted = e.clipboardData?.getData('text/plain');
              if (pasted && pasted.trim() && !clipboardInput.trim()) {
                e.preventDefault();
                onCaptureClipboardText(pasted, 'Clipboard Paste');
                setClipboardInput('');
              }
            }}
            placeholder="Paste copied text or press Ctrl+V to detect and repair OCR distortion..."
            className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20 resize-y"
          />
          <button
            type="submit"
            disabled={!clipboardInput.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-45 transition-colors whitespace-nowrap sm:self-stretch"
          >
            Check &amp; Save Clip
          </button>
        </div>

        {syncNotice && (
          <p role="status" className="text-xs text-slate-600">
            {syncNotice}
          </p>
        )}
      </form>

      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            aria-label="Search clipboard history"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search original or AI-corrected text..."
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 bg-slate-50 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
          />
        </div>

        <select
          aria-label="Filter by app profile"
          value={profileFilter}
          onChange={(e) => setProfileFilter(e.target.value)}
          className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
        >
          <option value="all">All App Profiles</option>
          {profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => setPinnedOnly((prev) => !prev)}
          aria-pressed={pinnedOnly}
          className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
            pinnedOnly
              ? 'bg-slate-900 border-slate-900 text-white'
              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Pin className="h-3.5 w-3.5" />
          Pinned Only
        </button>
      </div>

      {clips.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3">
          <h2 className="text-base font-semibold text-slate-900">
            No clipboard captures yet
          </h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Copy text from any app, paste directly above, or extract text from the Capture Stage. Distorted characters and numbers are detected and repaired automatically here.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={onGoToCapture}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-sm font-medium text-white hover:bg-blue-700 transition-colors"
            >
              Open Capture Stage
            </button>
          </div>
        </div>
      ) : visibleClips.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <h2 className="text-base font-semibold text-slate-900">
            No clips match your current filters
          </h2>
          <p className="text-sm text-slate-600">
            Try clearing your search term or switching back to all app profiles.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setProfileFilter('all');
                setPinnedOnly(false);
              }}
              className="inline-flex items-center px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
          {visibleClips.map((clip) => {
            const hasCorrected =
              clip.correction?.status === 'completed' &&
              clip.correction.hasChanges &&
              clip.correction.correctedText !== clip.text;
            const copiedTarget =
              copiedState?.clipId === clip.id ? copiedState.target : null;

            return (
              <article
                key={clip.id}
                data-testid="history-clip-item"
                className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 hover:bg-slate-50/40 transition-colors"
              >
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                    <span className="font-semibold text-slate-800">
                      {clip.profileName}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate max-w-[260px]">
                      {clip.sourceLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{clip.confidence}% confidence</span>
                    <span aria-hidden="true">·</span>
                    <span>{clip.wordCount} words</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {new Date(clip.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                    {clip.pinned && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-blue-700">Pinned</span>
                      </>
                    )}
                  </div>

                  <CorrectionComparisonBlock
                    originalText={clip.text}
                    correction={clip.correction}
                    copiedTarget={copiedTarget}
                    onCopyOriginal={() => void handleCopyVersion(clip, 'original')}
                    onRetryCorrection={() => onRetryCorrection(clip.id)}
                    sourceLabel={clip.sourceLabel}
                  />
                </div>

                <div className="flex sm:flex-col items-center sm:items-stretch gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyVersion(
                        clip,
                        hasCorrected ? 'corrected' : 'original'
                      )
                    }
                    aria-label={
                      hasCorrected
                        ? `Copy corrected text from ${clip.sourceLabel}`
                        : `Copy text from ${clip.sourceLabel}`
                    }
                    className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      (hasCorrected && copiedTarget === 'corrected') ||
                      (!hasCorrected && copiedTarget === 'original')
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-900 text-white hover:bg-slate-800'
                    }`}
                  >
                    {(hasCorrected && copiedTarget === 'corrected') ||
                    (!hasCorrected && copiedTarget === 'original') ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Copied
                      </>
                    ) : (
                      <>
                        <ClipboardCopy className="h-3.5 w-3.5" />
                        {hasCorrected ? 'Copy Corrected' : 'Copy'}
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onTogglePin(clip.id)}
                    aria-label={
                      clip.pinned
                        ? `Unpin clip from ${clip.sourceLabel}`
                        : `Pin clip from ${clip.sourceLabel}`
                    }
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                  >
                    <Pin
                      className={`h-3.5 w-3.5 ${
                        clip.pinned ? 'text-blue-600' : 'text-slate-400'
                      }`}
                    />
                    {clip.pinned ? 'Unpin' : 'Pin'}
                  </button>

                  <button
                    type="button"
                    onClick={() => onDeleteClip(clip.id)}
                    aria-label={`Delete clip from ${clip.sourceLabel}`}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:bg-red-50 hover:text-red-700 hover:border-red-200 transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
