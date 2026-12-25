import type { FontFamily } from '../../shared/types';

export interface ReaderFont {
  id: FontFamily;
  label: string;
  category: 'Sans' | 'Serif' | 'Mono';
  cssFamily: string;
}

export const READER_FONTS: ReaderFont[] = [
  {
    id: 'sans',
    label: 'Inter',
    category: 'Sans',
    cssFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  {
    id: 'lexend',
    label: 'Lexend',
    category: 'Sans',
    cssFamily: '"Lexend", "Inter", system-ui, sans-serif',
  },
  {
    id: 'hyperlegible',
    label: 'Atkinson',
    category: 'Sans',
    cssFamily: '"Atkinson Hyperlegible Next", "Inter", system-ui, sans-serif',
  },
  {
    id: 'source-sans',
    label: 'Source Sans',
    category: 'Sans',
    cssFamily: '"Source Sans 3", "Inter", system-ui, sans-serif',
  },
  {
    id: 'literata',
    label: 'Literata',
    category: 'Serif',
    cssFamily: '"Literata", Georgia, "Times New Roman", serif',
  },
  {
    id: 'serif',
    label: 'Lora',
    category: 'Serif',
    cssFamily: '"Lora", Georgia, "Times New Roman", serif',
  },
  {
    id: 'merriweather',
    label: 'Merriweather',
    category: 'Serif',
    cssFamily: '"Merriweather", Georgia, "Times New Roman", serif',
  },
  {
    id: 'newsreader',
    label: 'Newsreader',
    category: 'Serif',
    cssFamily: '"Newsreader", Georgia, "Times New Roman", serif',
  },
  {
    id: 'garamond',
    label: 'EB Garamond',
    category: 'Serif',
    cssFamily: '"EB Garamond", Garamond, Georgia, serif',
  },
  {
    id: 'mono',
    label: 'JetBrains Mono',
    category: 'Mono',
    cssFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
  },
];

const FONT_MAP = new Map<FontFamily, ReaderFont>(
  READER_FONTS.map((font) => [font.id, font]),
);

export function getFontCssFamily(id: FontFamily): string {
  return (FONT_MAP.get(id) ?? READER_FONTS[0]).cssFamily;
}
