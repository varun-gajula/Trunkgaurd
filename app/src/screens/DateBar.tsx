import React, { useCallback, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useShallow } from 'zustand/react/shallow';
import type { DailySummary } from '@/db';
import { useTrunkGuardStore } from '@/state';
import {
  formatCompactDuration,
  formatDayNumber,
  formatLongDateHeader,
  formatWeekdayLetter,
  shiftDateKey,
  toLocalDateKey,
  useAppTheme,
} from '@/utils';

const CHIP_WIDTH = 56;
const CHIP_GAP = 6;
const DATE_BAR_DAYS = 14;

const DateChip = React.memo(function DateChip({
  dateKey,
  hasData,
  wornTime,
  postureScore,
  selected,
  onPress,
}: {
  dateKey: string;
  hasData: boolean;
  wornTime: number;
  postureScore: number;
  selected: boolean;
  onPress: (dk: string) => void;
}) {
  const theme = useAppTheme();
  const bg = selected
    ? theme.colors.accentDark
    : hasData
      ? theme.colors.surface
      : theme.colors.surfaceElevated;
  const borderColor = selected
    ? theme.colors.accentDark
    : hasData
      ? theme.colors.border
      : 'transparent';
  const mainTextColor = selected
    ? '#FFFFFF'
    : hasData
      ? theme.colors.textPrimary
      : theme.colors.textMuted;
  const subTextColor = selected
    ? 'rgba(255,255,255,0.88)'
    : hasData
      ? theme.colors.textSecondary
      : theme.colors.textMuted;

  return (
    <Pressable
      onPress={() => onPress(dateKey)}
      style={[styles.chip, { backgroundColor: bg, borderColor }]}
    >
      <Text style={[styles.chipWeekday, { color: subTextColor }]}>
        {formatWeekdayLetter(dateKey)}
      </Text>
      <Text style={[styles.chipDay, { color: mainTextColor }]}>
        {formatDayNumber(dateKey)}
      </Text>
      {hasData ? (
        <>
          <View
            style={[
              styles.chipDot,
              {
                backgroundColor: selected ? '#FFFFFF' : theme.posture.correct,
              },
            ]}
          />
          <Text
            style={[styles.chipMeta, { color: subTextColor }]}
            numberOfLines={1}
          >
            {formatCompactDuration(wornTime)}
          </Text>
          <Text
            style={[
              styles.chipMeta,
              {
                color: selected ? '#FFFFFF' : theme.posture.correct,
                fontWeight: '700',
              },
            ]}
            numberOfLines={1}
          >
            {Math.round(postureScore)}%
          </Text>
        </>
      ) : (
        <View style={styles.chipEmptySpacer} />
      )}
    </Pressable>
  );
});

export const DateBar = React.memo(function DateBar() {
  const theme = useAppTheme();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const viewportWidthRef = useRef(0);
  const contentWidthRef = useRef(0);
  const pendingScrollTargetRef = useRef<'end' | number | null>('end');
  const [pickerOpen, setPickerOpen] = useState(false);

  const {
    selectedDateKey,
    monthlySummaries,
    availableDates,
    setSelectedDateKey,
  } = useTrunkGuardStore(
    useShallow((s) => ({
      selectedDateKey: s.selectedDateKey,
      monthlySummaries: s.monthlySummaries,
      availableDates: s.availableDates,
      setSelectedDateKey: s.setSelectedDateKey,
    }))
  );

  const todayKey = toLocalDateKey();
  const isToday = selectedDateKey === todayKey;

  const recentDays = useMemo(
    () => monthlySummaries.slice(-DATE_BAR_DAYS),
    [monthlySummaries]
  );

  const summaryByDate = useMemo(() => {
    const map = new Map<string, DailySummary>();
    for (const d of monthlySummaries) {
      map.set(d.dateKey, d);
    }
    return map;
  }, [monthlySummaries]);

  const pickerRows = useMemo(
    () =>
      availableDates.map((dk) => {
        const s = summaryByDate.get(dk);
        return {
          dateKey: dk,
          label: formatLongDateHeader(dk),
          wornText: s ? formatCompactDuration(s.metrics.wornTime) : null,
          scoreText:
            s && s.metrics.workTime > 0
              ? `${Math.round(s.metrics.postureScore)}%`
              : null,
        };
      }),
    [availableDates, summaryByDate]
  );

  const applyPendingScroll = useCallback(() => {
    const target = pendingScrollTargetRef.current;
    if (
      target === null ||
      recentDays.length === 0 ||
      viewportWidthRef.current <= 0 ||
      contentWidthRef.current <= 0
    ) {
      return;
    }
    if (target === 'end') {
      scrollRef.current?.scrollToEnd({ animated: false });
      return;
    }
    const maxOffset = Math.max(
      0,
      contentWidthRef.current - viewportWidthRef.current
    );
    const desired =
      target * (CHIP_WIDTH + CHIP_GAP) -
      Math.max(0, (viewportWidthRef.current - CHIP_WIDTH) / 2);
    scrollRef.current?.scrollTo({
      x: Math.min(maxOffset, Math.max(0, desired)),
      animated: false,
    });
  }, [recentDays.length]);

  const handleSelect = (dk: string) => {
    if (dk > todayKey) return;
    if (dk === todayKey) {
      pendingScrollTargetRef.current = 'end';
      scrollRef.current?.scrollToEnd({ animated: false });
    } else {
      const idx = recentDays.findIndex((d) => d.dateKey === dk);
      pendingScrollTargetRef.current = idx >= 0 ? idx : null;
      if (idx >= 0) {
        applyPendingScroll();
      }
    }
    void setSelectedDateKey(dk);
  };

  return (
    <View
      style={[
        styles.wrapper,
        {
          backgroundColor: theme.colors.background,
          borderBottomColor: theme.colors.border,
        },
      ]}
    >
      <View style={styles.topRow}>
        <Pressable
          onPress={() => handleSelect(shiftDateKey(selectedDateKey, -1))}
          accessibilityLabel="Previous day"
          style={[
            styles.arrowBtn,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <Ionicons
            name="chevron-back"
            size={18}
            color={theme.colors.textPrimary}
          />
        </Pressable>

        <Text
          style={[styles.dateTitle, { color: theme.colors.textPrimary }]}
          numberOfLines={1}
        >
          {formatLongDateHeader(selectedDateKey)}
        </Text>

        <Pressable
          disabled={isToday}
          onPress={() => handleSelect(shiftDateKey(selectedDateKey, 1))}
          accessibilityLabel="Next day"
          style={[
            styles.arrowBtn,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              opacity: isToday ? 0.35 : 1,
            },
          ]}
        >
          <Ionicons
            name="chevron-forward"
            size={18}
            color={theme.colors.textPrimary}
          />
        </Pressable>

        <Pressable
          disabled={isToday}
          onPress={() => handleSelect(todayKey)}
          accessibilityLabel="Go to today"
          style={[
            styles.todayBtn,
            {
              backgroundColor: isToday
                ? theme.colors.surfaceElevated
                : theme.colors.accentDark,
              borderColor: isToday
                ? theme.colors.border
                : theme.colors.accentDark,
            },
          ]}
        >
          <Text
            style={[
              styles.todayBtnText,
              {
                color: isToday ? theme.colors.textMuted : '#FFFFFF',
              },
            ]}
          >
            Today
          </Text>
        </Pressable>

        <Pressable
          onPress={() => setPickerOpen(true)}
          accessibilityLabel="Open recorded dates calendar"
          style={[
            styles.arrowBtn,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <Ionicons
            name="calendar-outline"
            size={18}
            color={theme.colors.textPrimary}
          />
        </Pressable>
      </View>

      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipsRow}
        onLayout={(e) => {
          viewportWidthRef.current = e.nativeEvent.layout.width;
          applyPendingScroll();
        }}
        onContentSizeChange={(w) => {
          contentWidthRef.current = w;
          applyPendingScroll();
        }}
        onScrollBeginDrag={() => {
          pendingScrollTargetRef.current = null;
        }}
      >
        {recentDays.map((day) => (
          <DateChip
            key={day.dateKey}
            dateKey={day.dateKey}
            hasData={day.hasData}
            wornTime={day.metrics.wornTime}
            postureScore={day.metrics.postureScore}
            selected={day.dateKey === selectedDateKey}
            onPress={handleSelect}
          />
        ))}
      </ScrollView>

      <Modal
        visible={pickerOpen}
        transparent
        animationType="none"
        onRequestClose={() => setPickerOpen(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setPickerOpen(false)}
        >
          <Pressable
            style={[
              styles.modalSheet,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.border,
              },
            ]}
            onPress={() => {}}
          >
            <View style={styles.modalHeader}>
              <Text
                style={[styles.modalTitle, { color: theme.colors.textPrimary }]}
              >
                Recorded dates
              </Text>
              <Pressable
                onPress={() => setPickerOpen(false)}
                accessibilityLabel="Close calendar"
                hitSlop={8}
              >
                <Ionicons
                  name="close"
                  size={22}
                  color={theme.colors.textPrimary}
                />
              </Pressable>
            </View>

            {pickerRows.length === 0 ? (
              <Text
                style={[styles.emptyModalText, { color: theme.colors.textMuted }]}
              >
                No dates with stored data yet.
              </Text>
            ) : (
              <FlatList
                data={pickerRows}
                keyExtractor={(item) => item.dateKey}
                style={styles.modalList}
                renderItem={({ item }) => {
                  const active = item.dateKey === selectedDateKey;
                  return (
                    <Pressable
                      onPress={() => {
                        handleSelect(item.dateKey);
                        setPickerOpen(false);
                      }}
                      style={[
                        styles.pickerRow,
                        {
                          backgroundColor: active
                            ? theme.colors.accentSoft
                            : theme.colors.surfaceElevated,
                          borderColor: active
                            ? theme.colors.accent
                            : theme.colors.border,
                        },
                      ]}
                    >
                      <View style={styles.pickerRowLeft}>
                        <View
                          style={[
                            styles.pickerDot,
                            { backgroundColor: theme.posture.correct },
                          ]}
                        />
                        <Text
                          style={[
                            styles.pickerDateText,
                            { color: theme.colors.textPrimary },
                          ]}
                        >
                          {item.label}
                        </Text>
                      </View>
                      {item.wornText || item.scoreText ? (
                        <Text
                          style={[
                            styles.pickerMeta,
                            { color: theme.colors.textSecondary },
                          ]}
                        >
                          {[item.wornText, item.scoreText]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                      ) : null}
                    </Pressable>
                  );
                }}
              />
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: 14,
    paddingTop: 6,
    paddingBottom: 8,
    gap: 8,
    borderBottomWidth: 1,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  arrowBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  todayBtn: {
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  chipsRow: {
    gap: CHIP_GAP,
    paddingVertical: 2,
  },
  chip: {
    width: CHIP_WIDTH,
    minHeight: 76,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 5,
    paddingHorizontal: 2,
    gap: 1,
  },
  chipWeekday: {
    fontSize: 10,
    fontWeight: '600',
  },
  chipDay: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  chipDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    marginVertical: 1,
  },
  chipMeta: {
    fontSize: 9,
    lineHeight: 11,
    fontVariant: ['tabular-nums'],
  },
  chipEmptySpacer: {
    height: 29,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  modalSheet: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    maxHeight: '65%',
    gap: 12,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  modalList: {
    flexGrow: 0,
  },
  pickerRow: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  pickerRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pickerDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  pickerDateText: {
    fontSize: 14,
    fontWeight: '600',
  },
  pickerMeta: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  emptyModalText: {
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 16,
  },
});
