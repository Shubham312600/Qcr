import { useMemo, useState } from 'react';
import { Check, Plus, Search, ShieldCheck, Trash2, X } from 'lucide-react';
import type {
  InstalledAndroidApp,
  SessionAutomationSettings,
} from '../types/ocr';
import {
  addWatchedApp,
  POPULAR_ANDROID_APPS,
  removeWatchedApp,
  toggleWatchedApp,
} from '../utils/sessionSettings';

interface SessionAutomationCardProps {
  settings: SessionAutomationSettings;
  onChange: (patch: Partial<SessionAutomationSettings>) => void;
  isAndroidNative: boolean;
  hasAccessibilityPermission: boolean;
  installedApps: InstalledAndroidApp[];
  onRefreshInstalledApps: () => void;
  onOpenAccessibilitySettings: () => void;
  compact?: boolean;
}

export function SessionAutomationCard({
  settings,
  onChange,
  isAndroidNative,
  hasAccessibilityPermission,
  installedApps,
  onRefreshInstalledApps,
  onOpenAccessibilitySettings,
  compact = false,
}: SessionAutomationCardProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [customAppName, setCustomAppName] = useState('');

  const availableApps = useMemo(() => {
    const source =
      isAndroidNative && installedApps.length > 0
        ? installedApps
        : POPULAR_ANDROID_APPS;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return source;
    return source.filter(
      (app) =>
        app.appName.toLowerCase().includes(q) ||
        app.packageName.toLowerCase().includes(q)
    );
  }, [installedApps, isAndroidNative, searchQuery]);

  const addedPackages = useMemo(
    () => new Set(settings.watchedApps.map((item) => item.packageName)),
    [settings.watchedApps]
  );

  const handleOpenPicker = () => {
    const nextOpen = !pickerOpen;
    setPickerOpen(nextOpen);
    if (nextOpen && isAndroidNative && installedApps.length === 0) {
      onRefreshInstalledApps();
    }
  };

  const handleAddApp = (app: InstalledAndroidApp) => {
    const nextApps = addWatchedApp(settings.watchedApps, app);
    onChange({
      watchedApps: nextApps,
      appTriggerEnabled: true,
    });
  };

  const handleAddCustomFromSearch = () => {
    const raw = searchQuery.trim();
    if (!raw) return;
    const looksLikePackage = raw.includes('.');
    const packageName = looksLikePackage
      ? raw
      : `app.${raw.toLowerCase().replace(/[^a-z0-9]+/g, '')}`;
    const appName = customAppName.trim() || (looksLikePackage ? raw.split('.').pop() || raw : raw);
    handleAddApp({ packageName, appName });
    setSearchQuery('');
    setCustomAppName('');
  };

  const idPrefix = compact ? 'stage' : 'profiles';

  return (
    <div
      data-testid="session-automation-card"
      className={`bg-white border border-slate-200 rounded-xl ${
        compact ? 'p-4 space-y-3' : 'p-5 space-y-4'
      }`}
    >
      <div>
        <h3 className="text-sm font-semibold text-slate-900">
          Session Automation
        </h3>
        <p className="mt-0.5 text-xs text-slate-500">
          Control how ClipLens launches and ends live screen sessions.
        </p>
      </div>

      <div className="divide-y divide-slate-100">
        {/* 1. Auto-start on app open */}
        <div className="py-2.5 first:pt-0 flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-0.5">
            <label
              htmlFor={`${idPrefix}-auto-start`}
              className="block text-xs font-medium text-slate-900 cursor-pointer"
            >
              Auto-start session on app open
            </label>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              {isAndroidNative
                ? 'Starts live screen capture instantly when ClipLens opens so you skip the app interface. Tap Cancel or the notification to open settings.'
                : 'Starts live capture immediately on app open in the Android APK without opening the app interface.'}
            </p>
          </div>
          <button
            id={`${idPrefix}-auto-start`}
            type="button"
            role="switch"
            aria-checked={settings.autoStartOnLaunch}
            data-testid="toggle-auto-start"
            onClick={() =>
              onChange({ autoStartOnLaunch: !settings.autoStartOnLaunch })
            }
            className="shrink-0 inline-flex items-center justify-center min-h-[44px] min-w-[48px] -my-2 focus-visible:outline-none group"
          >
            <span
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors group-focus-visible:ring-2 group-focus-visible:ring-blue-600 group-focus-visible:ring-offset-2 ${
                settings.autoStartOnLaunch ? 'bg-blue-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                  settings.autoStartOnLaunch ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </span>
          </button>
        </div>

        {/* 2. Auto-stop after copying */}
        <div className="py-2.5 flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-0.5">
            <label
              htmlFor={`${idPrefix}-auto-stop`}
              className="block text-xs font-medium text-slate-900 cursor-pointer"
            >
              Auto-stop session after copying
            </label>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Automatically ends the active capture session and turns off the floating button right after any text is copied.
            </p>
          </div>
          <button
            id={`${idPrefix}-auto-stop`}
            type="button"
            role="switch"
            aria-checked={settings.autoStopAfterCopy}
            data-testid="toggle-auto-stop"
            onClick={() =>
              onChange({ autoStopAfterCopy: !settings.autoStopAfterCopy })
            }
            className="shrink-0 inline-flex items-center justify-center min-h-[44px] min-w-[48px] -my-2 focus-visible:outline-none group"
          >
            <span
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors group-focus-visible:ring-2 group-focus-visible:ring-blue-600 group-focus-visible:ring-offset-2 ${
                settings.autoStopAfterCopy ? 'bg-blue-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                  settings.autoStopAfterCopy ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </span>
          </button>
        </div>

        {/* 3. Auto-trigger for specific apps */}
        <div className="pt-2.5 space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 space-y-0.5">
              <label
                htmlFor={`${idPrefix}-app-trigger`}
                className="block text-xs font-medium text-slate-900 cursor-pointer"
              >
                Auto-trigger for specific apps
              </label>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Starts the capture session directly when you open any added app, and stops automatically when you leave or close it.
              </p>
            </div>
            <button
              id={`${idPrefix}-app-trigger`}
              type="button"
              role="switch"
              aria-checked={settings.appTriggerEnabled}
              data-testid="toggle-app-trigger"
              onClick={() =>
                onChange({ appTriggerEnabled: !settings.appTriggerEnabled })
              }
              className="shrink-0 inline-flex items-center justify-center min-h-[44px] min-w-[48px] -my-2 focus-visible:outline-none group"
            >
              <span
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors group-focus-visible:ring-2 group-focus-visible:ring-blue-600 group-focus-visible:ring-offset-2 ${
                  settings.appTriggerEnabled ? 'bg-blue-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                    settings.appTriggerEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </span>
            </button>
          </div>

          {/* Android Accessibility Setup Prompt */}
          {isAndroidNative &&
            settings.appTriggerEnabled &&
            !hasAccessibilityPermission && (
              <div className="rounded-lg bg-blue-50 border border-blue-200 p-3 space-y-2">
                <div className="flex items-start gap-2 text-[11px] text-blue-950 leading-relaxed">
                  <ShieldCheck className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
                  <span>
                    Enable <strong>ClipLens App Auto-Trigger</strong> in Android Accessibility settings so ClipLens can detect when added apps open or close. If greyed out for a sideloaded APK, open ClipLens App Info → ⋮ menu → <strong>Allow restricted settings</strong> once.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onOpenAccessibilitySettings}
                  className="inline-flex items-center justify-center px-3 min-h-[36px] py-1.5 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 transition-colors whitespace-nowrap"
                >
                  Enable App Watcher
                </button>
              </div>
            )}

          {/* Watched Apps Section */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700 tabular-nums">
                Target Apps ({settings.watchedApps.length})
              </span>
              <button
                type="button"
                data-testid="open-app-picker-btn"
                onClick={handleOpenPicker}
                className="inline-flex items-center gap-1 px-2.5 min-h-[34px] py-1 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                {pickerOpen ? (
                  <>
                    <X className="h-3.5 w-3.5" />
                    Close
                  </>
                ) : (
                  <>
                    <Plus className="h-3.5 w-3.5" />
                    Add App
                  </>
                )}
              </button>
            </div>

            {/* Inline App Picker */}
            {pickerOpen && (
              <div
                data-testid="app-picker-panel"
                className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2.5"
              >
                <div className="relative">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    data-testid="app-picker-search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      isAndroidNative
                        ? 'Search installed apps or package ID...'
                        : 'Search popular apps or enter package ID...'
                    }
                    className="w-full h-9 rounded-md border border-slate-200 bg-slate-50 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <div className="max-h-48 overflow-y-auto divide-y divide-slate-100">
                  {availableApps.map((app) => {
                    const isAdded = addedPackages.has(app.packageName);
                    return (
                      <div
                        key={app.packageName}
                        className="py-1.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-900 truncate">
                            {app.appName}
                          </p>
                          <p className="text-[10px] font-mono text-slate-500 truncate">
                            {app.packageName}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={isAdded}
                          data-testid={`add-app-${app.packageName}`}
                          onClick={() => handleAddApp(app)}
                          className={`shrink-0 inline-flex items-center gap-1 px-2.5 min-h-[32px] rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                            isAdded
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-900 text-white hover:bg-slate-800'
                          }`}
                        >
                          {isAdded ? (
                            <>
                              <Check className="h-3 w-3" />
                              Added
                            </>
                          ) : (
                            'Add'
                          )}
                        </button>
                      </div>
                    );
                  })}

                  {searchQuery.trim().length > 0 &&
                    !availableApps.some(
                      (a) =>
                        a.packageName.toLowerCase() ===
                        searchQuery.trim().toLowerCase()
                    ) && (
                      <div className="pt-2 space-y-2">
                        <input
                          type="text"
                          value={customAppName}
                          onChange={(e) => setCustomAppName(e.target.value)}
                          placeholder="Optional display name (e.g., Kindle)"
                          className="w-full h-8 rounded-md border border-slate-200 px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          data-testid="add-custom-app-btn"
                          onClick={handleAddCustomFromSearch}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3 min-h-[34px] rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 transition-colors"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add “{searchQuery.trim()}”
                        </button>
                      </div>
                    )}
                </div>
              </div>
            )}

            {/* Added Target Apps List */}
            {settings.watchedApps.length === 0 ? (
              <p className="text-[11px] text-slate-500 leading-relaxed">
                No target apps added yet. Add YouTube or any installed app to auto-start capture on open and stop on close.
              </p>
            ) : (
              <ul
                className={`divide-y divide-slate-200/70 ${
                  settings.appTriggerEnabled ? '' : 'opacity-60'
                }`}
              >
                {settings.watchedApps.map((app) => (
                  <li
                    key={app.packageName}
                    data-testid="watched-app-row"
                    className="py-2 first:pt-0.5 last:pb-0 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-slate-900 truncate">
                        {app.appName}
                      </p>
                      <p className="text-[10px] font-mono text-slate-500 truncate">
                        {app.packageName}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={app.enabled}
                        aria-label={`Toggle auto-trigger for ${app.appName}`}
                        data-testid={`toggle-watched-app-${app.packageName}`}
                        onClick={() =>
                          onChange({
                            watchedApps: toggleWatchedApp(
                              settings.watchedApps,
                              app.packageName
                            ),
                          })
                        }
                        className="inline-flex items-center justify-center min-h-[36px] min-w-[40px] focus-visible:outline-none group"
                      >
                        <span
                          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors group-focus-visible:ring-2 group-focus-visible:ring-blue-600 ${
                            app.enabled ? 'bg-blue-600' : 'bg-slate-300'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                              app.enabled ? 'translate-x-4.5' : 'translate-x-0.5'
                            }`}
                          />
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${app.appName}`}
                        data-testid={`remove-watched-app-${app.packageName}`}
                        onClick={() =>
                          onChange({
                            watchedApps: removeWatchedApp(
                              settings.watchedApps,
                              app.packageName
                            ),
                          })
                        }
                        className="inline-flex items-center justify-center h-9 w-9 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
