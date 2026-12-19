/** Media requests (Discover): status chips, Discover poster cards and the request sheet. */
import { memo, useEffect, useState } from 'react';
import { Alert, Platform, View } from 'react-native';
import { ApiError } from '@/api/client';
import type { DiscoverResult, MediaRequest, RequestOptions, RequestQuotaKind, RequestQuotaStatus, RequestStatus, RequestTvInfo } from '@/api/types';
import { seerr } from '@/api/seerr';
import { invalidate } from '@/api/useQuery';
import { useApi } from '@/state/session';
import { bestOn, useTheme } from '@/theme';
import { Button } from './Button';
import { Chip } from './Chip';
import { Focusable } from './Focusable';
import { Icon, type IconName } from './Icon';
import { Img } from './Img';
import { Input } from './Input';
import { Sheet } from './Sheet';
import { T } from './Text';
import { t as tr } from '@/i18n';
import { openTrailer } from '@/utils/trailer';
import { formatRating } from '@/utils/format';
import { releaseAction } from '@/utils/madeForYou';

type Tone = 'primary' | 'accent' | 'success' | 'warning' | 'danger';

export const REQUEST_STATUS: Record<RequestStatus, { label: string; tone: Tone; icon: IconName }> = {
  pending: { get label() { return tr('web.discoverCards.pending'); }, tone: 'warning', icon: 'time-outline' },
  approved: { get label() { return tr('admin.notificationAgents.approved'); }, tone: 'primary', icon: 'checkmark-circle-outline' },
  processing: { get label() { return tr('admin.updates.downloading'); }, tone: 'accent', icon: 'cloud-download-outline' },
  available: { get label() { return tr('web.discoverCards.available'); }, tone: 'success', icon: 'checkmark-done-circle-outline' },
  declined: { get label() { return tr('web.requests.declined'); }, tone: 'danger', icon: 'close-circle-outline' },
  failed: { get label() { return tr('admin.serverImport.failed'); }, tone: 'danger', icon: 'alert-circle-outline' },
};

function useToneColor() {
  const t = useTheme();
  return (tone: Tone) => ({ primary: t.colors.primary, accent: t.colors.accent, success: t.colors.success, warning: t.colors.warning, danger: t.colors.danger })[tone];
}

/** Small coloured pill, used for request status and Discover badges. */
export function StatusPill({ label, tone, icon, solid }: { label: string; tone: Tone; icon?: IconName; solid?: boolean }) {
  const t = useTheme();
  const color = useToneColor()(tone);
  // Solid pills: white or near-black, whichever reads on the fill (white on the yellow / green tones was ≈1.8:1).
  const fg = solid ? bestOn(color) : color;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingHorizontal: t.isTV ? t.s(10) : 8, paddingVertical: t.isTV ? t.s(3) : 2, borderRadius: 999, backgroundColor: solid ? color : t.alpha(color, 0.16) }}>
      {icon ? <Icon name={icon} size={t.isTV ? t.s(14) : 12} color={fg} /> : null}
      <T variant="caption" color={fg} style={{ letterSpacing: 0.2 }} numberOfLines={1}>
        {label}
      </T>
    </View>
  );
}

export function RequestStatusChip({ status }: { status: RequestStatus }) {
  const m = REQUEST_STATUS[status];
  return <StatusPill label={m.label} tone={m.tone} icon={m.icon} />;
}

/** The badge a Discover result shows, if any. */
export function discoverBadge(r: DiscoverResult): { label: string; tone: Tone; icon: IconName } | null {
  if (r.availableItemId || r.requestStatus === 'available') return { label: tr('web.discoverCards.inLibrary'), tone: 'success', icon: 'checkmark-circle' };
  if (r.requestStatus === 'pending') return { label: tr('web.discoverCards.pending'), tone: 'warning', icon: 'time' };
  if (r.requestStatus === 'approved' || r.requestStatus === 'processing') return { label: tr('settings.listenbrainz.requested'), tone: 'primary', icon: 'checkmark' };
  if (r.requestStatus === 'declined') return { label: tr('web.requests.declined'), tone: 'danger', icon: 'close' };
  if (r.requestStatus === 'failed') return { label: tr('admin.serverImport.failed'), tone: 'danger', icon: 'alert' };
  return null;
}

/** A title can be requested unless it is in a library or has an open request. */
export const isRequestable = (r: DiscoverResult) => !r.blacklisted && !r.availableItemId && (!r.requestStatus || r.requestStatus === 'declined' || r.requestStatus === 'failed');

/** The user's permission for a result's kind (servers without permissions allow everything). */
export function requestPermission(opts: RequestOptions | null, r: DiscoverResult): 'none' | 'request' | 'auto' {
  const p = opts?.permissions;
  if (!p) return 'request';
  return p[r.mediaType === 'movie' ? 'movie' : r.mediaType === 'show' ? 'show' : r.mediaType === 'book' ? 'book' : 'music'];
}

/** Friendly title + message for the server's request / discover errors. */
export function describeRequestError(e: unknown): { title: string; message: string; icon: IconName } {
  const message = e instanceof Error ? e.message : String(e);
  if (e instanceof ApiError) {
    if (e.status === 429) return { title: tr('app.requests.requestQuotaReached'), message, icon: 'hourglass-outline' };
    if (e.status === 409) return { title: /library/i.test(message) ? tr('app.requests.alreadyInTheLibrary') : tr('app.requests.alreadyRequested'), message, icon: 'copy-outline' };
    if (e.status === 400) return { title: tr('app.requests.requestsArentSetUp'), message, icon: 'construct-outline' };
    if (e.status === 403) return { title: /permission|allowed|blacklist/i.test(message) ? tr('app.requests.notAllowed') : tr('web.discover.requestsAreTurnedOff'), message, icon: 'lock-closed-outline' };
    if (e.status === 0) return { title: tr('web.client.serverUnreachable'), message, icon: 'cloud-offline-outline' };
  }
  return { title: tr('web.subtitleSearch.somethingWentWrong'), message, icon: 'alert-circle-outline' };
}

/**
 * An album request's button or status (New releases, Missing from this chart): Request (Monitor in Lidarr for admins)
 * while there is none, or the last was declined / failed; else Requested, In Lidarr or Available. `disabled` while the
 * screen sends Request all (which may include this album).
 */
export function AlbumRequestAction({ status, isAdmin, title, onRequest, disabled }: { status: RequestStatus | 'busy' | null; isAdmin: boolean; title: string; onRequest: () => void; disabled?: boolean }) {
  const busy = status === 'busy';
  const action = busy ? 'request' : releaseAction(status);
  if (action === 'request') {
    const label = isAdmin ? tr('web.artistMusic.monitorInLidarr') : tr('web.yourDjPanel.request');
    return <Button label={label} icon={isAdmin ? 'download-outline' : 'add-circle-outline'} size="sm" onPress={onRequest} loading={busy} disabled={disabled} accessibilityLabel={`${label}: ${title}`} />;
  }
  if (action === 'available') return <StatusPill label={tr('web.discoverCards.available')} tone="success" icon="checkmark-done-circle-outline" />;
  if (action === 'requested') return <StatusPill label={tr('settings.listenbrainz.requested')} tone="warning" icon="time-outline" />;
  return <StatusPill label={tr('web.artistMusic.inLidarr')} tone="primary" icon="cloud-download-outline" />;
}

export function ErrorBanner({ error }: { error: unknown }) {
  const t = useTheme();
  const info = describeRequestError(error);
  return (
    <View accessibilityRole="alert" style={{ flexDirection: 'row', gap: t.space.sm, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.alpha(t.colors.danger, 0.12), borderWidth: 1, borderColor: t.alpha(t.colors.danger, 0.4) }}>
      <Icon name={info.icon} color={t.colors.danger} size={t.isTV ? t.s(24) : 20} />
      <View style={{ flex: 1, gap: 2 }}>
        <T weight="700" tone="danger">
          {info.title}
        </T>
        <T variant="small" tone="muted">
          {info.message}
        </T>
      </View>
    </View>
  );
}

export const DiscoverCard = memo(function DiscoverCard({ result, width, onPress, hasTVPreferredFocus }: { result: DiscoverResult; width: number; onPress: (r: DiscoverResult) => void; hasTVPreferredFocus?: boolean }) {
  const t = useTheme();
  const height = Math.round(width * 1.5);
  const radius = t.shapeRadius(width, height);
  const badge = discoverBadge(result);
  return (
    <View style={{ width }}>
      <Focusable
        onPress={() => onPress(result)}
        hasTVPreferredFocus={hasTVPreferredFocus}
        ringRadius={radius}
        accessibilityLabel={`${result.title}${result.year ? `, ${result.year}` : ''}${badge ? `, ${badge.label}` : ''}`}
        style={{ width, height, borderRadius: radius, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt }}
      >
        {result.posterUrl ? (
          <Img path={result.posterUrl} width={width} style={{ width: '100%', height: '100%' }} />
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: t.space.sm }}>
            <Icon name={result.mediaType === 'show' ? 'tv-outline' : result.mediaType === 'book' ? 'book-outline' : result.mediaType === 'movie' ? 'film-outline' : 'musical-notes-outline'} color={t.colors.textMuted} />
            <T variant="small" tone="muted" center numberOfLines={3} style={{ marginTop: t.space.xs }}>
              {result.title}
            </T>
          </View>
        )}
        {badge ? (
          <View style={{ position: 'absolute', top: 6, left: 6, right: 6 }}>
            <StatusPill label={badge.label} tone={badge.tone} icon={badge.icon} solid />
          </View>
        ) : null}
      </Focusable>
      <View style={{ marginTop: t.space.xs + 2, paddingHorizontal: 2 }}>
        <T variant="small" weight="600" numberOfLines={1}>
          {result.title}
        </T>
        <T variant="caption" tone="muted" weight="500" numberOfLines={1}>
          {[result.year, result.subtitle ?? (result.mediaType === 'show' ? tr('web.smartListModal.tvShow') : result.mediaType === 'movie' ? tr('roulette.movie') : null)].filter(Boolean).join(' · ')}
        </T>
      </View>
    </View>
  );
});

/**
 * Request a Discover result. Shows: all seasons or chosen season numbers (TMDB
 * season counts aren't in the result, so numbers are picked from a growing grid).
 */
export function RequestSheet({
  result,
  onClose,
  onRequested,
  onOpenRequests,
  onChange,
  manager,
}: {
  result: DiscoverResult | null;
  onClose: () => void;
  onRequested: (r: DiscoverResult, req: MediaRequest) => void;
  onOpenRequests: () => void;
  /** Discover watchlist / blacklist changes (shows the Watchlist and, for request managers, Blacklist buttons). */
  onChange?: (r: DiscoverResult, patch: Partial<DiscoverResult>) => void;
  manager?: boolean;
}) {
  const t = useTheme();
  const api = useApi();
  const [allSeasons, setAllSeasons] = useState(true);
  const [seasons, setSeasons] = useState<number[]>([]);
  const [maxSeason, setMaxSeason] = useState(10);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<MediaRequest | null>(null);
  const [opts, setOpts] = useState<RequestOptions | null>(null);
  const [tv, setTv] = useState<RequestTvInfo | null>(null);

  useEffect(() => {
    if (!result) return;
    setAllSeasons(true);
    setSeasons([]);
    setMaxSeason(10);
    setNote('');
    setError(null);
    setDone(null);
    setTv(null);
    let alive = true;
    api.requestOptions().then((o) => alive && setOpts(o)).catch(() => undefined);
    // Partially available shows: offer only the seasons that are still missing.
    if (result.mediaType === 'show') {
      api.requestTvInfo(result.tmdbId).then((info) => {
        if (!alive) return;
        setTv(info);
        const free = info.seasons.filter((x) => x.status === 'missing' || x.status === 'partial').map((x) => x.seasonNumber);
        if (free.length && free.length < info.seasons.length) {
          setAllSeasons(false);
          setSeasons(free);
        }
        if (info.seasons.length) setMaxSeason(Math.max(...info.seasons.map((x) => x.seasonNumber)));
      }).catch(() => undefined);
    }
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  if (!result) return null;
  const isShow = result.mediaType === 'show';
  const level = requestPermission(opts, result);
  const quota = opts?.quotas?.[result.mediaType === 'movie' ? 'movie' : result.mediaType === 'show' ? 'show' : result.mediaType === 'book' ? 'book' : 'music'] ?? null;
  const takenSeasons = new Set((tv?.seasons ?? []).filter((x) => x.status !== 'missing' && x.status !== 'partial').map((x) => x.seasonNumber));
  const requestable = level !== 'none' && (isRequestable(result) || (isShow && !!result.availableItemId && !!tv && takenSeasons.size < tv.seasons.length));
  const units = isShow ? (allSeasons ? Math.max(1, (tv?.seasons.length ?? 1) - takenSeasons.size) : seasons.length) : 1;
  const overQuota = !!quota && quota.remaining !== null && quota.remaining < units;
  const badge = discoverBadge(result);
  const toggleSeason = (n: number) => setSeasons((s) => (s.includes(n) ? s.filter((x) => x !== n) : [...s, n].sort((a, b) => a - b)));
  const canSend = requestable && !overQuota && !busy && !done && (!isShow || allSeasons || seasons.length > 0);

  const send = async () => {
    if (!canSend) return;
    setBusy(true);
    setError(null);
    try {
      const req = await api.createMediaRequest({
        tmdbId: result.tmdbId,
        mediaType: result.mediaType,
        ...(isShow && !allSeasons ? { seasons } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setDone(req);
      invalidate('requests:');
      onRequested(result, req);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={!!result} title={result.title} subtitle={[result.year, result.subtitle ?? (isShow ? tr('web.smartListModal.tvShow') : result.mediaType === 'movie' ? tr('roulette.movie') : null), result.rating ? `★ ${formatRating(result.rating)}` : null].filter(Boolean).join(' · ')} onClose={onClose} width={680}>
      <View style={{ flexDirection: 'row', gap: t.space.md }}>
        {result.posterUrl ? <Img path={result.posterUrl} width={t.s(96)} style={{ width: t.s(96), height: t.s(144), borderRadius: t.radius }} /> : null}
        <View style={{ flex: 1, gap: t.space.sm }}>
          {badge ? <StatusPill label={badge.label} tone={badge.tone} icon={badge.icon} /> : null}
          {result.overview ? (
            <T variant="small" tone="muted" numberOfLines={t.isTV ? 5 : 6}>
              {result.overview}
            </T>
          ) : null}
        </View>
      </View>

      {done ? (
        <View style={{ gap: t.space.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
            <Icon name="checkmark-circle" color={t.colors.success} />
            <T tone="success" weight="700" style={{ flex: 1 }}>
              {done.status === 'pending' ? tr('app.requests.requestedWaitingForApproval') : tr('app.requests.requested', { label: REQUEST_STATUS[done.status].label })}
            </T>
          </View>
          <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
            <Button label={tr('common.done')} onPress={onClose} hasTVPreferredFocus />
            <Button label={tr('web.requests.myRequests')} icon="list" variant="secondary" onPress={onOpenRequests} />
          </View>
        </View>
      ) : requestable ? (
        <>
          {isShow ? (
            <View style={{ gap: t.space.sm }}>
              <T variant="caption" tone="muted" style={{ textTransform: 'uppercase' }}>
                {tr('web.requests.seasons')}
              </T>
              <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
                <Chip label={tr('web.requests.allSeasons')} icon="layers-outline" selected={allSeasons} onPress={() => setAllSeasons(true)} hasTVPreferredFocus />
                <Chip label={tr('app.requests.chooseSeasons')} icon="options-outline" selected={!allSeasons} onPress={() => setAllSeasons(false)} />
              </View>
              {!allSeasons ? (
                <View style={{ flexDirection: 'row', gap: t.space.xs, flexWrap: 'wrap' }}>
                  {Array.from({ length: maxSeason }, (_, i) => i + 1).filter((n) => !takenSeasons.has(n)).map((n) => (
                    <Chip key={n} label={`S${n}`} selected={seasons.includes(n)} onPress={() => toggleSeason(n)} />
                  ))}
                  {!tv && maxSeason < 60 ? <Chip label={tr('nav.more')} icon="add" onPress={() => setMaxSeason((m) => Math.min(60, m + 10))} /> : null}
                </View>
              ) : null}
              {!allSeasons && !seasons.length ? (
                <T variant="small" tone="muted">
                  {tr('app.requests.pickAtLeastOne')}
                </T>
              ) : null}
            </View>
          ) : null}
          {quota && !quota.exempt && quota.limit > 0 ? (
            <T variant="small" tone={overQuota ? 'danger' : 'muted'}>
              {overQuota
                ? tr(isShow ? 'app.requests.quotaReachedSeasons' : 'app.requests.quotaReachedRequests', { remaining: quota.remaining ?? 0, count: quota.limit, days: quota.days })
                : tr(isShow ? 'app.requests.quotaLeftSeasons' : 'app.requests.quotaLeftRequests', { remaining: quota.remaining, count: quota.limit, days: quota.days })}
            </T>
          ) : null}
          {level === 'auto' ? <T variant="small" tone="muted">{tr('web.discoverCards.approvedAutomatically')}</T> : null}
          <Input label={tr('web.bookmarks.noteOptional')} value={note} onChangeText={setNote} placeholder={tr('app.requests.anythingTheAdminShould')} maxLength={500} returnKeyType="done" onSubmitEditing={() => void send()} />
          {error ? <ErrorBanner error={error} /> : null}
          <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
            <Button label={tr('web.yourDjPanel.request')} icon="add-circle-outline" onPress={() => void send()} loading={busy} disabled={!canSend} hasTVPreferredFocus={!isShow} />
            <Button label={tr('player.cancel')} variant="secondary" onPress={onClose} />
          </View>
        </>
      ) : (
        <View style={{ gap: t.space.md }}>
          <T tone="muted">{level === 'none' ? tr('app.requests.youDontHavePermission') : result.blacklisted ? tr('app.requests.thisTitleCantBe') : tr('app.requests.thisTitleHasAlready')}</T>
          <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
            <Button label={tr('web.requests.myRequests')} icon="list" onPress={onOpenRequests} hasTVPreferredFocus />
            <Button label={tr('player.close')} variant="secondary" onPress={onClose} />
          </View>
        </View>
      )}
      {(result.mediaType === 'movie' || result.mediaType === 'show') && /^\d+$/.test(result.tmdbId) ? <DiscoverTrailerButton result={result} /> : null}
      {onChange && (result.mediaType === 'movie' || result.mediaType === 'show') ? (
        <DiscoverExtras result={result} manager={!!manager} onChange={onChange} />
      ) : null}
    </Sheet>
  );
}

/** Trailer of a Discover title (not in the library yet): looked up on TMDB by the server, opened in YouTube. */
function DiscoverTrailerButton({ result }: { result: DiscoverResult }) {
  const api = useApi();
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try {
      const { url } = await seerr(api).trailer(result.mediaType as 'movie' | 'show', result.tmdbId);
      if (url) await openTrailer({ trailerUrl: url, tv: Platform.isTV });
      else Alert.alert(tr('common.trailer'), tr('web.discoverCards.noTrailer', { title: result.title }));
    } catch {
      Alert.alert(tr('common.trailer'), tr('web.discoverCards.noTrailer', { title: result.title }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ flexDirection: 'row', marginTop: 12 }}>
      <Button label={tr('common.trailer')} icon="film-outline" variant="secondary" onPress={() => void open()} loading={busy} accessibilityLabel={tr('web.discoverCards.watchTrailer', { title: result.title })} />
    </View>
  );
}

/** Watchlist (everyone) and blacklist (request managers) for a Discover title (web DiscoverCards useCardActions). */
function DiscoverExtras({ result, manager, onChange }: { result: DiscoverResult; manager: boolean; onChange: (r: DiscoverResult, patch: Partial<DiscoverResult>) => void }) {
  const t = useTheme();
  const api = useApi();
  const [busy, setBusy] = useState<'watch' | 'black' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const run = async (which: 'watch' | 'black', fn: () => Promise<string>) => {
    setBusy(which);
    setError(null);
    setNote(null);
    try {
      setNote(await fn());
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };
  const watch = () =>
    run('watch', async () => {
      if (result.onWatchlist) {
        await seerr(api).removeWatchlist(result.mediaType, result.tmdbId);
        onChange(result, { onWatchlist: false });
        return tr('web.discoverCards.removedTitleFromYour', { title: result.title });
      }
      const w = await seerr(api).addWatchlist(result);
      onChange(result, { onWatchlist: true, ...(w.requestId ? { requestId: w.requestId, requestStatus: result.requestStatus ?? 'pending' } : {}) });
      if (w.requestId) invalidate('requests:');
      return w.requestId ? tr('web.discoverCards.addedToYourWatchlist', { title: result.title }) : tr('web.discoverCards.addedToYourWatchlist2', { title: result.title });
    });
  const black = () =>
    run('black', async () => {
      const id = result.externalId ?? result.tmdbId;
      if (result.blacklisted) {
        await seerr(api).removeBlacklist(result.mediaType, id);
        onChange(result, { blacklisted: false });
        return tr('web.requests.titleCanBeRequested', { title: result.title });
      }
      await seerr(api).addBlacklist({ mediaType: result.mediaType, externalId: id, title: result.title });
      onChange(result, { blacklisted: true });
      return tr('web.discoverCards.blacklistedTitle', { title: result.title });
    });
  return (
    <View style={{ gap: t.space.sm, borderTopWidth: 0.5, borderTopColor: t.colors.border, paddingTop: t.space.md }}>
      <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
        <Button
          label={result.onWatchlist ? tr('web.discoverCards.removeFromWatchlist') : tr('web.discoverCards.addToWatchlist')}
          icon={result.onWatchlist ? 'bookmark' : 'bookmark-outline'}
          variant="ghost"
          size="sm"
          loading={busy === 'watch'}
          onPress={() => void watch()}
        />
        {manager ? (
          <Button
            label={result.blacklisted ? tr('web.discoverCards.removeFromBlacklist') : tr('web.requests.blacklist')}
            icon={result.blacklisted ? 'checkmark-circle-outline' : 'ban-outline'}
            variant="ghost"
            size="sm"
            loading={busy === 'black'}
            onPress={() => void black()}
          />
        ) : null}
      </View>
      {note ? (
        <T variant="small" tone="success">
          {note}
        </T>
      ) : null}
      {error ? <ErrorBanner error={error} /> : null}
    </View>
  );
}

const QUOTA_LABEL: Record<RequestQuotaKind, [() => string, () => string]> = {
  movie: [() => tr('web.requests.quotaMovies'), () => tr('web.requests.quotaMoviesUnit')],
  show: [() => tr('web.requests.quotaTv'), () => tr('web.requests.quotaSeasonsUnit')],
  music: [() => tr('web.requests.quotaMusic'), () => tr('web.requests.quotaRequestsUnit')],
  book: [() => tr('web.requests.quotaBooks'), () => tr('web.requests.quotaBooksUnit')],
};

/** "Movies: 3 of 5 movies left · 7 days" pills for the kinds that have a limit (web Requests QuotaPills). */
export function QuotaPills({ quotas }: { quotas: Partial<Record<RequestQuotaKind, RequestQuotaStatus>> | null | undefined }) {
  const t = useTheme();
  if (!quotas) return null;
  const list = (Object.keys(QUOTA_LABEL) as RequestQuotaKind[]).filter((k) => quotas[k] && quotas[k]!.limit > 0 && !quotas[k]!.exempt);
  if (!list.length) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.xs }} accessibilityLabel={tr('web.requests.yourRequestQuota')}>
      {list.map((k) => {
        const q = quotas[k]!;
        const out = q.remaining === 0;
        return (
          <View key={k} style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: out ? t.alpha(t.colors.danger, 0.14) : t.alpha(t.colors.text, t.dark ? 0.1 : 0.06) }}>
            <T variant="small" tone={out ? 'danger' : 'default'}>
              {QUOTA_LABEL[k][0]()}: <T variant="small" weight="800" tone={out ? 'danger' : 'default'}>{q.remaining ?? '∞'}</T> {tr('web.requests.quotaOfLeft', { limit: q.limit, unit: QUOTA_LABEL[k][1](), days: q.days })}
            </T>
          </View>
        );
      })}
    </View>
  );
}
