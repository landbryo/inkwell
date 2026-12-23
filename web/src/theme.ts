export type Theme = 'device' | 'light' | 'dark';

const KEY = 'inkwell-theme';
const BARS = { light: '#eef0f6', dark: '#10111c' };

export function savedTheme(): Theme {
  const saved = localStorage.getItem(KEY);
  return saved === 'light' || saved === 'dark' ? saved : 'device';
}

/** Light and dark follow the device unless someone chose one here. The choice stays on this device. */
export function applyTheme(theme = savedTheme()) {
  document.documentElement.dataset.theme = theme;
  // The browser's own bar has one color for each of the device's modes.
  for (const mode of ['light', 'dark'] as const) {
    document.querySelector<HTMLMetaElement>(`meta[name="theme-color"][media*="${mode}"]`)!.content = BARS[theme === 'device' ? mode : theme];
  }
}

export function saveTheme(theme: Theme) {
  localStorage.setItem(KEY, theme);
  applyTheme(theme);
}
