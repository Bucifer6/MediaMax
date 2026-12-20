import { Tabs } from 'expo-router';
import { View } from 'react-native';
import { RAIL_WIDTH, TabBar, TabsBridge, railMode } from '@/components/TabBar';
import { BleedProvider, useBleed } from '@/components/Screen';
import { ThemeWidthInset, useTheme } from '@/theme';
import { bleedBesideRail } from '@/utils/bleed';

export default function TabsLayout() {
  const t = useTheme();
  // Phones and tablets: the tab bar is the app-wide NavBar (src/components/NavBar.tsx), drawn over the root stack so it
  // stays on the screens opened from a tab too; TabsBridge hands it this navigator's state. TVs keep their top bar.
  // Tablets / unfolded foldables (expanded width) and short landscape windows get a side navigation rail; the tab
  // screens then start to the right of it. The bar floats over the screens in both modes.
  const rail = railMode(t);
  const bleed = bleedBesideRail(useBleed(), rail);
  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background }}>
      <Tabs
        tabBar={(props) => (t.isTV ? <TabBar {...props} /> : <TabsBridge {...props} />)}
        screenLayout={({ children }) => (
          <BleedProvider value={bleed}>
            <ThemeWidthInset inset={rail ? RAIL_WIDTH : 0}>{children}</ThemeWidthInset>
          </BleedProvider>
        )}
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
        <Tabs.Screen name="listen" />
        <Tabs.Screen name="mylist" />
        <Tabs.Screen name="discover" />
        <Tabs.Screen name="downloads" />
        <Tabs.Screen name="settings" />
        <Tabs.Screen name="more" />
      </Tabs>
    </View>
  );
}
