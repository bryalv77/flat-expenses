import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { Platform, useColorScheme } from 'react-native';

import { useUiStore } from '@/lib/uiStore';

import { palettes, type ColorScheme, type Palette } from './tokens';

export * from './tokens';

export type ThemeMode = 'system' | 'light' | 'dark';

interface ThemeValue {
  scheme: ColorScheme;
  colors: Palette;
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeValue | null>(null);

const subscribeNever = () => () => {};

export function ThemeProvider({ children }: { children: ReactNode }) {
  const systemScheme = useColorScheme();
  // The static web export is always rendered light. Until hydration is done, ignore the browser preference so the
  // first client render matches the static HTML; the real scheme is applied right after (no hydration mismatch).
  const isClient = useSyncExternalStore(subscribeNever, () => true, () => false);
  const system = isClient ? systemScheme : 'light';
  const mode = useUiStore((s) => s.themeMode);
  const setMode = useUiStore((s) => s.setThemeMode);

  const value = useMemo<ThemeValue>(() => {
    const scheme: ColorScheme = mode === 'system' ? (system === 'dark' ? 'dark' : 'light') : mode;
    return { scheme, colors: palettes[scheme], mode, setMode };
  }, [mode, system, setMode]);

  // iOS Safari paints the page behind the keyboard (and overscroll) with the document background, not the RN root.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    for (const el of [document.documentElement, document.body]) {
      el.style.backgroundColor = value.colors.background;
      el.style.colorScheme = value.scheme;
    }
  }, [value]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>');
  return ctx;
}
