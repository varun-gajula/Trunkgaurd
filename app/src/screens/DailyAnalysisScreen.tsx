import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PieChart } from 'react-native-gifted-charts';
import { useShallow } from 'zustand/react/shallow';
import { MOVING_TIME_LABEL } from '@/ble';
import { useTrunkGuardStore } from '@/state';
import { formatDuration, useAppTheme } from '@/utils';
import {
  Card,
  LegendRow,
  MetricCard,
  MoreDetailsSection,
  ScreenLayout,
} from './components';

export function DailyAnalysisScreen() {
  const theme = useAppTheme();

  const { selectedDateKey, selectedDaySummary } = useTrunkGuardStore(
    useShallow((s) => ({
      selectedDateKey: s.selectedDateKey,
      selectedDaySummary: s.selectedDaySummary,
    }))
  );

  const m = selectedDaySummary.metrics;
  const upMin = Math.floor(m.correctPosture / 60);
  const fwdMin = Math.floor(m.fwd / 60);
  const leftMin = Math.floor(m.left / 60);
  const rightMin = Math.floor(m.right / 60);
  const recMin = Math.floor(m.rec / 60);
  const moveMin = Math.floor(m.movingTime / 60);

  const slices = useMemo(
    () => [
      { label: 'Correct', value: m.correctPosture, color: theme.posture.correct },
      { label: 'Forward lean', value: m.fwd, color: theme.posture.forwardLean },
      { label: 'Left lean', value: m.left, color: theme.posture.leftLean },
      { label: 'Right lean', value: m.right, color: theme.posture.rightLean },
      { label: 'Reclined', value: m.rec, color: theme.posture.reclined },
      { label: 'Moving', value: m.movingTime, color: theme.posture.moving },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [upMin, fwdMin, leftMin, rightMin, recMin, moveMin, selectedDateKey, selectedDaySummary.hasData, theme.posture]
  );

  const chartData = useMemo(
    () =>
      slices
        .filter((item) => item.value > 0)
        .map((item) => ({
          value:
            Math.floor(item.value / 60) > 0 ? Math.floor(item.value / 60) : 1,
          color: item.color,
        })),
    [slices]
  );

  return (
    <ScreenLayout title="Daily Analysis">
      {!selectedDaySummary.hasData ? (
        <Card>
          <Text
            style={[styles.emptyText, { color: theme.colors.textSecondary }]}
          >
            No data yet. Connect your belt
          </Text>
        </Card>
      ) : (
        <>
          <Card>
            <View style={styles.pieRow}>
              <PieChart
                data={chartData}
                donut
                radius={54}
                innerRadius={34}
                innerCircleColor={theme.colors.surface}
                centerLabelComponent={() => (
                  <View style={styles.centerLabel}>
                    <Text
                      style={[
                        styles.centerValue,
                        { color: theme.colors.textPrimary },
                      ]}
                    >
                      {m.postureScore.toFixed(0)}%
                    </Text>
                  </View>
                )}
              />

              <View style={styles.legendWrap}>
                {slices.map((s) => (
                  <LegendRow
                    key={s.label}
                    label={s.label}
                    color={s.color}
                    durationText={formatDuration(s.value)}
                  />
                ))}
              </View>
            </View>
          </Card>

          <View style={styles.grid}>
            <MetricCard
              label="Worn"
              value={formatDuration(m.wornTime)}
              style={styles.halfCard}
            />
            <MetricCard
              label="Work"
              value={formatDuration(m.workTime)}
              style={styles.halfCard}
            />
            <MetricCard
              label="Correct"
              value={formatDuration(m.correctPosture)}
              accentColor={theme.posture.correct}
              style={styles.halfCard}
            />
            <MetricCard
              label="Bad"
              value={formatDuration(m.badPosture)}
              accentColor={
                m.badPosture > 0 ? theme.posture.forwardLean : undefined
              }
              style={styles.halfCard}
            />
          </View>

          <MoreDetailsSection>
            <MetricCard
              label={MOVING_TIME_LABEL}
              value={formatDuration(m.movingTime)}
              accentColor={theme.posture.moving}
            />
            <Card>
              <Text
                style={[styles.cardTitle, { color: theme.colors.textPrimary }]}
              >
                Alert counts
              </Text>
              <LegendRow
                label="Forward lean"
                color={theme.posture.forwardLean}
                durationText={String(m.nFwd)}
              />
              <LegendRow
                label="Left lean"
                color={theme.posture.leftLean}
                durationText={String(m.nLeft)}
              />
              <LegendRow
                label="Right lean"
                color={theme.posture.rightLean}
                durationText={String(m.nRight)}
              />
              <LegendRow
                label="Reclined"
                color={theme.posture.reclined}
                durationText={String(m.nRec)}
              />
            </Card>
          </MoreDetailsSection>
        </>
      )}
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  pieRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  centerLabel: {
    alignItems: 'center',
  },
  centerValue: {
    fontSize: 18,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  legendWrap: {
    flex: 1,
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
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  emptyText: {
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 10,
  },
});
