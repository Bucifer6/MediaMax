/**
 * Pieces of Admin → Transcoding (mirrors web/src/admin/{HardwareDetect,TranscodeTargets,ToneMapSettings,RemoteWorkers}):
 * hardware detection with "use this", the Advanced-mode entry list, tone mapping and paired remote workers.
 */
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Share, TextInput, View, type StyleProp, type ViewStyle } from 'react-native';
import type {
  CardAsideInfo,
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
  User,
} from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { moveItem } from './form';
import { asideSince, balancingsFor, cardAsideText, conditionCount, deviceFromMethod, hwAside, hwBadge, hwLabel, hwReason, hwRecommended, hwText, hwToneMapping, hwWaits, isCurrentMethod, methodOptions, newTarget, optionKey, workerCommand, type DeviceOption } from './playback';
import { Actions, Badge, Badges, Card, confirmAction, Heading, MultiSelectField, Note, notify, NumberField, SelectField, showError, SwitchField, TextField, type Choice } from './ui';
import { useTheme } from '@/theme';
import { t as tr, type MessageKey } from '@/i18n';

type Transcoding = ServerSettings['transcoding'];

/** The graphics cards of a computer, or of this server, that are set aside: a line for each. */
function CardsAside({ cards = [], where, style }: { cards?: CardAsideInfo[]; where: 'computer' | 'server'; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return (
    <>
      {cards.map((c, i) => (
        <View key={i} style={[{ flexDirection: 'row', gap: 6, alignItems: 'flex-start' }, style]}>
          <Icon name="alert-circle-outline" size={15} color={t.colors.warning} />
          <T variant="small" style={{ flex: 1 }}>
            {cardAsideText(c, asideSince(c.since), where)}
          </T>
        </View>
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

/** Advanced mode: the ordered entry list (GPUs, remote workers, the CPU), balancing and the CPU fallback. */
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
/* Remote workers                                                      */
/* ------------------------------------------------------------------ */

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[?::1\]?)$/i;

/** Pair other computers whose GPUs transcode for this server; see whether they are connected and what works. */
export function RemoteWorkersPanel({ workers, reload }: { workers: TranscodeWorkerInfo[] | null; reload: () => void }) {
  const admin = useAdminApi();
  const t = useTheme();
  const [name, setName] = useState('');
  const [created, setCreated] = useState<CreatedTranscodeWorker | null>(null);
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
      setCreated(await admin.pairWorker(name.trim() || tr('admin.workers.defaultName')));
      setName('');
      reload();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  const detect = async (w: TranscodeWorkerInfo) => {
    try {
      await admin.detectWorker(w.id);
      notify(tr('admin.workers.detectStarted', { name: w.name }));
      reload();
    } catch (e) {
      showError(e);
    }
  };
  const remove = async (w: TranscodeWorkerInfo) => {
    if (!(await confirmAction(tr('admin.workers.removeTitle', { name: w.name }), tr('admin.workers.removeMessage'), tr('admin.targets.remove')))) return;
    try {
      await admin.removeWorker(w.id);
      reload();
    } catch (e) {
      showError(e);
    }
  };
  const share = (text: string) => void Share.share({ message: text }).catch(() => undefined);
  return (
    <View style={{ gap: t.space.sm, marginBottom: t.space.lg }}>
      <Heading>{tr('admin.workers.title')}</Heading>
      <Note>{tr('admin.workers.intro')}</Note>
      {workers === null ? (
        <ActivityIndicator color={t.colors.primary} />
      ) : workers.length === 0 ? (
        <Note>{tr('admin.workers.none')}</Note>
      ) : (
        workers.map((w) => {
          const working = (w.report?.methods ?? []).filter((m) => m.works && !hwAside(m, w.cardsAside));
          return (
            <Card key={w.id}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                <T weight="700" style={{ flex: 1 }} numberOfLines={1}>
                  {w.name}
                </T>
                <Button icon="flash-outline" size="sm" variant="ghost" disabled={!w.online || w.detecting} accessibilityLabel={tr('admin.hardwareDetect.detectHardware')} onPress={() => void detect(w)} />
                <Button icon="trash-outline" size="sm" variant="ghost" accessibilityLabel={tr('admin.targets.remove')} onPress={() => void remove(w)} />
              </View>
              <Badges>
                <Badge label={w.online ? tr('admin.workers.online') : tr('admin.workers.offline')} tone={w.online ? 'success' : 'muted'} />
                {w.activeJobs > 0 ? <Badge label={tr('admin.targets.running', { count: w.activeJobs })} tone="primary" /> : null}
                {w.detecting ? <Badge label={tr('admin.workers.detecting')} tone="primary" /> : null}
              </Badges>
              <T variant="small" tone="muted">
                {[w.host, w.platform && `${w.platform}/${w.arch}`, w.version && `Vibe ${w.version}`, w.ffmpegVersion?.replace(/^ffmpeg version (\S+).*/, 'ffmpeg $1')].filter(Boolean).join(' · ') || tr('admin.workers.neverConnected')}
              </T>
              <T variant="small">
                {w.report
                  ? tr('admin.workers.works', { list: working.map((m) => `${hwLabel(m.label)}${m.deviceName && m.hwAccel !== 'none' ? ` (${m.deviceName})` : ''}`).join(', ') || tr('admin.hardwareDetect.none') })
                  : tr('admin.workers.noReport')}
              </T>
              <CardsAside cards={w.cardsAside} where="computer" />
            </Card>
          );
        })
      )}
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
            <Button label={tr('admin.workers.done')} size="sm" variant="ghost" onPress={() => setCreated(null)} />
          </Actions>
        </Card>
      ) : null}
      <SettingSection>
        <TextField label={tr('admin.workers.pairName')} placeholder={tr('admin.workers.defaultName')} value={name} onChange={setName} maxLength={60} autoCapitalize="words" />
      </SettingSection>
      <Actions>
        <Button icon="add" label={tr('admin.workers.pair')} size="sm" loading={busy} onPress={() => void pair()} />
      </Actions>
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
