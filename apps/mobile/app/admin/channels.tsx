import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import type { Channel } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Img } from '@/components/Img';
import { Input } from '@/components/Input';
import { SettingSection } from '@/components/SettingRow';
import { Sheet } from '@/components/Sheet';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { formatOffset, parseChannelNumber } from '@/admin/liveTv';
import { useDebounced } from '@/admin/useDebounced';
import { AdminPage, Badge, Badges, notify, SelectField, showError, SwitchField, TextField } from '@/admin/ui';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

const PAGE = 100;

function Logo({ c, size = 40 }: { c: { logoUrl: string | null; name: string }; size?: number }) {
  const t = useTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: 6, backgroundColor: t.colors.surface, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      {c.logoUrl ? (
        <Img path={c.logoUrl} width={size} contentFit="contain" style={{ width: '100%', height: '100%' }} />
      ) : (
        <T variant="caption" weight="700" tone="muted">
          {c.name.slice(0, 3)}
        </T>
      )}
    </View>
  );
}

/** Number, name, guide id, logo and visibility of one channel. */
function ChannelEditor({ channel, onClose, onSaved }: { channel: Channel | null; onClose: () => void; onSaved: (c: Channel) => void }) {
  const admin = useAdminApi();
  const [f, setF] = useState({ number: '', name: '', epgChannelId: '', logoUrl: '', hidden: false });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (channel) setF({ number: channel.number?.toString() ?? '', name: channel.name, epgChannelId: channel.epgChannelId ?? '', logoUrl: channel.logoUrl ?? '', hidden: channel.hidden });
  }, [channel]);
  const number = parseChannelNumber(f.number);
  const save = async () => {
    if (!channel || number === undefined) return;
    setBusy(true);
    try {
      const c = await admin.updateChannel(channel.id, { number, name: f.name.trim() || channel.name, epgChannelId: f.epgChannelId.trim() || null, logoUrl: f.logoUrl.trim() || null, hidden: f.hidden });
      onSaved(c);
      notify(tr('admin.channels.channelSaved'));
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={!!channel} onClose={onClose} title={channel ? tr('settings.profiles.editNamed', { name: channel.name }) : undefined}>
      <View style={{ marginHorizontal: -16 }}>
        <SettingSection>
          <TextField label={tr('admin.channels.number')} value={f.number} onChange={(v) => setF((x) => ({ ...x, number: v }))} keyboardType="number-pad" error={number === undefined ? tr('app.admin.wholeNumberOrBlank') : undefined} />
          <TextField label={tr('settings.profiles.name')} value={f.name} onChange={(v) => setF((x) => ({ ...x, name: v }))} />
          <TextField
            label={tr('admin.channels.epgChannelId')}
            hint={`${tr('admin.channels.aGuideChannelId')} ${tr('admin.guideAdmin.guideMatching')} ${tr('admin.channels.pageLetsYouSearch')}`}
            value={f.epgChannelId}
            onChange={(v) => setF((x) => ({ ...x, epgChannelId: v }))}
            autoCapitalize="none"
            mono
          />
          <TextField label={tr('admin.channels.logoUrl')} value={f.logoUrl} onChange={(v) => setF((x) => ({ ...x, logoUrl: v }))} keyboardType="url" mono />
          <SwitchField label={tr('admin.channels.hiddenFromUsers')} value={f.hidden} onChange={(v) => setF((x) => ({ ...x, hidden: v }))} />
        </SettingSection>
      </View>
      <Button label={tr('settings.audio.save')} onPress={() => void save()} loading={busy} disabled={number === undefined} block />
    </Sheet>
  );
}

/** Every live channel: search, filter by source and category, renumber, rename, hide, set the guide id. */
export default function AdminChannels() {
  const t = useTheme();
  const admin = useAdminApi();
  const sources = useQuery('admin:livetv:sources', () => admin.liveSources().catch(() => []));
  const [sourceId, setSourceId] = useState<string | null>(null);
  const cats = useQuery(`admin:livetv:categories:${sourceId ?? 'all'}`, () => admin.channelCategories(sourceId ?? undefined).catch(() => []));
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 300);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [edit, setEdit] = useState<Channel | null>(null);
  const req = useRef(0);

  const load = async (offset: number) => {
    const id = ++req.current;
    setLoading(true);
    setError(null);
    try {
      const r = await admin.adminChannels({ sourceId: sourceId ?? undefined, categoryId: categoryId ?? undefined, search: q || undefined, limit: PAGE, offset, withEpg: false, guideStatus: true });
      if (id !== req.current) return;
      setChannels((c) => (offset ? [...c, ...r.items] : r.items));
      setTotal(r.total);
    } catch (e) {
      if (id === req.current) setError(e as Error);
    } finally {
      if (id === req.current) setLoading(false);
    }
  };
  useEffect(() => {
    void load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId, categoryId, q]);

  const setHidden = async (c: Channel, hidden: boolean) => {
    setChannels((l) => l.map((x) => (x.id === c.id ? { ...x, hidden } : x)));
    try {
      await admin.updateChannel(c.id, { hidden });
    } catch (e) {
      setChannels((l) => l.map((x) => (x.id === c.id ? { ...x, hidden: c.hidden } : x)));
      showError(e);
    }
  };

  return (
    <AdminPage
      title={tr('admin.overview.channels')}
      subtitle={tr('admin.channels.tolocalestringChannelsRenumberRename', { toLocaleString: total.toLocaleString() })}
      right={<Button icon="calendar-outline" size="sm" variant="secondary" accessibilityLabel={tr('admin.guideAdmin.guideMatching')} onPress={() => router.push({ pathname: '/admin/guide', params: { tab: 'matching' } } as never)} />}
      refreshing={loading && channels.length > 0}
      onRefresh={() => void load(0)}
    >
      <Input icon="search" value={search} onChangeText={setSearch} placeholder={tr('admin.guideAdmin.searchChannels')} autoCapitalize="none" autoCorrect={false} returnKeyType="search" />
      <SettingSection>
        <SelectField
          label={tr('admin.guideAdmin.liveSource')}
          value={sourceId}
          options={[{ value: null, label: tr('admin.channels.allSources') }, ...(sources.data ?? []).map((s) => ({ value: s.id, label: s.name }))]}
          onChange={(v) => {
            setSourceId(v);
            setCategoryId(null);
          }}
        />
        <SelectField
          label={tr('admin.channels.category')}
          value={categoryId}
          options={[{ value: null, label: tr('admin.channels.allCategories') }, ...(cats.data ?? []).map((c) => ({ value: c.id, label: c.name }))]}
          onChange={setCategoryId}
        />
      </SettingSection>
      {loading && !channels.length ? (
        <Loading style={{ paddingVertical: 60 }} />
      ) : error && !channels.length ? (
        <ErrorState error={error} onRetry={() => void load(0)} />
      ) : !channels.length ? (
        <EmptyState icon="tv-outline" title={tr('admin.channels.noChannels')} />
      ) : (
        <>
          {channels.map((c) => (
            <Focusable
              key={c.id}
              onPress={() => setEdit(c)}
              accessibilityRole="button"
              accessibilityLabel={`${c.number ?? ''} ${c.name}`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, padding: t.space.sm, borderRadius: t.radius, backgroundColor: t.colors.surface, opacity: c.hidden ? 0.55 : 1 }}
            >
              <T weight="700" tone="muted" style={{ width: 40, textAlign: 'right' }}>
                {c.number ?? '—'}
              </T>
              <Logo c={c} />
              <View style={{ flex: 1, gap: 2 }}>
                <T weight="600" numberOfLines={1}>
                  {c.name}
                </T>
                <T variant="caption" tone="muted" numberOfLines={1} style={{ fontWeight: '400' }}>
                  {[c.categoryName, c.epgChannelId ? `${c.epgChannelId}${formatOffset(c.epgOffsetHours) ? ` ${formatOffset(c.epgOffsetHours)}` : ''}` : null].filter(Boolean).join(' · ') || '—'}
                </T>
                <Badges>
                  {!c.epgChannelId ? <Badge label={c.guideStatus === 'review' ? tr('admin.channels.suggestionWaiting') : tr('admin.channels.unmapped')} tone="warning" /> : null}
                  {c.hasGuide === false ? <Badge label={tr('admin.guideAdmin.missingGuide')} tone="danger" /> : null}
                  {c.hasArchive ? <Badge label={tr('admin.channels.catchUpArchivedaysD', { archiveDays: c.archiveDays })} /> : null}
                </Badges>
              </View>
              <Button
                icon={c.hidden ? 'eye-off-outline' : 'eye-outline'}
                variant="ghost"
                size="sm"
                accessibilityLabel={tr('admin.channels.visible')}
                checked={!c.hidden}
                onPress={() => void setHidden(c, !c.hidden)}
              />
            </Focusable>
          ))}
          {channels.length < total ? (
            <Button label={tr('admin.channels.loadMoreRemaining', { count: total - channels.length })} variant="secondary" loading={loading} onPress={() => void load(channels.length)} />
          ) : null}
        </>
      )}
      <ChannelEditor
        channel={edit}
        onClose={() => setEdit(null)}
        onSaved={(c) => {
          setChannels((l) => l.map((x) => (x.id === c.id ? c : x)));
          setEdit(null);
        }}
      />
    </AdminPage>
  );
}
