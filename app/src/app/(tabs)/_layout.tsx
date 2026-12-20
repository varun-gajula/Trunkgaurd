import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTrunkGuardStore } from '@/state';
import { useAppTheme } from '@/utils';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

interface TabConfig {
  name: string;
  title: string;
  tabBarLabel: string;
  iconFocused: IoniconName;
  iconDefault: IoniconName;
}

const TAB_ITEMS: TabConfig[] = [
  {
    name: 'index',
    title: 'Home Dashboard',
    tabBarLabel: 'Home',
    iconFocused: 'home',
    iconDefault: 'home-outline',
  },
  {
    name: 'daily',
    title: 'Daily Analysis',
    tabBarLabel: 'Daily',
    iconFocused: 'pie-chart',
    iconDefault: 'pie-chart-outline',
  },
  {
    name: 'alerts',
    title: 'Alerts',
    tabBarLabel: 'Alerts',
    iconFocused: 'notifications',
    iconDefault: 'notifications-outline',
  },
  {
    name: 'advice',
    title: 'AI Daily Advice',
    tabBarLabel: 'Advice',
    iconFocused: 'sparkles',
    iconDefault: 'sparkles-outline',
  },
  {
    name: 'weekly',
    title: 'Weekly Analysis',
    tabBarLabel: 'Weekly',
    iconFocused: 'bar-chart',
    iconDefault: 'bar-chart-outline',
  },
  {
    name: 'improvement',
    title: 'Posture Improvement',
    tabBarLabel: 'Progress',
    iconFocused: 'trending-up',
    iconDefault: 'trending-up-outline',
  },
];

export default function TabsLayout() {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const recentAlerts = useTrunkGuardStore((s) => s.recentAlerts);
  const unreadAlerts = recentAlerts.filter((a) => !a.acknowledged).length;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.colors.tabActive,
        tabBarInactiveTintColor: theme.colors.tabInactive,
        tabBarAllowFontScaling: false,
        tabBarStyle: {
          backgroundColor: theme.colors.tabBar,
          borderTopColor: theme.colors.tabBarBorder,
          borderTopWidth: 1,
          height: 62 + insets.bottom,
          paddingBottom: Math.max(insets.bottom, 8),
          paddingTop: 8,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
        },
      }}
    >
      {TAB_ITEMS.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: tab.title,
            tabBarLabel: tab.tabBarLabel,
            tabBarBadge:
              tab.name === 'alerts' && unreadAlerts > 0
                ? Math.min(unreadAlerts, 99)
                : undefined,
            tabBarBadgeStyle: {
              fontSize: 9,
              minWidth: 16,
              height: 16,
              lineHeight: 14,
            },
            tabBarIcon: ({ focused, size }) => (
              <Ionicons
                name={focused ? tab.iconFocused : tab.iconDefault}
                size={Math.min(size, 22)}
                color={
                  focused ? theme.colors.tabActive : theme.colors.tabInactive
                }
              />
            ),
          }}
        />
      ))}
    </Tabs>
  );
}
