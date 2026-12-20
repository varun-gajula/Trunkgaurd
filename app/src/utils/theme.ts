import { useColorScheme } from 'react-native';
import { useThemePreferenceStore } from '@/state/themeStore';

export type ThemeMode = 'light' | 'dark';

export interface PosturePalette {
  correct: string;
  forwardLean: string;
  leftLean: string;
  rightLean: string;
  reclined: string;
  moving: string;
}

export interface AppTheme {
  mode: ThemeMode;
  radius: {
    card: number;
    inner: number;
    pill: number;
  };
  colors: {
    background: string;
    surface: string;
    surfaceElevated: string;
    headerBg: string;
    headerText: string;
    border: string;
    textPrimary: string;
    textSecondary: string;
    textMuted: string;
    accent: string;
    accentDark: string;
    accentSoft: string;
    tabBar: string;
    tabBarBorder: string;
    tabActive: string;
    tabInactive: string;
  };
  posture: PosturePalette;
}

export const lightTheme: AppTheme = {
  mode: 'light',
  radius: {
    card: 22,
    inner: 16,
    pill: 999,
  },
  colors: {
    background: '#F3F7F5',
    surface: '#FFFFFF',
    surfaceElevated: '#EAF4EE',
    headerBg: '#125B44',
    headerText: '#FFFFFF',
    border: '#DDE8E2',
    textPrimary: '#10241D',
    textSecondary: '#4B635A',
    textMuted: '#788E85',
    accent: '#187958',
    accentDark: '#125B44',
    accentSoft: '#E3F3EA',
    tabBar: '#FFFFFF',
    tabBarBorder: '#DCE8E2',
    tabActive: '#125B44',
    tabInactive: '#6D827A',
  },
  posture: {
    correct: '#2DBE60',
    forwardLean: '#F59E0B',
    leftLean: '#2563EB',
    rightLean: '#7C3AED',
    reclined: '#DC2626',
    moving: '#6B7280',
  },
};

export const darkTheme: AppTheme = {
  mode: 'dark',
  radius: {
    card: 22,
    inner: 16,
    pill: 999,
  },
  colors: {
    background: '#0D1412',
    surface: '#16211D',
    surfaceElevated: '#1C2C26',
    headerBg: '#103D2F',
    headerText: '#F2F7F4',
    border: '#273A33',
    textPrimary: '#EEF5F1',
    textSecondary: '#AFC2BA',
    textMuted: '#7B9188',
    accent: '#30C48D',
    accentDark: '#1B8B63',
    accentSoft: '#16382C',
    tabBar: '#121B18',
    tabBarBorder: '#24352E',
    tabActive: '#30C48D',
    tabInactive: '#7E948C',
  },
  posture: {
    correct: '#34D375',
    forwardLean: '#FBBF24',
    leftLean: '#60A5FA',
    rightLean: '#A78BFA',
    reclined: '#F87171',
    moving: '#9CA3AF',
  },
};

/** Returns the active light or dark theme matching user override or device color scheme. */
export function useAppTheme(): AppTheme {
  const systemScheme = useColorScheme();
  const preference = useThemePreferenceStore((s) => s.preference);
  const resolved: ThemeMode =
    preference === 'system'
      ? systemScheme === 'dark'
        ? 'dark'
        : 'light'
      : preference;
  return resolved === 'dark' ? darkTheme : lightTheme;
}
