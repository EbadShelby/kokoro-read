import {
  Loader2,
  Minus,
  Moon,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  HighlightMode,
  KokoroVoiceInfo,
  ReaderPreferences,
} from '../../shared/types';
import { buildVoiceSpec } from '../lib/storage';
import {
  playVoicePreview,
  stopVoicePreview,
  type PreviewStatus,
} from '../lib/voicePreview';
import { formatVoiceLabel, getGroupedVoices, type VoiceGroup } from '../lib/voices';
import { ToggleSwitch } from './ToggleSwitch';

export const MAX_SLEEP_MINUTES = 180;
export const SLEEP_STEP_MINUTES = 10;

export type SleepTimerMode = 'off' | '15' | '30' | '60' | 'custom' | 'chapter';

interface SettingsPopoverProps {
  prefs: ReaderPreferences;
  voices: KokoroVoiceInfo[];
  sleepTimerMode: SleepTimerMode;
  sleepRemainingSec: number | null;
  sleepRemainingLabel: string | null;
  onSleepTimerChange: (mode: Exclude<SleepTimerMode, 'custom'>) => void;
  onAdjustSleepTimer: (deltaMinutes: number) => void;
  onChange: (patch: Partial<ReaderPreferences>) => void;
  onOpenFullSettings: () => void;
  onClose?: () => void;
}

const SPEED_PRESETS = [0.85, 1.0, 1.25, 1.5, 1.75];

const PAUSE_PRESETS = [
  { id: 'none', label: 'None', ms: 0 },
  { id: 'short', label: 'Short', ms: 200 },
  { id: 'natural', label: 'Natural', ms: 340 },
  { id: 'long', label: 'Long', ms: 600 },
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

function VoiceOptions({
  groups,
  showVoiceDetails,
}: {
  groups: VoiceGroup[];
  showVoiceDetails: boolean;
}) {
  return (
    <>
      {groups.map((group) => (
        <optgroup key={group.key} label={group.label}>
          {group.voices.map((v) => (
            <option key={v.id} value={v.id}>
              {formatVoiceLabel(v, showVoiceDetails)}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

export function SettingsPopover({
  prefs,
  voices,
  sleepTimerMode,
  sleepRemainingSec,
  sleepRemainingLabel,
  onSleepTimerChange,
  onAdjustSleepTimer,
  onChange,
  onOpenFullSettings,
  onClose,
}: SettingsPopoverProps) {
  const voiceGroups = getGroupedVoices(voices, {
    includeOtherLanguages: prefs.showOtherLanguages,
    alwaysIncludeIds: [prefs.voice, prefs.blendVoice],
  });
  const effectiveVoice = buildVoiceSpec(prefs);
  const pauseIdx = closestPauseIndex(prefs.paragraphPauseMs);
  const [previewStatus, setPreviewStatus] = useState<PreviewStatus>('idle');
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    return () => stopVoicePreview();
  }, []);

  const handleTogglePreview = () => {
    if (previewStatus !== 'idle') {
      stopVoicePreview();
      return;
    }
    setPreviewError(null);
    void playVoicePreview({
      voiceSpec: effectiveVoice,
      speed: prefs.speed,
      kokoroBaseUrl: prefs.kokoroBaseUrl,
      onStatusChange: setPreviewStatus,
      onError: setPreviewError,
    });
  };

  const primaryVoiceObj =
    voices.find((v) => v.id === prefs.voice) ?? { id: prefs.voice, name: prefs.voice };
  const blendVoiceObj =
    voices.find((v) => v.id === prefs.blendVoice) ?? {
      id: prefs.blendVoice,
      name: prefs.blendVoice,
    };

  const primaryLabel = formatVoiceLabel(primaryVoiceObj, false);
  const blendLabel = formatVoiceLabel(blendVoiceObj, false);

  const highlightModes: Array<{ value: HighlightMode; label: string }> = [
    { value: 'cumulative', label: 'Cumulative' },
    { value: 'active-word', label: 'Word' },
    { value: 'focus-sentence', label: 'Focus' },
  ];

  const adjustSpeed = (delta: number) => {
    const next = Math.min(2.0, Math.max(0.7, Number((prefs.speed + delta).toFixed(2))));
    onChange({ speed: next });
  };

  return (
    <div
      className="animate-sheet-in sm:animate-popover-in flex max-h-[78dvh] w-full flex-col overflow-hidden rounded-t-3xl border-t border-x text-sm sm:max-h-[calc(100dvh-7.5rem)] sm:w-[344px] sm:rounded-2xl sm:border"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        boxShadow: 'var(--shadow-popover)',
        color: 'var(--text-ui)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Sticky Header (with drag pill & close button on mobile) */}
      <div
        className="shrink-0 border-b px-4 pb-3 pt-2.5 sm:border-b-0 sm:pb-0 sm:pt-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div
          className="mx-auto mb-2.5 h-1 w-9 rounded-full opacity-40 sm:hidden"
          style={{ backgroundColor: 'var(--text-muted)' }}
        />
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-medium">
            <SlidersHorizontal className="h-4 w-4" style={{ color: 'var(--accent)' }} />
            <span>Voice &amp; Playback</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenFullSettings}
              className="text-xs font-medium transition hover:opacity-80"
              style={{ color: 'var(--accent)' }}
            >
              All settings
            </button>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-white/10 sm:hidden"
                style={{ color: 'var(--text-muted)' }}
                aria-label="Close voice and playback settings"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="reader-scroll overscroll-contain flex-1 overflow-y-auto p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pt-3.5 sm:pb-4">
      <div className="space-y-3.5">
        {/* Primary Voice */}
        <div>
          <label
            htmlFor="primary-voice"
            className="mb-1.5 block text-xs font-medium"
            style={{ color: 'var(--text-muted)' }}
          >
            Voice
          </label>
          <div className="flex items-center gap-2">
            <select
              id="primary-voice"
              value={prefs.voice}
              onChange={(e) => onChange({ voice: e.target.value })}
              className="min-w-0 flex-1 rounded-xl border px-3 py-2 text-sm outline-none transition focus:border-[var(--accent)]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-ui)',
              }}
            >
              <VoiceOptions
                groups={voiceGroups}
                showVoiceDetails={prefs.showVoiceDetails}
              />
            </select>

            <button
              type="button"
              onClick={handleTogglePreview}
              className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl border transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
              style={{
                backgroundColor:
                  previewStatus !== 'idle' ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                borderColor:
                  previewStatus !== 'idle' ? 'var(--accent)' : 'var(--border-strong)',
                color: previewStatus !== 'idle' ? 'var(--accent)' : 'var(--text-ui)',
              }}
              title={
                previewStatus === 'playing'
                  ? 'Stop preview'
                  : prefs.blendEnabled
                    ? 'Preview blended voice'
                    : 'Preview voice'
              }
              aria-label="Preview voice"
            >
              {previewStatus === 'loading' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : previewStatus === 'playing' ? (
                <Square className="h-3.5 w-3.5 fill-current" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
          </div>
          {previewError && (
            <div className="mt-1 text-[11px] text-red-400">{previewError}</div>
          )}
        </div>

        {/* Kokoro Voice Blending */}
        <div
          className="rounded-xl border p-3"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-medium">
              <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
              Blend second voice
            </span>
            <ToggleSwitch
              checked={prefs.blendEnabled}
              onChange={(checked) => onChange({ blendEnabled: checked })}
              ariaLabel="Blend second voice"
            />
          </div>

          {prefs.blendEnabled && (
            <div className="mt-2.5 space-y-2.5">
              <select
                value={prefs.blendVoice}
                onChange={(e) => onChange({ blendVoice: e.target.value })}
                className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-ui)',
                }}
              >
                <VoiceOptions
                  groups={voiceGroups}
                  showVoiceDetails={prefs.showVoiceDetails}
                />
              </select>

              <div>
                <div
                  className="mb-1.5 flex justify-between text-[11px]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <span>
                    {Math.round(prefs.blendRatio * 100)}% {primaryLabel}
                  </span>
                  <span>
                    {Math.round((1 - prefs.blendRatio) * 100)}% {blendLabel}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={0.9}
                  step={0.1}
                  value={prefs.blendRatio}
                  onChange={(e) => onChange({ blendRatio: Number(e.target.value) })}
                  className="reader-slider w-full"
                />
                {prefs.showVoiceDetails && (
                  <div
                    className="mt-1 text-right font-mono text-[10px] opacity-75"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {effectiveVoice}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Reading Speed Stepper + Presets */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
              Speed
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => adjustSpeed(-0.05)}
                disabled={prefs.speed <= 0.7}
                className="flex h-6 w-6 items-center justify-center rounded-md border transition hover:bg-white/10 disabled:opacity-30"
                style={{ borderColor: 'var(--border-subtle)' }}
                aria-label="Slower"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span
                className="min-w-[44px] text-center font-mono text-xs font-semibold"
                style={{ color: 'var(--accent)' }}
              >
                {prefs.speed.toFixed(2).replace(/\.00$/, '.0')}×
              </span>
              <button
                type="button"
                onClick={() => adjustSpeed(0.05)}
                disabled={prefs.speed >= 2.0}
                className="flex h-6 w-6 items-center justify-center rounded-md border transition hover:bg-white/10 disabled:opacity-30"
                style={{ borderColor: 'var(--border-subtle)' }}
                aria-label="Faster"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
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

        {/* Highlight Style */}
        <div>
          <div className="mb-1.5 text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Highlight style
          </div>
          <div
            className="grid grid-cols-3 gap-1 rounded-xl p-1"
            style={{ backgroundColor: 'var(--bg-canvas)' }}
          >
            {highlightModes.map((mode) => {
              const active = prefs.highlightMode === mode.value;
              return (
                <button
                  key={mode.value}
                  type="button"
                  onClick={() => onChange({ highlightMode: mode.value })}
                  className="rounded-lg py-1.5 text-xs font-medium transition"
                  style={{
                    backgroundColor: active ? 'var(--bg-surface-hover)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--text-muted)',
                  }}
                >
                  {mode.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Paragraph Pause Presets */}
        <div>
          <div className="mb-1.5 text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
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

        {/* Sleep Timer Stepper + Presets */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
              <Moon className="h-3.5 w-3.5" style={{ color: sleepTimerMode !== 'off' ? 'var(--accent)' : 'var(--text-muted)' }} />
              <span>Sleep timer</span>
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onAdjustSleepTimer(-SLEEP_STEP_MINUTES)}
                disabled={sleepTimerMode === 'off' || sleepTimerMode === 'chapter'}
                className="flex h-6 w-6 items-center justify-center rounded-md border transition hover:bg-white/10 disabled:opacity-30"
                style={{ borderColor: 'var(--border-subtle)' }}
                title={`Decrease by ${SLEEP_STEP_MINUTES} minutes`}
                aria-label={`Decrease sleep timer by ${SLEEP_STEP_MINUTES} minutes`}
              >
                <Minus className="h-3 w-3" />
              </button>
              <span
                className="min-w-[54px] text-center font-mono text-xs font-semibold"
                style={{
                  color: sleepTimerMode !== 'off' ? 'var(--accent)' : 'var(--text-muted)',
                }}
              >
                {sleepTimerMode === 'chapter'
                  ? 'End'
                  : sleepRemainingLabel ?? 'Off'}
              </span>
              <button
                type="button"
                onClick={() => onAdjustSleepTimer(SLEEP_STEP_MINUTES)}
                disabled={
                  sleepRemainingSec !== null &&
                  sleepRemainingSec >= MAX_SLEEP_MINUTES * 60
                }
                className="flex h-6 w-6 items-center justify-center rounded-md border transition hover:bg-white/10 disabled:opacity-30"
                style={{ borderColor: 'var(--border-subtle)' }}
                title={`Increase by ${SLEEP_STEP_MINUTES} minutes`}
                aria-label={`Increase sleep timer by ${SLEEP_STEP_MINUTES} minutes`}
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          </div>
          <div
            className="grid grid-cols-5 gap-1 rounded-xl p-1"
            style={{ backgroundColor: 'var(--bg-canvas)' }}
          >
            {(
              [
                { id: 'off', label: 'Off' },
                { id: '15', label: '15m' },
                { id: '30', label: '30m' },
                { id: '60', label: '1h' },
                { id: 'chapter', label: 'End' },
              ] as Array<{ id: Exclude<SleepTimerMode, 'custom'>; label: string }>
            ).map((opt) => {
              const active = sleepTimerMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSleepTimerChange(opt.id)}
                  className="rounded-lg py-1.5 text-xs font-medium transition"
                  style={{
                    backgroundColor: active ? 'var(--bg-surface-hover)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--text-muted)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Auto-scroll Toggle */}
        <div
          className="flex items-center justify-between rounded-xl border px-3 py-2.5"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-canvas)',
          }}
        >
          <span className="text-xs font-medium">Auto-scroll while reading</span>
          <ToggleSwitch
            checked={prefs.autoScroll}
            onChange={(checked) => onChange({ autoScroll: checked })}
            ariaLabel="Auto-scroll while reading"
          />
        </div>
      </div>
      </div>
    </div>
  );
}
