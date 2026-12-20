import React, { useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Stack, usePathname, useRouter } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useTrunkGuardStore } from '@/state';
import { registerForegroundServiceRunner, useAppTheme } from '@/utils';

registerForegroundServiceRunner();

export default function RootLayout() {
  const theme = useAppTheme();
  const router = useRouter();
  const pathname = usePathname();
  const initializeApp = useTrunkGuardStore((s) => s.initializeApp);
  const calibOfferSeq = useTrunkGuardStore((s) => s.calibOfferSeq);
  const lastShownOfferSeqRef = useRef(0);

  useEffect(() => {
    void initializeApp();
  }, [initializeApp]);

  useEffect(() => {
    if (calibOfferSeq <= 0 || calibOfferSeq === lastShownOfferSeqRef.current) {
      return;
    }
    lastShownOfferSeqRef.current = calibOfferSeq;
    if (pathname === '/calibrate') {
      return;
    }
    Alert.alert(
      'Calibration needed',
      'Your TrunkGuard belt needs calibration before tracking posture. Open the calibration wizard now?',
      [
        { text: 'Later', style: 'cancel' },
        {
          text: 'Calibrate',
          onPress: () => router.push('/calibrate'),
        },
      ]
    );
  }, [calibOfferSeq, pathname, router]);

  return (
    <SafeAreaProvider>
      <StatusBar style={theme.mode === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.colors.background },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="settings" options={{ headerShown: false }} />
        <Stack.Screen name="calibrate" options={{ headerShown: false }} />
        <Stack.Screen name="belt-monitor" options={{ headerShown: false }} />
      </Stack>
    </SafeAreaProvider>
  );
}
