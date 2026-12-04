import { router } from 'expo-router';
import { View } from 'react-native';
import type { ArrKind, ServerSettings } from '@/api/types';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { DEFAULT_QUOTAS, QuotaFields } from '@/admin/RequestAccess';
import { Card, Note, NumberField, SwitchField } from '@/admin/ui';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { REQUESTS_DEFAULTS } from './defaults';

const KIND_LABEL = (k: ArrKind) => (k === 'radarr' ? tr('admin.branding.movies') : k === 'sonarr' ? tr('web.requests.shows') : k === 'lidarr' ? tr('settings.music') : tr('admin.serverSettings.books'));

/** Server settings → Requests: on/off, default quota and exemptions, the auto-approve rating, where requests go. */
export function RequestsEditor({ value, onChange }: { value: ServerSettings; onChange: (v: ServerSettings) => void }) {
  const t = useTheme();
  const rq = { ...REQUESTS_DEFAULTS, ...(value.requests ?? {}) };
  const setRq = (p: Partial<ServerSettings['requests']>) => onChange({ ...value, requests: { ...rq, ...p } });
  const weekly = rq.weeklyLimit;
  const quotas = rq.defaultQuotas ?? (weekly ? { movie: { limit: weekly, days: 7 }, show: { limit: weekly, days: 7 }, music: { limit: weekly, days: 7 }, book: { limit: weekly, days: 7 } } : DEFAULT_QUOTAS);
  const arr = (value.arr ?? []).filter((a) => a.kind !== 'bazarr');
  return (
    <View style={{ gap: t.space.sm }}>
      <Note>
        {`${tr('admin.serverSettings.peopleCanRequestMovies')} ${tr('nav.discover')} ${tr('admin.serverSettings.pageApprovedRequestsAre')}${value.tmdbApiKey ? '' : ` ${tr('admin.serverSettings.noneIsSetYet')}`}${tr('admin.serverSettings.musicAndBooksUse')}`}
      </Note>
      <SettingSection>
        <SwitchField label={tr('admin.serverSettings.enableRequests')} hint={tr('admin.serverSettings.theDiscoverTabAlso')} value={rq.enabled} onChange={(enabled) => setRq({ enabled })} />
      </SettingSection>
      <Card>
        <T variant="small">
          {`${tr('admin.serverSettings.whoCanRequestWhat')} ${tr('admin.serverSettings.users')} ${tr('admin.serverSettings.withBulkEditAnd')}`}
          {rq.autoApproveUserIds.length > 0 ? ` ${tr('admin.serverSettings.legacyAutoApprove', { count: rq.autoApproveUserIds.length })}` : ''}
        </T>
        <Button icon="people-outline" label={tr('admin.serverSettings.users')} size="sm" variant="secondary" onPress={() => router.push('/admin/users' as never)} style={{ alignSelf: 'flex-start' }} />
      </Card>
      <SettingSection title={tr('admin.serverSettings.defaultQuota')}>
        <QuotaFields value={quotas} onChange={(defaultQuotas) => setRq({ defaultQuotas })} />
      </SettingSection>
      <Note style={{ marginTop: -8 }}>{tr('admin.serverSettings.forUsersWithoutTheir')}</Note>
      <SettingSection>
        <SwitchField label={tr('admin.serverSettings.requestManagersHaveNo')} value={rq.quotaExemptManagers !== false} onChange={(quotaExemptManagers) => setRq({ quotaExemptManagers })} />
        <SwitchField label={tr('admin.serverSettings.noQuotaForAuto')} hint={tr('admin.serverSettings.usersWithAutoFor')} value={!!rq.quotaExemptAutoApprove} onChange={(quotaExemptAutoApprove) => setRq({ quotaExemptAutoApprove })} />
        <NumberField
          label={tr('admin.serverSettings.autoApproveHighlyRated')}
          hint={tr('admin.serverSettings.approveAnyMovieShow')}
          value={rq.autoApproveMinRating ?? 0}
          rules={{ min: 0, max: 10 }}
          onChange={(n) => setRq({ autoApproveMinRating: Math.max(0, Math.min(10, n ?? 0)) })}
        />
        <SwitchField label={tr('admin.serverSettings.hideTitlesAlreadyIn')} value={!!rq.hideAvailable} onChange={(hideAvailable) => setRq({ hideAvailable })} />
      </SettingSection>
      <Note>{`${tr('admin.serverSettings.blacklistedTitlesAreManaged')} ${tr('admin.branding.requests')} ${tr('admin.serverSettings.pageNotificationsInThe')} ${tr('admin.serverSettings.notifications')} ${tr('admin.serverSettings.tab')}`}</Note>
      <Card>
        <T weight="700">{tr('admin.serverSettings.whereRequestsGo')}</T>
        {arr.length === 0 ? (
          <T variant="small" tone="muted">
            {`${tr('admin.serverSettings.noRadarrSonarrLidarr')} ${tr('admin.serverSettings.mediaAutomationArr')}.`}
          </T>
        ) : (
          (['radarr', 'sonarr', 'lidarr', 'readarr'] as const).map((k) => {
            const list = arr.filter((a) => a.kind === k && a.enabled);
            const main = list.find((a) => !a.is4k) ?? list[0];
            const uhd = list.find((a) => a.is4k);
            return (
              <T key={k} variant="small" tone="muted">
                {`${KIND_LABEL(k)}: ${main ? main.name : tr('admin.serverSettings.no', { value: k[0]!.toUpperCase() + k.slice(1) })}${uhd && uhd !== main ? ` · 4K: ${uhd.name}` : ''}`}
              </T>
            );
          })
        )}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
          <Button icon="settings-outline" label={tr('admin.serverSettings.manageInstances')} size="sm" variant="secondary" onPress={() => router.push('/admin/settings/arr' as never)} />
          <Button icon="notifications-outline" label={tr('admin.serverSettings.notifications')} size="sm" variant="ghost" onPress={() => router.push('/admin/settings/notifications' as never)} />
        </View>
      </Card>
    </View>
  );
}
