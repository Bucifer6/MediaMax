/**
 * Request labels shared by the Requests list and a request's page, and the managers' "review before approving"
 * sheet (web pages/Requests.tsx ApproveModal): seasons, 4K copy, *arr instance, quality profile, root folder,
 * language profile and tags. Choices are chips (no picker inside the sheet, which would stack two modals).
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { MediaRequest, RequestActivity, RequestArrChoices, RequestArrOverrides, RequestMediaType, RequestTvInfo } from '@/api/types';
import { seerr } from '@/api/seerr';
import { useApi } from '@/state/session';
import { useTheme } from '@/theme';
import { formatDate } from '@/utils/format';
import { seasonsBody, toggleSeason } from '@/utils/requests';
import { t as tr } from '@/i18n';
import { Button } from './Button';
import { Chip } from './Chip';
import type { IconName } from './Icon';
import { Badge } from './Panel';
import { SettingRow, SettingSection } from './SettingRow';
import { Sheet } from './Sheet';
import { Loading } from './States';
import { T } from './Text';

export const REQUEST_TYPE_LABEL: Record<RequestMediaType, () => string> = {
  movie: () => tr('roulette.movie'),
  show: () => tr('web.smartListModal.tvShow'),
  artist: () => tr('item.artist'),
  album: () => tr('web.smartListModal.album'),
  book: () => tr('web.itemDetail.book'),
};
export const REQUEST_TYPE_ICON: Record<RequestMediaType, IconName> = { movie: 'film-outline', show: 'tv-outline', artist: 'musical-notes-outline', album: 'disc-outline', book: 'book-outline' };
export const ARR_FOR: Record<RequestMediaType, string> = { movie: 'Radarr', show: 'Sonarr', artist: 'Lidarr', album: 'Lidarr', book: 'Readarr' };

export function requestSeasonText(r: Pick<MediaRequest, 'seasonMode' | 'seasons'>): string {
  if (r.seasonMode === 'first') return tr('web.discoverCards.firstSeason');
  if (r.seasonMode === 'latest') return tr('web.discoverCards.latestSeason');
  if (r.seasons.length) return tr('web.requests.season', { count: r.seasons.length, list: r.seasons.join(', ') });
  return tr('web.requests.allSeasons');
}

export const ACTIVITY_ICON: Record<RequestActivity['kind'], IconName> = {
  created: 'add',
  approved: 'checkmark',
  declined: 'close',
  processing: 'download-outline',
  failed: 'alert-circle-outline',
  available: 'play',
  edited: 'create-outline',
  comment: 'chatbubble-outline',
  retried: 'refresh',
};
export function activityText(kind: RequestActivity['kind']): string {
  switch (kind) {
    case 'created':
      return tr('web.requests.act.requested');
    case 'approved':
      return tr('web.requests.act.approved');
    case 'declined':
      return tr('web.requests.act.declined');
    case 'processing':
      return tr('web.requests.sentForDownload');
    case 'failed':
      return tr('web.requests.sendingFailed');
    case 'available':
      return tr('web.requests.nowAvailable');
    case 'edited':
      return tr('web.requests.editedTheRequest');
    case 'comment':
      return tr('web.requests.act.commented');
    case 'retried':
      return tr('web.requests.act.retried');
  }
}

function Choices<V extends string | number>({ label, value, options, onChange, includeDefault = true }: { label: string; value: V | null | undefined; options: { value: V; label: string }[]; onChange: (v: V | null) => void; includeDefault?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space.xs }}>
      <T variant="caption" tone="muted" style={{ textTransform: 'uppercase' }}>
        {label}
      </T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
        {includeDefault ? <Chip label={tr('web.requests.instanceDefault')} selected={value == null} onPress={() => onChange(null)} /> : null}
        {options.map((o) => (
          <Chip key={String(o.value)} label={o.label} selected={value === o.value} onPress={() => onChange(o.value)} />
        ))}
      </View>
    </View>
  );
}

/** Review (and approve, retry, or just save for an approved request) with the manager's changes. */
export function ReviewRequestSheet({ req, onClose, onDone }: { req: MediaRequest | null; onClose: () => void; onDone: (r: MediaRequest) => void }) {
  const t = useTheme();
  const api = useApi();
  const [choices, setChoices] = useState<RequestArrChoices | null>(null);
  const [choicesError, setChoicesError] = useState<string | null>(null);
  const [tv, setTv] = useState<RequestTvInfo | null | undefined>(undefined);
  const [ov, setOv] = useState<RequestArrOverrides>({});
  const [seasons, setSeasons] = useState<number[] | null>(null);
  const [also4k, setAlso4k] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setOv(req?.arr ?? {});
    setSeasons(req && req.mediaType === 'show' && req.seasonMode === 'specific' ? req.seasons : null);
    setAlso4k(!!req?.also4k);
    setError(null);
    setChoices(null);
    setChoicesError(null);
    setTv(undefined);
    if (!req) return;
    let live = true;
    seerr(api)
      .arrChoices(req.id)
      .then((c) => live && setChoices(c))
      .catch((e) => live && setChoicesError(e instanceof Error ? e.message : String(e)));
    if (req.mediaType === 'show')
      seerr(api)
        .tv(req.tmdbId)
        .then((x) => live && setTv(x))
        .catch(() => live && setTv(null));
    return () => {
      live = false;
    };
  }, [api, req]);

  if (!req) return null;
  const main = (choices?.instances ?? []).filter((i) => !i.is4k);
  const instId = ov.instanceId ?? main[0]?.id ?? null;
  const inst = choices?.instances.find((i) => i.id === instId) ?? null;
  const has4k = (choices?.instances ?? []).some((i) => i.is4k);
  const d = inst?.defaults ?? {};
  const val = <K extends keyof RequestArrOverrides>(k: K) => (ov[k] !== undefined && ov[k] !== null ? ov[k] : d[k]) as RequestArrOverrides[K];
  const set = (p: Partial<RequestArrOverrides>) => setOv((o) => ({ ...o, ...p }));
  const tags = val('tags') ?? [];
  const decide = req.status === 'pending' || req.status === 'failed' || req.status === 'declined';

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { arr: ov, ...seasonsBody(req, seasons), ...(also4k !== req.also4k ? { also4k } : {}) };
      const out = decide ? await seerr(api).approve(req.id, body) : await seerr(api).edit(req.id, body);
      onDone(out);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible title={tr('web.requests.reviewTitle', { title: req.title })} subtitle={`${tr('web.requests.requestedBy')} ${req.requestedBy.displayName} · ${formatDate(req.requestedAt)}`} onClose={onClose}>
      {req.note ? (
        <T variant="small" style={{ fontStyle: 'italic' }}>
          “{req.note}”
        </T>
      ) : null}
      {req.mediaType === 'show' ? (
        tv === undefined ? (
          <Loading />
        ) : tv ? (
          <SettingSection title={tr('web.requests.seasons')}>
            <SettingRow label={tr('web.requests.allSeasons')} toggle={seasons === null} onToggle={(on) => setSeasons(on ? null : req.seasons.length ? req.seasons : [])} />
            {tv.seasons.map((s) => (
              <SettingRow
                key={s.seasonNumber}
                label={`${s.name} · ${s.libraryEpisodes ? `${s.libraryEpisodes}/` : ''}${s.episodeCount} · ${tr(`web.requests.seasonStatus.${s.status}`)}`}
                toggle={seasons === null || seasons.includes(s.seasonNumber)}
                onToggle={(on) => setSeasons((cur) => toggleSeason(cur, tv.seasons.map((x) => x.seasonNumber), s.seasonNumber, on))}
              />
            ))}
          </SettingSection>
        ) : (
          <T tone="muted">
            {requestSeasonText(req)} {tr('web.requests.seasonListUnavailable')}
          </T>
        )
      ) : null}
      {(req.mediaType === 'movie' || req.mediaType === 'show') && has4k ? (
        <SettingSection>
          <SettingRow label={tr('web.requests.alsoSendToThe')} toggle={also4k} onToggle={setAlso4k} />
        </SettingSection>
      ) : null}
      {!choices && !choicesError ? (
        <Loading />
      ) : choicesError ? (
        <T tone="danger">{choicesError}</T>
      ) : !main.length ? (
        <View style={{ flexDirection: 'row', gap: t.space.sm, alignItems: 'center' }}>
          <Badge label="!" tone="warning" />
          <T tone="muted" style={{ flex: 1 }}>
            {tr('web.requests.noArrSetUp', { arr: ARR_FOR[req.mediaType] })}
          </T>
        </View>
      ) : (
        <>
          {main.length > 1 ? (
            <Choices
              label={tr('web.requests.mediatypeInstance', { mediaType: ARR_FOR[req.mediaType] })}
              value={instId}
              includeDefault={false}
              options={main.map((i) => ({ value: i.id, label: i.name }))}
              onChange={(v) => setOv({ instanceId: v })}
            />
          ) : null}
          <Choices label={tr('web.requests.qualityProfile')} value={val('qualityProfileId')} options={(inst?.options.qualityProfiles ?? []).map((p) => ({ value: p.id, label: p.name }))} onChange={(v) => set({ qualityProfileId: v })} />
          <Choices label={tr('web.requests.rootFolder')} value={val('rootFolderPath')} options={(inst?.options.rootFolders ?? []).map((f) => ({ value: f.path, label: f.path }))} onChange={(v) => set({ rootFolderPath: v })} />
          {inst?.options.languageProfiles?.length ? (
            <Choices label={tr('web.requests.languageProfile')} value={val('languageProfileId')} options={inst.options.languageProfiles.map((p) => ({ value: p.id, label: p.name }))} onChange={(v) => set({ languageProfileId: v })} />
          ) : null}
          {inst?.options.tags?.length ? (
            <View style={{ gap: t.space.xs }}>
              <T variant="caption" tone="muted" style={{ textTransform: 'uppercase' }}>
                {tr('web.requests.tags')}
              </T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
                {inst.options.tags.map((g) => (
                  <Chip key={g.id} label={g.label} toggle selected={tags.includes(g.id)} onPress={() => set({ tags: tags.includes(g.id) ? tags.filter((x) => x !== g.id) : [...tags, g.id] })} />
                ))}
              </View>
            </View>
          ) : null}
          {inst && !inst.options.ok ? (
            <T tone="danger">
              {inst.name}: {inst.options.message}
            </T>
          ) : null}
        </>
      )}
      {error ? (
        <T tone="danger" weight="600">
          {error}
        </T>
      ) : null}
      <Button
        label={decide ? (req.status === 'failed' ? tr('settings.retry') : tr('web.requests.approve')) : tr('settings.audio.save')}
        icon="checkmark-circle-outline"
        onPress={() => void submit()}
        loading={busy}
        disabled={seasons !== null && !seasons.length}
        block
      />
    </Sheet>
  );
}
