import { Minus, Plus, X } from 'lucide-react';
import type { ReaderPreferences } from '../../shared/types';
import { READER_FONTS } from '../lib/fonts';
import { ThemePicker } from './ThemePicker';

interface TypographyPopoverProps {
  prefs: ReaderPreferences;
  onChange: (patch: Partial<ReaderPreferences>) => void;
  onClose?: () => void;
}

const FONT_SIZE_STEPS = [16, 18, 20, 22, 24, 27, 30, 34];

const LINE_SPACING_PRESETS = [
  { id: 'compact', label: 'Compact', value: 1.48 },
  { id: 'normal', label: 'Normal', value: 1.72 },
  { id: 'relaxed', label: 'Relaxed', value: 2.0 },
] as const;

const WIDTH_PRESETS = [
  { id: 'narrow', label: 'Narrow', value: 540 },
  { id: 'comfortable', label: 'Comfortable', value: 660 },
  { id: 'wide', label: 'Wide', value: 820 },
] as const;

function closestIndex(value: number, values: readonly number[]): number {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < values.length; i++) {
    const d = Math.abs(values[i] - value);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function SpacingIcon({ gap }: { gap: 'compact' | 'normal' | 'relaxed' }) {
  const ys = gap === 'compact' ? [4, 8, 12] : gap === 'normal' ? [3, 8, 13] : [2, 8, 14];
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      {ys.map((y) => (
        <rect
          key={y}
          x="2"
          y={y - 0.75}
          width="12"
          height="1.5"
          rx="0.75"
          fill="currentColor"
        />
      ))}
    </svg>
  );
}

function WidthIcon({ width }: { width: 'narrow' | 'comfortable' | 'wide' }) {
  const w = width === 'narrow' ? 7 : width === 'comfortable' ? 11 : 14;
  const x = (16 - w) / 2;
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x={x} y="3.25" width={w} height="1.5" rx="0.75" fill="currentColor" />
      <rect x={x} y="7.25" width={w} height="1.5" rx="0.75" fill="currentColor" />
      <rect x={x} y="11.25" width={w * 0.75} height="1.5" rx="0.75" fill="currentColor" />
    </svg>
  );
}

export function TypographyPopover({ prefs, onChange, onClose }: TypographyPopoverProps) {
  const sizeIdx = closestIndex(prefs.fontSize, FONT_SIZE_STEPS);
  const spacingIdx = closestIndex(
    prefs.lineHeight,
    LINE_SPACING_PRESETS.map((p) => p.value),
  );
  const widthIdx = closestIndex(
    prefs.maxWidth,
    WIDTH_PRESETS.map((p) => p.value),
  );

  return (
    <div
      className="animate-sheet-in sm:animate-popover-in flex max-h-[78dvh] w-full flex-col overflow-hidden rounded-t-3xl border-t border-x text-sm sm:max-h-[calc(100dvh-7.5rem)] sm:w-[336px] sm:rounded-2xl sm:border"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        boxShadow: 'var(--shadow-popover)',
        color: 'var(--text-ui)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Mobile Bottom Sheet Handle + Header */}
      <div
        className="shrink-0 border-b px-4 pb-2.5 pt-2.5 sm:hidden"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div
          className="mx-auto mb-2.5 h-1 w-9 rounded-full opacity-40"
          style={{ backgroundColor: 'var(--text-muted)' }}
        />
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">Appearance</span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-white/10"
              style={{ color: 'var(--text-muted)' }}
              aria-label="Close appearance settings"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div className="reader-scroll overscroll-contain flex-1 overflow-y-auto p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pb-4">
      <div className="space-y-4">
        {/* Theme Family Swatches + Flavor Dropdown */}
        <div>
          <div className="mb-2 text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Theme
          </div>
          <ThemePicker
            value={prefs.theme}
            onChange={(theme) => onChange({ theme })}
          />
        </div>

        {/* Font Family (10 curated reading fonts in a 2x5 live-preview grid) */}
        <div>
          <div className="mb-2 text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Typeface
          </div>
          <div
            className="grid grid-cols-2 gap-1 rounded-xl p-1"
            style={{ backgroundColor: 'var(--bg-canvas)' }}
          >
            {READER_FONTS.map((f) => {
              const active = prefs.fontFamily === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => onChange({ fontFamily: f.id })}
                  className="truncate rounded-lg px-2.5 py-1.5 text-left text-[13px] transition hover:opacity-90"
                  style={{
                    fontFamily: f.cssFamily,
                    backgroundColor: active ? 'var(--bg-surface-hover)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--text-ui)',
                    fontWeight: active ? 600 : 400,
                  }}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Text Size Stepper */}
        <div>
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-medium" style={{ color: 'var(--text-muted)' }}>
              Text size
            </span>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {sizeIdx <= 1 ? 'Small' : sizeIdx <= 3 ? 'Default' : sizeIdx <= 5 ? 'Large' : 'Extra large'}
            </span>
          </div>
          <div
            className="flex items-center justify-between gap-2 rounded-xl border p-1.5"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <button
              type="button"
              disabled={sizeIdx <= 0}
              onClick={() => onChange({ fontSize: FONT_SIZE_STEPS[Math.max(0, sizeIdx - 1)] })}
              className="flex h-8 w-10 items-center justify-center rounded-lg transition hover:bg-white/10 disabled:opacity-30"
              aria-label="Decrease text size"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>

            <div className="flex flex-1 items-center justify-center gap-1.5">
              {FONT_SIZE_STEPS.map((step, i) => {
                const active = i === sizeIdx;
                return (
                  <button
                    key={step}
                    type="button"
                    onClick={() => onChange({ fontSize: step })}
                    aria-label={`Set text size ${step}px`}
                    className="flex h-6 items-center justify-center px-0.5"
                  >
                    <span
                      className="rounded-full transition-all"
                      style={{
                        width: active ? '8px' : '5px',
                        height: active ? '8px' : '5px',
                        backgroundColor:
                          i <= sizeIdx ? 'var(--accent)' : 'var(--border-strong)',
                      }}
                    />
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={sizeIdx >= FONT_SIZE_STEPS.length - 1}
              onClick={() =>
                onChange({
                  fontSize: FONT_SIZE_STEPS[Math.min(FONT_SIZE_STEPS.length - 1, sizeIdx + 1)],
                })
              }
              className="flex h-8 w-10 items-center justify-center rounded-lg transition hover:bg-white/10 disabled:opacity-30"
              aria-label="Increase text size"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Line Spacing Presets */}
        <div>
          <div className="mb-2 text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Line spacing
          </div>
          <div
            className="grid grid-cols-3 gap-1 rounded-xl p-1"
            style={{ backgroundColor: 'var(--bg-canvas)' }}
          >
            {LINE_SPACING_PRESETS.map((preset, i) => {
              const active = i === spacingIdx;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onChange({ lineHeight: preset.value })}
                  className="flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition"
                  style={{
                    backgroundColor: active ? 'var(--bg-surface-hover)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--text-muted)',
                  }}
                >
                  <SpacingIcon gap={preset.id} />
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Reading Width Presets */}
        <div>
          <div className="mb-2 text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Page width
          </div>
          <div
            className="grid grid-cols-3 gap-1 rounded-xl p-1"
            style={{ backgroundColor: 'var(--bg-canvas)' }}
          >
            {WIDTH_PRESETS.map((preset, i) => {
              const active = i === widthIdx;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onChange({ maxWidth: preset.value })}
                  className="flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition"
                  style={{
                    backgroundColor: active ? 'var(--bg-surface-hover)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--text-muted)',
                  }}
                >
                  <WidthIcon width={preset.id} />
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}
