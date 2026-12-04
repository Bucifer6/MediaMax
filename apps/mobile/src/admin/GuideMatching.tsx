/** TV guide → Guide matching: which guide channel each live channel takes its programmes from. */
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import type { ChannelMatch, LiveSource, MatchingResponse, Program, SetChannelMatchRequest } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Input } from '@/components/Input';
import { SettingSection } from '@/components/SettingRow';
import { Sheet } from '@/components/Sheet';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { confidencePct, formatOffset, guideOffsets } from './liveTv';
import { matchMethodLabel } from './liveTvLabels';
import { Badge, Badges, Card, Heading, Note, notify, SelectField, showError, type Tone } from './ui';
import { useDebounced } from './useDebounced';
import { useTheme } from '@/theme';
import { formatTime } from '@/utils/format';
import { t as tr } from '@/i18n';

type Filter = 'all' | 'unmatched' | 'low' | 'missing';
const PAGE = 100;

function statusBadge(m: ChannelMatch): { label: string; tone: Tone } {
  if (m.status === 'manual') return { label: tr('admin.guideAdmin.manual'), tone: 'primary' };
  if (m.status === 'auto') return { label: tr('player.auto'), tone: 'success' };
  if (m.status === 'review') return { label: tr('admin.guideAdmin.suggested'), tone: 'warning' };
  return { label: m.method === 'manual' ? tr('admin.guideAdmin.noGuide') : tr('admin.guideAdmin.unmatched'), tone: 'muted' };
}

function Confidence({ value }: { value: number | null }) {
  const t = useTheme();
  const pct = confidencePct(value);
  if (pct == null) return null;
  const color = pct >= 80 ? t.colors.success : pct >= 50 ? t.colors.warning : t.colors.danger;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }} accessibilityLabel={tr('admin.guideAdmin.pctConfidence', { pct })}>
      <View style={{ width: 60, height: 6, borderRadius: 3, backgroundColor: t.colors.border, overflow: 'hidden' }}>
        <View style={{ width: `${pct}%`, height: '100%', backgroundColor: color }} />
      </View>
      <T variant="caption" tone="muted">
        {pct}%
      </T>
    </View>
  );
}

function PreviewRow({ label, p }: { label: string; p: Program | null }) {
  if (!p) return null;
  return (
    <T variant="small" numberOfLines={2}>
      {label ? <T variant="small" weight="700">{`${label} `}</T> : null}
      <T variant="small" tone="muted">{`${formatTime(p.start)}–${formatTime(p.end)} `}</T>
      {p.title}
      {p.subtitle ? ` · ${p.subtitle}` : ''}
    </T>
  );
}

/** Pick a guide channel (search every guide), shift its times, preview, or set automatic / no guide. */
function MatchEditor({ match, onClose, onSaved }: { match: ChannelMatch | null; onClose: () => void; onSaved: (m: ChannelMatch) => void }) {
  const t = useTheme();
  const admin = useAdminApi();
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 300);
  const [picked, setPicked] = useState<{ epgSourceId: string; id: string; name: string; epgSourceName: string } | null>(null);
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!match) return;
    setSearch(match.channelName);
    setPicked(match.epgSourceId && match.epgChannelId ? { epgSourceId: match.epgSourceId, id: match.epgChannelId, name: match.epgChannelName ?? match.epgChannelId, epgSourceName: match.epgSourceName ?? '' } : null);
    setOffset(match.offsetHours ?? 0);
  }, [match]);
  const results = useQuery(match ? `admin:livetv:epg-channels:${q}` : null, () => admin.guideChannels(q), { staleMs: 60_000 });
  const preview = useQuery(match && picked ? `admin:livetv:epg-preview:${picked.epgSourceId}:${picked.id}:${offset}` : null, () => admin.guidePreview(picked!.epgSourceId, picked!.id, offset), { staleMs: 60_000 });
  const save = async (body: SetChannelMatchRequest) => {
    if (!match) return;
    setBusy(true);
    try {
      onSaved(await admin.setGuideMatch(match.channelId, body));
      notify(tr('admin.guideAdmin.guideMatchSaved'));
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={!!match} onClose={onClose} title={match ? tr('admin.guideAdmin.guideForChannelname', { channelName: match.channelName }) : undefined}>
      <Input icon="search" value={search} onChangeText={setSearch} placeholder={tr('admin.guideAdmin.searchEveryGuidesChannels')} autoCapitalize="none" autoCorrect={false} />
      {results.loading && !results.data ? (
        <T tone="muted">{tr('admin.guideAdmin.searching')}</T>
      ) : !results.data?.length ? (
        <T tone="muted">{tr('admin.guideAdmin.noGuideChannelsFound')}</T>
      ) : (
        results.data.map((g) => {
          const active = picked?.epgSourceId === g.epgSourceId && picked.id === g.id;
          return (
            <Focusable
              key={g.epgSourceId + g.id}
              onPress={() => setPicked({ epgSourceId: g.epgSourceId, id: g.id, name: g.name, epgSourceName: g.epgSourceName })}
              accessibilityRole="radio"
              accessibilityState={{ checked: active }}
              accessibilityLabel={g.name}
              style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, padding: t.space.sm, borderRadius: t.radius, borderWidth: 2, borderColor: active ? t.colors.primary : 'transparent', backgroundColor: t.colors.background }}
            >
              <View style={{ flex: 1 }}>
                <T weight="600" numberOfLines={1}>
                  {g.name}
                  {g.number ? ` · ${g.number}` : ''}
                </T>
                <T variant="caption" tone="muted" numberOfLines={2} style={{ fontWeight: '400' }}>
                  {g.epgSourceName} · {g.id} · {g.programmes ? tr('admin.guideAdmin.programmes2', { programmes: g.programmes }) : tr('admin.guideAdmin.noProgrammesStored')}
                </T>
              </View>
              {active ? <Icon name="checkmark-circle" size={20} color={t.colors.primary} /> : null}
            </Focusable>
          );
        })
      )}
      <View style={{ marginHorizontal: -16 }}>
        <SettingSection>
          <SelectField
            label={tr('admin.guideAdmin.timeShift')}
            hint={tr('admin.guideAdmin.forAGuideThat')}
            value={offset}
            options={guideOffsets().map((o) => ({ value: o, label: formatOffset(o) ?? tr('settings.subtitles.off') }))}
            onChange={setOffset}
          />
        </SettingSection>
      </View>
      <Heading>{tr('player.preview')}</Heading>
      {!picked ? (
        <T tone="muted">{tr('admin.guideAdmin.pickAGuideChannel')}</T>
      ) : preview.loading && !preview.data ? (
        <Loading />
      ) : (
        <View style={{ gap: 4 }}>
          <T variant="caption" tone="muted">
            {picked.name} · {picked.epgSourceName}
          </T>
          <PreviewRow label={tr('admin.guideAdmin.now')} p={preview.data?.now ?? null} />
          <PreviewRow label={tr('player.next')} p={preview.data?.next ?? null} />
          {(preview.data?.upcoming ?? []).slice(1, 4).map((p) => (
            <PreviewRow key={p.id} label="" p={p} />
          ))}
          {!preview.data?.now && !preview.data?.next ? (
            <T tone="muted">
              {tr('admin.guideAdmin.noProgrammesStoredFor')} {tr('admin.guideAdmin.bigGuidesStoreA')}.
            </T>
          ) : null}
        </View>
      )}
      <Button label={tr('admin.guideAdmin.saveMatch')} disabled={!picked || busy} loading={busy} onPress={() => picked && void save({ epgSourceId: picked.epgSourceId, epgChannelId: picked.id, offsetHours: offset || null })} block />
      <View style={{ flexDirection: 'row', gap: t.space.sm }}>
        <Button label={tr('admin.guideAdmin.useAutomatic')} accessibilityHint={tr('admin.guideAdmin.forgetTheManualMatch')} variant="secondary" disabled={busy} onPress={() => void save({ epgChannelId: null, offsetHours: null })} style={{ flex: 1 }} />
        <Button label={tr('admin.guideAdmin.noGuide')} variant="secondary" disabled={busy} onPress={() => void save({ none: true })} style={{ flex: 1 }} />
      </View>
    </Sheet>
  );
}

export function GuideMatching({ liveSources }: { liveSources: LiveSource[] }) {
  const t = useTheme();
  const admin = useAdminApi();
  const [filter, setFilter] = useState<Filter>('all');
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 300);
  const [data, setData] = useState<MatchingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [edit, setEdit] = useState<ChannelMatch | null>(null);
  const req = useRef(0);

  const load = async (offset = 0) => {
    const id = ++req.current;
    setLoading(true);
    setError(null);
    try {
      const r = await admin.guideMatching({ filter, sourceId: sourceId ?? undefined, search: q || undefined, offset, limit: PAGE });
      if (id !== req.current) return;
      setData((d) => (offset && d ? { ...r, items: [...d.items, ...r.items] } : r));
    } catch (e) {
      if (id === req.current) setError(e as Error);
    } finally {
      if (id === req.current) setLoading(false);
    }
  };
  useEffect(() => {
    void load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, sourceId, q]);

  const replace = (m: ChannelMatch) => setData((d) => (d ? { ...d, items: d.items.map((x) => (x.channelId === m.channelId ? m : x)) } : d));
  const accept = async (m: ChannelMatch) => {
    try {
      replace(await admin.setGuideMatch(m.channelId, { epgSourceId: m.epgSourceId, epgChannelId: m.epgChannelId }));
    } catch (e) {
      showError(e);
    }
  };
  const acceptAll = async () => {
    try {
      const r = await admin.acceptAllMatches(sourceId ?? undefined);
      notify(tr('admin.guideAdmin.acceptedAcceptedSuggestionAccepted2', { count: r.accepted }));
      void load(0);
    } catch (e) {
      showError(e);
    }
  };
  const rematch = async () => {
    try {
      await admin.rematchGuide();
      notify(tr('admin.guideAdmin.matchingReRun'));
      void load(0);
    } catch (e) {
      showError(e);
    }
  };
  const c = data?.counts;
  const filters: { value: Filter; label: string }[] = [
    { value: 'all', label: tr('admin.guideAdmin.all', { value: c ? ` (${c.all})` : '' }) },
    { value: 'unmatched', label: tr('admin.guideAdmin.unmatched2', { value: c ? ` (${c.unmatched})` : '' }) },
    { value: 'low', label: tr('admin.guideAdmin.lowConfidence', { value: c ? ` (${c.review})` : '' }) },
    { value: 'missing', label: tr('admin.guideAdmin.missingGuide2', { value: c ? ` (${c.missingGuide})` : '' }) },
  ];

  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
        {filters.map((f) => (
          <Chip key={f.value} label={f.label} selected={filter === f.value} onPress={() => setFilter(f.value)} />
        ))}
      </View>
      <Input icon="search" value={search} onChangeText={setSearch} placeholder={tr('admin.guideAdmin.searchChannels')} autoCapitalize="none" autoCorrect={false} returnKeyType="search" />
      <SettingSection>
        <SelectField label={tr('admin.guideAdmin.liveSource')} value={sourceId} options={[{ value: null, label: tr('admin.guideAdmin.allLiveSources') }, ...liveSources.map((s) => ({ value: s.id, label: s.name }))]} onChange={setSourceId} />
      </SettingSection>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
        <Button icon="refresh" label={tr('admin.guideAdmin.reRunMatching')} size="sm" variant="secondary" onPress={() => void rematch()} />
        <Button icon="checkmark-done" label={`${tr('admin.guideAdmin.acceptAllSuggestions')}${c?.review ? ` (${c.review})` : ''}`} size="sm" disabled={!c?.review} onPress={() => void acceptAll()} />
      </View>
      {data ? <Note>{tr('admin.guideAdmin.matchThresholdsNote', { auto: Math.round(data.thresholds.auto * 100), suggest: Math.round(data.thresholds.suggest * 100) })}</Note> : null}
      {loading && !data ? (
        <Loading style={{ paddingVertical: 60 }} />
      ) : error && !data ? (
        <ErrorState error={error} onRetry={() => void load(0)} />
      ) : !data?.items.length ? (
        <EmptyState
          icon="calendar-outline"
          title={filter === 'all' ? tr('admin.guideAdmin.noChannelsYet') : tr('admin.guideAdmin.nothingHere')}
          message={filter === 'all' ? tr('admin.guideAdmin.addALiveTv') : tr('admin.guideAdmin.noChannelsMatchThis')}
        />
      ) : (
        <>
          {data.items.map((m) => {
            const st = statusBadge(m);
            return (
              <Card key={m.channelId} onPress={() => setEdit(m)} accessibilityLabel={tr('admin.guideAdmin.guideFor', { value: m.status === 'none' ? tr('admin.guideAdmin.match') : tr('admin.guideAdmin.change'), channelName: m.channelName })}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                  <T weight="700" tone="muted" style={{ minWidth: 32 }}>
                    {m.channelNumber ?? ''}
                  </T>
                  <View style={{ flex: 1 }}>
                    <T weight="700" numberOfLines={1}>
                      {m.channelName}
                    </T>
                    <T variant="caption" tone="muted" numberOfLines={1} style={{ fontWeight: '400' }}>
                      {m.sourceName}
                    </T>
                  </View>
                  {m.status === 'review' ? <Button icon="checkmark" label={tr('admin.guideAdmin.accept')} size="sm" onPress={() => void accept(m)} /> : <Icon name="chevron-forward" size={16} color={t.colors.textMuted} />}
                </View>
                <Badges>
                  <Badge label={st.label} tone={st.tone} />
                  {!m.hasGuide && m.status !== 'review' ? <Badge label={tr('admin.guideAdmin.missingGuide')} tone="danger" /> : null}
                  {formatOffset(m.offsetHours) ? <Badge icon="time-outline" label={formatOffset(m.offsetHours)!} /> : null}
                </Badges>
                {m.epgChannelId ? (
                  <View style={{ gap: 2 }}>
                    <T variant="small" weight="600" style={m.status === 'review' ? { fontStyle: 'italic' } : undefined}>
                      {m.epgChannelName ?? m.epgChannelId}
                    </T>
                    <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                      {m.epgSourceName ?? tr('admin.guideAdmin.unknownGuide')} · {m.epgChannelId}
                      {m.method && m.method !== 'manual' ? ` · ${matchMethodLabel(m.method)}` : ''}
                    </T>
                    <Confidence value={m.confidence} />
                  </View>
                ) : null}
              </Card>
            );
          })}
          {data.items.length < data.total ? (
            <Button label={tr('admin.channels.loadMoreRemaining', { count: data.total - data.items.length })} variant="secondary" loading={loading} onPress={() => void load(data.items.length)} />
          ) : null}
        </>
      )}
      <MatchEditor
        match={edit}
        onClose={() => setEdit(null)}
        onSaved={(m) => {
          replace(m);
          setEdit(null);
        }}
      />
    </>
  );
}
