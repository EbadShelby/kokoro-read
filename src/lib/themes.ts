import type { ReaderTheme } from '../../shared/types';

export interface ThemeVariant {
  id: ReaderTheme;
  label: string;
  bg: string;
  text: string;
  accent: string;
}

export interface ThemeFamily {
  id: string;
  label: string;
  defaultThemeId: ReaderTheme;
  variants: ThemeVariant[];
}

export const THEME_FAMILIES: ThemeFamily[] = [
  {
    id: 'warm-dark',
    label: 'Warm',
    defaultThemeId: 'warm-dark',
    variants: [
      { id: 'warm-dark', label: 'Warm', bg: '#1f1c18', text: '#969086', accent: '#4ca8f7' },
    ],
  },
  {
    id: 'amoled',
    label: 'Black',
    defaultThemeId: 'amoled',
    variants: [
      { id: 'amoled', label: 'Black', bg: '#09090b', text: '#7e7e88', accent: '#5ab3ff' },
    ],
  },
  {
    id: 'sepia',
    label: 'Sepia',
    defaultThemeId: 'sepia',
    variants: [
      { id: 'sepia', label: 'Sepia', bg: '#f4ecd8', text: '#857662', accent: '#155db3' },
    ],
  },
  {
    id: 'light',
    label: 'Light',
    defaultThemeId: 'light',
    variants: [
      { id: 'light', label: 'Light', bg: '#faf9f6', text: '#838079', accent: '#1565d8' },
    ],
  },
  {
    id: 'catppuccin',
    label: 'Catppuccin',
    defaultThemeId: 'catppuccin-mocha',
    variants: [
      {
        id: 'catppuccin-mocha',
        label: 'Mocha (Dark)',
        bg: '#1e1e2e',
        text: '#858ca6',
        accent: '#74b0ff',
      },
      {
        id: 'catppuccin-macchiato',
        label: 'Macchiato (Medium Dark)',
        bg: '#24273a',
        text: '#858da8',
        accent: '#74abff',
      },
      {
        id: 'catppuccin-frappe',
        label: 'Frappé (Soft Dark)',
        bg: '#303446',
        text: '#8c94b0',
        accent: '#7ab0ff',
      },
      {
        id: 'catppuccin-latte',
        label: 'Latte (Light)',
        bg: '#eff1f5',
        text: '#82869c',
        accent: '#175ce6',
      },
    ],
  },
  {
    id: 'dracula',
    label: 'Dracula',
    defaultThemeId: 'dracula',
    variants: [
      { id: 'dracula', label: 'Dracula', bg: '#282a36', text: '#8890ab', accent: '#8be9fd' },
    ],
  },
  {
    id: 'nord',
    label: 'Nord',
    defaultThemeId: 'nord',
    variants: [
      { id: 'nord', label: 'Nord', bg: '#2e3440', text: '#838fa6', accent: '#78d2eb' },
    ],
  },
  {
    id: 'gruvbox',
    label: 'Gruvbox',
    defaultThemeId: 'gruvbox-dark',
    variants: [
      {
        id: 'gruvbox-dark',
        label: 'Dark',
        bg: '#282828',
        text: '#887c6e',
        accent: '#d8a657',
      },
      {
        id: 'gruvbox-light',
        label: 'Light',
        bg: '#fbf1c7',
        text: '#8e7f6d',
        accent: '#a5640f',
      },
    ],
  },
];

export function findThemeFamily(themeId: ReaderTheme): ThemeFamily {
  return (
    THEME_FAMILIES.find((fam) => fam.variants.some((v) => v.id === themeId)) ??
    THEME_FAMILIES[0]
  );
}
