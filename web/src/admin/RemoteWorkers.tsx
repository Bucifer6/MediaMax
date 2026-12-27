import { useEffect, useState } from 'react';
import type { CreatedTranscodeWorker, TranscodeWorkerInfo } from '@mediamax/shared';
import { http } from '../api/client';
import { api } from '../api/endpoints';
import { copyText } from '../pages/SecuritySettings';
import { useToast } from '../state/toast';
import { useConfirm, Badge, Field, Spinner } from '../components/ui';
import { Icon } from '../components/Icon';
import { t as tr } from '../i18n';
import { hwAside } from '../utils/hwText';
import { CardsAside } from './CardsAside';

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[?::1\]?)$/i;

/** The command that starts a worker on the other computer. */
export function workerCommand(serverUrl: string, key: string, windows = false): string {
  return `${windows ? 'vibe.exe' : 'vibe'} worker --server ${serverUrl} --key ${key}`;
}

/**
 * Server settings → Transcoding → Remote workers: pair other computers whose GPUs transcode for this server, see whether
 * they are connected and what their hardware can do, and re-run their hardware detection.
 */
export function RemoteWorkers({ onWorkers }: { onWorkers?: (w: TranscodeWorkerInfo[]) => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [workers, setWorkers] = useState<TranscodeWorkerInfo[] | null>(null);
  const [name, setName] = useState('');
  const [created, setCreated] = useState<CreatedTranscodeWorker | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => http.get<TranscodeWorkerInfo[]>('/admin/workers').then((w) => { setWorkers(w); onWorkers?.(w); }).catch(() => {});
  useEffect(() => {
    void load();
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pair = async () => {
    setBusy(true);
    try {
      setCreated(await http.post<CreatedTranscodeWorker>('/admin/workers', { name: name.trim() || tr('admin.workers.defaultName') }));
      setName('');
      await load();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const detect = async (w: TranscodeWorkerInfo) => {
    try {
      await http.post(`/admin/workers/${encodeURIComponent(w.id)}/detect`);
      toast.success(tr('admin.workers.detectStarted', { name: w.name }));
      await load();
    } catch (e) {
      toast.error(e);
    }
  };
  const remove = async (w: TranscodeWorkerInfo) => {
    if (!(await confirm({ title: tr('admin.workers.removeTitle', { name: w.name }), message: tr('admin.workers.removeMessage'), confirmLabel: tr('admin.targets.remove'), danger: true }))) return;
    try {
      await http.del(`/admin/workers/${encodeURIComponent(w.id)}`);
      await load();
    } catch (e) {
      toast.error(e);
    }
  };
  // copyText falls back to a hidden textarea where the clipboard API is missing (plain http on the LAN).
  const copy = (text: string) => {
    void copyText(text).then((ok) => (ok ? toast.success(tr('admin.workers.copied')) : toast.show(tr('settings.security.copyFailedSelectThe'), 'error')));
  };
  // The worker runs on another computer: a dashboard opened as localhost (the Windows tray app, the installer) must not
  // put "localhost" in its command. Use this server's LAN address instead.
  const [serverUrl, setServerUrl] = useState(window.location.origin);
  useEffect(() => {
    if (!LOOPBACK.test(window.location.hostname)) return;
    let alive = true;
    api.admin.remoteAccess().then((st) => {
      if (alive && st.lanAddress && !LOOPBACK.test(st.lanAddress)) setServerUrl(`${window.location.protocol}//${st.lanAddress.includes(':') ? `[${st.lanAddress}]` : st.lanAddress}:${st.port}`);
    }, () => {});
    return () => { alive = false; };
  }, []);

  return (
    <section className="rw">
      <h3 className="section-title">{tr('admin.workers.title')}</h3>
      <p className="muted">{tr('admin.workers.intro')}</p>
      {workers === null ? <Spinner size={18} /> : workers.length === 0 ? <p className="muted">{tr('admin.workers.none')}</p> : (
        <div className="rw-list">
          {workers.map((w) => {
            const working = (w.report?.methods ?? []).filter((m) => m.works && !hwAside(m, w.cardsAside));
            return (
              <div key={w.id} className="rw-card">
                <div className="rw-head">
                  <strong>{w.name}</strong>
                  <Badge tone={w.online ? 'success' : 'muted'}>{w.online ? tr('admin.workers.online') : tr('admin.workers.offline')}</Badge>
                  {w.activeJobs > 0 && <Badge tone="accent">{tr('admin.targets.running', { count: w.activeJobs })}</Badge>}
                  {w.detecting && <Badge tone="primary">{tr('admin.workers.detecting')}</Badge>}
                  <span className="rw-spacer" />
                  <button type="button" className="btn btn-sm" disabled={!w.online || w.detecting} onClick={() => void detect(w)}><Icon name="zap" size={14} /> {tr('admin.hardwareDetect.detectHardware')}</button>
                  <button type="button" className="btn btn-sm" onClick={() => void remove(w)} aria-label={tr('admin.targets.remove')}><Icon name="trash" size={14} /></button>
                </div>
                <div className="muted rw-meta">
                  {[w.host, w.platform && `${w.platform}/${w.arch}`, w.version && `Vibe ${w.version}`, w.ffmpegVersion?.replace(/^ffmpeg version (\S+).*/, 'ffmpeg $1')].filter(Boolean).join(' · ') || tr('admin.workers.neverConnected')}
                </div>
                <div className="rw-meta">
                  {w.report ? tr('admin.workers.works', { list: working.map((m) => `${m.label}${m.deviceName && m.hwAccel !== 'none' ? ` (${m.deviceName})` : ''}`).join(', ') || tr('admin.hardwareDetect.none') }) : tr('admin.workers.noReport')}
                </div>
                <CardsAside cards={w.cardsAside} where="computer" />
              </div>
            );
          })}
        </div>
      )}
      {created && (
        <div className="rw-created">
          <p><strong>{tr('admin.workers.pairedTitle', { name: created.worker.name })}</strong> {tr('admin.workers.pairedHint')}</p>
          <pre className="mono rw-cmd">{workerCommand(serverUrl, created.key)}</pre>
          <p className="muted small">{tr('admin.workers.onWindows')}</p>
          <pre className="mono rw-cmd">{workerCommand(serverUrl, created.key, true)}</pre>
          <div className="cluster">
            <button type="button" className="btn btn-sm" onClick={() => copy(workerCommand(serverUrl, created.key))}><Icon name="copy" size={14} /> {tr('admin.workers.copyCommand')}</button>
            <button type="button" className="btn btn-sm" onClick={() => copy(workerCommand(serverUrl, created.key, true))}><Icon name="copy" size={14} /> {tr('admin.workers.copyWindows')}</button>
            <button type="button" className="btn btn-sm" onClick={() => setCreated(null)}>{tr('admin.workers.done')}</button>
          </div>
        </div>
      )}
      <div className="form-row">
        <Field label={tr('admin.workers.pairName')}>
          <input className="input" value={name} placeholder={tr('admin.workers.defaultName')} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </Field>
      </div>
      <button type="button" className="btn" onClick={() => void pair()} disabled={busy}>{busy ? <Spinner size={16} /> : <Icon name="plus" size={16} />} {tr('admin.workers.pair')}</button>
    </section>
  );
}
