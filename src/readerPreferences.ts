import AsyncStorage from '@react-native-async-storage/async-storage';

export type ReaderTheme = 'system' | 'dark' | 'light' | 'sepia' | 'solarized-light' | 'solarized-dark';

export type ReaderPreferences = {
  fontSize: number;
  theme: ReaderTheme;
  brightness: number;
};

export const MIN_READER_FONT_SIZE = 12;
export const MAX_READER_FONT_SIZE = 32;
export const MIN_READER_BRIGHTNESS = 0.4;

export const DEFAULT_READER_PREFERENCES: ReaderPreferences = {
  fontSize: 14,
  theme: 'system',
  brightness: 1,
};

export const READER_THEMES: { id: ReaderTheme; label: string; background: string; text: string; heading: string }[] = [
  { id: 'dark', label: 'Dark', background: '#17191b', text: '#f0f0eb', heading: '#ffffff' },
  { id: 'light', label: 'Light', background: '#fffefa', text: '#292b28', heading: '#38473d' },
  { id: 'sepia', label: 'Sepia', background: '#f2e8d5', text: '#493c2b', heading: '#624b31' },
  { id: 'solarized-light', label: 'Solarized light', background: '#fdf6e3', text: '#586e75', heading: '#657b83' },
  { id: 'solarized-dark', label: 'Solarized dark', background: '#002b36', text: '#839496', heading: '#93a1a1' },
];

export function readerThemeFor(theme: ReaderTheme, isDark: boolean) {
  const selectedTheme = theme === 'system' ? (isDark ? 'dark' : 'light') : theme;
  return READER_THEMES.find((item) => item.id === selectedTheme) ?? READER_THEMES[1];
}

const preferenceWrites = new Map<string, Promise<void>>();

function isReaderTheme(value: unknown): value is ReaderTheme {
  return value === 'system' || READER_THEMES.some((theme) => theme.id === value);
}

function normalizePreferences(value: unknown): ReaderPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return DEFAULT_READER_PREFERENCES;
  }

  const stored = value as Partial<ReaderPreferences>;
  return {
    fontSize: typeof stored.fontSize === 'number' && Number.isFinite(stored.fontSize)
      ? Math.max(MIN_READER_FONT_SIZE, Math.min(MAX_READER_FONT_SIZE, stored.fontSize))
      : DEFAULT_READER_PREFERENCES.fontSize,
    theme: isReaderTheme(stored.theme) ? stored.theme : DEFAULT_READER_PREFERENCES.theme,
    brightness: typeof stored.brightness === 'number' && Number.isFinite(stored.brightness)
      ? Math.max(MIN_READER_BRIGHTNESS, Math.min(1, stored.brightness))
      : DEFAULT_READER_PREFERENCES.brightness,
  };
}

function preferenceKey(bookUri: string): string {
  return `page.readerPreferences:${bookUri}`;
}

export async function loadReaderPreferences(bookUri: string): Promise<ReaderPreferences> {
  const key = preferenceKey(bookUri);
  await preferenceWrites.get(key)?.catch(() => undefined);
  const stored = await AsyncStorage.getItem(key);
  if (!stored) return DEFAULT_READER_PREFERENCES;

  try {
    return normalizePreferences(JSON.parse(stored));
  } catch (error) {
    console.warn('Could not read reader preferences.', error);
    return DEFAULT_READER_PREFERENCES;
  }
}

export function saveReaderPreferences(bookUri: string, preferences: ReaderPreferences): Promise<void> {
  const key = preferenceKey(bookUri);
  const previousWrite = preferenceWrites.get(key) ?? Promise.resolve();
  const nextWrite = previousWrite
    .catch(() => undefined)
    .then(() => AsyncStorage.setItem(key, JSON.stringify(normalizePreferences(preferences))))
    .finally(() => {
      if (preferenceWrites.get(key) === nextWrite) preferenceWrites.delete(key);
    });
  preferenceWrites.set(key, nextWrite);
  return nextWrite;
}
