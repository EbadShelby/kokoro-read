import { RefreshCw, Settings, Trash2, X } from 'lucide-react';
import { useEffect } from 'react';
import type {
  KokoroHealthResponse,
  KokoroVoiceInfo,
  ReaderPreferences,
  ReaderTheme,
} from '../../shared/types';
import { formatVoiceLabel, getGroupedVoices } from '../lib/voices';

interface SettingsModalProps {
  prefs: ReaderPreferences;
  voices: KokoroVoiceInfo[];
  health: KokoroHealthResponse | null;
  checkingHealth: boolean;
  savedDocsCount: number;
  onChange: (patch: Partial<ReaderPreferences>) => void;
  onRefreshConnection: () => void;
  onClearLibrary: () => void;
  onClose: () => void;
}

const THEMES: Array<{
  id: ReaderTheme;
  label: string;
  bg: string;
  text: string;
  accent: string;
}> = [
  { id: 'warm-dark', label: 'Warm', bg: '#1f1c18', text: '#a09a90', accent: '#48a2f2' },
  { id: 'amoled', label: 'Black', bg: '#09090b', text: '#8a8a93', accent: '#53adff' },
  { id: 'sepia', label: 'Sepia', bg: '#f4ecd8', text: '#6c5f4e', accent: '#1a64b8' },
  { id: 'light', label: 'Light', bg: '#faf9f6', text: '#73706a', accent: '#1a73e8' },
];

export function SettingsModal({
  prefs,
  voices,
  health,
  checkingHealth,
  savedDocsCount,
  onChange,
  onRefreshConnection,
  onClearLibrary,
  onClose,
}: SettingsModalProps) {
  const voiceGroups = getGroupedVoices(voices, {
    includeOtherLanguages: prefs.showOtherLanguages,
    alwaysIncludeIds: [prefs.voice, prefs.blendVoice],
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-xs"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.58)' }}
      onClick={onClose}
    >
      <div
        className="reader-scroll max-h-[86vh] w-full max-w-lg overflow-y-auto rounded-3xl border p-5 sm:p-6"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-popover)',
          color: 'var(--text-ui)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="mb-5 flex items-center justify-between border-b pb-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <Settings className="h-5 w-5" style={{ color: 'var(--accent)' }} />
            <h2 className="text-base font-semibold tracking-tight">Settings</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-white/10"
            style={{ color: 'var(--text-muted)' }}
            aria-label="Close settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-6 text-sm">
          {/* Voice Display & Selection */}
          <section className="space-y-3">
            <h3
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              Voices
            </h3>

            <div>
              <label
                htmlFor="settings-default-voice"
                className="mb-1.5 block text-xs"
                style={{ color: 'var(--text-muted)' }}
              >
                Default voice
              </label>
              <select
                id="settings-default-voice"
                value={prefs.voice}
                onChange={(e) => onChange({ voice: e.target.value })}
                className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-ui)',
                }}
              >
                {voiceGroups.map((group) => (
                  <optgroup key={group.key} label={group.label}>
                    {group.voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {formatVoiceLabel(v, prefs.showVoiceDetails)}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <label
              className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border px-3.5 py-3"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div>
                <div className="text-sm font-medium">Show voice IDs &amp; grades</div>
                <div className="mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                  Display technical labels like{' '}
                  <span className="font-mono">am_adam (F+)</span> instead of minimal names like{' '}
                  <span>Adam</span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={prefs.showVoiceDetails}
                onChange={(e) => onChange({ showVoiceDetails: e.target.checked })}
                className="h-4 w-4 shrink-0 accent-[var(--accent)]"
              />
            </label>

            <label
              className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border px-3.5 py-3"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div>
                <div className="text-sm font-medium">Show other languages</div>
                <div className="mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                  Include Spanish, French, Japanese, Chinese, and other language voices
                </div>
              </div>
              <input
                type="checkbox"
                checked={prefs.showOtherLanguages}
                onChange={(e) => onChange({ showOtherLanguages: e.target.checked })}
                className="h-4 w-4 shrink-0 accent-[var(--accent)]"
              />
            </label>
          </section>

          {/* Appearance */}
          <section className="space-y-3">
            <h3
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              Appearance
            </h3>
            <div className="grid grid-cols-4 gap-2">
              {THEMES.map((t) => {
                const active = prefs.theme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onChange({ theme: t.id })}
                    className="flex flex-col items-center gap-1 rounded-xl border p-2.5 transition"
                    style={{
                      backgroundColor: t.bg,
                      borderColor: active ? t.accent : 'var(--border-strong)',
                      boxShadow: active ? `0 0 0 1px ${t.accent}` : 'none',
                    }}
                  >
                    <span className="text-xs font-semibold" style={{ color: t.accent }}>
                      Aa
                    </span>
                    <span className="text-[11px]" style={{ color: t.text }}>
                      {t.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Playback Defaults */}
          <section className="space-y-3">
            <h3
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              Playback Defaults
            </h3>

            <div className="grid gap-3 sm:grid-cols-2">
              <div
                className="rounded-xl border p-3"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="mb-1.5 flex justify-between text-xs">
                  <span style={{ color: 'var(--text-muted)' }}>Speed</span>
                  <span className="font-mono font-medium" style={{ color: 'var(--accent)' }}>
                    {prefs.speed.toFixed(2)}×
                  </span>
                </div>
                <input
                  type="range"
                  min={0.7}
                  max={2.0}
                  step={0.05}
                  value={prefs.speed}
                  onChange={(e) => onChange({ speed: Number(e.target.value) })}
                  className="reader-slider w-full"
                />
              </div>

              <div
                className="rounded-xl border p-3"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="mb-1.5 flex justify-between text-xs">
                  <span style={{ color: 'var(--text-muted)' }}>Paragraph pause</span>
                  <span className="font-mono">{prefs.paragraphPauseMs}ms</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={800}
                  step={40}
                  value={prefs.paragraphPauseMs}
                  onChange={(e) => onChange({ paragraphPauseMs: Number(e.target.value) })}
                  className="reader-slider w-full"
                />
              </div>
            </div>
          </section>

          {/* Kokoro Server */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3
                className="text-xs font-semibold uppercase tracking-wider"
                style={{ color: 'var(--text-muted)' }}
              >
                Kokoro-FastAPI Server
              </h3>
              <span
                className="inline-flex items-center gap-1.5 text-xs"
                style={{ color: health?.ok ? '#4ade80' : '#f59e0b' }}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: health?.ok ? '#4ade80' : '#f59e0b' }}
                />
                {checkingHealth
                  ? 'Checking…'
                  : health?.ok
                    ? `Connected (${health.voicesCount ?? voices.length} voices)`
                    : 'Offline'}
              </span>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={prefs.kokoroBaseUrl}
                onChange={(e) => onChange({ kokoroBaseUrl: e.target.value })}
                onBlur={onRefreshConnection}
                placeholder="http://localhost:8880"
                className="flex-1 rounded-xl border px-3 py-2 font-mono text-xs outline-none focus:border-[var(--accent)]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-ui)',
                }}
              />
              <button
                type="button"
                onClick={onRefreshConnection}
                disabled={checkingHealth}
                className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition hover:opacity-85 disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-ui)',
                }}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
                <span>Test</span>
              </button>
            </div>
          </section>

          {/* Local Library */}
          {savedDocsCount > 0 && (
            <section
              className="flex items-center justify-between border-t pt-4"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {savedDocsCount} saved {savedDocsCount === 1 ? 'read' : 'reads'} in browser storage
              </div>
              <button
                type="button"
                onClick={onClearLibrary}
                className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium text-red-400 transition hover:bg-red-500/10"
                style={{ borderColor: 'rgba(239, 68, 68, 0.3)' }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear history</span>
              </button>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
