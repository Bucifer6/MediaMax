/** Server settings → AI DJ → Beat detection: the optional Beat This! model (turn on, download, progress, remove). */
import { useEffect, useState } from 'react';
import type { BeatModelStatus, DjAnalysisSettings } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { safeExternalUrl } from '../api/client';
import { Field, Switch } from '../components/ui';
import { useToast } from '../state/toast';
import { t as tr } from '../i18n';
import '../styles/karaoke.css';

export const DJ_ANALYSIS_DEFAULTS: DjAnalysisSettings = { beatModel: false, beatModelThreads: null };
const mb = (n: number | null | undefined) => (n ? `${Math.round(n / 1e6)} MB` : '?');

export function BeatModelSettingsPanel({ value, onChange, dirty }: { value: DjAnalysisSettings | undefined; onChange: (v: DjAnalysisSettings) => void; dirty: boolean }) {
  const v = { ...DJ_ANALYSIS_DEFAULTS, ...(value ?? {}) };
  const toast = useToast();
  const [st, setSt] = useState<BeatModelStatus | null>(null);
  const refresh = () => api.dj.beatModel().then(setSt).catch(() => {});
  useEffect(() => {
    void refresh();
  }, [dirty]);
  const busy = !!st?.model.downloading || !!st?.runtime.downloading;
  useEffect(() => {
    if (!busy) return;
    const iv = window.setInterval(refresh, 1000);
    return () => clearInterval(iv);
  }, [busy]);
  const run = (p: Promise<BeatModelStatus>) => p.then(setSt).catch((e) => toast.error(e));
  const m = st?.model;
  return (
    <div className="form-grid">
      <h3 className="section-title">{tr('admin.beatModel.title')}</h3>
      <p className="field-hint">{tr('admin.beatModel.intro')}</p>
      <Switch checked={v.beatModel} onChange={(x) => onChange({ ...v, beatModel: x })} label={tr('admin.beatModel.enable')} hint={tr('admin.beatModel.enableHint')} />
      {v.beatModel && (
        <Field label={tr('admin.beatModel.threads')} hint={tr('admin.beatModel.threadsHint')}>
          <input className="input" type="number" min={1} max={64} placeholder={tr('settings.automatic')} value={v.beatModelThreads ?? ''}
            onChange={(e) => onChange({ ...v, beatModelThreads: e.target.value ? Math.max(1, Math.min(64, Math.round(Number(e.target.value)))) : null })} />
        </Field>
      )}
      {st && m && st.enabled && !dirty && (
        <div className="card karaoke-model-card">
          <strong>{m.name}</strong>
          {st.unsupported ? (
            <div className="karaoke-error">{st.unsupported}</div>
          ) : (
            <>
              <div className="muted">
                {m.ready
                  ? tr('admin.beatModel.ready', { size: mb(m.bytes) })
                  : m.downloading
                    ? tr('admin.beatModel.downloading', { received: mb(m.downloading.received), total: mb(m.downloading.total) })
                    : tr('admin.beatModel.notDownloaded', { size: mb(m.bytes) })}{' '}
                {st.runtime.ready
                  ? tr('admin.beatModel.runtimeReady', { version: st.runtime.version })
                  : st.runtime.downloading
                    ? tr('admin.beatModel.runtimeDownloading', { received: mb(st.runtime.downloading.received), total: mb(st.runtime.downloading.total) })
                    : tr('admin.beatModel.runtimeMissing')}
              </div>
              {m.ready && st.runtime.ready && <div className="muted">{tr('admin.beatModel.refined', { refined: st.tracks.refined, analyzed: st.tracks.analyzed })}</div>}
              {m.error && <div className="karaoke-error">{m.error}</div>}
              {st.runtime.error && <div className="karaoke-error">{st.runtime.error}</div>}
              {st.lastError && <div className="karaoke-error">{tr('admin.beatModel.lastError', { error: st.lastError })}</div>}
              <small className="muted">{m.licence} {safeExternalUrl(m.homepage) && <a href={safeExternalUrl(m.homepage)} target="_blank" rel="noopener noreferrer">{tr('admin.karaokeSettings.projectPage')}</a>}</small>
              <div className="row-gap">
                {(!m.ready || !st.runtime.ready) && !busy && <button className="btn btn-sm" onClick={() => void run(api.dj.downloadBeatModel())}>{tr('admin.beatModel.download')}</button>}
                {m.downloading && <button className="btn btn-sm" onClick={() => void run(api.dj.cancelBeatModel())}>{tr('admin.karaokeSettings.cancelDownload')}</button>}
                {m.ready && <button className="btn btn-sm btn-ghost" onClick={() => void run(api.dj.deleteBeatModel())}>{tr('admin.beatModel.remove')}</button>}
              </div>
            </>
          )}
        </div>
      )}
      {v.beatModel && dirty && <p className="muted">{tr('admin.beatModel.saveFirst')}</p>}
    </div>
  );
}
