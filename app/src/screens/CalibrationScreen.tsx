import React, { useEffect, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  Vibration,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useKeepAwake } from 'expo-keep-awake';
import { useRouter } from 'expo-router';
import * as Speech from 'expo-speech';
import { useShallow } from 'zustand/react/shallow';
import {
  CALIB_REJECT_MESSAGES,
  CALIB_STAGE_DESCRIPTIONS,
  isLivePacketFresh,
  telemetryEngine,
  type CalibStage,
} from '@/ble';
import { useTrunkGuardStore } from '@/state';
import { useAppTheme } from '@/utils';
import { Card, MetricCard, PillButton } from './components';

const STAGE_ICONS: Record<
  CalibStage,
  React.ComponentProps<typeof Ionicons>['name']
> = {
  0: 'compass-outline',
  1: 'body-outline',
  2: 'person-outline',
  3: 'arrow-forward-circle-outline',
  4: 'pause-circle-outline',
  5: 'checkmark-circle',
  6: 'alert-circle',
  7: 'checkmark-done-circle',
};

export function CalibrationScreen() {
  useKeepAwake();
  const theme = useAppTheme();
  const router = useRouter();

  const {
    connectionStatus,
    recalAvailable,
    hasLivePacket,
    liveSt,
    calibStage,
    calibRemainS,
    calibReason,
    calibLeanUpX10,
    calibLeanLoX10,
    voiceGuidanceEnabled,
    sendCalibrationStart,
    sendCalibrationCancel,
    setVoiceGuidanceEnabled,
  } = useTrunkGuardStore(
    useShallow((s) => ({
      connectionStatus: s.connectionStatus,
      recalAvailable: s.recalAvailable,
      hasLivePacket: s.hasLivePacket,
      liveSt: s.liveSt,
      calibStage: s.calibStage,
      calibRemainS: s.calibRemainS,
      calibReason: s.calibReason,
      calibLeanUpX10: s.calibLeanUpX10,
      calibLeanLoX10: s.calibLeanLoX10,
      voiceGuidanceEnabled: s.voiceGuidanceEnabled,
      sendCalibrationStart: s.sendCalibrationStart,
      sendCalibrationCancel: s.sendCalibrationCancel,
      setVoiceGuidanceEnabled: s.setVoiceGuidanceEnabled,
    }))
  );

  const isConnected = connectionStatus === 'connected';
  const [isStale, setIsStale] = useState(
    () =>
      !isLivePacketFresh(
        isConnected,
        telemetryEngine.getLastValidPacketAtMs(),
        Date.now()
      )
  );

  useEffect(() => {
    const check = () => {
      const nextStale = !isLivePacketFresh(
        isConnected,
        telemetryEngine.getLastValidPacketAtMs(),
        Date.now()
      );
      setIsStale((prev) => (prev === nextStale ? prev : nextStale));
    };
    check();
    const id = setInterval(check, 1000);
    return () => clearInterval(id);
  }, [isConnected]);

  const beltReady = isConnected && !isStale;
  const activeStage: CalibStage = calibStage ?? 0;
  const lastAnnouncedStageRef = useRef<CalibStage | null>(null);
  const sawAcceptedRef = useRef(false);

  // Track stage transitions for vibration, offline TTS voice guidance, and stage 5 -> st=1 exit
  useEffect(() => {
    if (!beltReady || calibStage === null) {
      return;
    }

    if (calibStage === 5) {
      sawAcceptedRef.current = true;
    } else if (calibStage >= 1 && calibStage <= 4) {
      sawAcceptedRef.current = false;
    }

    if (lastAnnouncedStageRef.current === calibStage) {
      return;
    }
    lastAnnouncedStageRef.current = calibStage;

    if (calibStage >= 1 && calibStage <= 6) {
      Vibration.vibrate(120);
      if (voiceGuidanceEnabled) {
        const rejectInfo = CALIB_REJECT_MESSAGES[calibReason];
        const spokenText =
          calibStage === 6
            ? `Calibration rejected. ${rejectInfo.label}. ${rejectInfo.hint}`
            : CALIB_STAGE_DESCRIPTIONS[calibStage].spoken;
        void Speech.stop()
          .catch(() => {})
          .finally(() => {
            Speech.speak(spokenText, { pitch: 1.0, rate: 1.0 });
          });
      }
    }
  }, [beltReady, calibReason, calibStage, voiceGuidanceEnabled]);

  useEffect(() => {
    if (
      sawAcceptedRef.current &&
      beltReady &&
      hasLivePacket &&
      liveSt === 1
    ) {
      sawAcceptedRef.current = false;
      router.replace('/(tabs)');
    }
  }, [beltReady, hasLivePacket, liveSt, router]);

  useEffect(() => {
    return () => {
      void Speech.stop().catch(() => {});
    };
  }, []);

  const stageInfo = CALIB_STAGE_DESCRIPTIONS[activeStage];
  const rejectInfo = CALIB_REJECT_MESSAGES[calibReason];
  const isTimedStep = activeStage >= 1 && activeStage <= 4;
  const showAngles = activeStage === 5 || activeStage === 6;

  const cardColor = !beltReady
    ? theme.colors.textMuted
    : activeStage === 5 || activeStage === 7
      ? theme.posture.correct
      : activeStage === 6
        ? theme.posture.reclined
        : theme.posture.forwardLean;

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.colors.background }]}
    >
      <View
        style={[styles.topBar, { borderBottomColor: theme.colors.border }]}
      >
        <Pressable
          onPress={() => router.back()}
          accessibilityLabel="Back"
          style={({ pressed }) => [
            styles.iconBtn,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <Ionicons
            name="chevron-back"
            size={22}
            color={theme.colors.textPrimary}
          />
        </Pressable>

        <Text style={[styles.title, { color: theme.colors.textPrimary }]}>
          Calibration
        </Text>

        <Pressable
          onPress={() => void setVoiceGuidanceEnabled(!voiceGuidanceEnabled)}
          accessibilityLabel={
            voiceGuidanceEnabled ? 'Mute voice guidance' : 'Enable voice guidance'
          }
          style={({ pressed }) => [
            styles.iconBtn,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <Ionicons
            name={voiceGuidanceEnabled ? 'volume-high' : 'volume-mute'}
            size={20}
            color={
              voiceGuidanceEnabled
                ? theme.colors.accent
                : theme.colors.textMuted
            }
          />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {!beltReady ? (
          <Card style={styles.stepCard}>
            <View
              style={[
                styles.iconBadge,
                { borderColor: theme.colors.border },
              ]}
            >
              <Ionicons
                name="bluetooth-outline"
                size={46}
                color={theme.colors.textMuted}
              />
            </View>
            <Text
              style={[styles.stepTitle, { color: theme.colors.textPrimary }]}
            >
              Belt not connected
            </Text>
            <Text
              style={[
                styles.stepInstruction,
                { color: theme.colors.textSecondary },
              ]}
            >
              No valid $TGC or $TGS packets received in the last 5 s. Connect
              your belt before calibrating.
            </Text>
            <PillButton
              label="Start"
              icon="play"
              onPress={() => void sendCalibrationStart()}
              disabled
            />
          </Card>
        ) : (
          <>
            <Card style={styles.stepCard}>
              <View
                style={[
                  styles.iconBadge,
                  {
                    borderColor: cardColor,
                    backgroundColor: theme.colors.surfaceElevated,
                  },
                ]}
              >
                <Ionicons
                  name={STAGE_ICONS[activeStage]}
                  size={48}
                  color={cardColor}
                />
              </View>

              <Text style={[styles.stepTitle, { color: theme.colors.textPrimary }]}>
                {activeStage >= 1 && activeStage <= 4
                  ? `Step ${activeStage} · ${stageInfo.title}`
                  : stageInfo.title}
              </Text>

              <Text
                style={[
                  styles.stepInstruction,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {activeStage === 6 ? rejectInfo.label : stageInfo.instruction}
              </Text>

              {isTimedStep ? (
                <View
                  style={[
                    styles.countdownPill,
                    {
                      backgroundColor: theme.colors.surfaceElevated,
                      borderColor: cardColor,
                    },
                  ]}
                >
                  <Text style={[styles.countdownValue, { color: cardColor }]}>
                    {calibRemainS} s
                  </Text>
                </View>
              ) : null}

              {activeStage === 6 ? (
                <View
                  style={[
                    styles.hintBox,
                    {
                      backgroundColor: theme.colors.surfaceElevated,
                      borderColor: theme.posture.reclined,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.hintText,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    {rejectInfo.hint}
                  </Text>
                </View>
              ) : null}
            </Card>

            {showAngles ? (
              <View style={styles.rowGap}>
                <MetricCard
                  label="Upper sensor lean"
                  value={`${(calibLeanUpX10 / 10).toFixed(1)}°`}
                  accentColor={cardColor}
                />
                <MetricCard
                  label="Lower sensor lean"
                  value={`${(calibLeanLoX10 / 10).toFixed(1)}°`}
                  accentColor={cardColor}
                />
              </View>
            ) : null}

            {!recalAvailable ? (
              <Card>
                <Text
                  style={[styles.warnText, { color: theme.posture.reclined }]}
                >
                  Recalibrate from phone unavailable (RX characteristic missing on
                  belt).
                </Text>
              </Card>
            ) : null}

            {activeStage === 0 || activeStage === 7 ? (
              <PillButton
                label="Start"
                icon="play"
                onPress={() => void sendCalibrationStart()}
                disabled={!beltReady || !recalAvailable}
              />
            ) : null}

            {activeStage === 6 ? (
              <PillButton
                label="Try again"
                icon="refresh"
                onPress={() => void sendCalibrationStart()}
                disabled={!beltReady || !recalAvailable}
              />
            ) : null}

            {isTimedStep ? (
              <PillButton
                label="Cancel"
                icon="close-circle-outline"
                variant="danger"
                onPress={() => void sendCalibrationCancel()}
                disabled={!beltReady || !recalAvailable}
              />
            ) : null}

            {activeStage === 5 ? (
              <Text
                style={[styles.waitingNote, { color: theme.colors.textSecondary }]}
              >
                Waiting for belt tracking packet (st = 1) to return Home...
              </Text>
            ) : null}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
  },
  content: {
    padding: 16,
    gap: 16,
    paddingBottom: 32,
  },
  stepCard: {
    alignItems: 'center',
    paddingVertical: 26,
    gap: 14,
  },
  iconBadge: {
    width: 104,
    height: 104,
    borderRadius: 52,
    borderWidth: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepTitle: {
    fontSize: 24,
    fontWeight: '700',
    textAlign: 'center',
  },
  stepInstruction: {
    fontSize: 16,
    lineHeight: 23,
    textAlign: 'center',
    paddingHorizontal: 8,
  },
  countdownPill: {
    minWidth: 112,
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 2,
    alignItems: 'center',
  },
  countdownValue: {
    fontSize: 32,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  hintBox: {
    width: '100%',
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
  },
  hintText: {
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 21,
    textAlign: 'center',
  },
  rowGap: {
    flexDirection: 'row',
    gap: 10,
  },
  warnText: {
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  waitingNote: {
    fontSize: 13,
    textAlign: 'center',
    fontWeight: '600',
  },
});
