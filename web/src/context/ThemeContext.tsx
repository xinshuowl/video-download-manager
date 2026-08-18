import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';

export type Theme = 'light' | 'dark' | 'system';

interface ThemeContextValue {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  isDark: boolean;
}

const STORAGE_KEY = 'vdm-theme';
const ThemeContext = createContext<ThemeContextValue | null>(null);

function systemPrefersDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    /* ignore unavailable storage */
  }
  return 'system';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(initialTheme);
  const [isDark, setIsDark] = useState(() => {
    const initial = initialTheme();
    return initial === 'system' ? systemPrefersDark() : initial === 'dark';
  });
  const userChanged = useRef(false);

  const storeTheme = useCallback((next: Theme) => {
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore unavailable storage */
    }
  }, []);

  const setTheme = useCallback(
    (next: Theme) => {
      userChanged.current = true;
      storeTheme(next);
      setThemeState(next);
    },
    [storeTheme],
  );

  useEffect(() => {
    let active = true;
    api
      .getSettings()
      .then((settings) => {
        if (!active || userChanged.current) return;
        storeTheme(settings.theme);
        setThemeState(settings.theme);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [storeTheme]);

  useEffect(() => {
    const apply = () => {
      const dark = theme === 'system' ? systemPrefersDark() : theme === 'dark';
      setIsDark(dark);
      document.documentElement.classList.toggle('dark', dark);
    };
    apply();

    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (theme === 'system') apply();
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [theme]);

  const value = useMemo(() => ({ theme, setTheme, isDark }), [theme, setTheme, isDark]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme must be used within ThemeProvider');
  return value;
}
