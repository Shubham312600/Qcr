import { useMemo, useState } from 'react';
import {
  Check,
  ClipboardCopy,
  Download,
  Pin,
  Search,
  Trash2,
} from 'lucide-react';
import type { AppProfile, ClipItem } from '../types/ocr';
import { filterClips } from '../utils/ocrFormatting';

interface ClipboardHistoryViewProps {
  clips: ClipItem[];
  profiles: AppProfile[];
  onCopyText: (text: string) => Promise<boolean>;
  onTogglePin: (clipId: string) => void;
  onDeleteClip: (clipId: string) => void;
  onClearUnpinned: () => void;
  onGoToCapture: () => void;
}

export function ClipboardHistoryView({
  clips,
  profiles,
  onCopyText,
  onTogglePin,
  onDeleteClip,
  onClearUnpinned,
  onGoToCapture,
}: ClipboardHistoryViewProps) {
  const [query, setQuery] = useState('');
  const [profileFilter, setProfileFilter] = useState<string>('all');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const visibleClips = useMemo(
    () =>
      filterClips(clips, {
        query,
        profileId: profileFilter,
        pinnedOnly,
      }),
    [clips, query, profileFilter, pinnedOnly]
  );

  const handleCopy = async (clip: ClipItem) => {
    const ok = await onCopyText(clip.text);
    if (ok) {
      setCopiedId(clip.id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === clip.id ? null : current));
      }, 1800);
    }
  };

  const handleExportTxt = () => {
    if (visibleClips.length === 0) return;
    const content = visibleClips
      .map(
        (c) =>
          `[${new Date(c.createdAt).toLocaleString()}] ${c.profileName} — ${c.sourceLabel}\n${c.text}`
      )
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

  const hasActiveFilters = query.trim().length > 0 || profileFilter !== 'all' || pinnedOnly;

  return (
    <section aria-label="Clipboard History" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            Clipboard History
          </h1>
          <p className="mt-1 text-sm text-slate-600 tabular-nums">
            {clips.length} saved {clips.length === 1 ? 'clip' : 'clips'} stored locally in this browser
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            aria-label="Search clipboard history"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search extracted text or source..."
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

      {/* Empty States or List */}
      {clips.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3">
          <h2 className="text-base font-semibold text-slate-900">
            No clipboard captures yet
          </h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            Extract text from a shared screen, video frame, or uploaded screenshot and every capture will be indexed here automatically.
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
          {visibleClips.map((clip) => (
            <article
              key={clip.id}
              data-testid="history-clip-item"
              className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 hover:bg-slate-50/60 transition-colors"
            >
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                  <span className="font-semibold text-slate-800">{clip.profileName}</span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate max-w-[260px]">{clip.sourceLabel}</span>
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

                <pre className="font-mono text-xs sm:text-[13px] leading-relaxed text-slate-900 whitespace-pre-wrap break-words bg-slate-50 border border-slate-200/80 rounded-lg p-3">
                  {clip.text}
                </pre>
              </div>

              <div className="flex sm:flex-col items-center sm:items-stretch gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopy(clip)}
                  aria-label={`Copy text from ${clip.sourceLabel}`}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    copiedId === clip.id
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-900 text-white hover:bg-slate-800'
                  }`}
                >
                  {copiedId === clip.id ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Copied
                    </>
                  ) : (
                    <>
                      <ClipboardCopy className="h-3.5 w-3.5" />
                      Copy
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
                  <Pin className={`h-3.5 w-3.5 ${clip.pinned ? 'text-blue-600' : 'text-slate-400'}`} />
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
          ))}
        </div>
      )}
    </section>
  );
}
