import { useEffect, useMemo, useState } from 'react';
import type {
  EncoderProfile, HwDetectReport, HwMethodResult, Library, ServerSettings, TranscodeBalancing, TranscodeOperation, TranscodeTarget, TranscodeTargetConditions,
  TranscodeVideoCodec, TranscodeWorkerInfo, User,
} from '@mediamax/shared';
import { http } from '../api/client';
import { api } from '../api/endpoints';
import { useAsync } from '../hooks';
import { Badge, Chip, Field, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { t as tr } from '../i18n';
import { RemoteWorkers } from './RemoteWorkers';

type Transcoding = ServerSettings['transcoding'];

/** A device the admin can pick for an entry: a working method from Detect hardware (or a remote worker's). */
export interface DeviceOption {
  key: string;
  label: string;
  patch: Pick<TranscodeTarget, 'hwAccel' | 'deviceKey' | 'vaapiDevice' | 'gpuIndex' | 'qsvApi' | 'workerId'>;
}

/** Entry fields that point at a device, from a detect result. */
export function deviceFromMethod(m: HwMethodResult, workerId: string | null = null): DeviceOption['patch'] {
  return {
    hwAccel: m.hwAccel, deviceKey: m.deviceKey ?? null, vaapiDevice: m.device ?? null, gpuIndex: m.gpuIndex ?? null,
    ...(m.qsvApi ? { qsvApi: m.qsvApi } : {}), workerId,
  };
}

const optionKey = (p: Pick<TranscodeTarget, 'hwAccel' | 'deviceKey' | 'vaapiDevice' | 'gpuIndex' | 'workerId'>) =>
  [p.workerId ?? 'local', p.hwAccel, p.deviceKey ?? p.vaapiDevice ?? p.gpuIndex ?? ''].join('|');

export function methodOptions(report: HwDetectReport | null, workerId: string | null = null, prefix = ''): DeviceOption[] {
  return (report?.methods ?? []).filter((m) => m.works).map((m) => {
    const patch = deviceFromMethod(m, workerId);
    const where = [m.deviceName, m.device, m.gpuIndex != null && m.hwAccel !== 'none' ? `GPU ${m.gpuIndex}` : null].filter(Boolean).join(' · ');
    return { key: optionKey(patch), label: `${prefix}${m.label}${where ? ` — ${where}` : ''}`, patch };
  });
}

const newEntryId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const PROFILES: { value: EncoderProfile; label: () => string }[] = [
  { value: 'default', label: () => tr('admin.targets.profileDefault') },
  { value: 'speed', label: () => tr('admin.targets.profileSpeed') },
  { value: 'quality', label: () => tr('admin.targets.profileQuality') },
  { value: 'lowLatency', label: () => tr('admin.targets.profileLowLatency') },
];
const OPERATIONS: { value: TranscodeOperation; label: () => string }[] = [
  { value: 'playback', label: () => tr('admin.targets.opPlayback') },
  { value: 'live', label: () => tr('admin.targets.opLive') },
];
const CODECS: { value: TranscodeVideoCodec; label: string }[] = [{ value: 'h264', label: 'H.264' }, { value: 'hevc', label: 'HEVC' }, { value: 'av1', label: 'AV1' }];

function toggle<T>(list: T[] | undefined, v: T): T[] {
  const l = list ?? [];
  return l.includes(v) ? l.filter((x) => x !== v) : [...l, v];
}

function Conditions({ value: c, onChange, users, libraries }: { value: TranscodeTargetConditions; onChange: (c: TranscodeTargetConditions) => void; users: User[]; libraries: Library[] }) {
  const set = (p: Partial<TranscodeTargetConditions>) => onChange({ ...c, ...p });
  const num = (v: string) => (v ? Math.max(1, Math.floor(Number(v))) : null);
  return (
    <div className="tt-conditions">
      <p className="muted">{tr('admin.targets.conditionsHint')}</p>
      <Field label={tr('admin.targets.operations')}>
        <div className="cluster">{OPERATIONS.map((o) => <Chip key={o.value} size="sm" active={c.operations?.includes(o.value)} onClick={() => set({ operations: toggle(c.operations, o.value) })}>{o.label()}</Chip>)}</div>
      </Field>
      <Field label={tr('admin.targets.codecs')}>
        <div className="cluster">{CODECS.map((o) => <Chip key={o.value} size="sm" active={c.codecs?.includes(o.value)} onClick={() => set({ codecs: toggle(c.codecs, o.value) })}>{o.label}</Chip>)}</div>
      </Field>
      <div className="form-row form-row-3">
        <Field label={tr('admin.targets.range')}>
          <select className="select" value={c.range ?? 'any'} onChange={(e) => set({ range: e.target.value as TranscodeTargetConditions['range'] })}>
            <option value="any">{tr('admin.targets.any')}</option>
            <option value="hdr">{tr('admin.targets.rangeHdr')}</option>
            <option value="sdr">{tr('admin.targets.rangeSdr')}</option>
          </select>
        </Field>
        <Field label={tr('admin.targets.minHeight')}><input className="input" type="number" min={1} placeholder="—" value={c.minSourceHeight ?? ''} onChange={(e) => set({ minSourceHeight: num(e.target.value) })} /></Field>
        <Field label={tr('admin.targets.maxHeight')}><input className="input" type="number" min={1} placeholder="—" value={c.maxSourceHeight ?? ''} onChange={(e) => set({ maxSourceHeight: num(e.target.value) })} /></Field>
      </div>
      <Field label={tr('admin.targets.burnIn')}>
        <select className="select" value={c.burnIn ?? 'any'} onChange={(e) => set({ burnIn: e.target.value as TranscodeTargetConditions['burnIn'] })}>
          <option value="any">{tr('admin.targets.any')}</option>
          <option value="with">{tr('admin.targets.burnInWith')}</option>
          <option value="without">{tr('admin.targets.burnInWithout')}</option>
        </select>
      </Field>
      {users.length > 0 && (
        <Field label={tr('admin.targets.users')}>
          <div className="cluster">{users.filter((u) => !u.parentUserId).map((u) => <Chip key={u.id} size="sm" active={c.userIds?.includes(u.id)} onClick={() => set({ userIds: toggle(c.userIds, u.id) })}>{u.displayName}</Chip>)}</div>
        </Field>
      )}
      {libraries.length > 0 && (
        <Field label={tr('admin.targets.libraries')}>
          <div className="cluster">{libraries.map((l) => <Chip key={l.id} size="sm" active={c.libraryIds?.includes(l.id)} onClick={() => set({ libraryIds: toggle(c.libraryIds, l.id) })}>{l.name}</Chip>)}</div>
        </Field>
      )}
    </div>
  );
}

function Entry({ t, index, count, options, running, onChange, onMove, onRemove, users, libraries }: {
  t: TranscodeTarget; index: number; count: number; options: DeviceOption[]; running: number;
  onChange: (p: Partial<TranscodeTarget>) => void; onMove: (d: -1 | 1) => void; onRemove: () => void; users: User[]; libraries: Library[];
}) {
  const key = optionKey(t);
  const known = options.some((o) => o.key === key);
  const conditionCount = Object.values(t.conditions ?? {}).filter((v) => (Array.isArray(v) ? v.length : v != null && v !== 'any')).length;
  return (
    <div className={`tt-entry${t.enabled ? '' : ' tt-entry-off'}`}>
      <div className="tt-head">
        <span className="tt-pos">{index + 1}</span>
        <input className="input tt-name" value={t.name ?? ''} placeholder={options.find((o) => o.key === key)?.label ?? t.hwAccel} onChange={(e) => onChange({ name: e.target.value || null })} aria-label={tr('admin.targets.name')} />
        {running > 0 && <Badge tone="accent">{tr('admin.targets.running', { count: running })}</Badge>}
        <Switch checked={t.enabled} onChange={(v) => onChange({ enabled: v })} label={tr('admin.targets.enabled')} />
        <button type="button" className="btn btn-sm" disabled={index === 0} onClick={() => onMove(-1)} aria-label={tr('admin.targets.moveUp')}><span aria-hidden>↑</span></button>
        <button type="button" className="btn btn-sm" disabled={index === count - 1} onClick={() => onMove(1)} aria-label={tr('admin.targets.moveDown')}><span aria-hidden>↓</span></button>
        <button type="button" className="btn btn-sm" onClick={onRemove} aria-label={tr('admin.targets.remove')}><Icon name="trash" size={14} /></button>
      </div>
      <div className="form-row">
        <Field label={tr('admin.targets.device')}>
          <select className="select" value={known ? key : ''} onChange={(e) => { const o = options.find((x) => x.key === e.target.value); if (o) onChange(o.patch); }}>
            {!known && <option value="">{`${t.hwAccel}${t.deviceKey ? ` · ${t.deviceKey}` : ''} (${tr('admin.targets.notDetected')})`}</option>}
            {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
        </Field>
        <Field label={tr('admin.targets.maxJobs')} hint={tr('admin.targets.maxJobsHint')}>
          <input className="input" type="number" min={1} max={64} placeholder={tr('admin.serverSettings.noLimit')} value={t.maxJobs ?? ''} onChange={(e) => onChange({ maxJobs: e.target.value ? Math.max(1, Number(e.target.value)) : null })} />
        </Field>
      </div>
      <div className="form-row">
        <Field label={tr('admin.targets.profile')} hint={tr('admin.targets.profileHint')}>
          <select className="select" value={t.encoderProfile ?? 'default'} onChange={(e) => onChange({ encoderProfile: e.target.value as EncoderProfile })}>
            {PROFILES.map((p) => <option key={p.value} value={p.value}>{p.label()}</option>)}
          </select>
        </Field>
        <Field label={tr('admin.targets.onFailure')}>
          <select className="select" value={t.onFailure ?? 'next'} onChange={(e) => onChange({ onFailure: e.target.value as 'next' | 'stop' })}>
            <option value="next">{tr('admin.targets.onFailureNext')}</option>
            <option value="stop">{tr('admin.targets.onFailureStop')}</option>
          </select>
        </Field>
      </div>
      {t.hwAccel !== 'none' && (
        <Switch checked={t.softwareDecode !== false} onChange={(v) => onChange({ softwareDecode: v })} label={tr('admin.targets.softwareDecode')} hint={tr('admin.targets.softwareDecodeHint')} />
      )}
      <details className="tt-details">
        <summary>{tr('admin.targets.conditions')}{conditionCount > 0 ? ` (${conditionCount})` : ''}</summary>
        <Conditions value={t.conditions ?? {}} onChange={(conditions) => onChange({ conditions })} users={users} libraries={libraries} />
      </details>
    </div>
  );
}

/**
 * Server settings → Transcoding in Advanced mode: the ordered list of transcoding entries (GPUs, the same GPU with other
 * settings, remote workers, the CPU), how new transcodes are spread over them, and the CPU fallback.
 */
export function TranscodeTargets({ value: t, onChange, extraOptions = [] }: { value: Transcoding; onChange: (p: Partial<Transcoding>) => void; extraOptions?: DeviceOption[] }) {
  const [report, setReport] = useState<HwDetectReport | null>(null);
  const [load, setLoad] = useState<Record<string, number>>({});
  const [workers, setWorkers] = useState<TranscodeWorkerInfo[]>([]);
  const users = useAsync(() => api.users.list(), []);
  const libs = useAsync(() => api.libraries.list(), []);

  useEffect(() => {
    http.get<{ report: HwDetectReport | null }>('/admin/transcoding/detect').then((r) => setReport(r.report)).catch(() => {});
    let alive = true;
    const poll = () => http.get<{ counts: Record<string, number> }>('/admin/transcoding/load').then((r) => alive && setLoad(r.counts)).catch(() => {});
    void poll();
    const id = setInterval(poll, 5000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  const options = useMemo(() => [
    ...methodOptions(report),
    ...workers.flatMap((w) => methodOptions(w.report, w.id, `${w.name}${w.online ? '' : ` (${tr('admin.workers.offline')})`}: `)),
    ...extraOptions,
  ], [report, workers, extraOptions]);
  const targets = t.targets ?? [];
  const setTargets = (targets: TranscodeTarget[]) => onChange({ targets });
  const add = () => {
    const first = options.find((o) => o.patch.hwAccel !== 'none') ?? options[0];
    setTargets([...targets, { id: newEntryId(), enabled: true, softwareDecode: true, onFailure: 'next', encoderProfile: 'default', ...(first?.patch ?? { hwAccel: 'none' }) }]);
  };
  const move = (i: number, d: -1 | 1) => {
    const next = [...targets];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setTargets(next);
  };

  return (
    <section className="tt">
      <p className="muted">{tr('admin.targets.intro')}</p>
      <div className="form-row">
        <Field label={tr('admin.targets.balancing')} hint={tr(`admin.targets.balancing.${t.balancing ?? 'priority'}.hint`)}>
          <select className="select" value={t.balancing ?? 'priority'} onChange={(e) => onChange({ balancing: e.target.value as TranscodeBalancing })}>
            <option value="priority">{tr('admin.targets.balancing.priority')}</option>
            <option value="least-busy">{tr('admin.targets.balancing.least-busy')}</option>
            <option value="proportional">{tr('admin.targets.balancing.proportional')}</option>
          </select>
        </Field>
      </div>
      <Switch checked={t.softwareFallback !== false} onChange={(v) => onChange({ softwareFallback: v })} label={tr('admin.targets.softwareFallback')} hint={tr('admin.targets.softwareFallbackHint')} />
      {targets.length === 0 && <p className="muted tt-empty">{tr('admin.targets.empty')}</p>}
      {targets.map((x, i) => (
        <Entry key={x.id} t={x} index={i} count={targets.length} options={options} running={load[x.id] ?? 0} users={users.data ?? []} libraries={libs.data ?? []}
          onChange={(p) => setTargets(targets.map((y) => (y.id === x.id ? { ...y, ...p } : y)))}
          onMove={(d) => move(i, d)} onRemove={() => setTargets(targets.filter((y) => y.id !== x.id))} />
      ))}
      <button type="button" className="btn" onClick={add} disabled={!options.length}><Icon name="plus" size={16} /> {tr('admin.targets.add')}</button>
      {!options.length && <p className="muted">{tr('admin.targets.detectFirst')}</p>}
      {(load.software ?? 0) > 0 && <p className="muted">{tr('admin.targets.softwareRunning', { count: load.software })}</p>}
      <RemoteWorkers onWorkers={setWorkers} />
    </section>
  );
}
