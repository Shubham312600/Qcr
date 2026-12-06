import { useState, type FormEvent } from 'react';
import { ArrowRight, Info, Plus, Trash2 } from 'lucide-react';
import type {
  AppProfile,
  InstalledAndroidApp,
  OcrLanguage,
  SessionAutomationSettings,
  TextCleanupMode,
} from '../types/ocr';
import { CLEANUP_MODE_LABELS, OCR_LANGUAGE_LABELS } from '../utils/profiles';
import { SessionAutomationCard } from './SessionAutomationCard';

interface AppProfilesViewProps {
  profiles: AppProfile[];
  activeProfileId: string;
  onActivateProfile: (profileId: string) => void;
  onUpdateProfile: (
    profileId: string,
    patch: Partial<Omit<AppProfile, 'id' | 'isDefault'>>
  ) => void;
  onCreateProfile: (input: {
    name: string;
    targetHint: string;
    cleanupMode: TextCleanupMode;
    language: OcrLanguage;
    autoCopyToClipboard: boolean;
    pauseWhenTabHidden: boolean;
  }) => boolean;
  onDeleteProfile: (profileId: string) => void;
  sessionSettings: SessionAutomationSettings;
  onUpdateSessionSettings: (patch: Partial<SessionAutomationSettings>) => void;
  isAndroidNative: boolean;
  hasAccessibilityPermission: boolean;
  installedApps: InstalledAndroidApp[];
  onRefreshInstalledApps: () => void;
  onOpenAccessibilitySettings: () => void;
}

export function AppProfilesView({
  profiles,
  activeProfileId,
  onActivateProfile,
  onUpdateProfile,
  onCreateProfile,
  onDeleteProfile,
  sessionSettings,
  onUpdateSessionSettings,
  isAndroidNative,
  hasAccessibilityPermission,
  installedApps,
  onRefreshInstalledApps,
  onOpenAccessibilitySettings,
}: AppProfilesViewProps) {
  const [name, setName] = useState('');
  const [targetHint, setTargetHint] = useState('');
  const [cleanupMode, setCleanupMode] = useState<TextCleanupMode>('preserve-lines');
  const [language, setLanguage] = useState<OcrLanguage>('eng');
  const [autoCopyToClipboard, setAutoCopyToClipboard] = useState(true);
  const [pauseWhenTabHidden, setPauseWhenTabHidden] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setFormError('Please enter a profile name (for example, "YouTube" or "PDF Reader").');
      return;
    }

    const created = onCreateProfile({
      name,
      targetHint,
      cleanupMode,
      language,
      autoCopyToClipboard,
      pauseWhenTabHidden,
    });

    if (created) {
      setName('');
      setTargetHint('');
      setCleanupMode('preserve-lines');
      setLanguage('eng');
      setAutoCopyToClipboard(true);
      setPauseWhenTabHidden(true);
      setFormError(null);
    }
  };

  return (
    <section aria-label="App Session Profiles" className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">
          App Session Profiles & Settings
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Configure instant launch automation, auto-stop after copying, and per-app OCR formatting rules.
        </p>
      </div>

      <SessionAutomationCard
        settings={sessionSettings}
        onChange={onUpdateSessionSettings}
        isAndroidNative={isAndroidNative}
        hasAccessibilityPermission={hasAccessibilityPermission}
        installedApps={installedApps}
        onRefreshInstalledApps={onRefreshInstalledApps}
        onOpenAccessibilitySettings={onOpenAccessibilitySettings}
      />

      <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-start gap-3">
        <Info className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
        <div className="text-xs text-slate-600 leading-relaxed space-y-1">
          <p className="font-semibold text-slate-900">
            How automatic turn-off works in the browser
          </p>
          <p>
            Web browsers protect your privacy by preventing websites from detecting when external desktop apps launch. When you click <strong>Start Screen Session</strong> and pick a tab or window (such as YouTube), ClipLens stays active while that window is open and turns OCR capture off automatically the moment you close that tab/window or stop sharing.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_360px] gap-6 items-start">
        <div className="space-y-4">
          {profiles.map((profile) => {
            const isSelected = profile.id === activeProfileId;
            return (
              <div
                key={profile.id}
                data-testid="profile-card"
                className={`bg-white border rounded-xl p-5 space-y-4 transition-colors ${
                  isSelected ? 'border-blue-500' : 'border-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold text-slate-900">
                        {profile.name}
                      </h2>
                      {isSelected && (
                        <span className="text-xs font-medium text-blue-700">
                          · Active
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {profile.targetHint}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onActivateProfile(profile.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-xs font-medium text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
                    >
                      Use Profile
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>

                    {!profile.isDefault && (
                      <button
                        type="button"
                        onClick={() => onDeleteProfile(profile.id)}
                        aria-label={`Delete ${profile.name} profile`}
                        className="inline-flex items-center justify-center h-8 w-8 rounded-lg border border-slate-200 text-slate-500 hover:bg-red-50 hover:text-red-700 hover:border-red-200 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-100">
                  <div className="space-y-2.5">
                    <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={profile.autoCopyToClipboard}
                        onChange={(e) =>
                          onUpdateProfile(profile.id, {
                            autoCopyToClipboard: e.target.checked,
                          })
                        }
                        className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                      />
                      Auto-copy extracted text to clipboard
                    </label>

                    <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={profile.pauseWhenTabHidden}
                        onChange={(e) =>
                          onUpdateProfile(profile.id, {
                            pauseWhenTabHidden: e.target.checked,
                          })
                        }
                        className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                      />
                      Pause capture when browser tab is hidden
                    </label>

                    <p className="text-[11px] text-slate-500 pl-6">
                      Auto-stop on shared window close is always enabled.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor={`cleanup-${profile.id}`}
                        className="block text-[11px] font-medium text-slate-500 mb-1"
                      >
                        Text Cleanup
                      </label>
                      <select
                        id={`cleanup-${profile.id}`}
                        value={profile.cleanupMode}
                        onChange={(e) =>
                          onUpdateProfile(profile.id, {
                            cleanupMode: e.target.value as TextCleanupMode,
                          })
                        }
                        className="w-full h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                      >
                        {Object.entries(CLEANUP_MODE_LABELS).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor={`lang-${profile.id}`}
                        className="block text-[11px] font-medium text-slate-500 mb-1"
                      >
                        OCR Language
                      </label>
                      <select
                        id={`lang-${profile.id}`}
                        value={profile.language}
                        onChange={(e) =>
                          onUpdateProfile(profile.id, {
                            language: e.target.value as OcrLanguage,
                          })
                        }
                        className="w-full h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                      >
                        {Object.entries(OCR_LANGUAGE_LABELS).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Create App Profile
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Add a dedicated OCR preset for another app or site you capture often.
            </p>
          </div>

          <div className="space-y-3">
            <div>
              <label
                htmlFor="new-profile-name"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                App or Site Name
              </label>
              <input
                id="new-profile-name"
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="e.g., PDF Reader, Zoom, Udemy"
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>

            <div>
              <label
                htmlFor="new-profile-hint"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Usage Note
              </label>
              <input
                id="new-profile-hint"
                type="text"
                value={targetHint}
                onChange={(e) => setTargetHint(e.target.value)}
                placeholder="e.g., Research paper excerpts and citations"
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="new-profile-cleanup"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Text Cleanup
                </label>
                <select
                  id="new-profile-cleanup"
                  value={cleanupMode}
                  onChange={(e) => setCleanupMode(e.target.value as TextCleanupMode)}
                  className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                >
                  {Object.entries(CLEANUP_MODE_LABELS).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="new-profile-language"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  OCR Language
                </label>
                <select
                  id="new-profile-language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as OcrLanguage)}
                  className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
                >
                  {Object.entries(OCR_LANGUAGE_LABELS).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoCopyToClipboard}
                  onChange={(e) => setAutoCopyToClipboard(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                Auto-copy extracted text to clipboard
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pauseWhenTabHidden}
                  onChange={(e) => setPauseWhenTabHidden(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                Pause capture when tab is hidden
              </label>
            </div>

            {formError && (
              <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {formError}
              </p>
            )}
          </div>

          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 transition-colors whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Add App Profile
          </button>
        </form>
      </div>
    </section>
  );
}
