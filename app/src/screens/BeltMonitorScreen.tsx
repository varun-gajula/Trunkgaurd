import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { File, Paths } from 'expo-file-system';
import { useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { telemetryEngine, type SerialLogEntry } from '@/ble';
import { useAppTheme } from '@/utils';

type MonitorFilter = 'all' | 'text' | 'packets' | 'errors';

const FILTER_OPTIONS: { key: MonitorFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'text', label: 'Text lines only' },
  { key: 'packets', label: 'Packets only' },
  { key: 'errors', label: 'Errors' },
];

const MONO_FONT = Platform.select({
  android: 'monospace',
  ios: 'Menlo',
  default: 'monospace',
});

const SerialRowItem = React.memo(function SerialRowItem({
  item,
  normalColor,
  timestampColor,
  errorColor,
  alertLineColor,
  decLineColor,
  textLineColor,
}: {
  item: SerialLogEntry;
  normalColor: string;
  timestampColor: string;
  errorColor: string;
  alertLineColor: string;
  decLineColor: string;
  textLineColor: string;
}) {
  const isAlertText = item.rawLine.startsWith('#TG,alert,');
  const isDecText = item.rawLine.startsWith('#TG,dec,');
  const lineColor =
    item.kind === 'error' || item.badChecksum
      ? errorColor
      : isAlertText
        ? alertLineColor
        : isDecText
          ? decLineColor
          : item.kind === 'text'
            ? textLineColor
            : normalColor;

  return (
    <Text style={[styles.logLine, { color: lineColor }]}>
      <Text style={{ color: timestampColor }}>[{item.timestampText}] </Text>
      {item.rawLine}
      {item.badChecksum
        ? ' [bad checksum]'
        : item.note
          ? ` [${item.note}]`
          : ''}
    </Text>
  );
});

export function BeltMonitorScreen() {
  const theme = useAppTheme();
  const router = useRouter();
  const listRef = useRef<FlatList<SerialLogEntry>>(null);

  const [entries, setEntries] = useState<SerialLogEntry[]>(() => [
    ...telemetryEngine.getSerialLines(),
  ]);
  const [filter, setFilter] = useState<MonitorFilter>('all');
  const [paused, setPaused] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const pausedRef = useRef(false);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    const unsub = telemetryEngine.subscribeSerialLines((nextEntries) => {
      if (!pausedRef.current) {
        setEntries(nextEntries);
      }
    });
    return unsub;
  }, []);

  const filtered = useMemo(() => {
    if (filter === 'all') return entries;
    if (filter === 'text') {
      return entries.filter((e) => e.kind === 'text');
    }
    if (filter === 'packets') {
      return entries.filter((e) => e.kind === 'tgs' || e.kind === 'tgc');
    }
    return entries.filter((e) => e.kind === 'error' || e.badChecksum);
  }, [entries, filter]);

  const handleTogglePause = () => {
    if (paused) {
      setEntries([...telemetryEngine.getSerialLines()]);
    }
    setPaused((p) => !p);
  };

  const handleClear = () => {
    telemetryEngine.clearSerialLines();
    setEntries([]);
    setStatusNotice('Cleared');
  };

  const formatForExport = (items: SerialLogEntry[]) =>
    items
      .map((e) => {
        const suffix = e.badChecksum
          ? ' [bad checksum]'
          : e.note
            ? ` [${e.note}]`
            : '';
        return `[${e.timestampText}] ${e.rawLine}${suffix}`;
      })
      .join('\n');

  const handleCopyAll = async () => {
    try {
      const content = formatForExport(filtered);
      await Clipboard.setStringAsync(content);
      setStatusNotice(`Copied ${filtered.length} line(s)`);
    } catch {
      setStatusNotice('Copy failed');
    }
  };

  const handleShareText = async () => {
    try {
      const content = formatForExport(filtered);
      const outFile = new File(Paths.cache, 'trunkguard-belt-monitor.txt');
      outFile.create({ overwrite: true });
      await outFile.write(content);
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(outFile.uri, {
          mimeType: 'text/plain',
          dialogTitle: 'Share Belt Monitor Log',
        });
      }
      setStatusNotice('Saved trunkguard-belt-monitor.txt');
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : 'Share failed');
    }
  };

  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      style={[styles.safeArea, { backgroundColor: theme.colors.background }]}
    >
      <View
        style={[styles.topBar, { borderBottomColor: theme.colors.border }]}
      >
        <Pressable
          onPress={() => router.back()}
          accessibilityLabel="Back"
          style={({ pressed }) => [
            styles.backBtn,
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
          Belt monitor
        </Text>
        <Text style={[styles.countTag, { color: theme.colors.textMuted }]}>
          {filtered.length}/500
        </Text>
      </View>

      <View style={styles.controlsWrap}>
        <View style={styles.filterRow}>
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.key;
            return (
              <Pressable
                key={opt.key}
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

        <View style={styles.actionRow}>
          <Pressable
            onPress={handleTogglePause}
            style={[
              styles.smallBtn,
              {
                backgroundColor: paused
                  ? theme.colors.accentDark
                  : theme.colors.surfaceElevated,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <Text
              style={[
                styles.smallBtnText,
                { color: paused ? '#FFFFFF' : theme.colors.textPrimary },
              ]}
            >
              {paused ? 'Resume' : 'Pause'}
            </Text>
          </Pressable>

          <Pressable
            onPress={handleClear}
            style={[
              styles.smallBtn,
              {
                backgroundColor: theme.colors.surfaceElevated,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <Text
              style={[styles.smallBtnText, { color: theme.colors.textPrimary }]}
            >
              Clear
            </Text>
          </Pressable>

          <Pressable
            onPress={() => void handleCopyAll()}
            style={[
              styles.smallBtn,
              {
                backgroundColor: theme.colors.surfaceElevated,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <Text
              style={[styles.smallBtnText, { color: theme.colors.textPrimary }]}
            >
              Copy all
            </Text>
          </Pressable>

          <Pressable
            onPress={() => void handleShareText()}
            style={[
              styles.smallBtn,
              {
                backgroundColor: theme.colors.surfaceElevated,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <Text
              style={[styles.smallBtnText, { color: theme.colors.textPrimary }]}
            >
              Share as a text file
            </Text>
          </Pressable>
        </View>

        {statusNotice ? (
          <Text style={[styles.noticeText, { color: theme.colors.accent }]}>
            {statusNotice}
          </Text>
        ) : null}
      </View>

      <View
        style={[
          styles.terminalBox,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.border,
          },
        ]}
      >
        {filtered.length === 0 ? (
          <Text style={[styles.emptyText, { color: theme.colors.textMuted }]}>
            No belt lines received yet. Connect your belt to stream raw $TGS,
            $TGC, #TG, and #ESP lines.
          </Text>
        ) : (
          <FlatList
            ref={listRef}
            data={filtered}
            keyExtractor={(item) => String(item.id)}
            renderItem={({ item }) => (
              <SerialRowItem
                item={item}
                normalColor={theme.colors.textPrimary}
                timestampColor={theme.colors.textMuted}
                errorColor={theme.posture.reclined}
                alertLineColor={theme.posture.forwardLean}
                decLineColor={theme.colors.textMuted}
                textLineColor={theme.colors.accent}
              />
            )}
            contentContainerStyle={styles.listContent}
            onContentSizeChange={() => {
              if (!paused) {
                listRef.current?.scrollToEnd({ animated: false });
              }
            }}
          />
        )}
      </View>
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
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  backBtn: {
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
  countTag: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    minWidth: 48,
    textAlign: 'right',
  },
  controlsWrap: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  filterChip: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterText: {
    fontSize: 12,
    fontWeight: '700',
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  smallBtn: {
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  noticeText: {
    fontSize: 12,
    fontWeight: '600',
  },
  terminalBox: {
    flex: 1,
    marginHorizontal: 12,
    marginBottom: 12,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  listContent: {
    padding: 10,
    gap: 4,
  },
  logLine: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    lineHeight: 16,
  },
  emptyText: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    lineHeight: 18,
    padding: 16,
  },
});
