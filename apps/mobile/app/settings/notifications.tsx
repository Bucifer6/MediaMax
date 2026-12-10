import { useEffect, useState } from 'react';
import { ScrollView } from 'react-native';
import { DEFAULT_NOTIFICATION_PREFS, NOTIFICATION_TOPICS, type NotificationTopic } from '@/api/types';
import { Screen, ScreenHeader } from '@/components/Screen';
import { SettingRow, SettingSection } from '@/components/SettingRow';
import { useStackBottomSpace } from '@/components/StackSpace';
import { T } from '@/components/Text';
import type { IconName } from '@/components/Icon';
import { episodeAlertsSupported, getEpisodeAlerts, setEpisodeAlerts } from '@/player/episodeAlerts';
import { useCapabilities, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr, type MessageKey } from '@/i18n';

const ICONS: Record<NotificationTopic, IconName> = {
  newEpisodes: 'tv-outline', newMovies: 'film-outline', newShows: 'albums-outline', newMusic: 'musical-notes-outline', newBooks: 'book-outline', requests: 'file-tray-outline', issues: 'flag-outline',
};

/** Settings → Notifications: the topics this person hears about (kept on the server), and this phone's own alerts. */
export default function NotificationSettingsScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  const { user, api, updatePreferences } = useSession();
  const caps = useCapabilities();
  const cur = { ...DEFAULT_NOTIFICATION_PREFS, ...user?.preferences.notifications };
  const topics = NOTIFICATION_TOPICS.filter((k) => k !== 'requests' || caps.requests);
  const [alerts, setAlerts] = useState(false);
  useEffect(() => {
    void getEpisodeAlerts().then(setAlerts);
  }, []);
  return (
    <Screen>
      <ScreenHeader title={tr('settings.notifications')} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, gap: t.space.lg, paddingBottom: bottomSpace }}>
        <T variant="small" tone="muted">{tr('settings.notifications.intro')}</T>
        <SettingSection title={tr('settings.notifications.subtitle')}>
          {topics.map((k, i) => (
            <SettingRow key={k} icon={ICONS[k]} label={tr(`settings.notifications.${k}` as MessageKey)} value={tr(`settings.notifications.${k}.hint` as MessageKey)}
              toggle={cur[k]} onToggle={(v) => void updatePreferences({ notifications: { ...user?.preferences.notifications, [k]: v } })} hasTVPreferredFocus={i === 0} />
          ))}
        </SettingSection>
        {episodeAlertsSupported && api ? (
          <SettingSection title={tr('app.settings.newEpisodeAlerts')}>
            <SettingRow icon="notifications-outline" label={tr('app.settings.newEpisodeAlerts')} toggle={alerts} onToggle={(v) => void setEpisodeAlerts(v, api).then(setAlerts)} />
          </SettingSection>
        ) : null}
      </ScrollView>
    </Screen>
  );
}
