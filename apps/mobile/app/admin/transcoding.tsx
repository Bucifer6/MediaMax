import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import type { HwAccel, ServerSettings, StreamingSettings, TranscodeVideoCodec, TranscodeWorkerInfo } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { SettingSection } from '@/components/SettingRow';
import { askAgain, withReport, type AskAgain } from '@/admin/askAgain';
import { codecOrderValue, reportsOf } from '@/admin/playback';
import { HardwareDetectPanel, OtherComputersPanel, TargetsEditor, ToneMapFields, type Detected } from '@/admin/TranscodeParts';
import { AdminPage, NumberField, SaveBar, SelectField, SwitchField, TextField, type Choice } from '@/admin/ui';
import { useSettingsForm } from '@/admin/useSettingsForm';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

type Transcoding = ServerSettings['transcoding'];

const HW = (): Choice<HwAccel>[] => [
  { value: 'none', label: tr('admin.serverSettings.noneCpu') },
  { value: 'vaapi', label: tr('admin.serverSettings.vaApiIntelAmd') },
  { value: 'qsv', label: tr('admin.serverSettings.intelQuickSyncLinux') },
  { value: 'nvenc', label: tr('admin.serverSettings.nvidiaNvencLinuxWindows') },
  { value: 'amf', label: tr('admin.serverSettings.amdAmfWindows') },
  { value: 'videotoolbox', label: tr('admin.serverSettings.appleVideotoolbox') },
  { value: 'v4l2m2m', label: tr('admin.serverSettings.v4l2M2mRaspberryPi') },
  { value: 'rkmpp', label: tr('admin.serverSettings.rockchipMppRk3588Ffmpeg') },
];
const CODEC_ORDERS = (): Choice<string>[] => [
  { value: 'hevc,h264', label: tr('admin.serverSettings.hevcThenH264') },
  { value: 'av1,hevc,h264', label: tr('admin.serverSettings.av1ThenHevcThen') },
  { value: 'hevc,av1,h264', label: tr('admin.serverSettings.hevcThenAv1Then') },
  { value: 'h264', label: tr('admin.serverSettings.h264Only') },
];
/** How often the page asks for what changes by itself: the other computers, and this server's cards that are set aside. */
const ASK_MS = 5000;
const PRESETS: Transcoding['preset'][] = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium'];
const STREAMING_DEFAULTS: StreamingSettings = { adaptive: true, renditionIdleSeconds: 20, remoteMaxBitrate: null, bandwidthTestMaxBytes: 20 * 1024 * 1024 };

/**
 * Admin → Transcoding (the web's Server settings → Transcoding tab): Basic (one method) or Advanced (ordered entries),
 * hardware detection, codecs and limits, HDR tone mapping, adaptive streaming and the other computers that convert films.
 */
export default function AdminTranscoding() {
  const t = useTheme();
  const admin = useAdminApi();
  const f = useSettingsForm();
  const [detected, setDetected] = useState<Detected>({ report: null });
  const detection = useRef<AskAgain<Detected> | null>(null);
  const [computers, setComputers] = useState<TranscodeWorkerInfo[] | null>(null);
  /** The server hasn't answered the last questions for them: so many, and why. */
  const [failing, setFailing] = useState<{ times: number; error: unknown } | null>(null);
  const others = useRef<AskAgain<TranscodeWorkerInfo[]> | null>(null);
  /** The last list, for a request that ends after the page has been drawn with another one. null: there is none, as after a change of server; then such a request changes nothing. */
  const latest = useRef<TranscodeWorkerInfo[] | null>(null);
  const users = useQuery('admin:users', () => admin.users());
  const libs = useQuery('admin:libraries', () => admin.libraries());
  useEffect(() => {
    // (Of this server: with another one it begins anew.)
    let shown: Detected = { report: null };
    const asks = askAgain<Detected>(admin.hwDetectReport, (answer) => setDetected((shown = withReport(shown, answer))), ASK_MS);
    detection.current = asks;
    const showOthers = (now: TranscodeWorkerInfo[] | null) => {
      latest.current = now;
      setComputers(now);
      setFailing(null);
    };
    const asksForOthers = askAgain<TranscodeWorkerInfo[]>(admin.workers, showOthers, ASK_MS, (times, error) => setFailing({ times, error }));
    others.current = asksForOthers;
    return () => {
      asks.stop();
      asksForOthers.stop();
      showOthers(null);
    };
  }, [admin]);
  // In Advanced mode the server puts the devices of a new computer on the list by itself. A page on which nothing has been changed takes them (useSettingsForm); on any
  // other nothing is lost, for saving leaves them where they are.
  const advanced = f.orig?.transcoding.mode === 'advanced';
  const reports = computers && reportsOf(computers);
  useEffect(() => {
    if (advanced && reports !== null) invalidate('admin:settings');
  }, [advanced, reports]);

  const s = f.draft;
  const tc = s?.transcoding;
  const st: StreamingSettings = { ...STREAMING_DEFAULTS, ...(s?.streaming ?? {}) };
  const setT = (p: Partial<Transcoding>) => f.setDraft((d) => (d ? { ...d, transcoding: { ...d.transcoding, ...p } } : d));
  const setSt = (p: Partial<StreamingSettings>) => f.setDraft((d) => (d ? { ...d, streaming: { ...STREAMING_DEFAULTS, ...(d.streaming ?? {}), ...p } } : d));

  return (
    <AdminPage
      title={tr('player.method.transcode')}
      loading={!s && !f.q.error}
      error={!s ? f.q.error : null}
      onRetry={() => void f.refresh()}
      refreshing={f.q.refreshing}
      onRefresh={() => {
        void f.refresh();
        detection.current?.again();
        others.current?.again();
      }}
      footer={<SaveBar dirty={f.dirty} saving={f.saving} onSave={() => void f.save()} onDiscard={f.discard} />}
    >
      {s && tc ? (
        <View style={{ gap: t.space.xs }}>
          <SettingSection>
            <SwitchField label={tr('admin.serverSettings.enableTranscoding')} hint={tr('admin.serverSettings.whenOffClientsMust')} value={tc.enabled} onChange={(enabled) => setT({ enabled })} />
            <SelectField<'basic' | 'advanced'>
              label={tr('admin.targets.mode')}
              hint={tc.mode === 'advanced' ? tr('admin.targets.modeAdvancedHint') : tr('admin.targets.modeBasicHint')}
              value={tc.mode ?? 'basic'}
              options={[
                { value: 'basic', label: tr('admin.targets.modeBasic') },
                { value: 'advanced', label: tr('admin.targets.modeAdvanced') },
              ]}
              onChange={(mode) => setT({ mode })}
            />
          </SettingSection>

          {tc.mode === 'advanced' ? (
            <TargetsEditor value={tc} report={detected.report} workers={computers ?? []} onChange={setT} users={users.data ?? []} libraries={libs.data ?? []} />
          ) : (
            <SettingSection title={tr('admin.serverSettings.hardwareAcceleration')}>
              <SelectField label={tr('admin.serverSettings.hardwareAcceleration')} value={tc.hwAccel} options={HW()} onChange={(hwAccel) => setT({ hwAccel })} />
              {tc.hwAccel === 'vaapi' || tc.hwAccel === 'qsv' ? (
                <TextField label={tr('admin.serverSettings.renderDeviceLinux')} mono placeholder="/dev/dri/renderD128" value={tc.vaapiDevice} onChange={(vaapiDevice) => setT({ vaapiDevice })} />
              ) : null}
              {tc.hwAccel === 'nvenc' || tc.hwAccel === 'amf' || tc.hwAccel === 'qsv' ? (
                <NumberField label={tr('admin.serverSettings.gpuIndex')} hint={tr('admin.serverSettings.nvidiaAndQsvAmf')} rules={{ min: 0, max: 15, integer: true }} value={tc.gpuIndex ?? 0} onChange={(v) => setT({ gpuIndex: v ?? 0 })} />
              ) : null}
              {tc.hwAccel === 'qsv' ? (
                <SelectField<'d3d11' | 'dxva2'>
                  label={tr('admin.serverSettings.quickSyncOnWindows')}
                  hint={tr('admin.serverSettings.d3d11ForMostGpus')}
                  value={tc.qsvApi ?? 'd3d11'}
                  options={[
                    { value: 'd3d11', label: tr('admin.serverSettings.d3d11Default') },
                    { value: 'dxva2', label: tr('admin.serverSettings.dxva2OlderIntel') },
                  ]}
                  onChange={(qsvApi) => setT({ qsvApi })}
                />
              ) : null}
            </SettingSection>
          )}

          <HardwareDetectPanel value={tc} detected={detected} onDetected={(d) => detection.current?.newest(d)} onUse={setT} />

          <SettingSection title={tr('admin.serverSettings.preferredOutputCodecs')}>
            <SelectField
              label={tr('admin.serverSettings.preferredOutputCodecs')}
              hint={tr('admin.serverSettings.hevcAv1AreOnly')}
              value={codecOrderValue(tc.preferredCodecs)}
              options={CODEC_ORDERS()}
              onChange={(v) => setT({ preferredCodecs: v.split(',') as TranscodeVideoCodec[] })}
            />
            <SwitchField label={tr('admin.serverSettings.allowHevcEncoding')} hint={tr('admin.serverSettings.usesFmp4HlsSegments')} value={tc.allowHevcEncoding ?? true} onChange={(allowHevcEncoding) => setT({ allowHevcEncoding })} />
            <SwitchField label={tr('admin.serverSettings.allowAv1Encoding')} hint={tr('admin.serverSettings.needsAnAv1Hardware')} value={tc.allowAv1Encoding ?? false} onChange={(allowAv1Encoding) => setT({ allowAv1Encoding })} />
            <NumberField label={tr('admin.serverSettings.maxConcurrentTranscodes')} rules={{ min: 1, integer: true }} value={tc.maxConcurrent} onChange={(v) => setT({ maxConcurrent: v ?? 1 })} />
            <NumberField label={tr('admin.serverSettings.defaultBitrateKbps')} rules={{ min: 500, integer: true }} value={tc.defaultBitrate} onChange={(v) => setT({ defaultBitrate: v ?? 500 })} />
            <SelectField label={tr('admin.serverSettings.encoderPreset')} value={tc.preset} options={PRESETS.map((p) => ({ value: p, label: p }))} onChange={(preset) => setT({ preset })} />
            <NumberField label={tr('admin.serverSettings.threads')} hint={tr('admin.serverSettings.0Automatic')} rules={{ min: 0, integer: true }} value={tc.threads} onChange={(v) => setT({ threads: v ?? 0 })} />
            <NumberField label={tr('admin.serverSettings.hlsSegmentLengthS')} rules={{ min: 1, max: 10, integer: true }} value={tc.segmentSeconds} onChange={(v) => setT({ segmentSeconds: v ?? 4 })} />
          </SettingSection>

          <ToneMapFields value={tc} onChange={setT} />

          <SettingSection title={tr('admin.serverSettings.adaptiveStreaming')}>
            <SwitchField label={tr('admin.serverSettings.offerQualityLevelsRenditions')} hint={tr('admin.serverSettings.playersOnAutoQuality')} value={st.adaptive} onChange={(adaptive) => setSt({ adaptive })} />
            <NumberField
              label={tr('admin.serverSettings.remoteBitrateLimitKbps')}
              hint={tr('admin.serverSettings.forClientsOutsideYour')}
              placeholder={tr('admin.serverSettings.noLimit')}
              rules={{ min: 0, integer: true, nullable: true }}
              value={st.remoteMaxBitrate ?? null}
              onChange={(remoteMaxBitrate) => setSt({ remoteMaxBitrate })}
            />
            <NumberField label={tr('admin.serverSettings.stopIdleQualityLevels')} rules={{ min: 5, max: 300, integer: true }} value={st.renditionIdleSeconds} onChange={(v) => setSt({ renditionIdleSeconds: v ?? 20 })} />
          </SettingSection>

          <OtherComputersPanel transcoding={tc} computers={computers} failing={failing} onComputers={(change) => latest.current && others.current?.newest(change(latest.current))} reload={() => others.current?.again()} everyMs={ASK_MS} />
        </View>
      ) : null}
    </AdminPage>
  );
}
