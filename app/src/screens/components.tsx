import React, { useState, type ReactNode } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useAppTheme } from '@/utils';
import { DateBar } from './DateBar';

interface ScreenLayoutProps {
  title: string;
  headerBanner?: boolean;
  headerLeft?: ReactNode;
  showDateBar?: boolean;
  children: ReactNode;
}

export function ScreenLayout({
  title,
  headerBanner = false,
  headerLeft,
  showDateBar = true,
  children,
}: ScreenLayoutProps) {
  const theme = useAppTheme();
  const router = useRouter();

  const gearButton = (
    <Pressable
      onPress={() => router.push('/settings')}
      accessibilityLabel="Settings"
      style={({ pressed }) => [
        styles.gearButton,
        {
          backgroundColor: headerBanner
            ? 'rgba(255,255,255,0.16)'
            : theme.colors.surface,
          borderColor: headerBanner
            ? 'rgba(255,255,255,0.24)'
            : theme.colors.border,
          opacity: pressed ? 0.75 : 1,
        },
      ]}
    >
      <Ionicons
        name="settings-outline"
        size={22}
        color={headerBanner ? theme.colors.headerText : theme.colors.textPrimary}
      />
    </Pressable>
  );

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.colors.background }]}
    >
      {headerBanner ? (
        <View
          style={[
            styles.bannerHeader,
            { backgroundColor: theme.colors.headerBg },
          ]}
        >
          <View style={styles.bannerLeft}>
            {headerLeft}
            <Text style={[styles.bannerTitle, { color: theme.colors.headerText }]}>
              {title}
            </Text>
          </View>
          {gearButton}
        </View>
      ) : (
        <View style={styles.topHeader}>
          <Text style={[styles.title, { color: theme.colors.textPrimary }]}>
            {title}
          </Text>
          {gearButton}
        </View>
      )}

      {showDateBar ? <DateBar /> : null}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

interface CardProps {
  children: ReactNode;
  style?: ViewStyle;
}

export const Card = React.memo(function Card({ children, style }: CardProps) {
  const theme = useAppTheme();
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          borderRadius: theme.radius.card,
        },
        theme.mode === 'light' ? styles.cardShadow : undefined,
        style,
      ]}
    >
      {children}
    </View>
  );
});

interface MetricCardProps {
  label: string;
  value: string;
  accentColor?: string;
  dimmed?: boolean;
  style?: ViewStyle;
}

export const MetricCard = React.memo(function MetricCard({
  label,
  value,
  accentColor,
  dimmed = false,
  style,
}: MetricCardProps) {
  const theme = useAppTheme();
  return (
    <View
      style={[
        styles.metricCard,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          borderRadius: theme.radius.inner,
        },
        theme.mode === 'light' ? styles.cardShadow : undefined,
        style,
      ]}
    >
      <View style={styles.metricLabelRow}>
        {accentColor ? (
          <View
            style={[
              styles.dot,
              {
                backgroundColor: dimmed
                  ? theme.colors.textMuted
                  : accentColor,
              },
            ]}
          />
        ) : null}
        <Text
          style={[
            styles.metricLabel,
            {
              color: dimmed
                ? theme.colors.textMuted
                : theme.colors.textSecondary,
            },
          ]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {label}
        </Text>
      </View>
      <Text
        style={[
          styles.metricValue,
          {
            color: dimmed
              ? theme.colors.textMuted
              : (accentColor ?? theme.colors.textPrimary),
          },
        ]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value}
      </Text>
    </View>
  );
});

interface PillButtonProps {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  style?: ViewStyle;
}

export const PillButton = React.memo(function PillButton({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  icon,
  style,
}: PillButtonProps) {
  const theme = useAppTheme();
  const bg =
    variant === 'primary'
      ? theme.colors.accentDark
      : variant === 'danger'
        ? theme.posture.reclined
        : theme.colors.surfaceElevated;
  const fg =
    variant === 'secondary' ? theme.colors.textPrimary : '#FFFFFF';
  const borderColor =
    variant === 'secondary' ? theme.colors.border : 'transparent';

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.pillButton,
        {
          backgroundColor: bg,
          borderColor,
          borderWidth: variant === 'secondary' ? 1 : 0,
          opacity: disabled ? 0.5 : pressed ? 0.84 : 1,
        },
        style,
      ]}
    >
      {icon ? <Ionicons name={icon} size={18} color={fg} /> : null}
      <Text style={[styles.pillButtonText, { color: fg }]}>{label}</Text>
    </Pressable>
  );
});

interface ChipProps {
  label: string;
  color: string;
  onPress?: () => void;
}

export const StatusChip = React.memo(function StatusChip({
  label,
  color,
  onPress,
}: ChipProps) {
  const theme = useAppTheme();
  const content = (
    <View
      style={[
        styles.statusChip,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
        },
      ]}
    >
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={[styles.statusChipText, { color: theme.colors.textPrimary }]}>
        {label}
      </Text>
      {onPress ? (
        <Ionicons
          name="chevron-forward"
          size={15}
          color={theme.colors.textMuted}
        />
      ) : null}
    </View>
  );

  if (!onPress) {
    return content;
  }

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({ opacity: pressed ? 0.78 : 1 })}
    >
      {content}
    </Pressable>
  );
});

interface MoreDetailsSectionProps {
  title?: string;
  children: ReactNode;
}

export function MoreDetailsSection({
  title = 'More details',
  children,
}: MoreDetailsSectionProps) {
  const theme = useAppTheme();
  const [expanded, setExpanded] = useState(false);

  return (
    <View style={styles.moreWrapper}>
      <Pressable
        onPress={() => setExpanded((v) => !v)}
        style={({ pressed }) => [
          styles.moreToggle,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.border,
            borderRadius: theme.radius.inner,
            opacity: pressed ? 0.8 : 1,
          },
        ]}
      >
        <Text style={[styles.moreTitle, { color: theme.colors.textPrimary }]}>
          {title}
        </Text>
        <Ionicons
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={20}
          color={theme.colors.textSecondary}
        />
      </Pressable>
      {expanded ? <View style={styles.moreContent}>{children}</View> : null}
    </View>
  );
}

interface LegendRowProps {
  label: string;
  color: string;
  durationText: string;
  percentText?: string;
}

export const LegendRow = React.memo(function LegendRow({
  label,
  color,
  durationText,
  percentText,
}: LegendRowProps) {
  const theme = useAppTheme();
  return (
    <View style={styles.legendRow}>
      <View style={styles.legendLeft}>
        <View style={[styles.dot, { backgroundColor: color }]} />
        <Text
          style={[styles.legendLabel, { color: theme.colors.textPrimary }]}
          numberOfLines={1}
        >
          {label}
        </Text>
      </View>
      <Text
        style={[styles.legendValue, { color: theme.colors.textSecondary }]}
        numberOfLines={1}
      >
        {durationText}
        {percentText ? ` · ${percentText}` : ''}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  bannerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 4,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 22,
  },
  bannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  bannerTitle: {
    fontSize: 21,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 6,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  gearButton: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 28,
    gap: 14,
  },
  card: {
    borderWidth: 1,
    padding: 18,
    gap: 14,
  },
  cardShadow: {
    shadowColor: '#0E241C',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2,
  },
  metricCard: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    padding: 12,
    gap: 6,
  },
  metricLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  metricLabel: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
  },
  metricValue: {
    fontSize: 20,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  pillButton: {
    minHeight: 50,
    borderRadius: 999,
    paddingHorizontal: 20,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  pillButtonText: {
    fontSize: 15,
    fontWeight: '700',
  },
  statusChip: {
    minHeight: 44,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
  },
  statusChipText: {
    fontSize: 13,
    fontWeight: '700',
  },
  moreWrapper: {
    gap: 12,
  },
  moreToggle: {
    minHeight: 52,
    borderWidth: 1,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  moreTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  moreContent: {
    gap: 12,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  legendLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
    minWidth: 0,
  },
  legendLabel: {
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
  },
  legendValue: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
});
