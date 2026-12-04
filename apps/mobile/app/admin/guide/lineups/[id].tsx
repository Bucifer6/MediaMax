import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import type { SdHeadend } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { AdminPage, Badge, Badges, Card, Heading, Note, notify, SelectField, showError, TextField } from '@/admin/ui';
import { useTheme } from '@/theme';
import { getLocale, t as tr } from '@/i18n';

/** Schedules Direct country codes (ISO 3166 alpha-3) with their alpha-2 code, for the country name in the interface language. */
const SD_COUNTRIES: [string, string][] = [['USA', 'US'], ['CAN', 'CA'], ['GBR', 'GB'], ['AUS', 'AU'], ['NZL', 'NZ'], ['DEU', 'DE'], ['FRA', 'FR'], ['ESP', 'ES'], ['ITA', 'IT'], ['NLD', 'NL'], ['MEX', 'MX'], ['BRA', 'BR']];
function countryName(alpha2: string): string {
  try {
    return new Intl.DisplayNames([getLocale()], { type: 'region' }).of(alpha2) ?? alpha2;
  } catch {
    return alpha2;
  }
}

/** Schedules Direct account: its lineups, and find/add/remove lineups by country and postcode. */
export default function AdminSdLineups() {
  const t = useTheme();
  const admin = useAdminApi();
  const { id } = useLocalSearchParams<{ id: string }>();
  const sources = useQuery('admin:livetv:epg', () => admin.epgSources());
  const source = sources.data?.find((s) => s.id === id);
  const status = useQuery(`admin:livetv:sd:${id}`, () => admin.sdStatus(id), { staleMs: 0 });
  const [country, setCountry] = useState('USA');
  const [postcode, setPostcode] = useState('');
  const [heads, setHeads] = useState<SdHeadend[] | null>(null);
  const [busy, setBusy] = useState(false);

  const search = async () => {
    setBusy(true);
    try {
      setHeads(await admin.sdHeadends(id, country, postcode.trim()));
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  const change = async (lineup: string, add: boolean) => {
    setBusy(true);
    try {
      const r = add ? await admin.sdAddLineup(id, lineup) : await admin.sdRemoveLineup(id, lineup);
      status.setData(() => r.status);
      invalidate('admin:livetv:epg');
      notify(`${add ? tr('admin.guideAdmin.addedLineup', { lineup }) : tr('admin.guideAdmin.removedLineup', { lineup })}${r.changesRemaining != null ? ` ${tr('admin.guideAdmin.lineupChangesLeftToday', { changesRemaining: r.changesRemaining })}` : ''}`);
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  const s = status.data;
  const have = new Set((s?.lineups ?? []).map((l) => l.lineup));

  return (
    <AdminPage
      title={tr('admin.guideAdmin.schedulesDirectLineupsName', { name: source?.name ?? '' })}
      refreshing={status.refreshing}
      onRefresh={() => void status.refresh()}
      loading={!s && !status.error}
      error={!s ? status.error : null}
      onRetry={() => void status.refresh()}
    >
      {s ? (
        <>
          <Badges>
            <Badge icon="person-outline" label={`${tr('settings.account')} ${s.accountExpires ? tr('admin.guideAdmin.paidUntil', { toLocaleDateString: new Date(s.accountExpires).toLocaleDateString(getLocale()) }) : tr('admin.guideAdmin.statusUnknown')}`} />
            {s.maxLineups != null ? <Badge icon="layers-outline" label={tr('admin.guideAdmin.lineupsUsed', { value: s.lineups.length, max: s.maxLineups })} /> : null}
            {s.systemStatus ? <Badge icon="pulse-outline" label={s.systemStatus} /> : null}
          </Badges>
          {s.messages.map((m, i) => (
            <Note key={i}>{m}</Note>
          ))}
          <Heading>{tr('admin.guideAdmin.yourLineups')}</Heading>
          {!s.lineups.length ? <Note>{tr('admin.guideAdmin.noLineupsYetFind')}</Note> : null}
          {s.lineups.map((l) => (
            <Card key={l.lineup}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                <View style={{ flex: 1 }}>
                  <T weight="600">{l.name}</T>
                  <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                    {l.lineup} · {l.transport} · {l.location}
                  </T>
                </View>
                <Button icon="trash-outline" label={tr('item.remove')} size="sm" variant="ghost" disabled={busy} onPress={() => void change(l.lineup, false)} />
              </View>
            </Card>
          ))}
        </>
      ) : null}
      <Heading>{tr('admin.guideAdmin.addALineup')}</Heading>
      <SettingSection>
        <SelectField label={tr('admin.guideAdmin.country')} value={country} options={SD_COUNTRIES.map(([c, a2]) => ({ value: c, label: countryName(a2) }))} onChange={setCountry} />
        <TextField label={tr('admin.guideAdmin.postcodeZip')} value={postcode} onChange={setPostcode} autoCapitalize="none" />
      </SettingSection>
      <Button icon="search" label={tr('admin.guideAdmin.findLineups')} variant="secondary" loading={busy && !heads} disabled={busy || !postcode.trim()} onPress={() => void search()} />
      {heads ? (
        heads.length ? (
          heads.flatMap((h) =>
            h.lineups.map((l) => (
              <Card key={l.lineup}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                  <View style={{ flex: 1 }}>
                    <T weight="600">{l.name}</T>
                    <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                      {h.transport} · {h.location} · {l.lineup}
                    </T>
                  </View>
                  {have.has(l.lineup) ? <Badge label={tr('admin.guideAdmin.added')} tone="success" /> : <Button icon="add" label={tr('admin.guideAdmin.add')} size="sm" disabled={busy} onPress={() => void change(l.lineup, true)} />}
                </View>
              </Card>
            )),
          )
        ) : (
          <Note>{tr('admin.guideAdmin.noLineupsFoundFor')}</Note>
        )
      ) : null}
      <Note>{tr('admin.guideAdmin.schedulesDirectAllowsA')}</Note>
    </AdminPage>
  );
}
