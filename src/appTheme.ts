export type AppColors = {
  background: string;
  surface: string;
  surfaceMuted: string;
  text: string;
  textSecondary: string;
  subtle: string;
  border: string;
  accent: string;
  accentMuted: string;
  danger: string;
};

const COLORS: AppColors = {
  background: '#2b184d',
  surface: '#2b184d',
  surfaceMuted: '#39265c',
  text: '#f4effa',
  textSecondary: '#d2c7e0',
  subtle: '#a99ab9',
  border: '#2b184d',
  accent: '#edce05',
  accentMuted: '#55471a',
  danger: '#df7777',
};

export function useAppTheme(): { colors: AppColors; isDark: boolean } {
  return { colors: COLORS, isDark: true };
}
