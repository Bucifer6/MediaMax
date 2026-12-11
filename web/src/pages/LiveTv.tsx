import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Channel, ChannelCategory, Program } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useAsync, useDebounced, useInfiniteSentinel, useNow } from '../hooks';
import { Chip, EmptyState, ErrorState, Img, Input, PageHeader, ProgressBar, Skeleton } from '../components/ui';
import { Icon } from '../components/Icon';
import { ChannelCard, programProgress } from '../components/Cards';
import { Row } from '../components/Row';
import { ProgramModal } from '../components/ProgramModal';
import { formatTime } from '../utils/format';
import { HelpLink } from '../components/HelpLink';
import { recentChannelIds } from '../livetv/recent';
import { ArrangeChannels } from '../components/ArrangeChannels';
import { useMusic } from '../player/music';
import { stationItem } from '../player/station';
import { t as tr } from '../i18n';
import '../styles/epg.css';

/** Channels per page; TVs take half as many at a time (more load as the list scrolls). */
const pageSize = () => (typeof document !== 'undefined' && document.documentElement.classList.contains('tv') ? 40 : 80);

/** Favourites and recently watched channels, as rows of "on now" cards. */
function useChannelRows(userId: string | undefined, kind: 'tv' | 'radio') {
  const favs = useAsync(() => api.livetv.channels({ favorite: true, limit: 30, withEpg: true, kind }).then((r) => r.items), [kind]);
  const recent = useAsync(async () => {
    const ids = recentChannelIds(userId).slice(0, 10);
    const list = await Promise.all(ids.map((id) => api.livetv.channel(id).catch(() => null)));
    return list.filter((c): c is Channel => !!c && !c.hidden && !!c.radio === (kind === 'radio'));
  }, [userId, kind]);
  return { favs, recent };
}

export default function LiveTvPage() {
  const toast = useToast();
  const { user, features } = useApp();
  const canDvr = features.dvr && (user?.allowDvr ?? true);
  const cats = useAsync(() => api.livetv.categories(), []);
  const [category, setCategory] = useState<string>('');
  // TV and radio stations (a tuner's audio-only services) are listed apart; the Radio tab shows only when there are any.
  const [kind, setKind] = useState<'tv' | 'radio'>('tv');
  const radioCount = useAsync(() => api.livetv.channels({ kind: 'radio', limit: 1, withEpg: false }).then((r) => r.total).catch(() => 0), []);
  const [fav, setFav] = useState(false);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 250);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ p: Program; c: Channel } | null>(null);
  const req = useRef(0);
  const now = useNow(30000);
  const rows = useChannelRows(user?.id, kind);
  const music = useMusic();
  const [arranging, setArranging] = useState(false);

  const load = useCallback(
    async (offset: number) => {
      const id = ++req.current;
      setLoading(true);
      setError(null);
      try {
        const res = await api.livetv.channels({ categoryId: category || undefined, favorite: fav || undefined, search: q || undefined, limit: pageSize(), offset, withEpg: true, kind });
        if (id !== req.current) return;
        setChannels((c) => (offset ? [...c, ...res.items] : res.items));
        setTotal(res.total);
      } catch (e) {
        if (id === req.current) setError((e as Error).message);
      } finally {
        if (id === req.current) setLoading(false);
      }
    },
    [category, fav, q, kind],
  );
  useEffect(() => {
    void load(0);
  }, [load]);

  const hasMore = channels.length < total;
  const sentinel = useInfiniteSentinel(() => void load(channels.length), hasMore && !loading);

  const toggleFav = async (c: Channel) => {
    try {
      const r = await api.livetv.setFavorite(c.id, !c.favorite);
      setChannels((list) => (fav && !r.favorite ? list.filter((x) => x.id !== c.id) : list.map((x) => (x.id === c.id ? { ...x, favorite: r.favorite } : x))));
      rows.favs.reload();
      toast.show(r.favorite ? tr('web.programModal.addedToFavourites', { name: c.name }) : tr('web.programModal.removedFromFavourites', { name: c.name }));
    } catch (e) {
      toast.error(e);
    }
  };
  const replaceChannel = (c: Channel) => {
    setChannels((list) => list.map((x) => (x.id === c.id ? { ...x, favorite: c.favorite } : x)));
    setSelected((s) => (s ? { ...s, c } : s));
    rows.favs.reload();
  };

  const visibleCats = (cats.data ?? []).filter((c: ChannelCategory) => !c.hidden).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const filter = (cat: string, f: boolean) => {
    setCategory(cat);
    setFav(f);
  };
  const favList = rows.favs.data ?? [];
  const recentList = rows.recent.data ?? [];
  const filtered = !!(category || fav || q);

  return (
    <div className="page livetv-page">
      <PageHeader
        title={<>{tr('nav.liveTv')} <HelpLink slug="live-tv" label={tr('nav.liveTv')} /></>}
        subtitle={total && !filtered ? tr('web.liveTv.channels', { total: total.toLocaleString() }) : undefined}
        actions={(
          <>
            <Link to="/livetv/guide" className="btn btn-primary"><Icon name="guide" size={16} /> {tr('nav.guide')}</Link>
            <Link to="/watch/multiview" className="btn"><Icon name="grid" size={16} /> {tr('web.livePlayer.multiview')}</Link>
            {canDvr && <Link to="/dvr" className="btn btn-ghost"><Icon name="recordOutline" size={16} /> {tr('nav.recordings')}</Link>}
            <button type="button" className="btn btn-ghost" onClick={() => setArranging(true)}><Icon name="sort" size={16} /> {tr('liveTv.arrange.button')}</button>
          </>
        )}
      />

      <ArrangeChannels open={arranging} onClose={() => setArranging(false)} onSaved={() => { void load(0); rows.favs.reload(); }} />

      {(radioCount.data ?? 0) > 0 && (
        <div className="segmented lt-kind" role="tablist" aria-label={tr('web.liveTv.tvOrRadio')}>
          {(['tv', 'radio'] as const).map((k) => (
            <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? 'active' : ''} onClick={() => { setKind(k); filter('', false); }}>
              <Icon name={k === 'tv' ? 'tv' : 'music'} size={16} /> {k === 'tv' ? tr('web.requests.quotaTv') : tr('web.sourceForm.radio')}
            </button>
          ))}
        </div>
      )}

      {favList.length > 0 && (
        <div className="lt-section">
          <Row title={tr('home.row.favorites')} subtitle={`${favList.length}`} className="lt-row">
            {favList.map((c) => <ChannelCard key={c.id} channel={c} />)}
          </Row>
        </div>
      )}
      {recentList.length > 0 && (
        <div className="lt-section">
          <Row title={tr('web.liveTv.recentlyWatched')} className="lt-row">
            {recentList.map((c) => <ChannelCard key={c.id} channel={c} />)}
          </Row>
        </div>
      )}

      <section className="lt-on-now" aria-labelledby="lt-on-now">
        <div className="lt-list-head">
          <h2 id="lt-on-now">{kind === 'radio' ? tr('web.sourceForm.radio') : tr('web.liveTv.onNow')}{total > 0 && <span className="lt-count">{tr(kind === 'radio' ? 'web.liveTv.stationCount' : 'web.liveTv.channelCount', { count: total })}</span>}</h2>
          <Input icon="search" inputSize="sm" className="lt-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr('web.liveTv.findAChannel')} aria-label={tr('admin.guideAdmin.searchChannels')} />
        </div>
        <div className="chip-scroller lt-filters" role="group" aria-label={tr('web.liveTv.filterChannels')}>
          <Chip active={!category && !fav} onClick={() => filter('', false)}>{tr('web.requests.all')}</Chip>
          <Chip active={fav} icon={fav ? 'starFill' : 'star'} onClick={() => filter('', !fav)}>{tr('home.row.favorites')}</Chip>
          {visibleCats.length > 0 && <span className="chip-sep" aria-hidden="true" />}
          {cats.loading && !cats.data ? Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} w={84} h={32} r={999} />) : visibleCats.map((c) => (
            <Chip key={c.id} active={category === c.id} onClick={() => filter(category === c.id ? '' : c.id, false)}>
              {c.name} <span className="chip-count">{c.channelCount}</span>
            </Chip>
          ))}
        </div>
        {error && !channels.length ? (
          <ErrorState message={error} onRetry={() => load(0)} />
        ) : !loading && !channels.length ? (
          <EmptyState icon="tv" title={fav ? tr('web.guide.noFavouriteChannelsYet') : q ? tr('web.liveTv.noChannelsMatch', { value: q }) : tr('admin.channels.noChannels')} message={fav ? tr('web.liveTv.tapTheStarOn') : q ? undefined : tr('web.liveTv.askAnAdminTo')} />
        ) : (
          <ul className="channel-list" aria-busy={loading}>
            {channels.map((c) => {
              const np = c.nowPlaying;
              return (
                <li key={c.id} className="channel-row">
                  <Link
                    to={`/watch/live/${c.id}`}
                    className="channel-row-main"
                    data-nav
                    aria-label={c.radio ? tr('liveTv.listen', { name: c.name }) : tr('web.liveTv.watch', { name: c.name, value: np ? `: ${np.title}` : '' })}
                    // Radio stations play in the music player (mini player, lock screen), like music.
                    onClick={c.radio ? (e) => { e.preventDefault(); music.playQueue([stationItem(c)]); } : undefined}
                  >
                    <span className="ch-num">{c.number ?? ''}</span>
                    <span className="ch-logo"><Img src={c.logoUrl} width={120} alt="" fallback={<span className="ch-logo-text">{c.name.slice(0, 3)}</span>} /></span>
                    <span className="ch-info">
                      <span className="ch-name">{c.name} {c.hasArchive && <span className="badge badge-muted" title={tr('web.liveTv.archivedaysDaysCatchUp', { archiveDays: c.archiveDays })}>{tr('web.liveTv.catchUp')}</span>}</span>
                      {np ? (
                        <>
                          <span className="ch-now">{np.title}</span>
                          <span className="ch-progress"><ProgressBar value={programProgress(np.start, np.end, now)} /> <small>{formatTime(np.start)} – {formatTime(np.end)}</small></span>
                        </>
                      ) : (
                        <span className="ch-now muted">{tr('web.liveTv.noGuideInformation')}</span>
                      )}
                    </span>
                  </Link>
                  {c.next && (
                    <button className="ch-next" onClick={() => setSelected({ p: c.next!, c })} title={tr('web.liveTv.upNextDetailsRecord')}>
                      <small>{tr('web.livePlayer.next')} {formatTime(c.next.start)}</small>
                      <span>{c.next.title}</span>
                    </button>
                  )}
                  {np && (
                    <button className="btn-icon btn-icon-sm" onClick={() => setSelected({ p: np, c })} aria-label={tr('web.liveTv.aboutTitle', { title: np.title })} title={tr('web.liveTv.programmeDetails')}><Icon name="info" size={18} /></button>
                  )}
                  <button className={`btn-icon btn-icon-sm ${c.favorite ? 'fav-on' : ''}`} onClick={() => toggleFav(c)} aria-label={c.favorite ? tr('web.liveTv.removeFromFavourites', { name: c.name }) : tr('web.liveTv.addToFavourites', { name: c.name })} aria-pressed={!!c.favorite}>
                    <Icon name={c.favorite ? 'starFill' : 'star'} size={18} />
                  </button>
                </li>
              );
            })}
            {loading && Array.from({ length: 6 }).map((_, i) => <li key={`s${i}`} className="lt-skeleton"><Skeleton h={68} w="100%" r={14} /></li>)}
          </ul>
        )}
        <div ref={sentinel} className="sentinel" />
      </section>
      {selected && <ProgramModal program={selected.p} channel={selected.c} onClose={() => setSelected(null)} onChannelChanged={replaceChannel} />}
    </div>
  );
}
