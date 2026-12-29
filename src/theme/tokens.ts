import { Platform } from 'react-native';

export type ColorScheme = 'light' | 'dark';

export interface Palette {
  background: string;
  grouped: string;
  elevated: string;
  secondaryFill: string;
  label: string;
  secondaryLabel: string;
  tertiaryLabel: string;
  separator: string;
  tint: string;
  tintOnFilled: string;
  red: string;
  green: string;
  orange: string;
  yellow: string;
  blue: string;
  indigo: string;
  purple: string;
  pink: string;
  teal: string;
  gray: string;
  blur: 'light' | 'dark';
  overlay: string;
}

// Monochrome (Linear / shadcn neutral): `tint` is the primary (black in light, white in dark). Color is only for meaning.
export const palettes: Record<ColorScheme, Palette> = {
  light: {
    background: '#F7F8F8',
    grouped: '#FFFFFF',
    elevated: '#FFFFFF',
    secondaryFill: '#F3F4F5',
    label: '#282A30',
    secondaryLabel: '#6F6E77',
    tertiaryLabel: '#B4B8BF',
    separator: '#E6E6E6',
    tint: '#000000',
    tintOnFilled: '#FFFFFF',
    red: '#EB5757',
    green: '#4CB782',
    orange: '#AB6B2E',
    yellow: '#FFCC00',
    blue: '#007AFF',
    indigo: '#5856D6',
    purple: '#AF52DE',
    pink: '#FF2D55',
    teal: '#30B0C7',
    gray: '#8A8F98',
    blur: 'light',
    overlay: 'rgba(0,0,0,0.4)',
  },
  dark: {
    background: '#08090A',
    grouped: '#111213',
    elevated: '#2A2B2F',
    secondaryFill: '#1C1C1F',
    label: '#F7F8F8',
    secondaryLabel: '#8A8F98',
    tertiaryLabel: '#62666E',
    separator: '#26272B',
    tint: '#FFFFFF',
    tintOnFilled: '#000000',
    red: '#FF6363',
    green: '#4CB782',
    orange: '#F2994A',
    yellow: '#FFD60A',
    blue: '#0A84FF',
    indigo: '#5E5CE6',
    purple: '#BF5AF2',
    pink: '#FF375F',
    teal: '#40C8E0',
    gray: '#8A8F98',
    blur: 'dark',
    overlay: 'rgba(0,0,0,0.6)',
  },
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 } as const;
export const radii = { sm: 6, md: 8, lg: 10, xl: 14 } as const;

export const fontFamily = Platform.select({
  web: '-apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, system-ui, sans-serif',
  default: 'System',
}) as string;

export const typography = {
  largeTitle: { fontSize: 30, lineHeight: 36, fontWeight: '700', letterSpacing: -0.5 },
  title1: { fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.4 },
  title2: { fontSize: 19, lineHeight: 24, fontWeight: '600', letterSpacing: -0.3 },
  title3: { fontSize: 17, lineHeight: 22, fontWeight: '600', letterSpacing: -0.2 },
  headline: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 22, fontWeight: '400' },
  callout: { fontSize: 15, lineHeight: 20, fontWeight: '400' },
  subhead: { fontSize: 14, lineHeight: 20, fontWeight: '400' },
  footnote: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
  caption: { fontSize: 12, lineHeight: 15, fontWeight: '400' },
} as const;

export type TypographyVariant = keyof typeof typography;

/** iOS system colors usable by the ColorPicker for category colors. */
export const categoryColors = [
  '#FF3B30',
  '#FF9500',
  '#FFCC00',
  '#34C759',
  '#30B0C7',
  '#007AFF',
  '#5856D6',
  '#AF52DE',
  '#FF2D55',
  '#A2845E',
  '#8E8E93',
  '#00C7BE',
] as const;

export const MAX_CONTENT_WIDTH = 720;
export const WIDE_BREAKPOINT = 1024;
export const MIN_TOUCH = 44;
