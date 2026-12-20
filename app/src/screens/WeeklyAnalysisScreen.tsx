import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BarChart } from 'react-native-gifted-charts';
import { useShallow } from 'zustand/react/shallow';
import { type DailySummary } from '@/db';
import { useTrunkGuardStore } from '@/state';
import {
  formatDuration,
  formatReadableDate,
  formatShortDay,
  useAppTheme,
} from '@/utils';
import {
  Card,
  LegendRow,
  MetricCard,
  MoreDetailsSection,
  PillButton,
  ScreenLayout,
} from './components';

export function WeeklyAnalysisScreen() {
  const theme = useAppTheme();

  const {
    selectedDateKey,
    selectedWeekSummaries,
    selectedPrevWeekSummaries,
    aiGenerating,
    aiStreamText,
    adviceHistory,
    generateWeeklyAdvice,
    stopAiGeneration,
  } = useTrunkGuardStore(
    useShallow((s) => ({
      selectedDateKey: s.selectedDateKey,
      selectedWeekSummaries: s.selectedWeekSummaries,
      selectedPrevWeekSummaries: s.selectedPrevWeekSummaries,
      aiGenerating: s.aiGenerating,
      aiStreamText: s.aiStreamText,
      adviceHistory: s.adviceHistory,
      generateWeeklyAdvice: s.generateWeeklyAdvice,
      stopAiGeneration: s.stopAiGeneration,
    }))
  );

  const totals = useMemo(() => {
    let worn = 0;
    let work = 0;
    let up = 0;
    let fwd = 0;
    let left = 0;
    let right = 0;
    let rec = 0;
    let move = 0;
    let activeDays = 0;
    let bestDay: DailySummary | null = null;
    let worstDay: DailySummary | null = null;

    for (const day of selectedWeekSummaries) {
      const m = day.metrics;
      worn += m.wornTime;
      work += m.workTime;
      up += m.correctPosture;
      fwd += m.fwd;
      left += m.left;
      right += m.right;
      rec += m.rec;
      move += m.movingTime;
      if (day.hasData && m.workTime > 0) {
        activeDays += 1;
        if (!bestDay || m.postureScore > bestDay.metrics.postureScore) {
          bestDay = day;
        }
        if (!worstDay || m.postureScore < worstDay.metrics.postureScore) {
          worstDay = day;
        }
      }
    }

    const avgScore = work > 0 ? (100 * up) / work : 0;

    let prevUp = 0;
    let prevWork = 0;
    for (const d of selectedPrevWeekSummaries) {
      prevUp += d.metrics.correctPosture;
      prevWork += d.metrics.workTime;
    }
    const changeVsPrevPp =
      prevWork > 0 ? avgScore - (100 * prevUp) / prevWork : null;

    const badPairs: { label: string; sec: number; color: string }[] = [
      { label: 'Forward lean', sec: fwd, color: theme.posture.forwardLean },
      { label: 'Left lean', sec: left, color: theme.posture.leftLean },
      { label: 'Right lean', sec: right, color: theme.posture.rightLean },
      { label: 'Reclined', sec: rec, color: theme.posture.reclined },
    ];
    badPairs.sort((a, b) => b.sec - a.sec);
    const topBad =
      badPairs[0] && badPairs[0].sec > 0
        ? badPairs[0]
        : { label: 'None', sec: 0, color: theme.colors.textMuted };

    return {
      worn,
      up,
      fwd,
      left,
      right,
      rec,
      move,
      activeDays,
      avgScore,
      bestDay,
      worstDay,
      topBad,
      changeVsPrevPp,
    };
  }, [
    selectedPrevWeekSummaries,
    selectedWeekSummaries,
    theme.colors.textMuted,
    theme.posture,
  ]);

  const weeklyBarSig = selectedWeekSummaries
    .map(
      (day) =>
        `${day.dateKey}:${day.hasData ? Math.round(day.metrics.postureScore) : -1}`
    )
    .join('|');

  const scoreBars = useMemo(
    () =>
      selectedWeekSummaries.map((day) => {
        const score = Math.round(day.metrics.postureScore);
        return {
          value: score,
          label: formatShortDay(day.dateKey),
          frontColor: !day.hasData
            ? theme.colors.border
            : day.dateKey === selectedDateKey
              ? theme.colors.accentDark
              : theme.posture.correct,
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      selectedDateKey,
      theme.colors.accentDark,
      theme.colors.border,
      theme.posture.correct,
      weeklyBarSig,
    ]
  );

  const weekStart = selectedWeekSummaries[0]?.dateKey;
  const weekEnd = selectedWeekSummaries[6]?.dateKey;
  const weekPeriodKey = weekStart ?? selectedDateKey;

  const latestWeeklyAdvice = useMemo(
    () =>
      adviceHistory.find(
        (a) => a.scope === 'weekly' && a.periodKey === weekPeriodKey
      ),
    [adviceHistory, weekPeriodKey]
  );

  const prevDeltaText =
    totals.changeVsPrevPp === null
      ? '--'
      : `${totals.changeVsPrevPp >= 0 ? '+' : ''}${totals.changeVsPrevPp.toFixed(1)} pp`;

  return (
    <ScreenLayout title="Weekly Analysis">
      {totals.activeDays === 0 ? (
        <Card>
          <Text
            style={[styles.emptyText, { color: theme.colors.textSecondary }]}
          >
            {weekStart && weekEnd
              ? `No data for ${formatReadableDate(weekStart)} – ${formatReadableDate(weekEnd)}.`
              : 'No data yet. Connect your belt'}
          </Text>
        </Card>
      ) : (
        <>
          <Card>
            <View style={styles.topRow}>
              <View style={styles.titleBlock}>
                <Text
                  style={[styles.cardTitle, { color: theme.colors.textPrimary }]}
                >
                  Week average
                </Text>
                {weekStart && weekEnd ? (
                  <Text
                    style={[styles.rangeText, { color: theme.colors.textMuted }]}
                  >
                    {formatReadableDate(weekStart)} –{' '}
                    {formatReadableDate(weekEnd)}
                  </Text>
                ) : null}
              </View>
              <Text style={[styles.avgText, { color: theme.posture.correct }]}>
                {totals.avgScore.toFixed(0)}%
              </Text>
            </View>
            <View style={styles.chartWrap}>
              <BarChart
                data={scoreBars}
                barWidth={20}
                spacing={12}
                initialSpacing={8}
                endSpacing={8}
                roundedTop
                maxValue={100}
                noOfSections={4}
                yAxisThickness={0}
                xAxisThickness={1}
                xAxisColor={theme.colors.border}
                rulesColor={theme.colors.border}
                yAxisTextStyle={{ color: theme.colors.textMuted, fontSize: 11 }}
                xAxisLabelTextStyle={{
                  color: theme.colors.textSecondary,
                  fontSize: 11,
                }}
                height={155}
              />
            </View>
          </Card>

          <View style={styles.grid}>
            <MetricCard
              label={
                totals.bestDay
                  ? `Best · ${formatShortDay(totals.bestDay.dateKey)}`
                  : 'Best day'
              }
              value={
                totals.bestDay
                  ? `${totals.bestDay.metrics.postureScore.toFixed(0)}%`
                  : '--'
              }
              accentColor={theme.posture.correct}
              style={styles.halfCard}
            />
            <MetricCard
              label={
                totals.worstDay
                  ? `Worst · ${formatShortDay(totals.worstDay.dateKey)}`
                  : 'Worst day'
              }
              value={
                totals.worstDay
                  ? `${totals.worstDay.metrics.postureScore.toFixed(0)}%`
                  : '--'
              }
              accentColor={theme.posture.reclined}
              style={styles.halfCard}
            />
            <MetricCard
              label="Vs prior week"
              value={prevDeltaText}
              accentColor={
                totals.changeVsPrevPp !== null && totals.changeVsPrevPp >= 0
                  ? theme.posture.correct
                  : undefined
              }
              style={styles.halfCard}
            />
            <MetricCard
              label="Most common slip"
              value={totals.topBad.label}
              accentColor={totals.topBad.color}
              style={styles.halfCard}
            />
          </View>

          <MoreDetailsSection>
            <Card>
              <Text
                style={[styles.cardTitle, { color: theme.colors.textPrimary }]}
              >
                Time breakdown ({formatDuration(totals.worn)} worn)
              </Text>
              <LegendRow
                label="Correct"
                color={theme.posture.correct}
                durationText={formatDuration(totals.up)}
              />
              <LegendRow
                label="Forward lean"
                color={theme.posture.forwardLean}
                durationText={formatDuration(totals.fwd)}
              />
              <LegendRow
                label="Left lean"
                color={theme.posture.leftLean}
                durationText={formatDuration(totals.left)}
              />
              <LegendRow
                label="Right lean"
                color={theme.posture.rightLean}
                durationText={formatDuration(totals.right)}
              />
              <LegendRow
                label="Reclined"
                color={theme.posture.reclined}
                durationText={formatDuration(totals.rec)}
              />
              <LegendRow
                label="Moving"
                color={theme.posture.moving}
                durationText={formatDuration(totals.move)}
              />
            </Card>

            <Card>
              <Text
                style={[styles.cardTitle, { color: theme.colors.textPrimary }]}
              >
                Weekly advice
              </Text>
              {aiGenerating && aiStreamText ? (
                <View
                  style={[
                    styles.adviceBox,
                    {
                      backgroundColor: theme.colors.surfaceElevated,
                      borderRadius: theme.radius.inner,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.adviceText,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    {aiStreamText}
                  </Text>
                </View>
              ) : latestWeeklyAdvice ? (
                <View
                  style={[
                    styles.adviceBox,
                    {
                      backgroundColor: theme.colors.surfaceElevated,
                      borderRadius: theme.radius.inner,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.adviceText,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    {latestWeeklyAdvice.adviceText}
                  </Text>
                </View>
              ) : null}

              {aiGenerating ? (
                <PillButton
                  label="Stop"
                  variant="danger"
                  onPress={() => void stopAiGeneration()}
                />
              ) : (
                <PillButton
                  label="Generate Weekly Advice"
                  icon="sparkles"
                  onPress={() => void generateWeeklyAdvice(selectedDateKey)}
                />
              )}
            </Card>
          </MoreDetailsSection>
        </>
      )}
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleBlock: {
    flex: 1,
    gap: 2,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  rangeText: {
    fontSize: 12,
  },
  avgText: {
    fontSize: 28,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  chartWrap: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  halfCard: {
    minWidth: '46%',
  },
  adviceBox: {
    padding: 14,
  },
  adviceText: {
    fontSize: 14,
    lineHeight: 21,
  },
  emptyText: {
    fontSize: 14,
    textAlign: 'center',
    paddingVertical: 14,
  },
});
