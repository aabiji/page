import AsyncStorage from '@react-native-async-storage/async-storage';

export type ReaderTheme = 'black-on-white' | 'white-on-black' | 'white-on-grey' | 'sepia';
export type ReaderFontFamily = 'publisher' | 'merriweather' | 'roboto-slab' | 'pt-serif' | 'roboto' | 'helvetica';

export type ReaderPreferences = {
  fontSize: number | null;
  theme: ReaderTheme;
  brightness: number;
  fontFamily: ReaderFontFamily;
  lineSpacing: number | null;
};

export const MIN_READER_FONT_SIZE = 12;
export const MAX_READER_FONT_SIZE = 32;
export const MIN_READER_BRIGHTNESS = 0.4;
export const MIN_READER_LINE_SPACING = 1;
export const MAX_READER_LINE_SPACING = 2.2;

export const DEFAULT_READER_PREFERENCES: ReaderPreferences = {
  fontSize: null,
  theme: 'black-on-white',
  brightness: 1,
  fontFamily: 'publisher',
  lineSpacing: null,
};

export const READER_THEMES: { id: ReaderTheme; label: string; background: string; text: string; heading: string }[] = [
  { id: 'black-on-white', label: 'Black on white', background: '#ffffff', text: '#111111', heading: '#111111' },
  { id: 'white-on-black', label: 'White on black', background: '#090909', text: '#f5f5f5', heading: '#ffffff' },
  { id: 'white-on-grey', label: 'White on grey', background: '#555555', text: '#ffffff', heading: '#ffffff' },
  { id: 'sepia', label: 'Sepia', background: '#f3e7d2', text: '#493a29', heading: '#5b462f' },
];

export const READER_FONT_FAMILIES: { id: ReaderFontFamily; label: string; css: string }[] = [
  { id: 'publisher', label: 'Publisher', css: '' },
  { id: 'merriweather', label: 'Merriweather', css: 'Merriweather, Georgia, serif' },
  { id: 'roboto-slab', label: 'Roboto Slab', css: '"Roboto Slab", Georgia, serif' },
  { id: 'pt-serif', label: 'PT Serif', css: '"PT Serif", Georgia, serif' },
  { id: 'roboto', label: 'Roboto', css: 'Roboto, Arial, sans-serif' },
  { id: 'helvetica', label: 'Helvetica', css: 'Helvetica, Arial, sans-serif' },
];

export function readerThemeFor(theme: ReaderTheme) {
  return READER_THEMES.find((item) => item.id === theme) ?? READER_THEMES[0];
}

const preferenceWrites = new Map<string, Promise<void>>();

function isReaderTheme(value: unknown): value is ReaderTheme {
  return READER_THEMES.some((theme) => theme.id === value);
}

function normalizeTheme(value: unknown): ReaderTheme {
  if (value === 'dark' || value === 'solarized-dark') return 'white-on-black';
  if (value === 'light') return 'black-on-white';
  if (value === 'solarized-light') return 'white-on-grey';
  if (value === 'sepia-contrast') return 'sepia';
  return isReaderTheme(value) ? value : DEFAULT_READER_PREFERENCES.theme;
}

function isReaderFontFamily(value: unknown): value is ReaderFontFamily {
  return READER_FONT_FAMILIES.some((family) => family.id === value);
}

function normalizePreferences(value: unknown): ReaderPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return DEFAULT_READER_PREFERENCES;
  }

  const stored = value as Partial<ReaderPreferences>;
  return {
    fontSize: stored.fontSize === null
      ? null
      : typeof stored.fontSize === 'number' && Number.isFinite(stored.fontSize)
      ? Math.max(MIN_READER_FONT_SIZE, Math.min(MAX_READER_FONT_SIZE, stored.fontSize))
      : DEFAULT_READER_PREFERENCES.fontSize,
    theme: normalizeTheme(stored.theme),
    brightness: typeof stored.brightness === 'number' && Number.isFinite(stored.brightness)
      ? Math.max(MIN_READER_BRIGHTNESS, Math.min(1, stored.brightness))
      : DEFAULT_READER_PREFERENCES.brightness,
    fontFamily: isReaderFontFamily(stored.fontFamily) ? stored.fontFamily : DEFAULT_READER_PREFERENCES.fontFamily,
    lineSpacing: stored.lineSpacing === null
      ? null
      : typeof stored.lineSpacing === 'number' && Number.isFinite(stored.lineSpacing)
        ? Math.max(MIN_READER_LINE_SPACING, Math.min(MAX_READER_LINE_SPACING, stored.lineSpacing))
        : DEFAULT_READER_PREFERENCES.lineSpacing,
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
