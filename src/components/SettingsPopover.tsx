import { SlidersHorizontal, Sparkles } from 'lucide-react';
import type {
  HighlightMode,
  KokoroVoiceInfo,
  ReaderPreferences,
} from '../../shared/types';
import { buildVoiceSpec } from '../lib/storage';
import { formatVoiceLabel, getGroupedVoices, type VoiceGroup } from '../lib/voices';

interface SettingsPopoverProps {
  prefs: ReaderPreferences;
  voices: KokoroVoiceInfo[];
  onChange: (patch: Partial<ReaderPreferences>) => void;
  onOpenFullSettings: () => void;
}

const SPEED_PRESETS = [0.85, 1.0, 1.25, 1.5, 1.75];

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
  onChange,
  onOpenFullSettings,
}: SettingsPopoverProps) {
  const voiceGroups = getGroupedVoices(voices, {
    includeOtherLanguages: prefs.showOtherLanguages,
    alwaysIncludeIds: [prefs.voice, prefs.blendVoice],
  });
  const effectiveVoice = buildVoiceSpec(prefs);

  const highlightModes: Array<{ value: HighlightMode; label: string }> = [
    { value: 'cumulative', label: 'Cumulative' },
    { value: 'active-word', label: 'Word' },
    { value: 'focus-sentence', label: 'Focus' },
  ];

  return (
    <div
      className="w-[340px] max-w-[calc(100vw-2rem)] rounded-2xl border p-4 text-sm"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        boxShadow: 'var(--shadow-popover)',
        color: 'var(--text-ui)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2 font-medium">
          <SlidersHorizontal className="h-4 w-4" style={{ color: 'var(--accent)' }} />
          <span>Voice &amp; Reading</span>
        </div>
        <button
          type="button"
          onClick={onOpenFullSettings}
          className="text-xs font-medium transition hover:opacity-80"
          style={{ color: 'var(--accent)' }}
        >
          All settings
        </button>
      </div>

      <div className="space-y-3">
        {/* Primary Voice */}
        <div>
          <label
            htmlFor="primary-voice"
            className="mb-1 block text-xs font-medium"
            style={{ color: 'var(--text-muted)' }}
          >
            Voice
          </label>
          <select
            id="primary-voice"
            value={prefs.voice}
            onChange={(e) => onChange({ voice: e.target.value })}
            className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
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
        </div>

        {/* Kokoro Voice Blending */}
        <div
          className="rounded-xl border p-2.5"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <label className="flex cursor-pointer items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-medium">
              <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
              Blend second voice
            </span>
            <input
              type="checkbox"
              checked={prefs.blendEnabled}
              onChange={(e) => onChange({ blendEnabled: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>

          {prefs.blendEnabled && (
            <div className="mt-2.5 space-y-2">
              <select
                value={prefs.blendVoice}
                onChange={(e) => onChange({ blendVoice: e.target.value })}
                className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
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
                  className="mb-1 flex justify-between text-[11px]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <span>{Math.round(prefs.blendRatio * 100)}% primary</span>
                  {prefs.showVoiceDetails && (
                    <span className="font-mono opacity-80">{effectiveVoice}</span>
                  )}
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
              </div>
            </div>
          )}
        </div>

        {/* Speed */}
        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span style={{ color: 'var(--text-muted)' }}>Reading speed</span>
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
          <div className="mt-1.5 flex gap-1">
            {SPEED_PRESETS.map((preset) => {
              const active = Math.abs(prefs.speed - preset) < 0.02;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onChange({ speed: preset })}
                  className="flex-1 rounded-lg py-1 text-xs font-medium transition"
                  style={{
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                    color: active ? 'var(--accent)' : 'var(--text-muted)',
                    border: `1px solid ${active ? 'var(--accent)' : 'var(--border-subtle)'}`,
                  }}
                >
                  {preset}×
                </button>
              );
            })}
          </div>
        </div>

        {/* Highlight Mode */}
        <div>
          <div className="mb-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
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

        {/* Paragraph Pause & Auto-scroll */}
        <div className="grid grid-cols-2 gap-3 pt-1">
          <div>
            <div className="mb-1 flex justify-between text-xs">
              <span style={{ color: 'var(--text-muted)' }}>Para pause</span>
              <span className="font-mono text-[11px]">{prefs.paragraphPauseMs}ms</span>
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

          <label
            className="flex cursor-pointer items-center justify-between rounded-xl border px-2.5 py-2 text-xs"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-canvas)',
            }}
          >
            <span>Auto-scroll</span>
            <input
              type="checkbox"
              checked={prefs.autoScroll}
              onChange={(e) => onChange({ autoScroll: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>
        </div>
      </div>
    </div>
  );
}
