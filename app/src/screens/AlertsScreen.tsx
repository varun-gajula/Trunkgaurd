import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useShallow } from 'zustand/react/shallow';
import { POSTURE_LABELS, type PostureCode } from '@/ble';
import { useTrunkGuardStore } from '@/state';
import { formatReadableDate, formatTimeOfDay, useAppTheme } from '@/utils';
import { Card, PillButton, ScreenLayout } from './components';

type AlertFilter = 'all' | 0 | 1 | 3 | 2;

const FILTER_OPTIONS: { key: AlertFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 0, label: 'Forward' },
  { key: 1, label: 'Left' },
  { key: 3, label: 'Right' },
  { key: 2, label: 'Reclined' },
];

export function AlertsScreen() {
  const theme = useAppTheme();
  const router = useRouter();
  const [filter, setFilter] = useState<AlertFilter>('all');

  const {
    selectedDateKey,
    selectedDaySummary,
    selectedDayAlerts,
    markAlertsRead,
    setSelectedDateKey,
  } = useTrunkGuardStore(
    useShallow((s) => ({
      selectedDateKey: s.selectedDateKey,
      selectedDaySummary: s.selectedDaySummary,
      selectedDayAlerts: s.selectedDayAlerts,
      markAlertsRead: s.markAlertsRead,
      setSelectedDateKey: s.setSelectedDateKey,
    }))
  );

  const colorForAlertPosture = (posture: PostureCode): string => {
    switch (posture) {
      case 0:
        return theme.posture.forwardLean;
      case 1:
        return theme.posture.leftLean;
      case 3:
        return theme.posture.rightLean;
      case 2:
        return theme.posture.reclined;
      case 4:
        return theme.posture.correct;
    }
  };

  const filteredAlerts = useMemo(() => {
    if (filter === 'all') {
      return selectedDayAlerts;
    }
    return selectedDayAlerts.filter((ev) => ev.posture === filter);
  }, [filter, selectedDayAlerts]);

  const unreadCount = useMemo(
    () => selectedDayAlerts.filter((ev) => !ev.acknowledged).length,
    [selectedDayAlerts]
  );

  const handleAlertPress = async (dateKey: string) => {
    await setSelectedDateKey(dateKey);
    router.push('/(tabs)/daily');
  };

  const m = selectedDaySummary.metrics;
  const dayTotal = m.nFwd + m.nLeft + m.nRight + m.nRec;
  const hasAnyData = selectedDaySummary.hasData || selectedDayAlerts.length > 0;

  return (
    <ScreenLayout title="Alerts">
      {!hasAnyData ? (
        <Card>
          <Text
            style={[styles.emptyText, { color: theme.colors.textSecondary }]}
          >
            No data yet. Connect your belt
          </Text>
        </Card>
      ) : (
        <>
          <Card style={styles.heroCard}>
            <Text
              style={[styles.heroLabel, { color: theme.colors.textSecondary }]}
            >
              Alerts on {formatReadableDate(selectedDateKey)}
            </Text>
            <Text
              style={[styles.heroNumber, { color: theme.colors.textPrimary }]}
            >
              {dayTotal}
            </Text>
            <View style={styles.miniRow}>
              <Text
                style={[styles.miniItem, { color: theme.posture.forwardLean }]}
              >
                Forward {m.nFwd}
              </Text>
              <Text
                style={[styles.miniItem, { color: theme.posture.leftLean }]}
              >
                Left {m.nLeft}
              </Text>
              <Text
                style={[styles.miniItem, { color: theme.posture.rightLean }]}
              >
                Right {m.nRight}
              </Text>
              <Text
                style={[styles.miniItem, { color: theme.posture.reclined }]}
              >
                Reclined {m.nRec}
              </Text>
            </View>
          </Card>

          <View style={styles.filterRow}>
            {FILTER_OPTIONS.map((opt) => {
              const active = filter === opt.key;
              return (
                <Pressable
                  key={String(opt.key)}
                  onPress={() => setFilter(opt.key)}
                  style={[
                    styles.filterChip,
                    {
                      backgroundColor: active
                        ? theme.colors.accentDark
                        : theme.colors.surface,
                      borderColor: active
                        ? theme.colors.accentDark
                        : theme.colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.filterText,
                      { color: active ? '#FFFFFF' : theme.colors.textPrimary },
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Card>
            {filteredAlerts.length === 0 ? (
              <Text
                style={[styles.emptyText, { color: theme.colors.textMuted }]}
              >
                No alerts recorded for this filter.
              </Text>
            ) : (
              <View style={styles.eventList}>
                {filteredAlerts.slice(0, 30).map((ev) => {
                  const color = colorForAlertPosture(ev.posture);
                  return (
                    <Pressable
                      key={ev.id}
                      onPress={() => void handleAlertPress(ev.dateKey)}
                      style={({ pressed }) => [
                        styles.eventRow,
                        {
                          backgroundColor: theme.colors.surfaceElevated,
                          borderColor: theme.colors.border,
                          opacity: pressed ? 0.78 : 1,
                        },
                      ]}
                    >
                      <View
                        style={[styles.eventDot, { backgroundColor: color }]}
                      />
                      <View style={styles.eventBody}>
                        <Text
                          style={[
                            styles.eventTitle,
                            { color: theme.colors.textPrimary },
                          ]}
                        >
                          {POSTURE_LABELS[ev.posture]}
                        </Text>
                        <Text
                          style={[
                            styles.eventMeta,
                            { color: theme.colors.textSecondary },
                          ]}
                        >
                          {formatTimeOfDay(ev.timestampMs)}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.eventAngle,
                          { color: theme.colors.textMuted },
                        ]}
                      >
                        {ev.flexDeg}° / {ev.latDeg}°
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </Card>

          {unreadCount > 0 ? (
            <PillButton
              label={`Mark ${unreadCount} read`}
              variant="secondary"
              onPress={() => void markAlertsRead(selectedDateKey)}
            />
          ) : null}
        </>
      )}
    </ScreenLayout>
  );
}

const styles = StyleSheet.create({
  heroCard: {
    alignItems: 'center',
    gap: 8,
  },
  heroLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  heroNumber: {
    fontSize: 44,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  miniRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 14,
  },
  miniItem: {
    fontSize: 13,
    fontWeight: '700',
  },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterChip: {
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterText: {
    fontSize: 13,
    fontWeight: '700',
  },
  emptyText: {
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 12,
  },
  eventList: {
    gap: 10,
  },
  eventRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 1,
  },
  eventDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  eventBody: {
    flex: 1,
    gap: 2,
  },
  eventTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  eventMeta: {
    fontSize: 12,
  },
  eventAngle: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
