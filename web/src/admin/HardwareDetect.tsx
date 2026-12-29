import { useEffect, useRef, useState } from 'react';
import type { CardAsideInfo, HwDetectReport, HwMethodResult, HwTestResult, ServerSettings } from '@mediamax/shared';
import { http } from '../api/client';
import { useToast } from '../state/toast';
import { Badge, Spinner } from '../components/ui';
import { Icon } from '../components/Icon';
import { t as tr } from '../i18n';
import '../styles/hwdetect.css';
import { askAgain, withReport, type AskAgain } from './askAgain';
import { CardsAside } from './CardsAside';
import { deviceFromMethod } from './TranscodeTargets';
import { hwAside, hwBadge, hwLabel, hwReason, hwRecommended, hwText, hwToneMapping, hwWaits } from '../utils/hwText';

type T = ServerSettings['transcoding'];
/** What the server answers: its report, and those of its cards that are set aside. */
interface Detected { report: HwDetectReport | null; cardsAside?: CardAsideInfo[] }

/** True when this result card describes the accelerator and device currently set in the form (Advanced: in the list). */
function isCurrent(m: HwMethodResult, t: T) {
  if (t.mode === 'advanced') {
    return (t.targets ?? []).some((x) => x.hwAccel === m.hwAccel && !x.workerId && (m.deviceKey && x.deviceKey ? m.deviceKey === x.deviceKey : (x.vaapiDevice ?? null) === (m.device ?? null) && (x.gpuIndex ?? null) === (m.gpuIndex ?? null)));
  }
  if (m.hwAccel !== t.hwAccel) return false;
  if (m.qsvApi && m.qsvApi !== (t.qsvApi ?? 'd3d11')) return false;
  if (m.device && (m.hwAccel === 'vaapi' || m.hwAccel === 'qsv')) return m.device === t.vaapiDevice;
  if (m.gpuIndex != null) return m.gpuIndex === (t.gpuIndex ?? 0);
  return true;
}

function Test({ label, r }: { label: string; r: HwTestResult | null }) {
  if (!r) return null;
  const tone = r.works ? 'success' : r.skipped ? 'muted' : 'danger';
  return (
    <li className="hwd-test" title={r.error ? hwText(r.error) : undefined}>
      <Icon name={r.works ? 'check' : r.skipped ? 'minus' : 'x'} size={14} className={`hwd-${tone}`} />
      <span>{label}</span>
      {r.works && r.fps ? <span className="muted">{tr('admin.hardwareDetect.fps', { value: Math.round(r.fps) })}</span> : !r.works && r.error ? <span className="muted hwd-err">{hwText(r.error)}</span> : null}
    </li>
  );
}

function Card({ m, current, onUse, advanced, aside, recommended }: { m: HwMethodResult; current: boolean; onUse: () => void; advanced?: boolean; aside: boolean; recommended: boolean }) {
  const tm = hwToneMapping(m.toneMapping);
  // (That its test went well doesn't say that it works now.)
  const badge = m.works && aside ? null : hwBadge(m);
  return (
    <div className={`hwd-card${m.works ? '' : ' hwd-card-off'}${recommended ? ' hwd-card-rec' : ''}`}>
      <div className="hwd-head">
        <div>
          <div className="hwd-title">{hwLabel(m.label)}</div>
          <div className="muted hwd-dev">{[m.deviceName, m.device, m.gpuIndex != null ? `GPU ${m.gpuIndex}` : null, m.qsvApi === 'dxva2' ? 'DXVA2' : null].filter(Boolean).join(' · ') || '—'}</div>
        </div>
        <div className="hwd-badges">
          {recommended && <Badge tone="primary">{tr('admin.hardwareDetect.recommended')}</Badge>}
          {current && <Badge tone="accent">{advanced ? tr('admin.hardwareDetect.inList') : tr('admin.hardwareDetect.inUse')}</Badge>}
          {badge && <Badge tone={badge.tone}>{badge.text}</Badge>}
        </div>
      </div>
      {m.available ? (
        <ul className="hwd-tests">
          <Test label={tr('admin.hardwareDetect.h264Encode')} r={m.encode.h264} />
          {m.hwAccel !== 'none' && <Test label={tr('admin.hardwareDetect.hevcEncode')} r={m.encode.hevc} />}
          {m.hwAccel !== 'none' && <Test label={tr('admin.hardwareDetect.av1Encode')} r={m.encode.av1} />}
          <Test label={m.hwAccel === 'none' ? tr('admin.hardwareDetect.decodeEncode') : tr('admin.hardwareDetect.hardwareDecodeEncode')} r={m.decode} />
          <Test label={tr('admin.hardwareDetect.10BitHevcDecode')} r={m.tenBit} />
          <Test label={tr('admin.hardwareDetect.gpuBurnIn')} r={m.overlay ?? null} />
          <li className="hwd-test" title={m.toneMapping.tried.map((x) => `${x.path}: ${x.works ? tr('admin.hardwareDetect.works') : x.error && hwText(x.error)}`).join('\n')}>
            <Icon name={tm.tone === 'success' ? 'check' : tm.tone === 'muted' ? 'minus' : 'x'} size={14} className={`hwd-${tm.tone}`} />
            <span>{tr('admin.hardwareDetect.hdrSdrToneMapping')}</span>
            <span className="muted">{tm.text}</span>
          </li>
        </ul>
      ) : null}
      {m.error && !m.works && !hwWaits(m) && <p className="hwd-error">{hwText(m.error)}</p>}
      {m.notes.map((n) => <p key={n} className="muted hwd-note">{hwText(n)}</p>)}
      {m.works && !current && (
        <button type="button" className="btn btn-sm hwd-use" onClick={onUse}><Icon name={advanced ? 'plus' : 'check'} size={14} /> {advanced ? tr('admin.hardwareDetect.addToList') : tr('admin.hardwareDetect.useThis')}</button>
      )}
    </div>
  );
}

/** Server settings → Transcoding: run the hardware detection and apply a working method. */
/** `onReport`: there is another report (the entry list above offers its GPUs at once). */
export function HardwareDetect({ value, onUse, onReport }: { value: T; onUse: (patch: Partial<T>) => void; onReport?: (r: HwDetectReport) => void }) {
  const toast = useToast();
  const [{ report, cardsAside }, setDetected] = useState<Detected>({ report: null });
  const [running, setRunning] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const asks = useRef<AskAgain<Detected> | null>(null);
  const shown = useRef<Detected>({ report: null });

  const show = (answer: Detected) => {
    const before = shown.current;
    const now = (shown.current = withReport(before, answer));
    setDetected(now);
    // (Not with every answer: that draws the whole page again, also a field in which something is just being typed.)
    if (now.report && JSON.stringify(now.report) !== JSON.stringify(before.report)) onReport?.(now.report);
  };
  // A card that has failed is tested again by itself, so what is known of the cards changes while the page is open. (As often as
  // OtherComputers asks for the computers.)
  useEffect(() => {
    asks.current = askAgain(() => http.get<Detected>('/admin/transcoding/detect'), show, 5000);
    return asks.current.stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async () => {
    setRunning(true);
    try {
      asks.current?.newest(await http.post<Detected>('/admin/transcoding/detect'));
    } catch (e) {
      toast.error(e);
    } finally {
      setRunning(false);
    }
  };

  const use = (m: HwMethodResult) => {
    if (value.mode === 'advanced') {
      const id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      onUse({ targets: [...(value.targets ?? []), { id, enabled: true, softwareDecode: true, onFailure: 'next', encoderProfile: 'default', ...deviceFromMethod(m) }] });
      toast.success(tr('admin.hardwareDetect.addedToList', { label: hwLabel(m.label) }));
      return;
    }
    const patch: Partial<T> = { hwAccel: m.hwAccel };
    if (m.device && (m.hwAccel === 'vaapi' || m.hwAccel === 'qsv')) patch.vaapiDevice = m.device;
    if (m.gpuIndex != null) patch.gpuIndex = m.gpuIndex;
    if (m.qsvApi) patch.qsvApi = m.qsvApi;
    onUse(patch);
    toast.success(tr('admin.hardwareDetect.labelSelectedSaveChanges', { label: hwLabel(m.label) }));
  };

  const methods = report?.methods ?? [];
  const visible = showAll ? methods : methods.filter((m) => m.available);
  const hidden = methods.length - visible.length;
  const reason = report && hwReason(report, cardsAside);

  return (
    <section className="hwd">
      <div className="hwd-bar">
        <div>
          <strong>{tr('admin.hardwareDetect.hardwareDetection')}</strong>
          <div className="muted hwd-sub">
            {running ? tr('admin.hardwareDetect.runningTestTranscodesOn')
              : report ? tr('admin.hardwareDetect.lastRunFfmpegS', { toLocaleTimeString: new Date(report.ranAt).toLocaleTimeString(), value: report.ffmpeg.version ?? '?', value2: (report.durationMs / 1000).toFixed(1) })
                : tr('admin.hardwareDetect.findsGpusAndRuns')}
          </div>
        </div>
        <button type="button" className="btn" onClick={() => void run()} disabled={running}>
          {running ? <Spinner size={16} /> : <Icon name={report ? 'refresh' : 'zap'} size={16} />} {report ? tr('admin.hardwareDetect.reRunDetection') : tr('admin.hardwareDetect.detectHardware')}
        </button>
      </div>
      {reason && <p className="hwd-rec"><Icon name="info" size={14} /> {reason}</p>}
      <CardsAside cards={cardsAside} where="server" />
      {report && (
        <>
          <div className="hwd-grid">
            {visible.map((m) => <Card key={m.id} m={m} current={isCurrent(m, value)} onUse={() => use(m)} advanced={value.mode === 'advanced'} aside={hwAside(m, cardsAside)} recommended={hwRecommended(m, cardsAside)} />)}
          </div>
          {(hidden > 0 || showAll) && (
            <button type="button" className="btn btn-sm hwd-more" onClick={() => setShowAll(!showAll)}>
              {showAll ? tr('admin.hardwareDetect.hideUnavailableMethods') : tr('admin.hardwareDetect.showUnavailableMethods', { count: hidden })}
            </button>
          )}
          <details className="hwd-details">
            <summary className="muted">{tr('admin.hardwareDetect.ffmpegCapabilities')}</summary>
            <p className="mono">{tr('admin.hardwareDetect.hwaccels')} {report.ffmpeg.hwaccels.join(', ') || tr('admin.hardwareDetect.none')}</p>
            <p className="mono">{tr('admin.hardwareDetect.encoders')} {report.ffmpeg.encoders.join(', ') || tr('admin.hardwareDetect.none')}</p>
            <p className="mono">{tr('admin.hardwareDetect.filters')} {report.ffmpeg.filters.join(', ') || tr('admin.hardwareDetect.none')}</p>
            <p className="mono">{tr('admin.hardwareDetect.devices')} {report.devices.map((d) => `${d.name}${d.path ? ` (${d.path})` : ''}`).join(', ') || tr('admin.hardwareDetect.noneFound')}</p>
          </details>
        </>
      )}
    </section>
  );
}
