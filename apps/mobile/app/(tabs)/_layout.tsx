import { Tabs } from 'expo-router';
import { View } from 'react-native';
import { RAIL_WIDTH, TabBar, railMode } from '@/components/TabBar';
import { ThemeWidthInset, useTheme } from '@/theme';

export default function TabsLayout() {
  const t = useTheme();
  // Tablets / unfolded foldables (expanded width) and short landscape windows get a side navigation rail (TabBar);
  // the tab screens then start to the right of it. The bar floats over the screens in both modes.
  const rail = railMode(t);
  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background }}>
      <Tabs
        tabBar={(props) => <TabBar {...props} />}
        screenLayout={({ children }) => <ThemeWidthInset inset={rail ? RAIL_WIDTH : 0}>{children}</ThemeWidthInset>}
        screenOptions={{
          headerShown: false,
          tabBarPosition: t.isTV ? 'top' : 'bottom',
          sceneStyle: { backgroundColor: t.colors.background, paddingLeft: rail ? RAIL_WIDTH : 0 },
          animation: 'fade',
        }}
      >
        <Tabs.Screen name="index" />
        <Tabs.Screen name="libraries" />
        <Tabs.Screen name="live" />
        <Tabs.Screen name="search" />
        <Tabs.Screen name="discover" />
        <Tabs.Screen name="downloads" />
        <Tabs.Screen name="settings" />
      </Tabs>
    </View>
  );
}
