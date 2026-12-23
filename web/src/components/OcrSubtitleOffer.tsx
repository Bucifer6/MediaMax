import { useCallback, useEffect, useRef, useState } from 'react';
import type { Item, SubtitleOcrItemStatus } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { languageName } from '../utils/format';
import { Icon } from './Icon';
import { Badge, Spinner } from './ui';
import { t as tr } from '../i18n';

/**
 * Admin-only, in the subtitle search dialog: the title's bitmap subtitle tracks (PGS, VobSub, DVB) with a "Convert to
 * text" button each. Tesseract reads them in the background, one track at a time; the text copy then shows up in
 * every player (Server settings → Subtitles has the queue).
 */
export function OcrSubtitleOffer({ itemId, mediaId, onUpdated }: { itemId: string; mediaId?: string; onUpdated: (item: Item, mediaId?: string) => void }) {
  const toast = useToast();
  const [st, setSt] = useState<SubtitleOcrItemStatus | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const load = useCallback(() => api.subtitles.ocr(itemId, mediaId).then(setSt).catch(() => setSt(null)), [itemId, mediaId]);
  useEffect(() => {
    void load();
  }, [load]);
  // While a track is queued or being read, follow it; when one finishes, refresh the title's subtitle list.
  const working = !!st?.tracks.some((t) => t.job && (t.job.status === 'queued' || t.job.status === 'running'));
  const doneKey = st?.tracks.map((t) => `${t.index}:${t.textIndex ?? ''}`).join(',') ?? '';
  const lastDone = useRef(doneKey);
  useEffect(() => {
    if (lastDone.current && doneKey !== lastDone.current) api.items.get(itemId).then((it) => onUpdated(it, mediaId)).catch(() => {});
    lastDone.current = doneKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doneKey]);
  useEffect(() => {
    if (!working) return;
    const t = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(t);
  }, [working, load]);
  if (!st || !st.tracks.length) return null;
  const convert = async (index: number) => {
    setBusy(index);
    try {
      await api.subtitles.ocrQueue(itemId, index, mediaId);
      toast.success(tr('web.subtitleOcr.queued'));
      await load();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="subsearch-downloaded subsearch-ocr">
      <div className="subsearch-heading">{tr('web.subtitleOcr.title')}</div>
      <p className="muted small">{st.ready ? tr('web.subtitleOcr.intro') : st.problems.join(' ')}</p>
      <ul>
        {st.tracks.map((t) => {
          const job = t.job;
          const active = job && (job.status === 'queued' || job.status === 'running');
          const name = [t.title || languageName(t.language), t.format.toUpperCase(), t.forced ? tr('item.forced') : null].filter(Boolean).join(' · ');
          return (
            <li key={t.index}>
              <Icon name="subtitles" size={16} />
              <span className="subsearch-dl-name">
                {name}{' '}
                {job?.status === 'running' && <span className="muted">{tr('web.subtitleOcr.reading', { progress: job.progress })}</span>}
                {job?.status === 'queued' && <Badge tone="muted">{tr('status.job.queued')}</Badge>}
                {!active && t.textIndex != null && <Badge tone="success">{tr('web.subtitleOcr.textReady')}</Badge>}
                {!active && job && (job.status === 'error' || job.status === 'skipped') && <span className={job.status === 'error' ? 'form-error' : 'muted'}> {job.error}</span>}
              </span>
              <button className="btn btn-sm" onClick={() => void convert(t.index)} disabled={!st.ready || !!active || busy != null} aria-label={tr('web.subtitleOcr.convertValue', { value: name })}>
                {busy === t.index || job?.status === 'running' ? <Spinner size={14} /> : <Icon name="wand" size={14} />}
                {t.textIndex != null ? tr('web.subtitleOcr.convertAgain') : tr('web.subtitleOcr.convert')}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
