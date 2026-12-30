import {
  ArrowRight,
  Download,
  Loader2,
  Plus,
  RefreshCw,
  Settings,
  Square,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  KokoroHealthResponse,
  KokoroVoiceInfo,
  PronunciationRule,
  ReaderPreferences,
} from '../../shared/types';
import {
  AUDIO_CACHE_MAX_BYTES,
  clearAudioCache,
  formatBytes,
  getAudioCacheStats,
  type AudioCacheStats,
} from '../lib/audioCache';
import { buildVoiceSpec } from '../lib/storage';
import {
  playVoicePreview,
  stopVoicePreview,
  type PreviewStatus,
} from '../lib/voicePreview';
import { formatVoiceLabel, getGroupedVoices } from '../lib/voices';
import { ThemePicker } from './ThemePicker';
import { ToggleSwitch } from './ToggleSwitch';

interface SettingsModalProps {
  prefs: ReaderPreferences;
  voices: KokoroVoiceInfo[];
  health: KokoroHealthResponse | null;
  checkingHealth: boolean;
  savedDocsCount: number;
  syncStatus?: 'idle' | 'syncing' | 'synced' | 'offline';
  onSyncNow?: () => void;
  onChange: (patch: Partial<ReaderPreferences>) => void;
  onRefreshConnection: () => void;
  onClearLibrary: () => void;
  onClose: () => void;
}

const SPEED_PRESETS = [0.85, 1.0, 1.25, 1.5, 1.75];

const PAUSE_PRESETS = [
  { id: 'none', label: 'None', ms: 0 },
  { id: 'short', label: 'Short', ms: 200 },
  { id: 'natural', label: 'Natural', ms: 340 },
  { id: 'long', label: 'Long', ms: 600 },
] as const;

const KEYBOARD_SHORTCUTS = [
  { keys: ['Space'], label: 'Play / Pause' },
  { keys: ['←', '→'], label: 'Prev / Next sentence' },
  { keys: ['[', ']'], label: 'Slower / Faster' },
  { keys: ['B'], label: 'Save bookmark' },
  { keys: ['F'], label: 'Immersive mode' },
  { keys: ['Esc'], label: 'Close popup or mode' },
  { keys: ['Ctrl+V'], label: 'Paste anywhere (Home)' },
  { keys: ['Ctrl+↵'], label: 'Read aloud (Home)' },
] as const;

function closestPauseIndex(ms: number): number {
  let best = 0;
  let dist = Infinity;
  for (let i = 0; i < PAUSE_PRESETS.length; i++) {
    const d = Math.abs(PAUSE_PRESETS[i].ms - ms);
    if (d < dist) {
      dist = d;
      best = i;
    }
  }
  return best;
}

export function SettingsModal({
  prefs,
  voices,
  health,
  checkingHealth,
  savedDocsCount,
  syncStatus = 'idle',
  onSyncNow,
  onChange,
  onRefreshConnection,
  onClearLibrary,
  onClose,
}: SettingsModalProps) {
  const voiceGroups = getGroupedVoices(voices, {
    includeOtherLanguages: prefs.showOtherLanguages,
    alwaysIncludeIds: [prefs.voice, prefs.blendVoice],
  });
  const pauseIdx = closestPauseIndex(prefs.paragraphPauseMs);
  const [previewStatus, setPreviewStatus] = useState<PreviewStatus>('idle');
  const [previewTargetId, setPreviewTargetId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [cacheStats, setCacheStats] = useState<AudioCacheStats>({ count: 0, totalBytes: 0 });
  const [ruleFrom, setRuleFrom] = useState('');
  const [ruleTo, setRuleTo] = useState('');
  const [ruleReplaceDisplay, setRuleReplaceDisplay] = useState(false);
  const [ruleTransferNotice, setRuleTransferNotice] = useState<string | null>(null);
  const importRulesInputRef = useRef<HTMLInputElement | null>(null);

  const rules = prefs.pronunciationRules ?? [];

  useEffect(() => {
    void getAudioCacheStats().then(setCacheStats);
    return () => stopVoicePreview();
  }, []);

  const handleTogglePreview = (targetId = 'voice', customText?: string) => {
    if (previewStatus !== 'idle' && previewTargetId === targetId) {
      stopVoicePreview();
      setPreviewTargetId(null);
      return;
    }
    setPreviewError(null);
    setPreviewTargetId(targetId);
    void playVoicePreview({
      voiceSpec: targetId === 'voice' ? prefs.voice : buildVoiceSpec(prefs),
      speed: prefs.speed,
      kokoroBaseUrl: prefs.kokoroBaseUrl,
      text: customText,
      onStatusChange: (st) => {
        setPreviewStatus(st);
        if (st === 'idle') {
          setPreviewTargetId(null);
          void getAudioCacheStats().then(setCacheStats);
        }
      },
      onError: setPreviewError,
    });
  };

  const handleAddRule = () => {
    const from = ruleFrom.trim();
    const to = ruleTo.trim();
    if (!from || !to) return;

    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `rule_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const nextRule: PronunciationRule = {
      id,
      from,
      to,
      replaceDisplay: ruleReplaceDisplay,
      enabled: true,
    };

    onChange({ pronunciationRules: [nextRule, ...rules] });
    setRuleFrom('');
    setRuleTo('');
    setRuleReplaceDisplay(false);
  };

  const handleToggleRule = (id: string, enabled: boolean) => {
    onChange({
      pronunciationRules: rules.map((r) => (r.id === id ? { ...r, enabled } : r)),
    });
  };

  const handleToggleRuleDisplay = (id: string) => {
    onChange({
      pronunciationRules: rules.map((r) =>
        r.id === id ? { ...r, replaceDisplay: !r.replaceDisplay } : r,
      ),
    });
  };

  const handleDeleteRule = (id: string) => {
    onChange({
      pronunciationRules: rules.filter((r) => r.id !== id),
    });
  };

  const handleExportRules = () => {
    if (rules.length === 0) return;
    const payload = JSON.stringify(
      {
        version: 1,
        rules: rules.map(({ from, to, replaceDisplay, caseSensitive, enabled }) => ({
          from,
          to,
          replaceDisplay: Boolean(replaceDisplay),
          caseSensitive: Boolean(caseSensitive),
          enabled,
        })),
      },
      null,
      2,
    );
    const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'kokoro-read-pronunciation-rules.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setRuleTransferNotice(`Exported ${rules.length} ${rules.length === 1 ? 'rule' : 'rules'}.`);
  };

  const handleImportRulesFile = async (file: File | undefined) => {
    if (!file) return;
    setRuleTransferNotice(null);
    try {
      const parsed = JSON.parse(await file.text()) as
        | { rules?: unknown }
        | unknown[];
      const rawList = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray(parsed.rules)
          ? parsed.rules
          : null;

      if (!rawList) {
        setRuleTransferNotice('Invalid JSON file. Expected a pronunciation rules list.');
        return;
      }

      const existingKeys = new Set(rules.map((r) => r.from.trim().toLowerCase()));
      const added: PronunciationRule[] = [];

      for (const item of rawList) {
        if (!item || typeof item !== 'object') continue;
        const entry = item as Partial<PronunciationRule>;
        const from = String(entry.from ?? '').trim();
        const to = String(entry.to ?? '').trim();
        if (!from || !to) continue;
        const key = from.toLowerCase();
        if (existingKeys.has(key)) continue;
        existingKeys.add(key);

        const id =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `rule_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

        added.push({
          id,
          from,
          to,
          replaceDisplay: Boolean(entry.replaceDisplay),
          caseSensitive: Boolean(entry.caseSensitive),
          enabled: entry.enabled !== false,
        });
      }

      if (added.length === 0) {
        setRuleTransferNotice('No new rules found (duplicates were skipped).');
        return;
      }

      onChange({ pronunciationRules: [...added, ...rules] });
      setRuleTransferNotice(
        `Imported ${added.length} new ${added.length === 1 ? 'rule' : 'rules'}.`,
      );
    } catch {
      setRuleTransferNotice('Could not read file. Make sure it is valid JSON.');
    } finally {
      if (importRulesInputRef.current) importRulesInputRef.current.value = '';
    }
  };

  const handleClearAudioCache = async () => {
    await clearAudioCache();
    setCacheStats({ count: 0, totalBytes: 0 });
  };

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
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 backdrop-blur-xs sm:p-4"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.58)' }}
      onClick={onClose}
    >
      <div
        className="animate-popover-in flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border sm:max-h-[86dvh] sm:rounded-3xl"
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
          className="flex shrink-0 items-center justify-between border-b px-5 py-4 sm:px-6"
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

        <div className="reader-scroll overscroll-contain flex-1 space-y-6 overflow-y-auto px-4 py-4 text-sm sm:px-6 sm:py-5">
          {/* Voices */}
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
              <div className="flex items-center gap-2">
                <select
                  id="settings-default-voice"
                  value={prefs.voice}
                  onChange={(e) => onChange({ voice: e.target.value })}
                  className="min-w-0 flex-1 rounded-xl border px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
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
                <button
                  type="button"
                  onClick={() => handleTogglePreview('voice')}
                  className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl border transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  style={{
                    backgroundColor:
                      previewTargetId === 'voice' && previewStatus !== 'idle'
                        ? 'var(--accent-soft)'
                        : 'var(--bg-canvas)',
                    borderColor:
                      previewTargetId === 'voice' && previewStatus !== 'idle'
                        ? 'var(--accent)'
                        : 'var(--border-strong)',
                    color:
                      previewTargetId === 'voice' && previewStatus !== 'idle'
                        ? 'var(--accent)'
                        : 'var(--text-ui)',
                  }}
                  title={
                    previewTargetId === 'voice' && previewStatus === 'playing'
                      ? 'Stop preview'
                      : 'Preview voice'
                  }
                  aria-label="Preview voice"
                >
                  {previewTargetId === 'voice' && previewStatus === 'loading' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : previewTargetId === 'voice' && previewStatus === 'playing' ? (
                    <Square className="h-3.5 w-3.5 fill-current" />
                  ) : (
                    <Volume2 className="h-4 w-4" />
                  )}
                </button>
              </div>
              {previewError && (
                <div className="mt-1 text-xs text-red-400">{previewError}</div>
              )}
            </div>

            <div
              className="flex items-center justify-between gap-4 rounded-xl border px-3.5 py-3"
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
              <ToggleSwitch
                checked={prefs.showVoiceDetails}
                onChange={(checked) => onChange({ showVoiceDetails: checked })}
                ariaLabel="Show voice IDs and grades"
              />
            </div>

            <div
              className="flex items-center justify-between gap-4 rounded-xl border px-3.5 py-3"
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
              <ToggleSwitch
                checked={prefs.showOtherLanguages}
                onChange={(checked) => onChange({ showOtherLanguages: checked })}
                ariaLabel="Show other languages"
              />
            </div>
          </section>

          {/* Pronunciation & Name Replacements */}
          <section className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  className="text-xs font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Pronunciation Rules
                </h3>
                <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                  Replace mispronounced words or names automatically across all reads.
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => importRulesInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-muted)',
                  }}
                  title="Import rules from JSON"
                >
                  <Upload className="h-3 w-3" />
                  <span>Import</span>
                </button>
                {rules.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportRules}
                    className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-muted)',
                    }}
                    title="Export rules to JSON"
                  >
                    <Download className="h-3 w-3" />
                    <span>Export</span>
                  </button>
                )}
                <input
                  ref={importRulesInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => void handleImportRulesFile(e.target.files?.[0])}
                />
              </div>
            </div>

            {ruleTransferNotice && (
              <div className="text-xs" style={{ color: 'var(--accent)' }}>
                {ruleTransferNotice}
              </div>
            )}

            <div
              className="space-y-2.5 rounded-2xl border p-3"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-1.5">
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <input
                    type="text"
                    value={ruleFrom}
                    onChange={(e) => setRuleFrom(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddRule();
                    }}
                    placeholder="Word or phrase"
                    className="min-w-0 flex-1 rounded-xl border px-2.5 py-2 text-xs outline-none focus:border-[var(--accent)] sm:py-1.5"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-ui)',
                    }}
                  />
                  <ArrowRight
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: 'var(--text-muted)' }}
                  />
                  <input
                    type="text"
                    value={ruleTo}
                    onChange={(e) => setRuleTo(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddRule();
                    }}
                    placeholder="Speak as"
                    className="min-w-0 flex-1 rounded-xl border px-2.5 py-2 text-xs outline-none focus:border-[var(--accent)] sm:py-1.5"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-ui)',
                    }}
                  />
                </div>
                <button
                  type="button"
                  disabled={!ruleFrom.trim() || !ruleTo.trim()}
                  onClick={handleAddRule}
                  className="flex h-9 shrink-0 items-center justify-center gap-1 rounded-xl px-3 text-xs font-medium transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-35 sm:h-[30px] sm:px-2.5"
                  style={{
                    backgroundColor: 'var(--accent)',
                    color: 'var(--accent-contrast)',
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add</span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 pt-0.5">
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Also replace text on screen
                </span>
                <ToggleSwitch
                  checked={ruleReplaceDisplay}
                  onChange={setRuleReplaceDisplay}
                  ariaLabel="Also replace text on screen"
                />
              </div>
            </div>

            {rules.length > 0 && (
              <div className="space-y-1.5">
                {rules.map((rule) => {
                  const targetKey = `rule:${rule.id}`;
                  const isThisPreview =
                    previewTargetId === targetKey && previewStatus !== 'idle';
                  return (
                    <div
                      key={rule.id}
                      className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-subtle)',
                        opacity: rule.enabled ? 1 : 0.55,
                      }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-medium">{rule.from}</span>
                          <ArrowRight
                            className="h-3 w-3 shrink-0"
                            style={{ color: 'var(--text-muted)' }}
                          />
                          <span
                            className="truncate font-medium"
                            style={{ color: 'var(--accent)' }}
                          >
                            {rule.to}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleRuleDisplay(rule.id)}
                          className="mt-0.5 text-[10.5px] transition hover:underline"
                          style={{ color: 'var(--text-muted)' }}
                          title="Click to switch between Audio only and Screen + Audio"
                        >
                          {rule.replaceDisplay ? 'Screen + Audio' : 'Audio only'}
                        </button>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleTogglePreview(targetKey, rule.to)}
                          className="flex h-7 w-7 items-center justify-center rounded-lg border transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                          style={{
                            borderColor: isThisPreview
                              ? 'var(--accent)'
                              : 'var(--border-subtle)',
                            color: isThisPreview ? 'var(--accent)' : 'var(--text-muted)',
                          }}
                          title={`Test how "${rule.to}" sounds`}
                          aria-label={`Preview ${rule.to}`}
                        >
                          {isThisPreview && previewStatus === 'loading' ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : isThisPreview && previewStatus === 'playing' ? (
                            <Square className="h-3 w-3 fill-current" />
                          ) : (
                            <Volume2 className="h-3.5 w-3.5" />
                          )}
                        </button>

                        <ToggleSwitch
                          checked={rule.enabled}
                          onChange={(checked) => handleToggleRule(rule.id, checked)}
                          ariaLabel={`Toggle rule ${rule.from}`}
                        />

                        <button
                          type="button"
                          onClick={() => handleDeleteRule(rule.id)}
                          className="flex h-7 w-7 items-center justify-center rounded-lg transition hover:bg-red-500/15 hover:text-red-400"
                          style={{ color: 'var(--text-muted)' }}
                          aria-label={`Delete rule ${rule.from}`}
                          title="Delete rule"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Appearance */}
          <section className="space-y-3">
            <h3
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              Appearance
            </h3>
            <ThemePicker
              value={prefs.theme}
              onChange={(theme) => onChange({ theme })}
            />
          </section>

          {/* Playback Defaults */}
          <section className="space-y-3">
            <h3
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              Playback Defaults
            </h3>

            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span style={{ color: 'var(--text-muted)' }}>Reading speed</span>
                <span className="font-mono font-medium" style={{ color: 'var(--accent)' }}>
                  {prefs.speed.toFixed(2).replace(/\.00$/, '.0')}×
                </span>
              </div>
              <div
                className="grid grid-cols-5 gap-1 rounded-xl p-1"
                style={{ backgroundColor: 'var(--bg-canvas)' }}
              >
                {SPEED_PRESETS.map((preset) => {
                  const active = Math.abs(prefs.speed - preset) < 0.02;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => onChange({ speed: preset })}
                      className="rounded-lg py-1.5 text-xs font-medium transition"
                      style={{
                        backgroundColor: active ? 'var(--bg-surface-hover)' : 'transparent',
                        color: active ? 'var(--accent)' : 'var(--text-muted)',
                      }}
                    >
                      {preset}×
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                Paragraph pause
              </div>
              <div
                className="grid grid-cols-4 gap-1 rounded-xl p-1"
                style={{ backgroundColor: 'var(--bg-canvas)' }}
              >
                {PAUSE_PRESETS.map((preset, i) => {
                  const active = i === pauseIdx;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onChange({ paragraphPauseMs: preset.ms })}
                      className="rounded-lg py-1.5 text-xs font-medium transition"
                      style={{
                        backgroundColor: active ? 'var(--bg-surface-hover)' : 'transparent',
                        color: active ? 'var(--accent)' : 'var(--text-muted)',
                      }}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              className="flex items-center justify-between gap-4 rounded-xl border px-3.5 py-3"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div>
                <div className="text-sm font-medium">Auto-advance chapters</div>
                <div className="mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                  Automatically continue to the next chapter in multi-chapter EPUBs
                </div>
              </div>
              <ToggleSwitch
                checked={prefs.autoAdvanceChapter}
                onChange={(checked) => onChange({ autoAdvanceChapter: checked })}
                ariaLabel="Auto-advance chapters"
              />
            </div>

            <div
              className="flex items-center justify-between gap-4 rounded-xl border px-3.5 py-3"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div>
                <div className="text-sm font-medium">Ignore decorative symbols</div>
                <div className="mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                  Skip dividers (===, ---, ***), box borders, and stray symbols, and normalize shouts like AHHHHH and units like 12m while keeping math and currency
                </div>
              </div>
              <ToggleSwitch
                checked={prefs.ignoreSymbols}
                onChange={(checked) => onChange({ ignoreSymbols: checked })}
                ariaLabel="Ignore decorative symbols"
              />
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

          {/* Storage & Sync */}
          <section
            className="space-y-2.5 border-t pt-4"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <h3
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              Storage &amp; Sync
            </h3>

            {onSyncNow && (
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Device sync:{' '}
                  <span
                    style={{
                      color:
                        syncStatus === 'synced'
                          ? '#4ade80'
                          : syncStatus === 'offline'
                            ? '#f59e0b'
                            : 'var(--text-ui)',
                    }}
                  >
                    {syncStatus === 'syncing'
                      ? 'Syncing…'
                      : syncStatus === 'synced'
                        ? 'Synced with server'
                        : syncStatus === 'offline'
                          ? 'Local only'
                          : 'Ready'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={syncStatus === 'syncing'}
                  onClick={onSyncNow}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                  style={{
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-ui)',
                  }}
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`}
                  />
                  <span>Sync now</span>
                </button>
              </div>
            )}

            <div className="flex items-center justify-between gap-3">
              <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Audio cache:{' '}
                <span className="font-mono" style={{ color: 'var(--text-ui)' }}>
                  {formatBytes(cacheStats.totalBytes)}
                </span>{' '}
                / {formatBytes(AUDIO_CACHE_MAX_BYTES)} ({cacheStats.count}{' '}
                {cacheStats.count === 1 ? 'chunk' : 'chunks'})
              </div>
              <button
                type="button"
                disabled={cacheStats.count === 0}
                onClick={() => void handleClearAudioCache()}
                className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-ui)',
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear cache</span>
              </button>
            </div>

            {savedDocsCount > 0 && (
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Reading library: {savedDocsCount}{' '}
                  {savedDocsCount === 1 ? 'saved read' : 'saved reads'}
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
              </div>
            )}
          </section>

          {/* Desktop Keyboard Shortcuts */}
          <section
            className="hidden space-y-2.5 border-t pt-4 sm:block"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <h3
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              Keyboard Shortcuts
            </h3>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
              {KEYBOARD_SHORTCUTS.map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-2 rounded-lg px-2 py-1"
                  style={{ backgroundColor: 'var(--bg-canvas)' }}
                >
                  <span className="truncate" style={{ color: 'var(--text-muted)' }}>
                    {item.label}
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    {item.keys.map((k) => (
                      <kbd
                        key={k}
                        className="rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] font-medium"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-strong)',
                          color: 'var(--text-ui)',
                        }}
                      >
                        {k}
                      </kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
