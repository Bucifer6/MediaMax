/**
 * Pieces of Admin → Transcoding (mirrors web/src/admin/{HardwareDetect,TranscodeTargets,ToneMapSettings,OtherComputers}):
 * hardware detection with "use this", the Advanced-mode entry list, tone mapping and the other computers that convert films.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Share, TextInput, View, type HostInstance, type StyleProp, type ViewStyle } from 'react-native';
import type {
  CardAsideInfo,
  ComputersAsking,
  CreatedTranscodeWorker,
  EncoderProfile,
  HwDetectReport,
  HwMethodResult,
  HwTestResult,
  Library,
  ServerSettings,
  ToneMapAlgorithm,
  ToneMapFormat,
  TranscodeBalancing,
  TranscodeTarget,
  TranscodeTargetConditions,
  TranscodeVideoCodec,
  TranscodeWorkerInfo,
  UseIt,
  User,
} from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { ApiError, isNetworkError } from '@/api/client';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Input } from '@/components/Input';
import { SettingSection } from '@/components/SettingRow';
import { Sheet } from '@/components/Sheet';
import { ErrorState } from '@/components/States';
import { T } from '@/components/Text';
import { ComputerRequests, type AsksForNew } from './ComputerRequests';
import { moveItem } from './form';
import { oneAtATime } from './oneAtATime';
import { aboutComputer, addingComputer, asideSince, balancingsFor, cardAsideText, computerErrorText, conditionCount, deviceFromMethod, hwAside, hwBadge, hwLabel, hwReason, hwRecommended, hwText, hwToneMapping, hwWaits, isCurrentMethod, methodOptions, newTarget, optionKey, workerCommand, type DeviceOption } from './playback';
import { Actions, Badge, Badges, Card, confirmAction, errorText, Heading, MultiSelectField, Note, notify, NumberField, readFrom, SelectField, showError, SwitchField, TextField, type Choice } from './ui';
import { useTheme } from '@/theme';
import { t as tr, type MessageKey } from '@/i18n';

type Transcoding = ServerSettings['transcoding'];

/** A line about a computer or a card. `tone`: whether that is good, or something is wrong there: then a sign stands before it. */
function Line({ text, tone, style }: { text: string; tone?: 'ok' | 'warn'; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return (
    <View style={[{ flexDirection: 'row', gap: 6, alignItems: 'flex-start' }, style]}>
      {tone ? <Icon name={tone === 'ok' ? 'checkmark' : 'alert-circle-outline'} size={15} color={tone === 'ok' ? t.colors.success : t.colors.warning} /> : null}
      <T variant="small" style={{ flex: 1 }}>
        {text}
      </T>
    </View>
  );
}

/** The graphics cards of a computer, or of this server, that are set aside: a line for each. */
function CardsAside({ cards = [], where, style }: { cards?: CardAsideInfo[]; where: 'computer' | 'server'; style?: StyleProp<ViewStyle> }) {
  return (
    <>
      {cards.map((c, i) => (
        <Line key={i} text={cardAsideText(c, asideSince(c.since), where)} tone="warn" style={style} />
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Hardware detection                                                  */
/* ------------------------------------------------------------------ */

function TestLine({ label, r }: { label: string; r: HwTestResult | null | undefined }) {
  const t = useTheme();
  if (!r) return null;
  const color = r.works ? t.colors.success : r.skipped ? t.colors.textMuted : t.colors.danger;
  return (
    <View style={{ flexDirection: 'row', gap: 6, alignItems: 'flex-start' }}>
      <Icon name={r.works ? 'checkmark' : r.skipped ? 'remove' : 'close'} size={15} color={color} />
      <T variant="small" style={{ flex: 1 }}>
        {label}
        {r.works && r.fps ? <T variant="small" tone="muted">{`  ${tr('admin.hardwareDetect.fps', { value: Math.round(r.fps) })}`}</T> : null}
        {!r.works && r.error ? <T variant="small" tone="muted">{`  ${hwText(r.error)}`}</T> : null}
      </T>
    </View>
  );
}

function MethodCard({ m, current, advanced, aside, recommended, onUse }: { m: HwMethodResult; current: boolean; advanced: boolean; aside: boolean; recommended: boolean; onUse: () => void }) {
  const t = useTheme();
  const tm = hwToneMapping(m.toneMapping);
  // (That its test went well doesn't say that it works now.)
  const badge = m.works && aside ? null : hwBadge(m);
  const where = [m.deviceName, m.device, m.gpuIndex != null ? `GPU ${m.gpuIndex}` : null, m.qsvApi === 'dxva2' ? 'DXVA2' : null].filter(Boolean).join(' · ');
  return (
    <Card style={{ opacity: m.works ? 1 : 0.75, borderWidth: recommended ? 1.5 : 0, borderColor: t.colors.primary }}>
      <View style={{ gap: 2 }}>
        <T weight="700">{hwLabel(m.label)}</T>
        <T variant="small" tone="muted">
          {where || '—'}
        </T>
      </View>
      <Badges>
        {recommended ? <Badge label={tr('admin.hardwareDetect.recommended')} tone="primary" /> : null}
        {current ? <Badge label={advanced ? tr('admin.hardwareDetect.inList') : tr('admin.hardwareDetect.inUse')} tone="primary" /> : null}
        {badge ? <Badge label={badge.text} tone={badge.tone} /> : null}
      </Badges>
      {m.available ? (
        <View style={{ gap: 3 }}>
          <TestLine label={tr('admin.hardwareDetect.h264Encode')} r={m.encode.h264} />
          {m.hwAccel !== 'none' ? <TestLine label={tr('admin.hardwareDetect.hevcEncode')} r={m.encode.hevc} /> : null}
          {m.hwAccel !== 'none' ? <TestLine label={tr('admin.hardwareDetect.av1Encode')} r={m.encode.av1} /> : null}
          <TestLine label={m.hwAccel === 'none' ? tr('admin.hardwareDetect.decodeEncode') : tr('admin.hardwareDetect.hardwareDecodeEncode')} r={m.decode} />
          <TestLine label={tr('admin.hardwareDetect.10BitHevcDecode')} r={m.tenBit} />
          <TestLine label={tr('admin.hardwareDetect.gpuBurnIn')} r={m.overlay ?? null} />
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <Icon name={tm.tone === 'success' ? 'checkmark' : tm.tone === 'muted' ? 'remove' : 'close'} size={15} color={tm.tone === 'success' ? t.colors.success : tm.tone === 'muted' ? t.colors.textMuted : t.colors.danger} />
            <T variant="small" style={{ flex: 1 }}>
              {tr('admin.hardwareDetect.hdrSdrToneMapping')}
              <T variant="small" tone="muted">{`  ${tm.text}`}</T>
            </T>
          </View>
        </View>
      ) : null}
      {m.error && !m.works && !hwWaits(m) ? (
        <T variant="small" tone="danger">
          {hwText(m.error)}
        </T>
      ) : null}
      {m.notes.map((n) => (
        <T key={n} variant="caption" tone="muted" style={{ fontWeight: '400' }}>
          {hwText(n)}
        </T>
      ))}
      {m.works && !current ? (
        <Actions>
          <Button icon={advanced ? 'add' : 'checkmark'} label={advanced ? tr('admin.hardwareDetect.addToList') : tr('admin.hardwareDetect.useThis')} size="sm" variant="secondary" onPress={onUse} />
        </Actions>
      ) : null}
    </Card>
  );
}

/** What Detect hardware answers: the server's report, and those of its cards that are set aside. */
export interface Detected {
  report: HwDetectReport | null;
  cardsAside?: CardAsideInfo[];
}

/** Detect hardware: runs test transcodes on the server and offers each working method. */
export function HardwareDetectPanel({ value, detected: { report, cardsAside }, onDetected, onUse }: { value: Transcoding; detected: Detected; onDetected: (r: Detected) => void; onUse: (patch: Partial<Transcoding>) => void }) {
  const admin = useAdminApi();
  const t = useTheme();
  const [running, setRunning] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [showCaps, setShowCaps] = useState(false);
  const advanced = value.mode === 'advanced';
  const run = async () => {
    setRunning(true);
    try {
      onDetected(await admin.runHwDetect());
    } catch (e) {
      showError(e);
    } finally {
      setRunning(false);
    }
  };
  const use = (m: HwMethodResult) => {
    if (advanced) {
      onUse({ targets: [...(value.targets ?? []), newTarget(deviceFromMethod(m))] });
      notify(tr('admin.hardwareDetect.addedToList', { label: hwLabel(m.label) }));
      return;
    }
    const patch: Partial<Transcoding> = { hwAccel: m.hwAccel };
    if (m.device && (m.hwAccel === 'vaapi' || m.hwAccel === 'qsv')) patch.vaapiDevice = m.device;
    if (m.gpuIndex != null) patch.gpuIndex = m.gpuIndex;
    if (m.qsvApi) patch.qsvApi = m.qsvApi;
    onUse(patch);
    notify(tr('admin.hardwareDetect.labelSelectedSaveChanges', { label: hwLabel(m.label) }));
  };
  const reason = report && hwReason(report, cardsAside);
  const methods = report?.methods ?? [];
  const visible = showAll ? methods : methods.filter((m) => m.available);
  const hidden = methods.length - visible.length;
  return (
    <View style={{ gap: t.space.sm, marginBottom: t.space.lg }}>
      <Heading right={<Button icon={report ? 'refresh' : 'flash-outline'} label={report ? tr('admin.hardwareDetect.reRunDetection') : tr('admin.hardwareDetect.detectHardware')} size="sm" loading={running} onPress={() => void run()} />}>
        {tr('admin.hardwareDetect.hardwareDetection')}
      </Heading>
      <Note>
        {running
          ? tr('admin.hardwareDetect.runningTestTranscodesOn')
          : report
            ? tr('admin.hardwareDetect.lastRunFfmpegS', { toLocaleTimeString: new Date(report.ranAt).toLocaleTimeString(), value: report.ffmpeg.version ?? '?', value2: (report.durationMs / 1000).toFixed(1) })
            : tr('admin.hardwareDetect.findsGpusAndRuns')}
      </Note>
      {reason ? <Note tone={reason.tone}>{reason.text}</Note> : null}
      <CardsAside cards={cardsAside} where="server" style={{ paddingHorizontal: t.space.sm }} />
      {report ? (
        <>
          {visible.map((m) => (
            <MethodCard key={m.id} m={m} current={isCurrentMethod(m, value)} advanced={advanced} aside={hwAside(m, cardsAside)} recommended={hwRecommended(m, cardsAside)} onUse={() => use(m)} />
          ))}
          <Actions>
            {hidden > 0 || showAll ? (
              <Button
                label={showAll ? tr('admin.hardwareDetect.hideUnavailableMethods') : tr('admin.hardwareDetect.showUnavailableMethods', { count: hidden })}
                size="sm"
                variant="ghost"
                onPress={() => setShowAll(!showAll)}
              />
            ) : null}
            <Button label={tr('admin.hardwareDetect.ffmpegCapabilities')} icon={showCaps ? 'chevron-up' : 'chevron-down'} size="sm" variant="ghost" onPress={() => setShowCaps(!showCaps)} />
          </Actions>
          {showCaps ? (
            <Card>
              {[
                [tr('admin.hardwareDetect.hwaccels'), report.ffmpeg.hwaccels.join(', ') || tr('admin.hardwareDetect.none')],
                [tr('admin.hardwareDetect.encoders'), report.ffmpeg.encoders.join(', ') || tr('admin.hardwareDetect.none')],
                [tr('admin.hardwareDetect.filters'), report.ffmpeg.filters.join(', ') || tr('admin.hardwareDetect.none')],
                [tr('admin.hardwareDetect.devices'), report.devices.map((d) => `${d.name}${d.path ? ` (${d.path})` : ''}`).join(', ') || tr('admin.hardwareDetect.noneFound')],
              ].map(([a, b]) => (
                <T key={a} variant="caption" selectable style={{ fontWeight: '400' }}>
                  <T variant="caption" weight="700">{`${a} `}</T>
                  {b}
                </T>
              ))}
            </Card>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Advanced mode: transcoding entries                                   */
/* ------------------------------------------------------------------ */

const PROFILES = (): Choice<EncoderProfile>[] => [
  { value: 'default', label: tr('admin.targets.profileDefault') },
  { value: 'speed', label: tr('admin.targets.profileSpeed') },
  { value: 'quality', label: tr('admin.targets.profileQuality') },
  { value: 'lowLatency', label: tr('admin.targets.profileLowLatency') },
];
const CODECS: Choice<string>[] = [
  { value: 'h264', label: 'H.264' },
  { value: 'hevc', label: 'HEVC' },
  { value: 'av1', label: 'AV1' },
];

function Conditions({ value: c, onChange, users, libraries }: { value: TranscodeTargetConditions; onChange: (c: TranscodeTargetConditions) => void; users: User[]; libraries: Library[] }) {
  const set = (p: Partial<TranscodeTargetConditions>) => onChange({ ...c, ...p });
  const any = tr('admin.targets.any');
  return (
    <SettingSection>
      <MultiSelectField label={tr('admin.targets.codecs')} hint={tr('admin.targets.conditionsHint')} options={CODECS} selected={c.codecs ?? []} onChange={(v) => set({ codecs: (v ?? []) as TranscodeVideoCodec[] })} />
      <SelectField
        label={tr('admin.targets.range')}
        value={c.range ?? 'any'}
        options={[
          { value: 'any', label: any },
          { value: 'hdr', label: tr('admin.targets.rangeHdr') },
          { value: 'sdr', label: tr('admin.targets.rangeSdr') },
        ]}
        onChange={(range) => set({ range: range as TranscodeTargetConditions['range'] })}
      />
      <NumberField label={tr('admin.targets.minHeight')} placeholder="—" rules={{ min: 1, integer: true, nullable: true }} value={c.minSourceHeight ?? null} onChange={(v) => set({ minSourceHeight: v })} />
      <NumberField label={tr('admin.targets.maxHeight')} placeholder="—" rules={{ min: 1, integer: true, nullable: true }} value={c.maxSourceHeight ?? null} onChange={(v) => set({ maxSourceHeight: v })} />
      <SelectField
        label={tr('admin.targets.burnIn')}
        value={c.burnIn ?? 'any'}
        options={[
          { value: 'any', label: any },
          { value: 'with', label: tr('admin.targets.burnInWith') },
          { value: 'without', label: tr('admin.targets.burnInWithout') },
        ]}
        onChange={(burnIn) => set({ burnIn: burnIn as TranscodeTargetConditions['burnIn'] })}
      />
      {users.length ? (
        <MultiSelectField label={tr('admin.targets.users')} options={users.filter((u) => !u.parentUserId).map((u) => ({ value: u.id, label: u.displayName || u.username }))} selected={c.userIds ?? []} onChange={(v) => set({ userIds: v ?? [] })} />
      ) : null}
      {libraries.length ? <MultiSelectField label={tr('admin.targets.libraries')} options={libraries.map((l) => ({ value: l.id, label: l.name }))} selected={c.libraryIds ?? []} onChange={(v) => set({ libraryIds: v ?? [] })} /> : null}
    </SettingSection>
  );
}

function EntryCard({ x, index, count, options, running, users, libraries, onChange, onMove, onRemove }: {
  x: TranscodeTarget;
  index: number;
  count: number;
  options: DeviceOption[];
  running: number;
  users: User[];
  libraries: Library[];
  onChange: (p: Partial<TranscodeTarget>) => void;
  onMove: (d: -1 | 1) => void;
  onRemove: () => void;
}) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const key = optionKey(x);
  const known = options.find((o) => o.key === key);
  const conds = conditionCount(x.conditions);
  const deviceChoices: Choice<string>[] = [
    ...(known ? [] : [{ value: '', label: `${x.hwAccel}${x.deviceKey ? ` · ${x.deviceKey}` : ''} (${tr('admin.targets.notDetected')})` }]),
    ...options.map((o) => ({ value: o.key, label: o.label })),
  ];
  return (
    <Card style={{ opacity: x.enabled ? 1 : 0.7 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
        <T weight="700" tone="primary">
          {index + 1}
        </T>
        <T weight="700" style={{ flex: 1 }} numberOfLines={2}>
          {x.name || known?.label || x.hwAccel}
        </T>
        {running > 0 ? <Badge label={tr('admin.targets.running', { count: running })} tone="primary" /> : null}
      </View>
      <Actions>
        <Button icon="arrow-up" size="sm" variant="ghost" disabled={index === 0} accessibilityLabel={tr('admin.targets.moveUp')} onPress={() => onMove(-1)} />
        <Button icon="arrow-down" size="sm" variant="ghost" disabled={index === count - 1} accessibilityLabel={tr('admin.targets.moveDown')} onPress={() => onMove(1)} />
        <Button icon="trash-outline" size="sm" variant="ghost" accessibilityLabel={tr('admin.targets.remove')} onPress={onRemove} />
        <Button icon={open ? 'chevron-up' : 'chevron-down'} label={`${tr('admin.targets.conditions')}${conds ? ` (${conds})` : ''}`} size="sm" variant="ghost" onPress={() => setOpen(!open)} />
      </Actions>
      <View style={{ marginHorizontal: -t.space.md }}>
        <SettingSection>
          <SwitchField label={tr('admin.targets.enabled')} value={x.enabled} onChange={(enabled) => onChange({ enabled })} />
          <TextField label={tr('admin.targets.name')} placeholder={known?.label ?? x.hwAccel} value={x.name ?? ''} onChange={(v) => onChange({ name: v || null })} />
          <SelectField
            label={tr('admin.targets.device')}
            value={known ? key : ''}
            options={deviceChoices}
            onChange={(k) => {
              const o = options.find((y) => y.key === k);
              if (o) onChange(o.patch);
            }}
          />
          <NumberField label={tr('admin.targets.maxJobs')} hint={tr('admin.targets.maxJobsHint')} placeholder={tr('admin.serverSettings.noLimit')} rules={{ min: 1, max: 64, integer: true, nullable: true }} value={x.maxJobs ?? null} onChange={(maxJobs) => onChange({ maxJobs })} />
          <SelectField label={tr('admin.targets.profile')} hint={tr('admin.targets.profileHint')} value={x.encoderProfile ?? 'default'} options={PROFILES()} onChange={(encoderProfile) => onChange({ encoderProfile })} />
          <SelectField
            label={tr('admin.targets.onFailure')}
            value={x.onFailure ?? 'next'}
            options={[
              { value: 'next', label: tr('admin.targets.onFailureNext') },
              { value: 'stop', label: tr('admin.targets.onFailureStop') },
            ]}
            onChange={(onFailure) => onChange({ onFailure: onFailure as 'next' | 'stop' })}
          />
          {x.hwAccel !== 'none' ? <SwitchField label={tr('admin.targets.softwareDecode')} hint={tr('admin.targets.softwareDecodeHint')} value={x.softwareDecode !== false} onChange={(softwareDecode) => onChange({ softwareDecode })} /> : null}
        </SettingSection>
        {open ? <Conditions value={x.conditions ?? {}} onChange={(conditions) => onChange({ conditions })} users={users} libraries={libraries} /> : null}
      </View>
    </Card>
  );
}

/** Advanced mode: the ordered entry list (GPUs, other computers, the CPU), balancing and the CPU fallback. */
export function TargetsEditor({ value: tc, report, workers, onChange, users, libraries }: { value: Transcoding; report: HwDetectReport | null; workers: TranscodeWorkerInfo[]; onChange: (p: Partial<Transcoding>) => void; users: User[]; libraries: Library[] }) {
  const admin = useAdminApi();
  const t = useTheme();
  const [{ counts: load, balancings }, setLoad] = useState<Awaited<ReturnType<typeof admin.transcodeLoad>>>({ counts: {} });
  useEffect(() => {
    let alive = true;
    const poll = () =>
      admin
        .transcodeLoad()
        .then((r) => alive && setLoad(r))
        .catch(() => undefined);
    void poll();
    const id = setInterval(poll, 5000);
    return () => {
      alive = false;
      clearInterval(id);
      // (With another server it begins anew.)
      setLoad({ counts: {} });
    };
  }, [admin]);
  const options = useMemo(
    () => [...methodOptions(report), ...workers.flatMap((w) => methodOptions(w.report, w.id, `${w.name}${w.online ? '' : ` (${tr('admin.workers.offline')})`}: `))],
    [report, workers],
  );
  const targets = tc.targets ?? [];
  const setTargets = (next: TranscodeTarget[]) => onChange({ targets: next });
  const balancing = tc.balancing ?? 'priority';
  const add = () => {
    const first = options.find((o) => o.patch.hwAccel !== 'none') ?? options[0];
    setTargets([...targets, newTarget(first?.patch ?? { hwAccel: 'none' })]);
  };
  return (
    <View style={{ gap: t.space.sm, marginBottom: t.space.lg }}>
      <Note>{tr('admin.targets.intro')}</Note>
      <SettingSection>
        <SelectField<TranscodeBalancing>
          label={tr('admin.targets.balancing')}
          hint={tr(`admin.targets.balancing.${balancing}.hint` as MessageKey)}
          value={balancing}
          options={balancingsFor(balancings, balancing).map((b) => ({ value: b, label: tr(`admin.targets.balancing.${b}` as MessageKey) }))}
          onChange={(b) => onChange({ balancing: b })}
        />
        <SwitchField label={tr('admin.targets.softwareFallback')} hint={tr('admin.targets.softwareFallbackHint')} value={tc.softwareFallback !== false} onChange={(softwareFallback) => onChange({ softwareFallback })} />
      </SettingSection>
      {targets.length === 0 ? <Note>{tr('admin.targets.empty')}</Note> : null}
      {targets.map((x, i) => (
        <EntryCard
          key={x.id}
          x={x}
          index={i}
          count={targets.length}
          options={options}
          running={load[x.id] ?? 0}
          users={users}
          libraries={libraries}
          onChange={(p) => setTargets(targets.map((y) => (y.id === x.id ? { ...y, ...p } : y)))}
          onMove={(d) => setTargets(moveItem(targets, i, d))}
          onRemove={() => setTargets(targets.filter((y) => y.id !== x.id))}
        />
      ))}
      <Actions>
        <Button icon="add" label={tr('admin.targets.add')} size="sm" disabled={!options.length} onPress={add} />
      </Actions>
      {!options.length ? <Note>{tr('admin.targets.detectFirst')}</Note> : null}
      {(load.software ?? 0) > 0 ? <Note>{tr('admin.targets.softwareRunning', { count: load.software ?? 0 })}</Note> : null}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Tone mapping                                                        */
/* ------------------------------------------------------------------ */

const CURVES = (): Choice<ToneMapAlgorithm>[] => {
  const lp = tr('admin.toneMap.libplaceboOnly');
  return [
    { value: 'auto', label: tr('admin.toneMap.curveAuto') },
    { value: 'bt2390', label: 'BT.2390' },
    { value: 'bt2446a', label: `BT.2446 Method A · ${lp}` },
    { value: 'spline', label: `Spline · ${lp}` },
    { value: 'st2094-40', label: `SMPTE ST 2094-40 · ${lp}` },
    { value: 'st2094-10', label: `SMPTE ST 2094-10 · ${lp}` },
    { value: 'hable', label: 'Hable' },
    { value: 'reinhard', label: 'Reinhard' },
    { value: 'mobius', label: 'Möbius' },
    { value: 'clip', label: 'Clip' },
    { value: 'linear', label: 'Linear' },
    { value: 'gamma', label: 'Gamma' },
  ];
};
const FORMATS: { value: ToneMapFormat; label: string }[] = [
  { value: 'hdr10', label: 'HDR10' },
  { value: 'hdr10plus', label: 'HDR10+' },
  { value: 'hlg', label: 'HLG' },
  { value: 'dolbyVision', label: 'Dolby Vision' },
];

/** HDR → SDR tone mapping: on/off, on the GPU, curve (and per HDR format), still images. */
export function ToneMapFields({ value: tc, onChange }: { value: Transcoding; onChange: (p: Partial<Transcoding>) => void }) {
  const [perFormat, setPerFormat] = useState(false);
  const off = !tc.toneMapHdr;
  const map = tc.toneMapAlgorithms ?? {};
  const curves = CURVES();
  const setFormat = (f: ToneMapFormat, v: string) => {
    const next = { ...map };
    if (v) next[f] = v as ToneMapAlgorithm;
    else delete next[f];
    onChange({ toneMapAlgorithms: next });
  };
  return (
    <SettingSection title={tr('admin.hardwareDetect.hdrSdrToneMapping')}>
      <SwitchField label={tr('admin.serverSettings.toneMapHdrTo')} hint={tr('admin.serverSettings.keepsColoursCorrectOn')} value={tc.toneMapHdr} onChange={(toneMapHdr) => onChange({ toneMapHdr })} />
      <SwitchField label={tr('admin.serverSettings.toneMapOnThe')} hint={tr('admin.serverSettings.vaApiQuickSync')} disabled={off} value={tc.hardwareToneMapping ?? true} onChange={(hardwareToneMapping) => onChange({ hardwareToneMapping })} />
      <SelectField label={tr('admin.toneMap.curve')} hint={tr('admin.toneMap.curveHint')} disabled={off} value={tc.toneMapAlgorithm ?? 'auto'} options={curves} onChange={(toneMapAlgorithm) => onChange({ toneMapAlgorithm })} />
      <SwitchField label={tr('admin.toneMap.perFormat')} hint={tr('admin.toneMap.perFormatHint')} disabled={off} value={perFormat || Object.keys(map).length > 0} onChange={setPerFormat} />
      {perFormat || Object.keys(map).length > 0
        ? FORMATS.map((f) => (
            <SelectField<string>
              key={f.value}
              label={f.label}
              disabled={off}
              value={map[f.value] ?? ''}
              options={[{ value: '', label: tr('admin.toneMap.sameAsDefault') }, ...curves]}
              onChange={(v) => setFormat(f.value, v)}
            />
          ))
        : null}
      <SwitchField label={tr('admin.toneMap.images')} hint={tr('admin.toneMap.imagesHint')} value={tc.toneMapImages !== false} onChange={(toneMapImages) => onChange({ toneMapImages })} />
    </SettingSection>
  );
}

/* ------------------------------------------------------------------ */
/* Other computers                                                     */
/* ------------------------------------------------------------------ */

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[?::1\]?)$/i;

/** What the server has been asked for about a computer. `use`: what was chosen. */
interface Asked {
  what: 'use' | 'pause' | 'rename' | 'test' | 'update' | 'remove';
  use?: UseIt;
}

/**
 * One computer. Everything here is a request of its own and saved at once; an error is about that request alone. While one is on its way, nothing else
 * can be pressed here, and what was chosen is shown. `all`: the computers in the list. `version`: of this server. `onGone`: it isn't paired any more.
 */
function Computer({ c, all, version, transcoding, onChanged, onGone, reload }: { c: TranscodeWorkerInfo; all: TranscodeWorkerInfo[]; version?: string; transcoding: Transcoding; onChanged: (c: TranscodeWorkerInfo) => void; onGone: (id: string) => void; reload: () => void }) {
  const admin = useAdminApi();
  const t = useTheme();
  const [asked, setAsked] = useState<Asked | null>(null);
  const [one] = useState(() => oneAtATime<Asked>(setAsked));
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState('');
  const nameText = useRef<HostInstance>(null);
  const { lines, notes, hint, uses, pause, update, removeQuestion } = aboutComputer(c, transcoding, { version, all });
  const about = [c.host, c.platform && `${c.platform}/${c.arch}`, c.version && `Vibe ${c.version}`, c.ffmpegVersion?.replace(/^ffmpeg version (\S+).*/, 'ffmpeg $1')].filter(Boolean).join(' · ');
  const use = asked?.use ?? c.use ?? '';

  const ask = <A,>(what: Asked, request: () => Promise<A>, done: (answer: A) => void) =>
    void one(what, async () => {
      try {
        done(await request());
      } catch (e) {
        showError(computerErrorText(e) ?? e);
        if (e instanceof ApiError && e.code === 'worker_unknown') onGone(c.id);
        else reload();
      }
    });
  const choose = (value: UseIt | '') => {
    const choice = uses.find((u) => u.value === value);
    if (choice && value !== use) ask({ what: 'use', use: choice.value }, () => admin.updateWorker(c.id, choice.sends), onChanged);
  };
  const openRename = () => {
    setNewName(c.name);
    setRenaming(true);
  };
  const closeRename = () => {
    if (!asked) setRenaming(false);
  };
  const rename = () => {
    const name = newName.trim();
    if (!name) return;
    ask({ what: 'rename' }, () => admin.updateWorker(c.id, { name }), (now) => {
      onChanged(now);
      setRenaming(false);
    });
  };
  const testAgain = () =>
    ask({ what: 'test' }, () => admin.detectWorker(c.id), () => {
      notify(tr('admin.workers.detectStarted', { name: c.name }));
      reload();
    });
  const bringUpToDate = () =>
    ask({ what: 'update' }, () => admin.bringUpToDate(c.id), () => {
      // (The button goes as soon as that computer has heard of it.)
      readFrom(nameText);
      notify(tr('admin.workers.update.started', { name: c.name }));
      reload();
    });
  const remove = async () => {
    if (await confirmAction(tr('admin.workers.removeTitle', { name: c.name }), removeQuestion, tr('admin.targets.remove'))) ask({ what: 'remove' }, () => admin.removeWorker(c.id), () => onGone(c.id));
  };
  /** (A screen reader says whose it is: these buttons are the same on every card.) */
  const button = (what: Asked['what'], possible = true) => ({
    size: 'sm' as const, variant: 'secondary' as const, accessibilityHint: c.name, loading: asked?.what === what, disabled: !possible || (!!asked && asked.what !== what),
  });
  return (
    <Card>
      <T ref={nameText} weight="700" numberOfLines={2}>
        {c.name}
      </T>
      {c.detecting ? (
        <Badges>
          <Badge label={tr('admin.workers.detecting')} tone="primary" />
        </Badges>
      ) : null}
      {lines.map((line, i) => (
        <Line key={i} {...line} />
      ))}
      <CardsAside cards={c.cardsAside} where="computer" />
      {notes.map((note, i) => (
        <Line key={i} {...note} />
      ))}
      {about ? (
        <T variant="small" tone="muted">
          {about}
        </T>
      ) : null}
      {uses.length ? (
        <View style={{ marginHorizontal: -t.space.md }}>
          <SelectField<UseIt | ''> label={tr('admin.workers.use')} belongsTo={c.name} hint={hint ?? undefined} disabled={!!asked} value={use} options={[...(use ? [] : [{ value: '' as const, label: tr('admin.workers.use.none') }]), ...uses]} onChange={choose} />
        </View>
      ) : hint ? (
        <T variant="small" tone="muted">
          {hint}
        </T>
      ) : null}
      <Actions>
        {update ? <Button icon="arrow-up-circle-outline" label={tr('admin.workers.update')} {...button('update')} onPress={bringUpToDate} /> : null}
        {pause ? <Button icon={c.paused ? 'play' : 'pause'} label={pause.label} {...button('pause', c.online)} onPress={() => ask({ what: 'pause' }, () => admin.updateWorker(c.id, pause.sends), onChanged)} /> : null}
        <Button icon="create-outline" label={tr('web.playlist.rename')} {...button('rename')} onPress={openRename} />
        <Button icon="flash-outline" label={tr('admin.workers.testAgain')} {...button('test', c.online && !c.detecting)} onPress={testAgain} />
        <Button icon="trash-outline" label={tr('admin.targets.remove')} {...button('remove')} onPress={() => void remove()} />
      </Actions>
      <Sheet visible={renaming} title={tr('web.playlist.rename')} onClose={closeRename}>
        <Input label={tr('admin.workers.pairName')} value={newName} onChangeText={setNewName} editable={asked?.what !== 'rename'} maxLength={60} autoCapitalize="words" autoFocus returnKeyType="done" onSubmitEditing={rename} />
        <View style={{ flexDirection: 'row', gap: t.space.sm, justifyContent: 'flex-end' }}>
          <Button label={tr('player.cancel')} variant="secondary" onPress={closeRename} disabled={!!asked} />
          <Button label={tr('settings.audio.save')} onPress={rename} loading={asked?.what === 'rename'} disabled={!newName.trim()} />
        </View>
      </Sheet>
    </Card>
  );
}

const share = (text: string) => void Share.share({ message: text }).catch(() => undefined);

/**
 * A computer is paired by a command, which is made here and shown once. `title`: what stands above it. `created`: the computer that was paired last, until its
 * command isn't needed any more.
 */
function PairByCommand({ title, created, onCreated, reload }: { title?: string; created: CreatedTranscodeWorker | null; onCreated: (now: CreatedTranscodeWorker | null) => void; reload: () => void }) {
  const admin = useAdminApi();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [serverUrl, setServerUrl] = useState(admin.client.baseUrl);
  useEffect(() => {
    // The worker runs on another computer: never hand it "localhost".
    let host = '';
    try {
      host = new URL(admin.client.baseUrl).hostname;
    } catch {
      return;
    }
    if (!LOOPBACK.test(host)) return;
    let alive = true;
    admin
      .remoteAccess()
      .then((st) => {
        if (alive && st.lanAddress && !LOOPBACK.test(st.lanAddress)) setServerUrl(`${admin.client.baseUrl.split('://')[0]}://${st.lanAddress.includes(':') ? `[${st.lanAddress}]` : st.lanAddress}:${st.port}`);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [admin]);
  const pair = async () => {
    setBusy(true);
    try {
      onCreated(await admin.pairWorker(name.trim() || tr('admin.workers.defaultName')));
      setName('');
      reload();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {created ? (
        <Card>
          <T weight="700">{tr('admin.workers.pairedTitle', { name: created.worker.name })}</T>
          <T variant="small" tone="muted">
            {tr('admin.workers.pairedHint')}
          </T>
          <CommandBox text={workerCommand(serverUrl, created.key)} />
          <T variant="small" tone="muted">
            {tr('admin.workers.onWindows')}
          </T>
          <CommandBox text={workerCommand(serverUrl, created.key, true)} />
          <Actions>
            <Button icon="share-outline" label={tr('admin.workers.copyCommand')} size="sm" variant="secondary" onPress={() => share(workerCommand(serverUrl, created.key))} />
            <Button icon="share-outline" label={tr('admin.workers.copyWindows')} size="sm" variant="secondary" onPress={() => share(workerCommand(serverUrl, created.key, true))} />
            <Button label={tr('admin.workers.done')} size="sm" variant="ghost" onPress={() => onCreated(null)} />
          </Actions>
        </Card>
      ) : null}
      <SettingSection title={title}>
        <TextField label={tr('admin.workers.pairName')} placeholder={tr('admin.workers.defaultName')} value={name} onChange={setName} maxLength={60} autoCapitalize="words" />
      </SettingSection>
      <Actions>
        <Button icon="add" label={tr('admin.workers.pair')} size="sm" variant={title ? 'primary' : 'secondary'} loading={busy} onPress={() => void pair()} />
      </Actions>
    </>
  );
}

/** A switch that is saved at once. What was chosen last is shown meanwhile, and is what counts. */
function SavedSwitch({ on, save, label, hint }: { on: boolean; save: (on: boolean) => Promise<void>; label: string; hint: string }) {
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [one] = useState(() => oneAtATime<boolean>(setChosen, () => true));
  return <SwitchField value={chosen ?? on} onChange={(now) => void one(now, () => save(now).catch((e: unknown) => showError(e)))} label={label} hint={hint} />;
}

/** One of the steps to another computer. */
function Step({ number, text, children }: { number: number; text: string; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: t.space.sm }}>
      <T weight="700" style={{ minWidth: t.s(18) }}>
        {number}.
      </T>
      <View style={{ flex: 1, gap: t.space.sm }}>
        <T>{text}</T>
        {children}
      </View>
    </View>
  );
}

/**
 * How another computer comes to help, once Vibe Worker can be had: two steps, and a command for those that it isn't made for (`byCommand`, folded unless
 * `openByCommand`). `asking`: what the server says of new computers; `onAsking`: a newer answer. `updatesAlone`: whether the others are updated by themselves,
 * null where that is a setting of this server's own updates.
 */
function AddComputer({ asking, onAsking, updatesAlone, onUpdatesAlone, byCommand, openByCommand }: {
  asking: ComputersAsking; onAsking: (now: ComputersAsking) => void; updatesAlone: boolean | null; onUpdatesAlone: (on: boolean) => void; byCommand: React.ReactNode; openByCommand: boolean;
}) {
  const admin = useAdminApi();
  const t = useTheme();
  const [unfolded, setUnfolded] = useState(false);
  const open = unfolded || openByCommand;
  const { download, lines } = addingComputer(asking);
  return (
    <>
      <Heading>{tr('admin.workers.add')}</Heading>
      <Card style={{ gap: t.space.md }}>
        <Step number={1} text={tr('admin.workers.join.install')}>
          {/* (It is installed on another computer than this phone: its address is what helps here.) */}
          <T variant="small" tone="muted">
            {download.label}
          </T>
          <CommandBox text={download.url} />
          <Button icon="share-outline" label={tr('app.admin.shareLink')} size="sm" variant="secondary" accessibilityHint={download.label} onPress={() => share(download.url)} />
        </Step>
        <Step number={2} text={tr('admin.workers.join.connect')}>
          {lines.map((line, i) => (
            <Line key={i} {...line} />
          ))}
        </Step>
      </Card>
      <Focusable
        onPress={() => setUnfolded(!open)}
        disabled={openByCommand}
        accessibilityLabel={tr('admin.workers.join.byCommand')}
        accessibilityState={{ expanded: open }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, minHeight: 44, paddingHorizontal: t.space.sm }}
      >
        <Icon name={open ? 'chevron-down' : 'chevron-forward'} size={18} color={t.colors.textMuted} />
        <T weight="600" style={{ flex: 1 }}>
          {tr('admin.workers.join.byCommand')}
        </T>
      </Focusable>
      {open ? <View style={{ gap: t.space.sm, marginBottom: t.space.md }}>{byCommand}</View> : null}
      <SettingSection>
        <SavedSwitch on={asking.mayAsk} save={async (on) => onAsking(await admin.letComputersAsk(on))} label={tr('admin.workers.join.mayAsk')} hint={tr('admin.workers.join.mayAskHint')} />
        {updatesAlone === null ? null : (
          <SavedSwitch
            on={updatesAlone}
            save={async (on) => onUpdatesAlone((await admin.updateComputersAlone(on)).updates.autoInstall)}
            label={tr('admin.workers.join.updates')}
            hint={tr('admin.workers.join.updatesHint')}
          />
        )}
      </SettingSection>
    </>
  );
}

/**
 * Which other computers convert films for this server, in both modes: what each is doing and what it manages, whether it is to help, which new ones ask to, and
 * how another one is added. Nothing here waits for Save. `computers` null: there has been no answer yet. `failing`: the server hasn't answered the last questions
 * for them, so many, and why. `onComputers`: what a request has changed about them. `everyMs`: how often the server is asked for what changes by itself.
 */
export function OtherComputersPanel({ transcoding, computers, failing, onComputers, reload, everyMs }: {
  transcoding: Transcoding;
  computers: TranscodeWorkerInfo[] | null;
  failing: { times: number; error: unknown } | null;
  onComputers: (change: (computers: TranscodeWorkerInfo[]) => TranscodeWorkerInfo[]) => void;
  reload: () => void;
  everyMs: number;
}) {
  const admin = useAdminApi();
  const t = useTheme();
  /** What the server says of new computers; null: nothing yet. */
  const [asking, setAsking] = useState<ComputersAsking | null>(null);
  /** It hasn't answered a question about them. Until it has answered one, a computer can be paired by the command all the same. */
  const [askingFailed, setAskingFailed] = useState(false);
  const asksNew = useRef<AsksForNew | null>(null);
  /** (Here, and not with the form: its command is shown only once, and what stands around the form can change.) */
  const [created, setCreated] = useState<CreatedTranscodeWorker | null>(null);
  const heading = useRef<HostInstance>(null);
  useEffect(
    () => () => {
      // (Another server: nothing of this one counts there.)
      setAsking(null);
      setAskingFailed(false);
      setCreated(null);
    },
    [admin],
  );

  const updates = useQuery('admin:updates', () => admin.updates(), { staleMs: 0 });
  const { data: server, error: noUpdates, refresh: askUpdates } = updates;
  useEffect(() => {
    if (!noUpdates) return;
    const timer = setTimeout(() => void askUpdates(), everyMs);
    return () => clearTimeout(timer);
  }, [noUpdates, askUpdates, everyMs]);
  // What is said of an update names this server's version, and this page can be from before the server came to it. So it asks again when what is said changes,
  // and when the server answers after it didn't: it can have come to another version meanwhile.
  const saidOfUpdates = (computers ?? []).flatMap(({ id, update }) => (update ? `${id} ${update}` : [])).join();
  const answers = !failing;
  useEffect(() => {
    if (saidOfUpdates && answers) void askUpdates();
  }, [saidOfUpdates, answers, askUpdates]);

  const byCommand = (title?: string) => <PairByCommand title={title} created={created} onCreated={setCreated} reload={reload} />;
  return (
    <View style={{ gap: t.space.sm, marginBottom: t.space.lg }}>
      <Heading ref={heading}>{tr('admin.workers.title')}</Heading>
      <Note>{tr(asking?.out ? 'admin.workers.introApp' : 'admin.workers.intro')}</Note>
      <ComputerRequests everyMs={everyMs} heading={heading} onApproved={reload} onAnswer={setAsking} onNoAnswer={() => setAskingFailed(true)} asks={asksNew} />
      {computers && failing && failing.times > 1 ? <Line text={tr('admin.workers.noAnswer')} tone="warn" style={{ paddingHorizontal: t.space.sm }} /> : null}
      {computers === null ? (
        failing ? (
          <ErrorState error={isNetworkError(failing.error) ? tr('admin.workers.noAnswer') : errorText(failing.error)} onRetry={reload} />
        ) : (
          <ActivityIndicator color={t.colors.primary} />
        )
      ) : computers.length === 0 ? (
        <Note>{tr('admin.workers.none')}</Note>
      ) : (
        computers.map((c) => (
          <Computer
            key={c.id}
            c={c}
            all={computers}
            version={server?.currentVersion}
            transcoding={transcoding}
            onChanged={(now) => onComputers((all) => all.map((x) => (x.id === now.id ? now : x)))}
            onGone={(id) => onComputers((all) => all.filter((x) => x.id !== id))}
            reload={reload}
          />
        ))
      )}
      {asking?.out ? (
        <AddComputer
          asking={asking}
          onAsking={(now) => asksNew.current?.newest(now)}
          // (A server that updates itself has this switch on its Updates page.)
          updatesAlone={server && !server.canSelfUpdate ? server.autoInstall : null}
          onUpdatesAlone={(autoInstall) => updates.setData((now) => now && { ...now, autoInstall })}
          byCommand={byCommand()}
          openByCommand={!!created}
        />
      ) : asking || askingFailed ? (
        byCommand(tr('admin.workers.add'))
      ) : null}
    </View>
  );
}

/** A selectable monospace command line. */
function CommandBox({ text }: { text: string }) {
  const t = useTheme();
  return (
    <TextInput
      value={text}
      editable={false}
      multiline
      selectTextOnFocus
      style={{ fontFamily: 'monospace', fontSize: t.text.small, color: t.colors.text, padding: t.space.sm, borderRadius: t.radius * 0.7, backgroundColor: t.alpha(t.colors.text, 0.06) }}
    />
  );
}
