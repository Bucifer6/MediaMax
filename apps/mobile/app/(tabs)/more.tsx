/**
 * More (phones and tablets): everything the five-tab bar has no room for, as in the web shell's More group
 * (docs/DESIGN.md "Phones"). Hidden on TV, whose top bar and Library screen carry these entries.
 */
import { router } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { Screen, ScreenHeader } from '@/components/Screen';
import { SettingRow, SettingSection } from '@/components/SettingRow';
import { useTabBarSpace, useVisibleTabs } from '@/components/TabBar';
import { useCapabilities, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { canManageRequests, canReportIssues } from '@/utils/requests';
import { t as tr } from '@/i18n';
import { STORE_BUILD } from '@/storeBuild';
import { useTabScrollRef } from '@/components/useTabScrollRef';
import type { ScrollViewInstance } from 'react-native';

const go = (path: string) => () => router.push(path as never);
const tab = (path: string) => () => router.navigate(path as never);

export default function MoreScreen() {
  const scrollRef = useTabScrollRef<ScrollViewInstance>();
  const t = useTheme();
  const caps = useCapabilities();
  const { user } = useSession();
  const visible = useVisibleTabs();
  const bottom = useTabBarSpace();
  const manager = canManageRequests(user);
  return (
    <Screen padTop={!t.isTV}>
      <ScrollView contentContainerStyle={{ paddingBottom: bottom, paddingHorizontal: t.space.gutter, alignItems: t.wide ? 'center' : undefined }} ref={scrollRef}>
        {/* A readable column on tablets and unfolded foldables; the header's own padding lines its title up with the other tabs'. */}
        <View style={{ width: '100%', maxWidth: t.wide ? 720 : undefined }}>
          <View style={{ marginHorizontal: -t.space.gutter }}>
            <ScreenHeader title={tr('nav.more')} back={false} />
          </View>
          <SettingSection title={tr('nav.listenDiscover')}>
            {!visible('search') ? <SettingRow icon="search-outline" label={tr('nav.search')} onPress={tab('/(tabs)/search')} /> : null}
            {!visible('mylist') ? <SettingRow icon="bookmark-outline" label={tr('nav.myList')} onPress={tab('/(tabs)/mylist')} /> : null}
            {caps.discover ? <SettingRow icon="compass-outline" label={tr('nav.discover')} onPress={tab('/(tabs)/discover')} /> : null}
            {caps.requests ? <SettingRow icon="paper-plane-outline" label={manager ? tr('admin.branding.requests') : tr('web.requests.myRequests')} onPress={go('/requests')} /> : null}
            {caps.requests && canReportIssues(user) ? <SettingRow icon="flag-outline" label={manager ? tr('web.requests.issues') : tr('web.issues.myIssues')} onPress={go('/issues')} /> : null}
            <SettingRow icon="mic-outline" label={tr('nav.podcasts')} onPress={go('/podcasts')} />
            {!user?.isKids && !STORE_BUILD ? <SettingRow icon="cloud-download-outline" label={tr('web.playlistImport.title')} onPress={go('/playlist-import')} /> : null}
          </SettingSection>
          <SettingSection title={tr('nav.more')}>
            <SettingRow icon="calendar-outline" label={tr('nav.calendar')} onPress={go('/calendar')} />
            <SettingRow icon="albums-outline" label={tr('nav.collections')} onPress={go('/browse/collections')} />
            <SettingRow icon="shuffle-outline" label={tr('nav.roulette')} onPress={go('/roulette')} />
            <SettingRow icon="heart-half-outline" label={tr('nav.movieMatch')} onPress={go('/match')} />
          </SettingSection>
          <SettingSection>
            {caps.downloads ? <SettingRow icon="download-outline" label={tr('settings.downloads')} onPress={tab('/(tabs)/downloads')} /> : null}
            <SettingRow icon="help-circle-outline" label={tr('nav.help')} onPress={go('/help')} />
            <SettingRow icon="settings-outline" label={tr('nav.settings')} onPress={tab('/(tabs)/settings')} />
          </SettingSection>
        </View>
      </ScrollView>
    </Screen>
  );
}
