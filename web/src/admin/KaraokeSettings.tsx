/** Server settings → Karaoke & lyrics: AI stems (where they are separated, model download / verify) and .lrc sidecar writing. */
import { useEffect, useState } from 'react';
import type { KaraokeSettings, StemsStatus } from '@mediamax/shared';
import { karaokeApi } from '../api/karaoke';
import { safeExternalUrl } from '../api/client';
import { Field, Switch } from '../components/ui';
import { useToast } from '../state/toast';
import { t as tr } from '../i18n';
import '../styles/karaoke.css';

export const KARAOKE_DEFAULTS: KaraokeSettings = { stemsEnabled: false, stemsModelUrl: null, stemsModelSha256: null, writeLrcSidecars: false, stemsEngine: 'auto', stemsBackend: 'auto', stemsThreads: null };
const mb = (n: number | null | undefined) => (n ? `${Math.round(n / 1048576)} MB` : '?');

export function KaraokeSettingsPanel({ value, onChange, dirty }: { value: KaraokeSettings | undefined; onChange: (v: KaraokeSettings) => void; dirty: boolean }) {
  const k = { ...KARAOKE_DEFAULTS, ...(value ?? {}) };
  const set = (p: Partial<KaraokeSettings>) => onChange({ ...k, ...p });
  const toast = useToast();
  const [st, setSt] = useState<StemsStatus | null>(null);
  const refresh = () => karaokeApi.stemsStatus().then(setSt).catch(() => {});
  useEffect(() => {
    void refresh();
  }, []);
  const busy = !!st?.model?.downloading || st?.native?.download?.state === 'downloading' || st?.ortDownload?.state === 'downloading';
  useEffect(() => {
    if (!busy) return;
    const iv = window.setInterval(refresh, 1000);
    return () => clearInterval(iv);
  }, [busy]);
  const model = st?.model;
  const nat = st?.native;
  const server = st?.engine === 'server';
  return (
    <div className="form-grid">
      <p className="muted">
        {tr('admin.karaokeSettings.lyricsComeFromEdits')} <code>.lrc</code>/<code>.txt</code> {tr('admin.karaokeSettings.filesNextToThe')} <strong>{tr('admin.karaokeSettings.prepareAi')}</strong> {tr('admin.karaokeSettings.inThePlayerThe')}
      </p>
      <Switch checked={k.writeLrcSidecars} onChange={(v) => set({ writeLrcSidecars: v })} label={tr('admin.karaokeSettings.allowWritingLrcFiles')}
        hint={tr('admin.karaokeSettings.whenSavingLyricsThe')} />
      <Switch checked={k.stemsEnabled} onChange={(v) => set({ stemsEnabled: v })} label={tr('admin.karaokeSettings.enableAiStemSeparation')}
        hint={tr('admin.karaokeSettings.downloadsTheSeparationModel')} />
      {k.stemsEnabled && (
        <>
          <div className="form-row">
            <Field label={tr('admin.karaokeSettings.modelUrl')} hint={tr('admin.karaokeSettings.emptyTheDefaultHt')}>
              <input className="input mono" placeholder={tr('admin.karaokeSettings.defaultHtDemucsV4')} value={k.stemsModelUrl ?? ''} onChange={(e) => set({ stemsModelUrl: e.target.value.trim() || null })} />
            </Field>
            {k.stemsModelUrl && (
              <Field label={tr('admin.karaokeSettings.modelSha256')} hint={tr('admin.karaokeSettings.requiredForACustom')}>
                <input className="input mono" value={k.stemsModelSha256 ?? ''} onChange={(e) => set({ stemsModelSha256: e.target.value.trim() || null })} />
              </Field>
            )}
          </div>
          <div className="form-row">
            <Field label={tr('admin.karaokeSettings.separateOn')} hint={tr('admin.karaokeSettings.automaticOnThisServer')}>
              <select className="input" value={k.stemsEngine ?? 'auto'} onChange={(e) => set({ stemsEngine: e.target.value as KaraokeSettings['stemsEngine'] })}>
                <option value="auto">{tr('settings.automatic')}</option>
                <option value="server">{tr('admin.updates.thisServer')}</option>
                <option value="browser">{tr('admin.karaokeSettings.theAdministratorsBrowser')}</option>
              </select>
            </Field>
            {(k.stemsEngine ?? 'auto') !== 'browser' && (
              <>
                <Field label={tr('admin.karaokeSettings.serverProcessor')} hint={tr('admin.karaokeSettings.automaticUsesTheGpu')}>
                  <select className="input" value={k.stemsBackend ?? 'auto'} onChange={(e) => set({ stemsBackend: e.target.value as KaraokeSettings['stemsBackend'] })}>
                    <option value="auto">{tr('admin.karaokeSettings.automaticGpuWhenAvailable')}</option>
                    <option value="cpu">{tr('admin.karaokeSettings.cpuOnly')}</option>
                  </select>
                </Field>
                <Field label={tr('admin.karaokeSettings.serverCpuThreads')} hint={tr('admin.karaokeSettings.emptyAllCoresBut')}>
                  <input className="input" type="number" min={1} max={256} placeholder={tr('settings.automatic')} value={k.stemsThreads ?? ''} onChange={(e) => set({ stemsThreads: e.target.value ? Math.max(1, Math.min(256, Math.round(Number(e.target.value)))) : null })} />
                </Field>
              </>
            )}
          </div>
          {nat && !dirty && (
            <div className="card karaoke-model-card">
              <strong>{tr('admin.karaokeSettings.separation')} {server ? tr('admin.karaokeSettings.onThisServer') : tr('admin.karaokeSettings.inTheAdministratorsBrowser')}</strong>
              <div className="muted">
                {server
                  ? nat.ready
                    ? tr('admin.karaokeSettings.nativeAiRuntimeReady', { version: nat.version, value: nat.lastBackend ? tr('admin.karaokeSettings.lastRunOn', { value: nat.lastBackend === 'cpu' ? tr('admin.karaokeSettings.theCpu') : tr('admin.karaokeSettings.theGpu', { lastBackend: nat.lastBackend }) }) : '', value2: nat.queued ? ` ${tr('admin.karaokeSettings.trackSQueued', { queued: nat.queued })}` : '' })
                    : nat.download?.state === 'downloading'
                      ? tr('admin.karaokeSettings.downloadingTheNativeAi', { value: mb(nat.download.received), value2: nat.download.total ? ` ${tr('common.ofTotal', { total: mb(nat.download.total) })}` : '' })
                      : tr('admin.karaokeSettings.theNativeAiRuntime', { version: nat.version })
                  : nat.supported
                    ? tr('admin.karaokeSettings.setToTheBrowser')
                    : tr('admin.karaokeSettings.thisServerCantRun', { reason: nat.reason })}
              </div>
              {nat.download?.state === 'error' && <div className="karaoke-error">{tr('admin.karaokeSettings.nativeAiRuntimeDownload', { error: nat.download.error })}</div>}
              {server && nat.gpuProblem && <div className="karaoke-error">{tr('admin.karaokeSettings.theGpuGaveUnusable', { gpuProblem: nat.gpuProblem })}</div>}
            </div>
          )}
          {model && !dirty && (
            <div className="card karaoke-model-card">
              <strong>{model.name}</strong>
              <div className="muted">
                {model.ready ? tr('admin.karaokeSettings.downloaded', { value: mb(model.bytes), value2: model.verified ? tr('admin.karaokeSettings.sha256Verified') : tr('admin.karaokeSettings.notPinnedBySha') }) : model.downloading ? tr('admin.karaokeSettings.downloadingOf', { value: mb(model.downloading.received), value2: mb(model.downloading.total) }) : tr('admin.karaokeSettings.notDownloadedYet')}
                {!server && !st?.ort && (st?.ortDownload?.state === 'downloading'
                  ? ` ${tr('admin.karaokeSettings.downloadingTheAiRuntime', { value: mb(st.ortDownload.received), value2: st.ortDownload.total ? ` ${tr('common.ofTotal', { total: mb(st.ortDownload.total) })}` : '' })}`
                  : ` ${tr('admin.karaokeSettings.theAiRuntimeOnnxruntime')}`)}
                {!server && st?.ortDownload?.state === 'error' && <span className="karaoke-error"> {tr('admin.karaokeSettings.aiRuntimeDownloadFailed', { error: st.ortDownload.error })}</span>}
              </div>
              {model.error && <div className="karaoke-error">{model.error}</div>}
              <small className="muted">{model.licence} {safeExternalUrl(model.homepage) && <a href={safeExternalUrl(model.homepage)} target="_blank" rel="noopener noreferrer">{tr('admin.karaokeSettings.projectPage')}</a>}</small>
              <div className="form-row">
                {!model.ready && !model.downloading && (
                  <button className="btn btn-sm" onClick={() => karaokeApi.downloadModel().then(refresh).catch((e) => toast.error(e))}>{tr('admin.karaokeSettings.downloadModelNow')}</button>
                )}
                {model.downloading && <button className="btn btn-sm" onClick={() => karaokeApi.cancelModel().then(refresh)}>{tr('admin.karaokeSettings.cancelDownload')}</button>}
              </div>
            </div>
          )}
          {dirty && <p className="muted">{tr('admin.karaokeSettings.saveToSeeThe')}</p>}
        </>
      )}
    </div>
  );
}
