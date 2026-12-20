import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import { useTrunkGuardStore } from '@/state';
import { formatDuration, useAppTheme } from '@/utils';
import { Card, MetricCard, ScreenLayout } from './components';

export function PostureImprovementScreen() {
  const theme = useAppTheme();

  const { selectedWeekSummaries, selectedDaySummary } = useTrunkGuardStore(
    useShallow((s) => ({
      selectedWeekSummaries: s.selectedWeekSummaries,
      selectedDaySummary: s.selectedDaySummary,
    }))
  );

  const totals = useMemo(() => {
    let activeDays = 0;
    let totalFwd = 0;
    let totalLeft = 0;
    let totalRight = 0;
    let totalRec = 0;

    for (const day of selectedWeekSummaries) {
      if (day.hasData && day.metrics.workTime > 0) {
        activeDays += 1;
      }
      totalFwd += day.metrics.fwd;
      totalLeft += day.metrics.left;
      totalRight += day.metrics.right;
      totalRec += day.metrics.rec;
    }

    return {
      activeDays,
      totalFwd,
      totalLeft,
      totalRight,
      totalRec,
    };
  }, [selectedWeekSummaries]);

  const topSlip = useMemo(() => {
    const items = [
      {
        label: 'Forward lean',
        sec: totals.totalFwd,
        color: theme.posture.forwardLean,
        cue: 'raise your screen to eye level and bring your keyboard closer.',
      },
      {
        label: 'Left lean',
        sec: totals.totalLeft,
        color: theme.posture.leftLean,
        cue: 'level both armrests and sit evenly on both hips.',
      },
      {
        label: 'Right lean',
        sec: totals.totalRight,
        color: theme.posture.rightLean,
        cue: 'keep your mouse closer to the center of your desk.',
      },
      {
        label: 'Reclined',
        sec: totals.totalRec,
        color: theme.posture.reclined,
        cue: 'sit back against lumbar support instead of sliding forward.',
      },
    ];
    items.sort((a, b) => b.sec - a.sec);
    return items[0]!;
  }, [totals, theme.posture]);

  const focusSentence =
    totals.activeDays === 0
      ? 'No data yet. Connect your belt'
      : topSlip.sec === 0
        ? 'No bad posture recorded in this week. Keep alternating sitting with short standing breaks.'
        : `Focus on reducing ${topSlip.label.toLowerCase()}: ${topSlip.cue}`;

  const hasData = totals.activeDays > 0 || selectedDaySummary.hasData;

  return (
    <ScreenLayout title="Posture Improvement">
      {!hasData ? (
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
            <Text style={[styles.cardTitle, { color: theme.colors.textPrimary }]}>
              Focus for tomorrow
            </Text>
            <View
              style={[
                styles.focusBox,
                {
                  backgroundColor: theme.colors.surfaceElevated,
                  borderRadius: theme.radius.inner,
                },
              ]}
            >
              <Text
                style={[styles.focusText, { color: theme.colors.textPrimary }]}
              >
                {focusSentence}
              </Text>
            </View>
          </Card>

          <View style={styles.grid}>
            <MetricCard
              label="Forward lean"
              value={formatDuration(totals.totalFwd)}
              accentColor={theme.posture.forwardLean}
              style={styles.halfCard}
            />
            <MetricCard
              label="Left lean"
              value={formatDuration(totals.totalLeft)}
              accentColor={theme.posture.leftLean}
              style={styles.halfCard}
            />
            <MetricCard
              label="Right lean"
              value={formatDuration(totals.totalRight)}
              accentColor={theme.posture.rightLean}
              style={styles.halfCard}
            />
            <MetricCard
              label="Reclined"
              value={formatDuration(totals.totalRec)}
              accentColor={theme.posture.reclined}
              style={styles.halfCard}
            />
          </View>
        </>
      )}
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  focusBox: {
    padding: 14,
  },
  focusText: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '600',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  halfCard: {
    minWidth: '46%',
  },
  emptyText: {
    fontSize: 14,
    textAlign: 'center',
    paddingVertical: 14,
  },
});
