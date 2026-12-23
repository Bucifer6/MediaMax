import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AutoSubtitleJob } from '@mediamax/shared';
import { aiApi } from '../api/ai';
import { useToast } from '../state/toast';
import { Icon } from './Icon';
import { Spinner } from './ui';
import { t as tr } from '../i18n';

/**
 * Admin-only, in the subtitle search dialog: the provider of last resort. Queues speech-to-text (+ translation)
 * for this title (`mediaId`: the file being played); the job runs one at a time at low priority (Admin → AI shows progress).
 */
export function AiSubtitleOffer({ itemId, mediaId, languages }: { itemId: string; mediaId?: string; languages: string }) {
  const toast = useToast();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState<AutoSubtitleJob[]>([]);
  useEffect(() => {
    aiApi.subtitles().then((s) => setEnabled(s.enabled)).catch(() => setEnabled(null));
  }, []);
  if (enabled == null) return null;
  const langs = Array.from(new Set(languages.split(/[,\s]+/).map((l) => l.trim().toLowerCase()).filter((l) => /^[a-z]{2}$/.test(l))));
  const generate = async () => {
    setBusy(true);
    try {
      const jobs = await Promise.all(langs.map((l) => aiApi.queueSubtitle(itemId, l, mediaId)));
      setQueued(jobs);
      toast.success(tr('web.aiSubtitleOffer.queuedForGeneration', { value: jobs.length > 1 ? tr('web.aiSubtitleOffer.subtitles', { jobs: jobs.length }) : tr('web.aiSubtitleOffer.theSubtitle') }));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="subsearch-ai">
      <Icon name="sparkles" size={18} />
      <div>
        <strong>{tr('web.aiSubtitleOffer.nothingSuitable')}</strong>{' '}
        <span className="muted">
          {enabled
            ? <>{tr('web.aiSubtitleOffer.generateItFromThe')}{langs.some((l) => l !== 'en') ? tr('web.aiSubtitleOffer.translatedByTheAi') : ''}. {tr('web.aiSubtitleOffer.labelledRunsInBackground')} (<Link to="/admin/ai">{tr('admin.aiDjSettings.adminAi')}</Link>).</>
            : <>{tr('web.aiSubtitleOffer.automaticSubtitlesCanBe')} <Link to="/admin/ai">{tr('admin.aiDjSettings.adminAi')}</Link>.</>}
        </span>
        {queued.length > 0 && <div className="muted">{queued.map((j) => `${j.language.toUpperCase()}: ${tr(`status.job.${j.status}`)}`).join(' · ')}</div>}
      </div>
      {enabled && (
        <button className="btn btn-sm" onClick={() => void generate()} disabled={busy || !langs.length}>
          {busy ? <Spinner size={14} /> : <Icon name="wand" size={14} />} {tr('web.aiSubtitleOffer.generateWithAi')}
        </button>
      )}
    </div>
  );
}
