import {
  ClipboardList,
  Layers,
  ScanText,
  Square,
  X,
} from 'lucide-react';
import type { CaptureSourceKind, WorkspaceTab } from '../types/ocr';

interface SidebarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  clipCount: number;
  profileCount: number;
  sourceKind: CaptureSourceKind;
  sourceLabel: string;
  onStopSession: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{
  id: WorkspaceTab;
  label: string;
  icon: typeof ScanText;
}> = [
  { id: 'capture', label: 'Capture Stage', icon: ScanText },
  { id: 'history', label: 'Clipboard History', icon: ClipboardList },
  { id: 'profiles', label: 'App Profiles', icon: Layers },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  clipCount,
  profileCount,
  sourceKind,
  sourceLabel,
  onStopSession,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const isSessionActive = sourceKind !== 'idle';

  const handleNavClick = (tab: WorkspaceTab) => {
    onSelectTab(tab);
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white border-r border-slate-200 safe-pt safe-pb">
      <div className="flex h-16 items-center justify-between px-6 border-b border-slate-200">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          ClipLens
        </span>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav aria-label="Workspace navigation" className="flex-1 px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          const count =
            item.id === 'history'
              ? clipCount
              : item.id === 'profiles'
                ? profileCount
                : null;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-3 px-3 min-h-[44px] py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-blue-600' : 'text-slate-400'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </span>
              {count !== null && (
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-200">
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className="font-medium text-slate-700">Capture Session</span>
            <span
              className={`font-medium ${
                isSessionActive ? 'text-emerald-700' : 'text-slate-500'
              }`}
            >
              {sourceKind === 'native-android'
                ? 'Floating Handle'
                : sourceKind === 'screen'
                  ? 'Live Screen'
                  : isSessionActive
                    ? 'Frame Loaded'
                    : 'Idle'}
            </span>
          </div>

          <p className="text-xs text-slate-500 truncate" title={sourceLabel || 'No source active'}>
            {isSessionActive
              ? sourceLabel
              : 'Start a session or load a frame to tap and copy text.'}
          </p>

          {isSessionActive && (
            <button
              type="button"
              onClick={onStopSession}
              className="w-full inline-flex items-center justify-center gap-2 px-3 min-h-[40px] py-2 rounded-lg text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors whitespace-nowrap"
            >
              <Square className="h-3.5 w-3.5" />
              Turn Off Capture
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-64 shrink-0 h-screen sticky top-0">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <button
            type="button"
            aria-label="Close menu backdrop"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-slate-900/40"
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
}
