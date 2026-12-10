import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { PodcastSearchResult, PodcastSubscription } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { usePlayItem } from '../player/music';
import { Dropdown, EmptyState, ErrorState, Img, Input, PageHeader, Skeleton, Spinner, Switch, useConfirm } from '../components/ui';
import { Icon } from '../components/Icon';
import { relativeTime } from '../utils/format';
import { t as tr } from '../i18n';
import '../styles/listen.css';

const looksLikeUrl = (s: string) => /^https?:\/\//i.test(s.trim());

export default function PodcastsPage() {
  const toast = useToast();
  const confirm = useConfirm();
  const { user } = useApp();
  const play = usePlayItem();
  const subs = useAsync(() => api.podcasts.list(), []);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<PodcastSearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [autoDownload, setAutoDownload] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const subscribedUrls = new Set((subs.data ?? []).map((s) => s.feedUrl));

  const search = async (e: FormEvent) => {
    e.preventDefault();
    const term = q.trim();
    if (!term) return;
    setSearching(true);
    setSearchError(null);
    try {
      setResults(await api.podcasts.search(term));
    } catch (err) {
      setSearchError((err as Error).message);
      setResults(null);
    } finally {
      setSearching(false);
    }
  };

  const subscribe = async (feedUrl: string) => {
    setBusy(feedUrl);
    try {
      const s = await api.podcasts.subscribe({ feedUrl, autoDownload });
      subs.setData((l) => [...(l ?? []).filter((x) => x.id !== s.id), s]);
      toast.success(tr('web.podcasts.subscribedToTitle', { title: s.title }));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };

  const replace = (s: PodcastSubscription) => subs.setData((l) => (l ?? []).map((x) => (x.id === s.id ? s : x)));

  const refresh = async (s: PodcastSubscription) => {
    setBusy(s.id);
    try {
      const r = await api.podcasts.refresh(s.id);
      if (r && typeof r === 'object' && 'id' in r) replace(r);
      else subs.reload();
      toast.success(tr('web.podcasts.titleRefreshed', { title: s.title }));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };

  const toggleAuto = async (s: PodcastSubscription) => {
    replace({ ...s, autoDownload: !s.autoDownload });
    try {
      replace(await api.podcasts.update(s.id, { autoDownload: !s.autoDownload }));
    } catch (e) {
      replace(s);
      toast.error(e);
    }
  };

  const unsubscribe = async (s: PodcastSubscription) => {
    if (!(await confirm({ title: tr('web.podcasts.unsubscribeFromTitle', { title: s.title }), get message() { return tr('web.podcasts.episodesAndListeningProgress'); }, get confirmLabel() { return tr('web.podcasts.unsubscribe'); }, danger: true }))) return;
    try {
      await api.podcasts.remove(s.id);
      subs.setData((l) => (l ?? []).filter((x) => x.id !== s.id));
      toast.success(tr('web.podcasts.unsubscribed'));
    } catch (e) {
      toast.error(e);
    }
  };

  const importOpml = async (file: File) => {
    setImporting(true);
    try {
      const text = await file.text();
      const r = await api.podcasts.importOpml(text);
      const failed = Array.isArray(r.failed) ? r.failed.length : r.failed;
      toast.show(tr('web.podcasts.importedPodcasts', { count: r.added, value: r.skipped ? tr('web.podcasts.alreadySubscribed', { skipped: r.skipped }) : '', value2: failed ? tr('web.podcasts.failed', { failed }) : '' }), failed ? 'error' : 'success');
      subs.reload();
    } catch (e) {
      toast.error(e);
    } finally {
      setImporting(false);
    }
  };

  const list = [...(subs.data ?? [])].sort((a, b) => a.title.localeCompare(b.title));

  const addCard = (
    <section className="pod-add" aria-labelledby="pod-add-title">
      <h2 id="pod-add-title">{tr('web.podcasts.addAPodcast')}</h2>
      <form className="pod-search-form" onSubmit={search} role="search">
        <Input icon="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('web.podcasts.searchPodcastsOrPaste')} aria-label={tr('web.podcasts.searchPodcastsOrPaste')} />
        <button className="btn btn-primary" disabled={searching || !q.trim()}>{searching ? <Spinner size={16} /> : looksLikeUrl(q) ? tr('web.podcasts.lookUpFeed') : tr('nav.search')}</button>
      </form>
      <Switch checked={autoDownload} onChange={setAutoDownload} label={tr('web.podcasts.downloadNewEpisodesTo')} />
      <div aria-live="polite">
        {searchError && <p className="form-error">{searchError}</p>}
        {results && (results.length === 0 ? <p className="muted" style={{ overflowWrap: 'anywhere' }}>{tr('web.podcasts.noPodcastsFoundFor', { q })}</p> : (
          <ul className="pod-results">
            {results.map((r) => {
              const subscribed = subscribedUrls.has(r.feedUrl);
              return (
                <li key={r.feedUrl} className="pod-result">
                  <div className="pod-art"><Img src={r.imageUrl} width={120} alt="" fallback={<Icon name="podcast" size={22} />} /></div>
                  <div className="pod-text">
                    <strong>{r.title}</strong>
                    <span className="muted">{[r.author, r.genre].filter(Boolean).join(' · ') || r.feedUrl}</span>
                  </div>
                  <button className={`btn btn-sm ${subscribed ? 'btn-ghost' : 'btn-primary'}`} onClick={() => subscribe(r.feedUrl)} disabled={subscribed || busy === r.feedUrl}>
                    {busy === r.feedUrl ? <Spinner size={14} /> : <Icon name={subscribed ? 'check' : 'plus'} size={14} />} {subscribed ? tr('web.podcasts.subscribed') : tr('web.podcasts.subscribe')}
                  </button>
                </li>
              );
            })}
          </ul>
        ))}
      </div>
    </section>
  );

  return (
    <div className="page podcasts-page">
      <PageHeader
        title={tr('nav.podcasts')}
        subtitle={list.length ? tr('web.podcasts.subscriptions2', { count: list.length }) : undefined}
        actions={(
          <>
            <button className="btn" onClick={() => fileInput.current?.click()} disabled={importing}>
              {importing ? <Spinner size={16} /> : <Icon name="upload" size={16} />} {tr('web.podcasts.importOpml')}
            </button>
            <input ref={fileInput} type="file" accept=".opml,.xml,text/xml,application/xml,text/x-opml" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importOpml(f); }} />
          </>
        )}
      />

      {!list.length && !subs.loading && !subs.error && addCard}

      <section className="pod-subs" aria-labelledby="pod-subs-title">
        <h2 className="pod-section-title" id="pod-subs-title">{tr('web.podcasts.subscriptions')}</h2>
        {subs.loading && !subs.data ? (
          <div className="pod-grid">{[0, 1, 2, 3].map((i) => <Skeleton key={i} h={260} r={14} />)}</div>
        ) : subs.error ? (
          <ErrorState message={subs.error} onRetry={subs.reload} />
        ) : !list.length ? (
          <EmptyState compact icon="podcast" title={tr('web.podcasts.noPodcastsYet')} message={tr('web.podcasts.searchAboveOrImport')} />
        ) : (
          <ul className="pod-grid">
            {list.map((s) => (
              <li key={s.id} className="pod-sub">
                <div className="pod-cover-wrap">
                  <Link to={`/item/${s.itemId}`} className="pod-cover" aria-label={s.title}>
                    <Img src={s.imageUrl} width={360} alt="" fallback={<Icon name="podcast" size={36} />} />
                  </Link>
                  <button className="pod-play" onClick={() => play({ id: s.itemId, type: 'podcast' } as never)} aria-label={tr('web.podcasts.playTheLatestEpisode', { title: s.title })} title={tr('web.podcasts.playLatest')}><Icon name="play" size={18} /></button>
                </div>
                <div className="pod-sub-body">
                  <Link to={`/item/${s.itemId}`} className="pod-sub-title">{s.title}</Link>
                  <span className="pod-sub-meta">{tr('web.itemDetail.episodes', { count: s.episodeCount })} {tr('web.podcasts.updated')} {relativeTime(s.lastRefreshAt)}</span>
                  {s.lastError && <span className="pod-sub-error" title={s.lastError}><Icon name="alert" size={13} /> {s.lastError}</span>}
                </div>
                <div className="pod-sub-actions">
                  {/* Only the subscriber (or an admin) may change a feed: the server refuses everyone else. */}
                  {s.canManage && (
                    <label className="pod-auto" title={tr('web.podcasts.downloadNewEpisodesTo2')}>
                      <input type="checkbox" className="switch" checked={s.autoDownload} onChange={() => toggleAuto(s)} aria-label={tr('web.podcasts.autoDownloadTitle', { title: s.title })} />
                      <span>{tr('web.podcasts.autoDownload')}</span>
                    </label>
                  )}
                  <Dropdown
                    trigger={({ onClick }) => <button className="btn-icon btn-icon-sm" onClick={onClick} aria-label={tr('web.discoverCards.moreForTitle', { title: s.title })}>{busy === s.id ? <Spinner size={16} /> : <Icon name="more" size={18} />}</button>}
                    items={[
                      ...(s.canManage ? [{ get label() { return tr('web.podcasts.refreshFeed'); }, icon: 'refresh' as const, onClick: () => void refresh(s) }] : []),
                      { get label() { return tr('web.podcasts.copyFeedUrl'); }, icon: 'copy', onClick: () => { void navigator.clipboard?.writeText(s.feedUrl); toast.success(tr('web.podcasts.feedUrlCopied')); } },
                      ...(s.canManage
                        ? [
                            { divider: true, label: '' },
                            { get label() { return tr('web.podcasts.unsubscribe'); }, icon: 'trash' as const, danger: true, onClick: () => void unsubscribe(s), disabled: !user },
                          ]
                        : []),
                    ]}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {(list.length > 0 || subs.loading || !!subs.error) && addCard}
    </div>
  );
}
