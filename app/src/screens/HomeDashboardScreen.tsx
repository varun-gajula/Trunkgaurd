import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import Svg, { Path } from 'react-native-svg';
import { useShallow } from 'zustand/react/shallow';
import {
  ALERT_LABELS,
  getPostureColor,
  isLivePacketFresh,
  MOVING_TIME_LABEL,
  POSTURE_LABELS,
  telemetryEngine,
  type ActivityCode,
  type CalibStage,
  type DeviceStateCode,
  type PostureCode,
} from '@/ble';
import { useTrunkGuardStore, type ConnectionStatus } from '@/state';
import { formatDuration, toLocalDateKey, useAppTheme } from '@/utils';
import {
  Card,
  MetricCard,
  MoreDetailsSection,
  PillButton,
  ScreenLayout,
  StatusChip,
} from './components';

interface HeroPresentation {
  postureText: string;
  activityText: string;
  accentColor: string;
  iconName: React.ComponentProps<typeof Ionicons>['name'];
  ctaLabel: string;
}

const LastDataSecondsBadge = React.memo(function LastDataSecondsBadge({
  textColor,
}: {
  textColor: string;
}) {
  const [ageSec, setAgeSec] = useState<number | null>(() => {
    const ts = telemetryEngine.getLastValidPacketAtMs();
    return ts === null
      ? null
      : Math.max(0, Math.floor((Date.now() - ts) / 1000));
  });

  useEffect(() => {
    const update = () => {
      const ts = telemetryEngine.getLastValidPacketAtMs();
      const next =
        ts === null ? null : Math.max(0, Math.floor((Date.now() - ts) / 1000));
      setAgeSec((prev) => (prev === next ? prev : next));
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, []);

  if (ageSec === null) {
    return null;
  }

  return (
    <Text style={[styles.lastDataText, { color: textColor }]}>
      Last data {ageSec} s ago
    </Text>
  );
});

const HomeConnectionChip = React.memo(function HomeConnectionChip({
  connectionStatus,
  connectedDeviceName,
  scanSecondsLeft,
  reconnectDelaySec,
  isStale,
  onPress,
}: {
  connectionStatus: ConnectionStatus;
  connectedDeviceName: string | null;
  scanSecondsLeft: number;
  reconnectDelaySec: number | null;
  isStale: boolean;
  onPress: () => void;
}) {
  const theme = useAppTheme();

  const isConnected = connectionStatus === 'connected';
  const chipColor =
    isConnected && !isStale
      ? theme.posture.correct
      : isConnected ||
          connectionStatus === 'scanning' ||
          connectionStatus === 'connecting' ||
          connectionStatus === 'reconnecting'
        ? theme.posture.forwardLean
        : theme.colors.textMuted;

  const chipLabel = isConnected
    ? isStale
      ? `Connected · ${connectedDeviceName ?? 'TrunkGuard'} · Waiting`
      : `Connected · ${connectedDeviceName ?? 'TrunkGuard'}`
    : connectionStatus === 'scanning'
      ? scanSecondsLeft > 0
        ? `Scanning (${scanSecondsLeft} s)...`
        : 'Scanning...'
      : connectionStatus === 'connecting'
        ? `Connecting · ${connectedDeviceName ?? 'TrunkGuard'}...`
        : connectionStatus === 'reconnecting'
          ? `Reconnecting in ${reconnectDelaySec ?? 1} s...`
          : 'Belt not connected';

  return (
    <View style={styles.chipRow}>
      <StatusChip label={chipLabel} color={chipColor} onPress={onPress} />
      {isConnected ? (
        <LastDataSecondsBadge textColor={theme.colors.textSecondary} />
      ) : null}
    </View>
  );
});

function buildHeroPresentation(params: {
  isConnected: boolean;
  isStale: boolean;
  hasTodayData: boolean;
  hasLivePacket: boolean;
  liveSt: DeviceStateCode | null;
  livePost: PostureCode | null;
  liveAct: ActivityCode | null;
  liveAlert: number;
  calibStage: CalibStage | null;
  posturePalette: ReturnType<typeof useAppTheme>['posture'];
  mutedColor: string;
}): HeroPresentation {
  const {
    isConnected,
    isStale,
    hasTodayData,
    hasLivePacket,
    liveSt,
    livePost,
    liveAct,
    liveAlert,
    calibStage,
    posturePalette,
    mutedColor,
  } = params;

  const hasFreshStream =
    isConnected && !isStale && (hasLivePacket || calibStage !== null);

  if (!hasFreshStream) {
    return {
      postureText: 'Belt not connected',
      activityText: !hasTodayData
        ? 'No data yet. Connect your belt'
        : isConnected
          ? 'No valid packets for 5 s'
          : 'Waiting for your TrunkGuard belt',
      accentColor: mutedColor,
      iconName: 'bluetooth-outline',
      ctaLabel: 'Calibrate',
    };
  }

  if (hasLivePacket && liveSt === 2) {
    return {
      postureText: 'Sensor problem',
      activityText: 'Check belt sensor connection',
      accentColor: posturePalette.reclined,
      iconName: 'warning-outline',
      ctaLabel: 'Calibrate',
    };
  }

  if (calibStage !== null && calibStage >= 1 && calibStage <= 4) {
    return {
      postureText: 'Calibrating',
      activityText: 'Follow the calibration steps',
      accentColor: posturePalette.forwardLean,
      iconName: 'compass-outline',
      ctaLabel: 'Open Calibration Wizard',
    };
  }

  if (
    calibStage === 0 ||
    calibStage === 6 ||
    (hasLivePacket && liveSt === 0 && calibStage !== 5)
  ) {
    return {
      postureText: 'Calibration needed',
      activityText: 'Run the 30 s calibration before sitting',
      accentColor: posturePalette.forwardLean,
      iconName: 'compass-outline',
      ctaLabel: 'Calibrate',
    };
  }

  if (calibStage === 5 && (!hasLivePacket || liveSt !== 1)) {
    return {
      postureText: 'Calibration accepted',
      activityText: 'Waiting for live posture tracking',
      accentColor: posturePalette.correct,
      iconName: 'checkmark-circle-outline',
      ctaLabel: 'Open Calibration Wizard',
    };
  }

  const post = livePost ?? 4;
  const act = liveAct ?? 0;
  const iconName: React.ComponentProps<typeof Ionicons>['name'] =
    act === 1
      ? 'walk-outline'
      : post === 4
        ? 'checkmark-circle-outline'
        : post === 0
          ? 'arrow-forward-circle-outline'
          : post === 1
            ? 'arrow-back-circle-outline'
            : post === 3
              ? 'arrow-redo-circle-outline'
              : 'alert-circle-outline';

  return {
    postureText: act === 1 ? 'Moving' : POSTURE_LABELS[post],
    activityText:
      liveAlert > 0 && liveAlert in ALERT_LABELS
        ? ALERT_LABELS[liveAlert as keyof typeof ALERT_LABELS]
        : act === 1
          ? MOVING_TIME_LABEL
          : 'Still / Desk work',
    accentColor: getPostureColor(post, act, posturePalette),
    iconName,
    ctaLabel: 'Calibrate',
  };
}

export function HomeDashboardScreen() {
  const theme = useAppTheme();
  const router = useRouter();

  const {
    connectionStatus,
    connectedDeviceName,
    recalAvailable,
    scanSecondsLeft,
    reconnectDelaySec,
    hasLivePacket,
    liveSt,
    livePost,
    liveAct,
    liveAlert,
    calibStage,
    selectedDateKey,
    todayHasData,
    todayWornTime,
    todayScore,
    todayAlerts,
    selectedHasData,
    selectedWornTime,
    selectedCorrect,
    selectedBad,
    selectedMoving,
    selectedScore,
    selectedAlerts,
  } = useTrunkGuardStore(
    useShallow((s) => {
      const tm = s.todaySummary.metrics;
      const sm = s.selectedDaySummary.metrics;
      return {
        connectionStatus: s.connectionStatus,
        connectedDeviceName: s.connectedDeviceName,
        recalAvailable: s.recalAvailable,
        scanSecondsLeft: s.scanSecondsLeft,
        reconnectDelaySec: s.reconnectDelaySec,
        hasLivePacket: s.hasLivePacket,
        liveSt: s.liveSt,
        livePost: s.livePost,
        liveAct: s.liveAct,
        liveAlert: s.liveAlert,
        calibStage: s.calibStage,
        selectedDateKey: s.selectedDateKey,
        todayHasData: s.todaySummary.hasData,
        todayWornTime: tm.wornTime,
        todayScore: tm.postureScore,
        todayAlerts: tm.nFwd + tm.nLeft + tm.nRight + tm.nRec,
        selectedHasData: s.selectedDaySummary.hasData,
        selectedWornTime: sm.wornTime,
        selectedCorrect: sm.correctPosture,
        selectedBad: sm.badPosture,
        selectedMoving: sm.movingTime,
        selectedScore: sm.postureScore,
        selectedAlerts: sm.nFwd + sm.nLeft + sm.nRight + sm.nRec,
      };
    })
  );

  const todayKey = toLocalDateKey();
  const isToday = selectedDateKey === todayKey;
  const isConnected = connectionStatus === 'connected';

  const [isStale, setIsStale] = useState<boolean>(
    () =>
      !isLivePacketFresh(
        isConnected,
        telemetryEngine.getLastValidPacketAtMs(),
        Date.now()
      )
  );

  useEffect(() => {
    if (!isToday) {
      return;
    }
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
  }, [isConnected, isToday]);

  const hero = buildHeroPresentation({
    isConnected,
    isStale,
    hasTodayData: todayHasData,
    hasLivePacket,
    liveSt,
    livePost,
    liveAct,
    liveAlert,
    calibStage,
    posturePalette: theme.posture,
    mutedColor: theme.colors.textMuted,
  });

  const dimmed = !isConnected || isStale;

  return (
    <ScreenLayout
      title="TrunkGuard"
      headerBanner
      headerLeft={
        <Svg width={26} height={26} viewBox="0 0 24 24">
          <Path
            d="M12 2L4 5.5V11.5C4 16.8 7.4 21.6 12 23C16.6 21.6 20 16.8 20 11.5V5.5L12 2Z"
            fill="rgba(255,255,255,0.22)"
          />
          <Path
            d="M12 6V18M9.5 8.5H14.5M9 12H15M9.5 15.5H14.5"
            stroke="#FFFFFF"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </Svg>
      }
    >
      {isToday ? (
        <>
          <HomeConnectionChip
            connectionStatus={connectionStatus}
            connectedDeviceName={connectedDeviceName}
            scanSecondsLeft={scanSecondsLeft}
            reconnectDelaySec={reconnectDelaySec}
            isStale={isStale}
            onPress={() => router.push('/settings')}
          />

          <Card style={styles.heroCard}>
            <View
              style={[
                styles.iconBadge,
                {
                  backgroundColor: theme.colors.surfaceElevated,
                  borderColor: hero.accentColor,
                },
              ]}
            >
              <Ionicons
                name={hero.iconName}
                size={44}
                color={hero.accentColor}
              />
            </View>

            <View style={styles.heroTextWrap}>
              <Text
                style={[
                  styles.postureTitle,
                  {
                    color: dimmed
                      ? theme.colors.textMuted
                      : theme.colors.textPrimary,
                  },
                ]}
              >
                {hero.postureText}
              </Text>
              <Text
                style={[
                  styles.activityLine,
                  {
                    color:
                      !dimmed && liveAlert > 0
                        ? theme.posture.reclined
                        : hero.accentColor,
                  },
                ]}
                numberOfLines={1}
              >
                {hero.activityText}
              </Text>
            </View>
          </Card>

          <View style={styles.statsRow}>
            <MetricCard
              label="Worn time"
              value={todayHasData ? formatDuration(todayWornTime) : '--'}
              dimmed={dimmed}
            />
            <MetricCard
              label="Correct posture"
              value={todayHasData ? `${todayScore.toFixed(0)}%` : '--'}
              accentColor={
                todayHasData && !dimmed ? theme.posture.correct : undefined
              }
              dimmed={dimmed}
            />
            <MetricCard
              label="Alerts today"
              value={todayHasData ? String(todayAlerts) : '--'}
              accentColor={
                todayHasData && !dimmed && todayAlerts > 0
                  ? theme.posture.forwardLean
                  : undefined
              }
              dimmed={dimmed}
            />
          </View>

          <PillButton
            label={hero.ctaLabel}
            icon="compass-outline"
            onPress={() => router.push('/calibrate')}
          />

          {isConnected && !recalAvailable ? (
            <Text
              style={[
                styles.recalUnavailableText,
                { color: theme.colors.textSecondary },
              ]}
            >
              Recalibrate from phone unavailable
            </Text>
          ) : null}
        </>
      ) : !selectedHasData ? (
        <Card style={styles.emptyCard}>
          <Ionicons
            name="calendar-outline"
            size={36}
            color={theme.colors.textMuted}
          />
          <Text style={[styles.emptyTitle, { color: theme.colors.textPrimary }]}>
            No data for this date
          </Text>
          <Text
            style={[styles.emptySub, { color: theme.colors.textSecondary }]}
          >
            Pick another date above or tap Today to view live posture.
          </Text>
        </Card>
      ) : (
        <>
          <Card style={styles.heroCard}>
            <Text
              style={[styles.summaryLabel, { color: theme.colors.textSecondary }]}
            >
              Correct posture
            </Text>
            <Text
              style={[styles.summaryScore, { color: theme.posture.correct }]}
            >
              {selectedScore.toFixed(0)}%
            </Text>
            <Text
              style={[styles.activityLine, { color: theme.colors.textSecondary }]}
            >
              Worn {formatDuration(selectedWornTime)}
            </Text>
          </Card>

          <View style={styles.grid}>
            <MetricCard
              label="Worn time"
              value={formatDuration(selectedWornTime)}
              style={styles.halfCard}
            />
            <MetricCard
              label="Correct"
              value={formatDuration(selectedCorrect)}
              accentColor={theme.posture.correct}
              style={styles.halfCard}
            />
            <MetricCard
              label="Bad"
              value={formatDuration(selectedBad)}
              accentColor={
                selectedBad > 0 ? theme.posture.forwardLean : undefined
              }
              style={styles.halfCard}
            />
            <MetricCard
              label="Alerts"
              value={String(selectedAlerts)}
              accentColor={
                selectedAlerts > 0 ? theme.posture.reclined : undefined
              }
              style={styles.halfCard}
            />
          </View>

          <MoreDetailsSection>
            <MetricCard
              label={MOVING_TIME_LABEL}
              value={formatDuration(selectedMoving)}
              accentColor={theme.posture.moving}
            />
          </MoreDetailsSection>
        </>
      )}
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  lastDataText: {
    fontSize: 12,
    fontWeight: '600',
  },
  heroCard: {
    alignItems: 'center',
    paddingVertical: 24,
    gap: 14,
  },
  iconBadge: {
    width: 92,
    height: 92,
    borderRadius: 46,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTextWrap: {
    alignItems: 'center',
    gap: 4,
  },
  postureTitle: {
    fontSize: 28,
    fontWeight: '700',
    letterSpacing: -0.5,
    textAlign: 'center',
  },
  activityLine: {
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
  summaryLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  summaryScore: {
    fontSize: 48,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  statsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  halfCard: {
    minWidth: '46%',
  },
  recalUnavailableText: {
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '600',
  },
  emptyCard: {
    alignItems: 'center',
    paddingVertical: 28,
    gap: 8,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  emptySub: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
});
