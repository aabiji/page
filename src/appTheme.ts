import { useColorScheme } from 'react-native';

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

const LIGHT_COLORS: AppColors = {
  background: '#f7f7f2',
  surface: '#ffffff',
  surfaceMuted: '#e9eee9',
  text: '#25312c',
  textSecondary: '#506057',
  subtle: '#87928b',
  border: '#ebece6',
  accent: '#3f6555',
  accentMuted: '#e8eee8',
  danger: '#a74f43',
};

const DARK_COLORS: AppColors = {
  background: '#121614',
  surface: '#1b221e',
  surfaceMuted: '#28332d',
  text: '#eff4f0',
  textSecondary: '#c0cbc3',
  subtle: '#94a198',
  border: '#35423a',
  accent: '#91b69e',
  accentMuted: '#29372e',
  danger: '#d17a6c',
};

export function useAppTheme(): { colors: AppColors; isDark: boolean } {
  const isDark = useColorScheme() === 'dark';
  return { colors: isDark ? DARK_COLORS : LIGHT_COLORS, isDark };
}
