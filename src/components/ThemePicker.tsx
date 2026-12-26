import { Check } from 'lucide-react';
import type { ReaderTheme } from '../../shared/types';
import { findThemeFamily, THEME_FAMILIES } from '../lib/themes';

interface ThemePickerProps {
  value: ReaderTheme;
  onChange: (theme: ReaderTheme) => void;
}

export function ThemePicker({ value, onChange }: ThemePickerProps) {
  const activeFamily = findThemeFamily(value);

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
        {THEME_FAMILIES.map((family) => {
          const isSelected = family.id === activeFamily.id;
          const previewVariant =
            (isSelected
              ? family.variants.find((v) => v.id === value)
              : family.variants[0]) ?? family.variants[0];

          return (
            <button
              key={family.id}
              type="button"
              onClick={() => {
                if (!isSelected) {
                  onChange(family.defaultThemeId);
                }
              }}
              className="relative flex flex-col items-center gap-1 rounded-xl border px-0.5 py-2 transition hover:opacity-90 sm:px-1"
              style={{
                backgroundColor: previewVariant.bg,
                borderColor: isSelected ? previewVariant.accent : 'var(--border-strong)',
                boxShadow: isSelected ? `0 0 0 1px ${previewVariant.accent}` : 'none',
              }}
              title={
                family.variants.length > 1
                  ? `${family.label} (${family.variants.length} variants)`
                  : family.label
              }
            >
              {isSelected && (
                <span
                  className="absolute right-1.5 top-1.5 flex h-3.5 w-3.5 items-center justify-center rounded-full"
                  style={{
                    backgroundColor: previewVariant.accent,
                    color: 'var(--accent-contrast)',
                  }}
                >
                  <Check className="h-2.5 w-2.5 stroke-[3]" />
                </span>
              )}
              <span
                className="text-sm font-semibold"
                style={{ color: previewVariant.accent }}
              >
                Aa
              </span>
              <span
                className="max-w-full truncate text-[10px] font-medium tracking-tight sm:text-[10.5px]"
                style={{ color: previewVariant.text }}
              >
                {family.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Variant Dropdown when selected family has multiple flavors (Catppuccin, Gruvbox) */}
      {activeFamily.variants.length > 1 && (
        <div className="flex items-center justify-between gap-3">
          <label
            htmlFor="theme-variant-select"
            className="shrink-0 text-xs font-medium"
            style={{ color: 'var(--text-muted)' }}
          >
            {activeFamily.label} flavor
          </label>
          <select
            id="theme-variant-select"
            value={value}
            onChange={(e) => onChange(e.target.value as ReaderTheme)}
            className="min-w-0 flex-1 rounded-xl border px-2.5 py-1.5 text-xs outline-none transition focus:border-[var(--accent)]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-ui)',
            }}
          >
            {activeFamily.variants.map((variant) => (
              <option key={variant.id} value={variant.id}>
                {variant.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
