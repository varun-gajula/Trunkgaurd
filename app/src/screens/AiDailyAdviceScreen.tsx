import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useShallow } from 'zustand/react/shallow';
import { hasEnoughDataForAdvice } from '@/ble';
import { useTrunkGuardStore } from '@/state';
import { formatDuration, formatReadableDate, useAppTheme } from '@/utils';
import {
  Card,
  MetricCard,
  MoreDetailsSection,
  PillButton,
  ScreenLayout,
  StatusChip,
} from './components';

export function AiDailyAdviceScreen() {
  const theme = useAppTheme();
  const router = useRouter();

  const {
    selectedDateKey,
    selectedDaySummary,
    selectedModelName,
    modelLoaded,
    aiGenerating,
    aiStreamText,
    adviceHistory,
    generateDailyAdvice,
    stopAiGeneration,
  } = useTrunkGuardStore(
    useShallow((s) => ({
      selectedDateKey: s.selectedDateKey,
      selectedDaySummary: s.selectedDaySummary,
      selectedModelName: s.selectedModelName,
      modelLoaded: s.modelLoaded,
      aiGenerating: s.aiGenerating,
      aiStreamText: s.aiStreamText,
      adviceHistory: s.adviceHistory,
      generateDailyAdvice: s.generateDailyAdvice,
      stopAiGeneration: s.stopAiGeneration,
    }))
  );

  const dailyHistory = useMemo(
    () => adviceHistory.filter((item) => item.scope === 'daily'),
    [adviceHistory]
  );

  const latestForDate = useMemo(
    () => dailyHistory.find((item) => item.periodKey === selectedDateKey),
    [dailyHistory, selectedDateKey]
  );

  const displayedText = aiGenerating
    ? aiStreamText || 'Generating...'
    : latestForDate?.adviceText || aiStreamText || '';

  const m = selectedDaySummary.metrics;
  const alertsTotal = m.nFwd + m.nLeft + m.nRight + m.nRec;
  const hasRealDayData =
    selectedDaySummary.hasData && hasEnoughDataForAdvice(m);

  return (
    <ScreenLayout title="AI Daily Advice">
      <StatusChip
        label={
          modelLoaded
            ? `Llama · ${selectedModelName ?? 'Ready'}`
            : 'Fallback mode'
        }
        color={modelLoaded ? theme.posture.correct : theme.posture.leftLean}
        onPress={() => router.push('/settings')}
      />

      <Card>
        <View style={styles.adviceHeader}>
          <Text style={[styles.cardTitle, { color: theme.colors.textPrimary }]}>
            {formatReadableDate(selectedDateKey)}
          </Text>
          {latestForDate ? (
            <Text style={[styles.modelTag, { color: theme.colors.textMuted }]}>
              {latestForDate.modelName}
            </Text>
          ) : null}
        </View>

        <View
          style={[
            styles.adviceBox,
            {
              backgroundColor: theme.colors.surfaceElevated,
              borderRadius: theme.radius.inner,
            },
          ]}
        >
          {displayedText ? (
            <Text
              style={[styles.adviceText, { color: theme.colors.textPrimary }]}
            >
              {displayedText}
            </Text>
          ) : (
            <Text
              style={[styles.emptyText, { color: theme.colors.textSecondary }]}
            >
              {hasRealDayData
                ? 'Tap Generate for 4-part advice based on this date.'
                : 'Not enough data yet. Connect your belt'}
            </Text>
          )}
        </View>

        {aiGenerating ? (
          <PillButton
            label="Stop"
            variant="danger"
            onPress={() => void stopAiGeneration()}
          />
        ) : (
          <PillButton
            label="Generate"
            icon="sparkles"
            onPress={() => void generateDailyAdvice(selectedDateKey)}
          />
        )}
      </Card>

      <MoreDetailsSection>
        {!hasRealDayData ? (
          <Card>
            <Text
              style={[styles.emptyText, { color: theme.colors.textSecondary }]}
            >
              No data yet. Connect your belt
            </Text>
          </Card>
        ) : (
          <View style={styles.grid}>
            <MetricCard
              label="Worn"
              value={formatDuration(m.wornTime)}
              style={styles.halfCard}
            />
            <MetricCard
              label="Score"
              value={`${m.postureScore.toFixed(0)}%`}
              accentColor={theme.posture.correct}
              style={styles.halfCard}
            />
            <MetricCard
              label="Correct"
              value={formatDuration(m.correctPosture)}
              accentColor={theme.posture.correct}
              style={styles.halfCard}
            />
            <MetricCard
              label="Alerts"
              value={String(alertsTotal)}
              accentColor={
                alertsTotal > 0 ? theme.posture.forwardLean : undefined
              }
              style={styles.halfCard}
            />
          </View>
        )}

        {dailyHistory.slice(0, 5).map((item) => (
          <Card key={item.id}>
            <Text
              style={[styles.historyMeta, { color: theme.colors.textMuted }]}
            >
              {formatReadableDate(item.periodKey)} · {item.modelName}
            </Text>
            <Text
              style={[styles.historyText, { color: theme.colors.textPrimary }]}
            >
              {item.adviceText}
            </Text>
          </Card>
        ))}
      </MoreDetailsSection>
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  adviceHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  modelTag: {
    fontSize: 12,
    fontWeight: '600',
  },
  adviceBox: {
    padding: 13,
  },
  adviceText: {
    fontSize: 14,
    lineHeight: 20,
  },
  emptyText: {
    fontSize: 14,
    lineHeight: 20,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  halfCard: {
    minWidth: '46%',
  },
  historyMeta: {
    fontSize: 12,
    fontWeight: '600',
  },
  historyText: {
    fontSize: 14,
    lineHeight: 20,
  },
});
