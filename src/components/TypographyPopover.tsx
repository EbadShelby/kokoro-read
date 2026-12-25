import { Minus, Plus, Type } from 'lucide-react';
import type {
  FontFamily,
  ReaderPreferences,
  ReaderTheme,
} from '../../shared/types';

interface TypographyPopoverProps {
  prefs: ReaderPreferences;
  onChange: (patch: Partial<ReaderPreferences>) => void;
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

const FONTS: Array<{ id: FontFamily; label: string; className: string }> = [
  { id: 'sans', label: 'Sans', className: 'font-reader-sans' },
  { id: 'serif', label: 'Serif', className: 'font-reader-serif' },
  { id: 'hyperlegible', label: 'Clear', className: 'font-reader-hyperlegible' },
  { id: 'mono', label: 'Mono', className: 'font-reader-mono' },
];

export function TypographyPopover({ prefs, onChange }: TypographyPopoverProps) {
  return (
    <div
      className="w-[320px] max-w-[calc(100vw-2rem)] rounded-2xl border p-4 text-sm"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        boxShadow: 'var(--shadow-popover)',
        color: 'var(--text-ui)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="mb-3 flex items-center gap-2 font-medium">
        <Type className="h-4 w-4" style={{ color: 'var(--accent)' }} />
        <span>Display & Typography</span>
      </div>

      <div className="space-y-4">
        {/* Theme Swatches */}
        <div>
          <div className="mb-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
            Theme
          </div>
          <div className="grid grid-cols-4 gap-2">
            {THEMES.map((t) => {
              const active = prefs.theme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onChange({ theme: t.id })}
                  className="flex flex-col items-center gap-1.5 rounded-xl border p-2 transition"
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
        </div>

        {/* Font Family */}
        <div>
          <div className="mb-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
            Font
          </div>
          <div
            className="grid grid-cols-4 gap-1 rounded-xl p-1"
            style={{ backgroundColor: 'var(--bg-canvas)' }}
          >
            {FONTS.map((f) => {
              const active = prefs.fontFamily === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => onChange({ fontFamily: f.id })}
                  className={`rounded-lg py-1.5 text-xs font-medium transition ${f.className}`}
                  style={{
                    backgroundColor: active ? 'var(--bg-surface-hover)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--text-muted)',
                  }}
                >
                  {f.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Font Size */}
        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span style={{ color: 'var(--text-muted)' }}>Text size</span>
            <span className="font-mono">{prefs.fontSize}px</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onChange({ fontSize: Math.max(16, prefs.fontSize - 2) })}
              className="flex h-8 w-8 items-center justify-center rounded-lg border transition hover:opacity-80"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
              aria-label="Decrease font size"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <input
              type="range"
              min={16}
              max={34}
              step={1}
              value={prefs.fontSize}
              onChange={(e) => onChange({ fontSize: Number(e.target.value) })}
              className="reader-slider flex-1"
            />
            <button
              type="button"
              onClick={() => onChange({ fontSize: Math.min(34, prefs.fontSize + 2) })}
              className="flex h-8 w-8 items-center justify-center rounded-lg border transition hover:opacity-80"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
              aria-label="Increase font size"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Line Spacing */}
        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span style={{ color: 'var(--text-muted)' }}>Line spacing</span>
            <span className="font-mono">{prefs.lineHeight.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={1.4}
            max={2.15}
            step={0.05}
            value={prefs.lineHeight}
            onChange={(e) => onChange({ lineHeight: Number(e.target.value) })}
            className="reader-slider w-full"
          />
        </div>

        {/* Reading Width */}
        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span style={{ color: 'var(--text-muted)' }}>Column width</span>
            <span className="font-mono">{prefs.maxWidth}px</span>
          </div>
          <input
            type="range"
            min={500}
            max={860}
            step={20}
            value={prefs.maxWidth}
            onChange={(e) => onChange({ maxWidth: Number(e.target.value) })}
            className="reader-slider w-full"
          />
        </div>
      </div>
    </div>
  );
}
