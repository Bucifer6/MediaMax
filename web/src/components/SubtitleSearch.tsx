import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Item, RemoteSubtitle, SubtitleDownloadAnswer, SubtitleStream } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { ApiRequestError, errorMessage } from '../api/client';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { DEFAULT_PREFERENCES } from '../theme/defaults';
import { languageName } from '../utils/format';
import { isVideo } from '../utils/items';
import { playedFile } from '../player/fileFollow';
import { Icon, type IconName } from './Icon';
import { Badge, Modal, Spinner } from './ui';
import { AiSubtitleOffer } from './AiSubtitleOffer';
import { OcrSubtitleOffer } from './OcrSubtitleOffer';
import { t as tr } from '../i18n';

/** Downloaded subtitles are stored with a high index (2000+ data folder, 3000+ sidecars Vibe wrote). */
export function isDownloadedSubtitle(s: Pick<SubtitleStream, 'index' | 'title'>): boolean {
  return s.index >= 2000 || !!s.title?.startsWith('OpenSubtitles');
}

/** Online search needs a local video file (not an IPTV stream). */
export function canSearchSubtitles(item: Item | null | undefined): item is Item {
  return !!item && isVideo(item) && !!item.media?.length && !item.media[0].remote;
}

interface Problem {
  icon: IconName;
  title: string;
  message: string;
}

function describeError(e: unknown, isAdmin: boolean): Problem {
  const msg = errorMessage(e);
  if (e instanceof ApiRequestError) {
    if (e.code === 'quota' || e.status === 429) {
      return { icon: 'clock', get title() { return tr('web.subtitleSearch.downloadLimitReached'); }, message: msg || tr('web.subtitleSearch.theSubtitleProvidersDaily') };
    }
    if (/not configured/i.test(msg)) {
      return {
        icon: 'key',
        get title() { return tr('web.subtitleSearch.onlineSubtitlesArentSet'); },
        message: isAdmin ? tr('web.subtitleSearch.addAnOpensubtitlesOr') : tr('web.subtitleSearch.askYourServerAdmin'),
      };
    }
    if (e.status === 502 || e.code === 'provider_error') {
      return { icon: 'globe', get title() { return tr('web.subtitleSearch.theSubtitleProviderIs'); }, message: msg };
    }
    if (e.code === 'unsupported_archive' || e.code === 'no_subtitle_in_archive' || e.code === 'unsupported_subtitle') {
      return { icon: 'alert', get title() { return tr('web.subtitleSearch.thisSubtitleCantBe'); }, message: msg };
    }
    if (e.code === 'network') return { icon: 'server', get title() { return tr('web.subtitleSearch.cantReachTheServer'); }, message: msg };
  }
  return { icon: 'alert', get title() { return tr('web.subtitleSearch.somethingWentWrong'); }, message: msg };
}

const resultKey = (s: RemoteSubtitle) => `${s.provider}:${s.fileId}`;

/** Release-match score badge: how well the subtitle's release matches the file (100 = exact file hash). */
function ScoreBadge({ s }: { s: RemoteSubtitle }) {
  if (s.score == null) return null;
  const tone = s.score >= 70 ? 'success' : s.score >= 30 ? 'accent' : 'muted';
  const why = s.scoreReasons?.length ? s.scoreReasons.join(', ') : tr('web.subtitleSearch.noReleaseDetailsTo');
  return <Badge tone={tone} className="subsearch-score"><span title={tr('web.subtitleSearch.releaseMatchScore100', { score: s.score, why })}>{s.hashMatch ? tr('web.subtitleSearch.exactMatch') : tr('web.subtitleSearch.match', { score: s.score })}</span></Badge>;
}

function formatCount(n: number) {
  return n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

/**
 * Search the server's subtitle providers (OpenSubtitles, Subs.ro, plugins) for an item and download a track.
 * `onUpdated` receives the refreshed Item after a download or delete, and the file it was asked for (`mediaId` can be
 * another one by then).
 */
export function SubtitleSearchModal({
  open, onClose, item, mediaId, onUpdated, container,
}: {
  open: boolean;
  onClose: () => void;
  item: Item;
  /** The file being played: its subtitles are listed, looked for and deleted (without it the main file's). */
  mediaId?: string;
  onUpdated: (item: SubtitleDownloadAnswer, mediaId?: string) => void;
  container?: Element | null;
}) {
  const { user } = useApp();
  const toast = useToast();
  const isAdmin = !!user?.isAdmin;
  const defaultLang = user?.preferences?.subtitleLanguage ?? DEFAULT_PREFERENCES.subtitleLanguage ?? 'en';
  const [languages, setLanguages] = useState(defaultLang);
  const [results, setResults] = useState<RemoteSubtitle[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const ctrl = useRef<AbortController | null>(null);

  const search = useCallback(async (langs: string) => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setLoading(true);
    setProblem(null);
    try {
      const clean = langs.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).join(',');
      const r = await api.subtitles.search(item.id, clean || 'en', mediaId, c.signal);
      if (!c.signal.aborted) setResults(r);
    } catch (e) {
      if (c.signal.aborted || (e as Error).name === 'AbortError') return;
      setResults(null);
      setProblem(describeError(e, isAdmin));
    } finally {
      if (!c.signal.aborted) setLoading(false);
    }
  }, [item.id, mediaId, isAdmin]);

  // Fresh search each time the modal opens.
  useEffect(() => {
    if (!open) return;
    setLanguages(defaultLang);
    setResults(null);
    setDone(new Set());
    setConfirmDelete(null);
    void search(defaultLang);
    return () => ctrl.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item.id, mediaId]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void search(languages);
  };

  const download = async (s: RemoteSubtitle) => {
    setBusy(resultKey(s));
    setProblem(null);
    try {
      const updated = await api.subtitles.download(item.id, {
        fileId: s.fileId, provider: s.provider, language: s.language, hearingImpaired: s.hearingImpaired, forced: s.forced, release: s.release, score: s.score ?? null, mediaId,
      });
      setDone((d) => new Set(d).add(resultKey(s)));
      toast.success(tr('web.subtitleSearch.valueSubtitlesAdded', { value: languageName(s.language) }));
      onUpdated(updated, mediaId);
    } catch (e) {
      setProblem(describeError(e, isAdmin));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (s: SubtitleStream) => {
    setBusy(`del-${s.index}`);
    try {
      const updated = await api.subtitles.remove(item.id, s.index, mediaId);
      toast.success(tr('web.subtitleSearch.subtitleRemoved'));
      onUpdated(updated, mediaId);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
      setConfirmDelete(null);
    }
  };

  const downloaded = (playedFile(item.media, mediaId)?.subtitleStreams ?? []).filter(isDownloadedSubtitle);

  return (
    <Modal open={open} onClose={onClose} title={tr('web.subtitleSearch.findSubtitlesOnline')} size="lg" className="subsearch-modal" container={container}>
      <form className="subsearch-form" onSubmit={submit}>
        <label className="field subsearch-lang">
          <span className="field-label">{tr('admin.subtitleSettings.languages')}</span>
          <input
            className="input"
            value={languages}
            onChange={(e) => setLanguages(e.target.value)}
            placeholder={tr('web.subtitleSearch.enFr')}
            aria-describedby="subsearch-lang-hint"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <button className="btn btn-primary" disabled={loading}>
          {loading ? <Spinner size={16} /> : <Icon name="search" size={16} />} {tr('nav.search')}
        </button>
      </form>
      <small id="subsearch-lang-hint" className="field-hint">{tr('web.subtitleSearch.twoLetterCodesComma')}</small>

      {downloaded.length > 0 && (
        <div className="subsearch-downloaded">
          <div className="subsearch-heading">{tr('web.subtitleSearch.downloadedForThisTitle')}</div>
          <ul>
            {downloaded.map((s) => (
              <li key={s.index}>
                <Icon name="subtitles" size={16} />
                <span className="subsearch-dl-name">{languageName(s.language)} <span className="muted">{s.title}</span></span>
                {isAdmin && (confirmDelete === s.index ? (
                  <span className="row-gap">
                    <button className="btn btn-danger btn-sm" onClick={() => remove(s)} disabled={busy === `del-${s.index}`} autoFocus>
                      {busy === `del-${s.index}` ? <Spinner size={14} /> : tr('item.delete')}
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setConfirmDelete(null)}>{tr('player.cancel')}</button>
                  </span>
                ) : (
                  <button className="btn-icon" onClick={() => setConfirmDelete(s.index)} aria-label={tr('web.subtitleSearch.deleteValueSubtitle', { value: languageName(s.language) })} title={tr('item.delete')}>
                    <Icon name="trash" size={16} />
                  </button>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* The key: another file's tracks are a new list, not the old one with conversions that have finished. */}
      {isAdmin && <OcrSubtitleOffer key={mediaId ?? item.id} itemId={item.id} mediaId={mediaId} onUpdated={onUpdated} />}

      {problem && (
        <div className="subsearch-problem" role="alert">
          <span className="subsearch-problem-icon"><Icon name={problem.icon} size={22} /></span>
          <div>
            <strong>{problem.title}</strong>
            <p>{problem.message}</p>
          </div>
        </div>
      )}

      {loading && !results ? (
        <div className="subsearch-loading"><Spinner size={32} /></div>
      ) : results && results.length === 0 && !problem ? (
        <div className="subsearch-empty">
          <Icon name="subtitles" size={30} />
          <p>{tr('web.subtitleSearch.noSubtitlesFoundFor', { languages })}</p>
        </div>
      ) : results && results.length > 0 ? (
        <ul className={`subsearch-results ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
          {results.map((s) => {
            const key = resultKey(s);
            const isDone = done.has(key);
            return (
              <li key={key} className="subsearch-row">
                <span className="subsearch-lang-tag" title={languageName(s.language)}>{s.language.toUpperCase()}</span>
                <div className="subsearch-info">
                  <div className="subsearch-release" title={s.release ?? undefined}>{s.release || <span className="muted">{tr('web.subtitleSearch.untitledRelease')}</span>}</div>
                  <div className="subsearch-meta">
                    <ScoreBadge s={s} />
                    <span className="muted">{s.providerName ?? s.provider}</span>
                    <span className="muted">{languageName(s.language)}</span>
                    {s.downloads > 0 && <span className="muted"><Icon name="download" size={12} /> {formatCount(s.downloads)}</span>}
                    {s.rating != null && s.rating > 0 && <span className="muted"><Icon name="star" size={12} /> {s.rating.toFixed(1)}</span>}
                    {s.hearingImpaired && <Badge tone="accent">{tr('web.subtitleSearch.sdh')}</Badge>}
                    {s.forced && <Badge tone="warning">{tr('item.forced')}</Badge>}
                    {s.aiTranslated && <Badge tone="muted">{tr('web.subtitleSearch.aiTranslated')}</Badge>}
                    {s.unavailableReason && <span className="muted" title={s.unavailableReason}><Icon name="alert" size={12} /> {s.unavailableReason}</span>}
                  </div>
                </div>
                <button
                  className={`btn btn-sm ${isDone ? 'btn-ghost' : ''}`}
                  onClick={() => download(s)}
                  disabled={!!busy || isDone || !!s.unavailableReason}
                  aria-label={tr('web.subtitleSearch.downloadSubtitle', { value: languageName(s.language), value2: s.release ? ` ${s.release}` : '' })}
                >
                  {busy === key ? <Spinner size={14} /> : <Icon name={isDone ? 'check' : 'download'} size={14} />}
                  {isDone ? tr('admin.guideAdmin.added') : tr('item.download')}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {isAdmin && (results != null || problem) && <AiSubtitleOffer itemId={item.id} mediaId={mediaId} languages={languages} />}
    </Modal>
  );
}
