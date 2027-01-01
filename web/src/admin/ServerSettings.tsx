import { KaraokeSettingsPanel } from './KaraokeSettings';
import { AiDjSettingsPanel } from './AiDjSettings';
import { BeatModelSettingsPanel } from './BeatModelSettings';
import { HardwareDetect } from './HardwareDetect';
import { OtherComputers } from './OtherComputers';
import { ToneMapSettings } from './ToneMapSettings';
import { TranscodeTargets } from './TranscodeTargets';
import { saveChanges, withAdded } from './settingsPatch';
import { MetadataSettingsPanel } from './MetadataSettings';
import { SubtitleSettingsPanel } from './SubtitleSettings';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { HwAccel, HwDetectReport, ServerSettings, StreamingSettings, TranscodeVideoCodec, TranscodeWorkerInfo, User, Webhook, WebhookEvent } from '@mediamax/shared';
import { ArrSettingsPanel } from './ArrSettings';
import { ARR_ICON, ARR_NAME } from './Downloads';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useAsync } from '../hooks';
import { useToast } from '../state/toast';
import { ErrorState, Field, Segmented, Skeleton, Spinner, Switch, Tabs } from '../components/ui';
import { Icon } from '../components/Icon';
import { AdminHeader } from './AdminRoutes';
import { NotificationAgentsPanel } from './NotificationAgents';
import { QuotaEditor, DEFAULT_QUOTAS } from './RequestPermissionsEditor';
import { t as tr } from '../i18n';
import { helpPath } from '../utils/helpLinks';
import { copyText } from '../pages/SecuritySettings';

const TABS = ['general', 'transcoding', 'cinema', 'segments', 'ratings', 'aidj', 'karaoke', 'dvr', 'requests', 'notifications', 'arr', 'sso', 'trickplay', 'subtitles', 'trakt', 'lastfm', 'playlistImport', 'dlna', 'webhooks', 'metadata'] as const;
type Tab = (typeof TABS)[number];
const asTab = (t: string | null): Tab => (TABS as readonly string[]).includes(t ?? '') ? (t as Tab) : 'general';
const HW: { value: HwAccel; label: string }[] = [
  { value: 'none', get label() { return tr('admin.serverSettings.noneCpu'); } },
  { value: 'vaapi', get label() { return tr('admin.serverSettings.vaApiIntelAmd'); } },
  { value: 'qsv', get label() { return tr('admin.serverSettings.intelQuickSyncLinux'); } },
  { value: 'nvenc', get label() { return tr('admin.serverSettings.nvidiaNvencLinuxWindows'); } },
  { value: 'amf', get label() { return tr('admin.serverSettings.amdAmfWindows'); } },
  { value: 'videotoolbox', get label() { return tr('admin.serverSettings.appleVideotoolbox'); } },
  { value: 'v4l2m2m', get label() { return tr('admin.serverSettings.v4l2M2mRaspberryPi'); } },
  { value: 'rkmpp', get label() { return tr('admin.serverSettings.rockchipMppRk3588Ffmpeg'); } },
];
/** Select value for the preferred codec order (H.264 always last). */
const codecOrderValue = (c: TranscodeVideoCodec[] | undefined) => [...(c ?? ['hevc', 'h264']).filter((x) => x !== 'h264'), 'h264'].join(',');
const CODEC_ORDERS: { value: string; label: string }[] = [
  { value: 'hevc,h264', get label() { return tr('admin.serverSettings.hevcThenH264'); } },
  { value: 'av1,hevc,h264', get label() { return tr('admin.serverSettings.av1ThenHevcThen'); } },
  { value: 'hevc,av1,h264', get label() { return tr('admin.serverSettings.hevcThenAv1Then'); } },
  { value: 'h264', get label() { return tr('admin.serverSettings.h264Only'); } },
];
const EVENTS: WebhookEvent[] = ['playback.start', 'playback.pause', 'playback.resume', 'playback.stop', 'playback.scrobble', 'library.new', 'user.login', 'recording.completed', 'recording.failed', 'request.created', 'request.approved', 'request.declined', 'request.available', 'request.failed', 'issue.created', 'issue.resolved'];
const TRICKPLAY_DEFAULTS: ServerSettings['trickplay'] = { enabled: false, intervalSeconds: 10, width: 320 };
const OPENSUBS_DEFAULTS: ServerSettings['openSubtitles'] = { apiKey: null, username: null, password: null, autoLanguages: [] };
const TRAKT_DEFAULTS: ServerSettings['trakt'] = { clientId: null, clientSecret: null };
const SEGMENT_DEFAULTS: NonNullable<ServerSettings['skipSegments']> = { introDb: false, aniSkip: false, introDbApiKey: null, parentalGuideUrl: null };
const LASTFM_DEFAULTS: ServerSettings['lastfm'] = { apiKey: null, sharedSecret: null };
const OIDC_DEFAULTS: ServerSettings['oidc'] = {
  enabled: false, issuer: null, clientId: null, clientSecret: null, buttonLabel: 'Sign in with SSO',
  autoCreateUsers: true, groupsClaim: 'groups', adminGroup: null, allowedGroup: null,
};
const PLAYLIST_IMPORT_DEFAULTS: ServerSettings['playlistImport'] = {
  enabled: true, spotify: { clientId: null, clientSecret: null }, tidal: { clientId: null, clientSecret: null }, google: { clientId: null, clientSecret: null, apiKey: null },
};
const DLNA_DEFAULTS: ServerSettings['dlna'] = { enabled: false, friendlyName: null, userId: null };
const REQUESTS_DEFAULTS: ServerSettings['requests'] = { enabled: true, autoApproveUserIds: [], weeklyLimit: 10, radarr: null, sonarr: null };

/** External link that opens in a new tab. */
function Ext({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noreferrer" className="link-strong">{children} <Icon name="external" size={12} /></a>;
}

const PRESETS: ServerSettings['transcoding']['preset'][] = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium'];

/** Help Centre article for each tab ("?" next to the title). */
const SETTINGS_HELP: Partial<Record<string, string>> = {
  transcoding: 'admin-transcoding', metadata: 'admin-metadata', requests: 'admin-requests', arr: 'admin-requests', notifications: 'admin-requests',
  dvr: 'admin-live-tv', sso: 'admin-users', playlistImport: 'admin-import', aidj: 'dj-mode', dlna: 'play-to-devices', webhooks: 'admin-home-assistant',
};

export function ServerSettingsAdmin() {
  const toast = useToast();
  const { refreshSystem } = useApp();
  // What the server answered last, and what is made of it on this page: only the difference is saved.
  const [loaded, setLoaded] = useState<ServerSettings | null>(null);
  const [s, setS] = useState<ServerSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The tab lives in the URL (?tab=), so the admin list and search can link straight to Transcoding and friends.
  const [params, setParams] = useSearchParams();
  const tab = asTab(params.get('tab'));
  const setTab = (t: Tab) => setParams((p) => { const n = new URLSearchParams(p); if (t === 'general') n.delete('tab'); else n.set('tab', t); return n; }, { replace: true });
  const [saving, setSaving] = useState(false);
  // A detection run on the Transcoding tab: the entry list offers its GPUs without a reload.
  const [hwReport, setHwReport] = useState<HwDetectReport | null>(null);
  // The other computers that convert films, as the list there last had them: the entry list offers their devices too.
  const [computers, setComputers] = useState<TranscodeWorkerInfo[]>([]);
  const [dirty, setDirty] = useState(false);
  const newest = useRef({ loaded, s });
  newest.current = { loaded, s };
  const [testing, setTesting] = useState<string | null>(null);
  const [runningTp, setRunningTp] = useState(false);
  const needUsers = tab === 'dlna' || tab === 'requests';
  const users = useAsync(async () => (needUsers ? api.users.list() : ([] as User[])), [needUsers]);
  const libs = useAsync(async () => (tab === 'cinema' ? api.libraries.list() : []), [tab]);

  const show = (answer: ServerSettings) => { setLoaded(answer); setS(answer); setDirty(false); };
  const load = () => {
    setError(null);
    api.admin.settings().then(show).catch((e) => setError((e as Error).message));
  };
  useEffect(load, []);
  /**
   * In Advanced mode the server puts the devices of a new computer on the list by itself: they come into the one that is edited here, and "Save changes" stays as it is.
   * (When this fails nothing is lost: saving leaves them where they are.) Nothing in here is from one drawing of the page, for the list of computers keeps the first one.
   */
  const computersChanged = (now: TranscodeWorkerInfo[]) => {
    setComputers(now);
    if (newest.current.loaded?.transcoding.mode !== 'advanced') return;
    api.admin.settings().then((answer) => {
      const page = newest.current;
      if (!page.loaded || !page.s) return;
      const taken = withAdded(page.loaded, page.s, answer);
      setLoaded(taken.loaded);
      setS(taken.draft);
    }, () => {});
  };

  if (error) return <div><AdminHeader title={tr('admin.serverSettings.serverSettings')} /><ErrorState message={error} onRetry={load} /></div>;
  if (!s || !loaded) return <div><AdminHeader title={tr('admin.serverSettings.serverSettings')} /><Skeleton h={400} /></div>;

  const set = (p: Partial<ServerSettings>) => { setS({ ...s, ...p }); setDirty(true); };
  const setT = (p: Partial<ServerSettings['transcoding']>) => set({ transcoding: { ...s.transcoding, ...p } });
  const st: StreamingSettings = { adaptive: true, renditionIdleSeconds: 20, remoteMaxBitrate: null, bandwidthTestMaxBytes: 20 * 1024 * 1024, ...(s.streaming ?? {}) };
  const setSt = (p: Partial<StreamingSettings>) => set({ streaming: { ...st, ...p } });
  const setD = (p: Partial<ServerSettings['dvr']>) => set({ dvr: { ...s.dvr, ...p } });
  const tp = { ...TRICKPLAY_DEFAULTS, ...(s.trickplay ?? {}) };
  const os = { ...OPENSUBS_DEFAULTS, ...(s.openSubtitles ?? {}) };
  const tk = { ...TRAKT_DEFAULTS, ...(s.trakt ?? {}) };
  const dl = { ...DLNA_DEFAULTS, ...(s.dlna ?? {}) };
  const lf = { ...LASTFM_DEFAULTS, ...(s.lastfm ?? {}) };
  const oi = { ...OIDC_DEFAULTS, ...(s.oidc ?? {}) };
  const rq = { ...REQUESTS_DEFAULTS, ...(s.requests ?? {}) };
  const setRq = (p: Partial<ServerSettings['requests']>) => set({ requests: { ...rq, ...p } });
  const setLf = (p: Partial<ServerSettings['lastfm']>) => set({ lastfm: { ...lf, ...p } });
  const setOi = (p: Partial<ServerSettings['oidc']>) => set({ oidc: { ...oi, ...p } });
  const callbackUrl = `${(s.publicUrl || window.location.origin).replace(/\/+$/, '')}/api/v1/auth/oidc/callback`;
  const pi = {
    ...PLAYLIST_IMPORT_DEFAULTS, ...(s.playlistImport ?? {}),
    spotify: { ...PLAYLIST_IMPORT_DEFAULTS.spotify, ...(s.playlistImport?.spotify ?? {}) },
    tidal: { ...PLAYLIST_IMPORT_DEFAULTS.tidal, ...(s.playlistImport?.tidal ?? {}) },
    google: { ...PLAYLIST_IMPORT_DEFAULTS.google, ...(s.playlistImport?.google ?? {}) },
  };
  const setPi = (p: Partial<ServerSettings['playlistImport']>) => set({ playlistImport: { ...pi, ...p } });
  const piRedirect = (svc: 'spotify' | 'tidal') => `${(s.publicUrl || window.location.origin).replace(/\/+$/, '')}/api/v1/playlist-import/callback/${svc}`;
  const setTp = (p: Partial<ServerSettings['trickplay']>) => set({ trickplay: { ...tp, ...p } });
  const setOs = (p: Partial<ServerSettings['openSubtitles']>) => set({ openSubtitles: { ...os, ...p } });
  const setTk = (p: Partial<ServerSettings['trakt']>) => set({ trakt: { ...tk, ...p } });
  const setDl = (p: Partial<ServerSettings['dlna']>) => set({ dlna: { ...dl, ...p } });
  const setHook = (i: number, p: Partial<Webhook>) => set({ webhooks: s.webhooks.map((w, j) => (j === i ? { ...w, ...p } : w)) });

  const save = async (quiet = false): Promise<boolean> => {
    setSaving(true);
    try {
      show(await saveChanges(loaded, s, api.admin.saveSettingsPatch));
      if (!quiet) toast.success(tr('admin.serverSettings.settingsSaved'));
      void refreshSystem();
      return true;
    } catch (e) {
      toast.error(e);
      return false;
    } finally {
      setSaving(false);
    }
  };
  const runTrickplay = async () => {
    setRunningTp(true);
    try {
      if (dirty && !(await save(true))) return;
      await api.admin.runTask('trickplay');
      toast.success(tr('admin.serverSettings.generatingScrubPreviewsFollow'));
    } catch (e) {
      toast.error(e);
    } finally {
      setRunningTp(false);
    }
  };
  const test = async (w: Webhook) => {
    setTesting(w.id);
    try {
      const r = await api.admin.testWebhook(w.url);
      if (r.ok) toast.success(tr('admin.serverSettings.webhookResponded', { value: r.status ? ` (${r.status})` : '' }));
      else toast.show(tr('admin.serverSettings.webhookTestFailed', { value: r.error ?? r.message ?? (r.status ? `HTTP ${r.status}` : tr('admin.serverSettings.noResponse')) }), 'error');
    } catch (e) {
      toast.error(e);
    } finally {
      setTesting(null);
    }
  };

  return (
    <div>
      <AdminHeader help={SETTINGS_HELP[tab] ?? 'admin-setup'} title={tr('admin.serverSettings.serverSettings')} actions={<button className="btn btn-primary" onClick={() => void save()} disabled={!dirty || saving}>{saving ? <Spinner size={18} /> : tr('admin.remoteAccess.saveChanges')}</button>} />
      <Tabs<Tab> variant="pills" className="server-tabs" value={tab} onChange={setTab} tabs={[
        { value: 'general', get label() { return tr('admin.serverSettings.general'); } },
        { value: 'metadata', get label() { return tr('admin.serverSettings.metadata'); } },
        { value: 'transcoding', get label() { return tr('player.method.transcode'); } },
        { value: 'cinema', get label() { return tr('admin.serverSettings.cinemaMode'); } },
        { value: 'segments', get label() { return tr('admin.serverSettings.skipSegments'); } },
        { value: 'ratings', get label() { return tr('admin.serverSettings.ratingsPosters'); } },
        { value: 'aidj', get label() { return tr('admin.serverSettings.aiDj'); } },
        { value: 'karaoke', get label() { return tr('admin.serverSettings.karaokeLyrics'); } },
        { value: 'dvr', get label() { return tr('admin.branding.dvr'); } },
        { value: 'requests', get label() { return tr('admin.branding.requests'); } },
        { value: 'notifications', get label() { return tr('admin.serverSettings.notifications'); } },
        { value: 'arr', get label() { return tr('admin.serverSettings.mediaAutomationArr'); } },
        { value: 'sso', get label() { return tr('admin.serverSettings.sso'); } },
        { value: 'trickplay', get label() { return tr('admin.serverSettings.trickplay'); } },
        { value: 'subtitles', get label() { return tr('settings.subtitles'); } },
        { value: 'trakt', label: 'Trakt' },
        { value: 'lastfm', label: 'Last.fm' },
        { value: 'playlistImport', get label() { return tr('admin.playlistImport.tab'); } },
        { value: 'dlna', get label() { return tr('admin.serverSettings.dlna'); } },
        { value: 'webhooks', get label() { return tr('admin.serverSettings.webhooks'); } },
      ]} />
      <div className="settings-card">
        {tab === 'general' && (
          <div className="form-grid">
            <div className="form-row">
              <Field label={tr('admin.branding.serverName')}><input className="input" value={s.serverName} onChange={(e) => set({ serverName: e.target.value })} /></Field>
              <Field label={tr('admin.serverSettings.publicUrl')} hint={tr('admin.serverSettings.usedForLinksRemote')}><input className="input" value={s.publicUrl ?? ''} onChange={(e) => set({ publicUrl: e.target.value || null })} placeholder="https://media.example.com" /></Field>
            </div>
            <div className="form-row">
              <Field label={tr('admin.serverSettings.tmdbApiKey')} hint={tr('admin.serverSettings.enablesPostersBackdropsCast')}><input className="input mono" value={s.tmdbApiKey ?? ''} onChange={(e) => set({ tmdbApiKey: e.target.value || null })} autoComplete="off" /></Field>
              <Field label={tr('admin.serverSettings.metadataLanguage')}><input className="input" value={s.metadataLanguage} onChange={(e) => set({ metadataLanguage: e.target.value })} placeholder="en-US" /></Field>
            </div>
            <div className="form-row form-row-3">
              <Field label={tr('admin.serverSettings.libraryScanIntervalMin')}><input className="input" type="number" min={0} value={s.scanIntervalMinutes} onChange={(e) => set({ scanIntervalMinutes: Number(e.target.value) })} /></Field>
              <Field label={tr('admin.serverSettings.epgRefreshHours')}><input className="input" type="number" min={1} value={s.epgRefreshHours} onChange={(e) => set({ epgRefreshHours: Number(e.target.value) })} /></Field>
              <Field label={tr('admin.serverSettings.sessionTimeoutDays')}><input className="input" type="number" min={1} value={s.sessionTimeoutDays} onChange={(e) => set({ sessionTimeoutDays: Number(e.target.value) })} /></Field>
            </div>
            <Field label={tr('admin.serverSettings.liveTvSourcesWith')} hint={tr('admin.serverSettings.eGTwoHdhomeruns')}>
              <select className="select" value={s.liveTvSourceMode ?? 'failover'} onChange={(e) => set({ liveTvSourceMode: e.target.value as 'failover' | 'separate' })}>
                <option value="failover">{tr('admin.serverSettings.fallbackOneChannelList')}</option>
                <option value="separate">{tr('admin.serverSettings.separateListEachSources')}</option>
              </select>
            </Field>
            <Switch checked={s.signInScreen?.showUsers ?? true} onChange={(v) => set({ signInScreen: { showUsers: v, homeNetworkOnly: s.signInScreen?.homeNetworkOnly ?? true } })} label={tr('admin.serverSettings.listUsersOnThe')} hint={tr('admin.serverSettings.onlyUsersWithShow')} />
            <Switch checked={s.signInScreen?.homeNetworkOnly ?? true} disabled={!(s.signInScreen?.showUsers ?? true)} onChange={(v) => set({ signInScreen: { showUsers: s.signInScreen?.showUsers ?? true, homeNetworkOnly: v } })} label={tr('admin.serverSettings.onlyOnTheHome')} hint={tr('admin.serverSettings.devicesOutsideYourLocal')} />
            <Switch checked={s.allowPasswordlessProfiles} onChange={(v) => set({ allowPasswordlessProfiles: v })} label={tr('admin.serverSettings.allowPasswordlessProfiles')} hint={tr('admin.serverSettings.profilesWithoutAPassword')} />
            <Switch checked={!!s.blockUnratedForRestricted} onChange={(v) => set({ blockUnratedForRestricted: v })} label={tr('admin.serverSettings.hideUnratedTitlesFrom')} hint={tr('admin.serverSettings.parentalControlsTitlesWith')} />
            <Switch checked={s.allowSelfImport !== false} onChange={(v) => set({ allowSelfImport: v })} label={tr('admin.serverSettings.selfImportLabel')} hint={tr('admin.serverSettings.selfImportHint')} />
          </div>
        )}
        {tab === 'transcoding' && (
          <div className="form-grid">
            <Switch checked={s.transcoding.enabled} onChange={(v) => setT({ enabled: v })} label={tr('admin.serverSettings.enableTranscoding')} hint={tr('admin.serverSettings.whenOffClientsMust')} />
            <Field label={tr('admin.targets.mode')} hint={s.transcoding.mode === 'advanced' ? tr('admin.targets.modeAdvancedHint') : tr('admin.targets.modeBasicHint')}>
              <Segmented label={tr('admin.targets.mode')} value={s.transcoding.mode ?? 'basic'} onChange={(v) => setT({ mode: v })}
                options={[{ value: 'basic', label: tr('admin.targets.modeBasic') }, { value: 'advanced', label: tr('admin.targets.modeAdvanced') }]} />
            </Field>
            {s.transcoding.mode === 'advanced' ? <TranscodeTargets value={s.transcoding} onChange={setT} freshReport={hwReport} computers={computers} /> : (
            <div className="form-row">
              <Field label={tr('admin.serverSettings.hardwareAcceleration')}>
                <select className="select" value={s.transcoding.hwAccel} onChange={(e) => setT({ hwAccel: e.target.value as HwAccel })}>
                  {HW.map((h) => <option key={h.value} value={h.value}>{h.label}</option>)}
                </select>
              </Field>
              {(s.transcoding.hwAccel === 'vaapi' || s.transcoding.hwAccel === 'qsv') && (
                <Field label={tr('admin.serverSettings.renderDeviceLinux')}><input className="input mono" value={s.transcoding.vaapiDevice} onChange={(e) => setT({ vaapiDevice: e.target.value })} placeholder="/dev/dri/renderD128" /></Field>
              )}
              {(s.transcoding.hwAccel === 'nvenc' || s.transcoding.hwAccel === 'amf' || s.transcoding.hwAccel === 'qsv') && (
                <Field label={tr('admin.serverSettings.gpuIndex')} hint={tr('admin.serverSettings.nvidiaAndQsvAmf')}><input className="input" type="number" min={0} max={15} value={s.transcoding.gpuIndex ?? 0} onChange={(e) => setT({ gpuIndex: Number(e.target.value) })} /></Field>
              )}
              {s.transcoding.hwAccel === 'qsv' && (
                <Field label={tr('admin.serverSettings.quickSyncOnWindows')} hint={tr('admin.serverSettings.d3d11ForMostGpus')}>
                  <select className="input" value={s.transcoding.qsvApi ?? 'd3d11'} onChange={(e) => setT({ qsvApi: e.target.value as 'd3d11' | 'dxva2' })}>
                    <option value="d3d11">{tr('admin.serverSettings.d3d11Default')}</option>
                    <option value="dxva2">{tr('admin.serverSettings.dxva2OlderIntel')}</option>
                  </select>
                </Field>
              )}
            </div>
            )}
            <HardwareDetect value={s.transcoding} onUse={setT} onReport={setHwReport} />
            <OtherComputers transcoding={s.transcoding} onComputers={computersChanged} />
            <div className="form-row">
              <Field label={tr('admin.serverSettings.preferredOutputCodecs')} hint={tr('admin.serverSettings.hevcAv1AreOnly')}>
                <select className="select" value={codecOrderValue(s.transcoding.preferredCodecs)} onChange={(e) => setT({ preferredCodecs: e.target.value.split(',') as TranscodeVideoCodec[] })}>
                  {CODEC_ORDERS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </Field>
            </div>
            <Switch checked={s.transcoding.allowHevcEncoding ?? true} onChange={(v) => setT({ allowHevcEncoding: v })} label={tr('admin.serverSettings.allowHevcEncoding')} hint={tr('admin.serverSettings.usesFmp4HlsSegments')} />
            <Switch checked={s.transcoding.allowAv1Encoding ?? false} onChange={(v) => setT({ allowAv1Encoding: v })} label={tr('admin.serverSettings.allowAv1Encoding')} hint={tr('admin.serverSettings.needsAnAv1Hardware')} />
            <div className="form-row form-row-3">
              <Field label={tr('admin.serverSettings.maxConcurrentTranscodes')}><input className="input" type="number" min={1} value={s.transcoding.maxConcurrent} onChange={(e) => setT({ maxConcurrent: Number(e.target.value) })} /></Field>
              <Field label={tr('admin.serverSettings.defaultBitrateKbps')}><input className="input" type="number" min={500} step={500} value={s.transcoding.defaultBitrate} onChange={(e) => setT({ defaultBitrate: Number(e.target.value) })} /></Field>
              <Field label={tr('admin.serverSettings.encoderPreset')}>
                <select className="select" value={s.transcoding.preset} onChange={(e) => setT({ preset: e.target.value as ServerSettings['transcoding']['preset'] })}>
                  {PRESETS.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </Field>
            </div>
            <div className="form-row">
              <Field label={tr('admin.serverSettings.threads')} hint={tr('admin.serverSettings.0Automatic')}><input className="input" type="number" min={0} value={s.transcoding.threads} onChange={(e) => setT({ threads: Number(e.target.value) })} /></Field>
              <Field label={tr('admin.serverSettings.hlsSegmentLengthS')}><input className="input" type="number" min={1} max={10} value={s.transcoding.segmentSeconds} onChange={(e) => setT({ segmentSeconds: Number(e.target.value) })} /></Field>
            </div>
            <ToneMapSettings value={s.transcoding} onChange={setT} />
            <h3 className="section-title">{tr('admin.serverSettings.adaptiveStreaming')}</h3>
            <Switch
              checked={st.adaptive}
              onChange={(v) => setSt({ adaptive: v })}
              label={tr('admin.serverSettings.offerQualityLevelsRenditions')}
              hint={tr('admin.serverSettings.playersOnAutoQuality')}
            />
            <div className="form-row">
              <Field label={tr('admin.serverSettings.remoteBitrateLimitKbps')} hint={tr('admin.serverSettings.forClientsOutsideYour')}>
                <input className="input" type="number" min={0} step={500} value={st.remoteMaxBitrate ?? ''} placeholder={tr('admin.serverSettings.noLimit')} onChange={(e) => setSt({ remoteMaxBitrate: e.target.value ? Number(e.target.value) : null })} />
              </Field>
              <Field label={tr('admin.serverSettings.stopIdleQualityLevels')}>
                <input className="input" type="number" min={5} max={300} value={st.renditionIdleSeconds} onChange={(e) => setSt({ renditionIdleSeconds: Number(e.target.value) })} />
              </Field>
            </div>
          </div>
        )}
        {tab === 'metadata' && <MetadataSettingsPanel />}
        {tab === 'aidj' && (
          <>
            <AiDjSettingsPanel value={s.aiDj} onChange={(aiDj) => set({ aiDj })} />
            <BeatModelSettingsPanel value={s.djAnalysis} onChange={(djAnalysis) => set({ djAnalysis })} dirty={dirty} />
          </>
        )}
        {tab === 'karaoke' && <KaraokeSettingsPanel value={s.karaoke} onChange={(karaoke) => set({ karaoke })} dirty={dirty} />}
        {tab === 'cinema' && (
          <div className="form-grid">
            <p className="muted">
              {tr('admin.serverSettings.beforeAMovieStarts')} <code>{tr('admin.serverSettings.trailers')}</code> {tr('admin.serverSettings.foldersOr')}
              <code>{'-trailer'}</code> {tr('admin.serverSettings.filesThenOneShort')}
            </p>
            <Switch checked={s.cinema.enabled} onChange={(v) => set({ cinema: { ...s.cinema, enabled: v } })} label={tr('admin.serverSettings.enableCinemaMode')} />
            <div className="form-row">
              <Field label={tr('admin.serverSettings.trailersBeforeAMovie')}><input className="input" type="number" min={0} max={5} value={s.cinema.trailers} onChange={(e) => set({ cinema: { ...s.cinema, trailers: Number(e.target.value) } })} /></Field>
              <Field label={tr('admin.serverSettings.preRollLibrary')} hint={tr('admin.serverSettings.aVideosLibraryOf')}>
                <select className="input" value={s.cinema.prerollLibraryId ?? ''} onChange={(e) => set({ cinema: { ...s.cinema, prerollLibraryId: e.target.value || null } })}>
                  <option value="">{tr('settings.subtitles.off')}</option>
                  {(libs.data ?? []).filter((l) => l.type === 'videos' || l.type === 'movies').map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </Field>
            </div>
            <Switch checked={s.cinema.unwatchedOnly} onChange={(v) => set({ cinema: { ...s.cinema, unwatchedOnly: v } })} label={tr('admin.serverSettings.onlyTrailersForMovies')} />
          </div>
        )}
        {tab === 'segments' && (() => {
          const seg = { ...SEGMENT_DEFAULTS, ...(s.skipSegments ?? {}) };
          const setSeg = (p: Partial<typeof seg>) => set({ skipSegments: { ...seg, ...p } });
          return (
            <div className="form-grid">
              <p className="muted">
                {tr('admin.serverSettings.crowdsourcedIntroRecapAnd')}
              </p>
              <Switch checked={seg.introDb} onChange={(v) => setSeg({ introDb: v })} label="IntroDB" hint={tr('admin.serverSettings.moviesAndTvBy')} />
              <Switch checked={seg.aniSkip} onChange={(v) => setSeg({ aniSkip: v })} label="AniSkip" hint={tr('admin.serverSettings.animeOpeningsAndEndings')} />
              <Field label={tr('admin.serverSettings.introdbApiKey')} hint={<>{tr('admin.serverSettings.optionalLetsAdminsSend')} <Ext href="https://introdb.app">introdb.app</Ext> {tr('admin.serverSettings.account')}</>}>
                <input className="input mono" type="password" value={seg.introDbApiKey ?? ''} onChange={(e) => setSeg({ introDbApiKey: e.target.value.trim() || null })} autoComplete="new-password" spellCheck={false} placeholder={'idb_…'} />
              </Field>
              <Field label={tr('admin.serverSettings.parentalGuideSource')} hint={tr('admin.serverSettings.optionalUrlWithAnswering')}>
                <input className="input mono" value={seg.parentalGuideUrl ?? ''} onChange={(e) => setSeg({ parentalGuideUrl: e.target.value.trim() || null })} placeholder="https://…/titles/{imdb}/parentsGuide" spellCheck={false} />
              </Field>
            </div>
          );
        })()}
        {tab === 'dvr' && (
          <div className="form-grid">
            <Field label={tr('admin.serverSettings.recordingsFolder')}><input className="input mono" value={s.dvr.recordingsPath} onChange={(e) => setD({ recordingsPath: e.target.value })} /></Field>
            <div className="form-row">
              <Field label={tr('admin.serverSettings.defaultStartPaddingMin')}><input className="input" type="number" min={0} value={s.dvr.paddingBeforeMin} onChange={(e) => setD({ paddingBeforeMin: Number(e.target.value) })} /></Field>
              <Field label={tr('admin.serverSettings.defaultEndPaddingMin')}><input className="input" type="number" min={0} value={s.dvr.paddingAfterMin} onChange={(e) => setD({ paddingAfterMin: Number(e.target.value) })} /></Field>
            </div>
            <Switch checked={!!s.dvr.commercialDetection} onChange={(v) => setD({ commercialDetection: v })} label={tr('admin.serverSettings.detectCommercials')}
              hint={tr('admin.serverSettings.runsComskipOnFinished')} />
            {s.dvr.commercialDetection && (
              <div className="form-row">
                <Field label={tr('admin.serverSettings.comskipProgram')} hint={tr('admin.serverSettings.comskipOnTheServers')}><input className="input mono" value="comskip" readOnly disabled /></Field>
                <Field label={tr('admin.serverSettings.comskipIniOptional')}><input className="input mono" placeholder={tr('admin.serverSettings.builtInEdlOnly')} value={s.dvr.comskipIni ?? ''} onChange={(e) => setD({ comskipIni: e.target.value || null })} /></Field>
              </div>
            )}
          </div>
        )}
        {tab === 'requests' && (
          <div className="form-grid">
            <p className="muted">
              {tr('admin.serverSettings.peopleCanRequestMovies')} <strong>{tr('nav.discover')}</strong> {tr('admin.serverSettings.pageApprovedRequestsAre')}{s.tmdbApiKey ? '' : ` ${tr('admin.serverSettings.noneIsSetYet')}`}{tr('admin.serverSettings.musicAndBooksUse')}
            </p>
            <Switch checked={rq.enabled} onChange={(v) => setRq({ enabled: v })} label={tr('admin.serverSettings.enableRequests')} hint={tr('admin.serverSettings.theDiscoverTabAlso')} />
            <div className="callout-info" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <Icon name="users" size={18} />
              <p style={{ margin: 0 }}>
                {tr('admin.serverSettings.whoCanRequestWhat')}{' '}
                <Link className="link-strong" to="/admin/users">{tr('admin.serverSettings.users')}</Link> {tr('admin.serverSettings.withBulkEditAnd')}
                {rq.autoApproveUserIds.length > 0 && <> {tr('admin.serverSettings.legacyAutoApprove', { count: rq.autoApproveUserIds.length })}</>}
              </p>
            </div>
            <fieldset className="settings-fieldset">
              <legend className="field-label">{tr('admin.serverSettings.defaultQuota')}</legend>
              <small className="field-hint">{tr('admin.serverSettings.forUsersWithoutTheir')}</small>
              <QuotaEditor value={rq.defaultQuotas ?? (rq.weeklyLimit ? { movie: { limit: rq.weeklyLimit, days: 7 }, show: { limit: rq.weeklyLimit, days: 7 }, music: { limit: rq.weeklyLimit, days: 7 }, book: { limit: rq.weeklyLimit, days: 7 } } : DEFAULT_QUOTAS)} onChange={(q) => setRq({ defaultQuotas: q })} />
            </fieldset>
            <Switch checked={rq.quotaExemptManagers !== false} onChange={(v) => setRq({ quotaExemptManagers: v })} label={tr('admin.serverSettings.requestManagersHaveNo')} />
            <Switch checked={!!rq.quotaExemptAutoApprove} onChange={(v) => setRq({ quotaExemptAutoApprove: v })} label={tr('admin.serverSettings.noQuotaForAuto')} hint={tr('admin.serverSettings.usersWithAutoFor')} />
            <div className="form-row">
              <Field label={tr('admin.serverSettings.autoApproveHighlyRated')} hint={tr('admin.serverSettings.approveAnyMovieShow')}>
                <input className="input" type="number" min={0} max={10} step={0.1} value={rq.autoApproveMinRating ?? 0} onChange={(e) => setRq({ autoApproveMinRating: Math.max(0, Math.min(10, Number(e.target.value) || 0)) })} />
              </Field>
            </div>
            <Switch checked={!!rq.hideAvailable} onChange={(v) => setRq({ hideAvailable: v })} label={tr('admin.serverSettings.hideTitlesAlreadyIn')} />
            <p className="muted" style={{ margin: 0 }}>{tr('admin.serverSettings.blacklistedTitlesAreManaged')} <Link className="link-strong" to="/requests">{tr('admin.branding.requests')}</Link> {tr('admin.serverSettings.pageNotificationsInThe')} <button type="button" className="link-strong" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit' }} onClick={() => setTab('notifications')}>{tr('admin.serverSettings.notifications')}</button> {tr('admin.serverSettings.tab')}</p>
            <div className="arr-card">
              <div className="arr-head">
                <strong><Icon name="download" size={18} /> {tr('admin.serverSettings.whereRequestsGo')}</strong>
                <button type="button" className="btn btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setTab('arr')}><Icon name="settings" size={14} /> {tr('admin.serverSettings.manageInstances')}</button>
              </div>
              {(s.arr ?? []).filter((a) => a.kind !== 'bazarr').length === 0 ? (
                <p className="muted" style={{ margin: 0 }}>{tr('admin.serverSettings.noRadarrSonarrLidarr')} <strong>{tr('admin.serverSettings.mediaAutomationArr')}</strong>.</p>
              ) : (
                <ul className="muted" style={{ margin: 0, paddingLeft: 18 }}>
                  {(['radarr', 'sonarr', 'lidarr', 'readarr'] as const).map((k) => {
                    const list = (s.arr ?? []).filter((a) => a.kind === k && a.enabled);
                    const main = list.find((a) => !a.is4k) ?? list[0];
                    const uhd = list.find((a) => a.is4k);
                    return (
                      <li key={k}>
                        <Icon name={ARR_ICON[k]} size={13} /> {k === 'radarr' ? tr('admin.branding.movies') : k === 'sonarr' ? tr('web.requests.shows') : k === 'lidarr' ? tr('settings.music') : tr('admin.serverSettings.books')}: {main ? <strong>{main.name}</strong> : tr('admin.serverSettings.no', { value: ARR_NAME[k] })}{uhd && uhd !== main ? <> · 4K: <strong>{uhd.name}</strong></> : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}
        {tab === 'notifications' && <NotificationAgentsPanel value={s.notificationAgents ?? []} onChange={(notificationAgents) => set({ notificationAgents })} />}
        {tab === 'arr' && <ArrSettingsPanel value={s.arr ?? []} onChange={(arr) => set({ arr })} publicUrl={s.publicUrl} />}
        {tab === 'trickplay' && (
          <div className="form-grid">
            <p className="muted">{tr('admin.serverSettings.trickplayThumbnailsShowA')}</p>
            <Switch checked={tp.enabled} onChange={(v) => setTp({ enabled: v })} label={tr('admin.serverSettings.generateScrubPreviews')} hint={tr('admin.serverSettings.newAndExistingMovies')} />
            <div className="form-row">
              <Field label={tr('admin.serverSettings.intervalSeconds')} hint={tr('admin.serverSettings.timeBetweenThumbnailsLower')}>
                <input className="input" type="number" min={2} max={60} value={tp.intervalSeconds} onChange={(e) => setTp({ intervalSeconds: Number(e.target.value) })} />
              </Field>
              <Field label={tr('admin.serverSettings.thumbnailWidthPx')} hint={tr('admin.serverSettings.120480320Looks')}>
                <input className="input" type="number" min={120} max={480} step={10} value={tp.width} onChange={(e) => setTp({ width: Number(e.target.value) })} />
              </Field>
            </div>
            <div className="settings-inline-action">
              <div>
                <strong>{tr('admin.serverSettings.generateNow')}</strong>
                <p className="muted">{tr('admin.serverSettings.runsTheGenerateScrub')}{dirty ? ` ${tr('admin.serverSettings.savesYourChangesFirst')}` : ''}.</p>
              </div>
              <button className="btn" onClick={runTrickplay} disabled={runningTp || saving || !tp.enabled} title={tp.enabled ? undefined : tr('admin.serverSettings.enableScrubPreviewsFirst')}>
                {runningTp ? <Spinner size={16} /> : <Icon name="play" size={16} />} {tr('admin.serverSettings.runNow')}
              </button>
            </div>
          </div>
        )}
        {tab === 'subtitles' && (
          <div className="form-grid">
            <p className="muted">
              {tr('admin.serverSettings.letsEveryoneSearchAnd')}
            </p>
            <h3 className="section-title">{tr('admin.serverSettings.opensubtitles')}</h3>
            <p className="muted">
              {tr('admin.serverSettings.createAFreeApi')} <Ext href="https://www.opensubtitles.com/consumers">{'opensubtitles.com/consumers'}</Ext> {tr('admin.serverSettings.andPasteItsKey')}
            </p>
            <Field label={tr('settings.security.apiKey')}>
              <input className="input mono" value={os.apiKey ?? ''} onChange={(e) => setOs({ apiKey: e.target.value.trim() || null })} autoComplete="off" spellCheck={false} />
            </Field>
            <div className="form-row">
              <Field label={tr('settings.security.username')} hint={tr('admin.serverSettings.optionalAnAccountRaises')}>
                <input className="input" value={os.username ?? ''} onChange={(e) => setOs({ username: e.target.value || null })} autoComplete="off" />
              </Field>
              <Field label={tr('settings.password')}>
                <input className="input" type="password" value={os.password ?? ''} onChange={(e) => setOs({ password: e.target.value || null })} autoComplete="new-password" />
              </Field>
            </div>
            <SubtitleSettingsPanel value={s.subtitles} onChange={(v) => set({ subtitles: v })} />
          </div>
        )}
        {tab === 'trakt' && (
          <div className="form-grid">
            <div className="howto">
              <strong><Icon name="info" size={16} /> {tr('admin.serverSettings.howToSetUp')}</strong>
              <ol>
                <li>{tr('admin.serverSettings.signInAt')} <Ext href="https://trakt.tv/oauth/applications">{'trakt.tv/oauth/applications'}</Ext> {tr('admin.arrSettings.andChoose')} <em>{tr('admin.serverSettings.newApplication')}</em>.</li>
                <li>{tr('admin.serverSettings.giveItAName')}{s.serverName || 'Vibe'}{tr('admin.serverSettings.andSetThe')} <em>{tr('admin.serverSettings.redirectUri')}</em> {tr('admin.serverSettings.to')} <code>{'urn:ietf:wg:oauth:2.0:oob'}</code>.</li>
                <li>{tr('admin.serverSettings.saveThenCopyThe')} <em>{tr('admin.serverSettings.clientId')}</em> {tr('admin.network.and')} <em>{tr('admin.serverSettings.clientSecret2')}</em> {tr('admin.serverSettings.here')}</li>
                <li>{tr('admin.serverSettings.eachUserConnectsTheir')} <em>{tr('admin.serverSettings.settingsConnectedServices')}</em>.</li>
              </ol>
            </div>
            <div className="form-row">
              <Field label={tr('admin.serverSettings.clientId')}><input className="input mono" value={tk.clientId ?? ''} onChange={(e) => setTk({ clientId: e.target.value.trim() || null })} autoComplete="off" spellCheck={false} /></Field>
              <Field label={tr('admin.serverSettings.clientSecret')}><input className="input mono" type="password" value={tk.clientSecret ?? ''} onChange={(e) => setTk({ clientSecret: e.target.value.trim() || null })} autoComplete="new-password" spellCheck={false} /></Field>
            </div>
            <h3>SIMKL</h3>
            <p className="muted">{tr('admin.serverSettings.createAnAppAt')} <Ext href="https://simkl.com/settings/developer/">{'simkl.com/settings/developer'}</Ext> {tr('admin.serverSettings.redirectUri2')} <code>{'urn:ietf:wg:oauth:2.0:oob'}</code>{tr('admin.serverSettings.andPasteItsClient')}</p>
            <Field label={tr('admin.serverSettings.simklClientId')}><input className="input mono" value={s.simkl?.clientId ?? ''} onChange={(e) => set({ simkl: { clientId: e.target.value.trim() || null } })} autoComplete="off" spellCheck={false} /></Field>
          </div>
        )}
        {tab === 'ratings' && (() => {
          const mdb = { apiKey: null, ratings: false, ...(s.mdblist ?? {}) };
          const rp = { urlTemplate: null, home: false, search: false, detail: false, ...(s.ratingPosters ?? {}) };
          return (
            <div className="form-grid">
              <h3>{tr('admin.serverSettings.mdblist')}</h3>
              <p className="muted">{tr('admin.serverSettings.ratingsFromImdbRotten')} <Ext href="https://mdblist.com/preferences/">{'mdblist.com/preferences'}</Ext> {tr('admin.serverSettings.1000RequestsA')}</p>
              <Field label={tr('admin.serverSettings.mdblistApiKey')}><input className="input mono" type="password" value={mdb.apiKey ?? ''} onChange={(e) => set({ mdblist: { ...mdb, apiKey: e.target.value.trim() || null } })} autoComplete="new-password" spellCheck={false} /></Field>
              <Switch checked={mdb.ratings} onChange={(v) => set({ mdblist: { ...mdb, ratings: v } })} label={tr('admin.serverSettings.addMdblistRatingsTo')} hint={tr('admin.serverSettings.theFetchMdblistRatings')} />
              <h3>{tr('admin.serverSettings.ratingPosters')}</h3>
              <p className="muted">{tr('admin.serverSettings.postersWithRatingBadges')}</p>
              <Field label={tr('admin.serverSettings.posterUrl')} hint={tr('admin.serverSettings.useOrAndMovie')}>
                <input className="input mono" type="password" value={rp.urlTemplate ?? ''} onChange={(e) => set({ ratingPosters: { ...rp, urlTemplate: e.target.value.trim() || null } })} autoComplete="new-password" spellCheck={false} />
              </Field>
              <div className="switch-group">
                <Switch checked={rp.home} onChange={(v) => set({ ratingPosters: { ...rp, home: v } })} label={tr('admin.branding.homeRows')} />
                <Switch checked={rp.search} onChange={(v) => set({ ratingPosters: { ...rp, search: v } })} label={tr('admin.serverSettings.searchResults')} />
                <Switch checked={rp.detail} onChange={(v) => set({ ratingPosters: { ...rp, detail: v } })} label={tr('admin.serverSettings.detailPages')} />
              </div>
            </div>
          );
        })()}
        {tab === 'lastfm' && (
          <div className="form-grid">
            <div className="howto">
              <strong><Icon name="info" size={16} /> {tr('admin.serverSettings.howToSetUp2')}</strong>
              <ol>
                <li>{tr('admin.serverSettings.createAnApiAccount')} <Ext href="https://www.last.fm/api/account/create">{'last.fm/api/account/create'}</Ext> {tr('admin.serverSettings.theCallbackUrlCan')}</li>
                <li>{tr('admin.serverSettings.copyThe')} <em>{tr('settings.security.apiKey')}</em> {tr('admin.network.and')} <em>{tr('admin.serverSettings.sharedSecret')}</em> {tr('admin.serverSettings.hereAndSave')}</li>
                <li>{tr('admin.serverSettings.eachUserConnectsTheir2')} <em>{tr('admin.serverSettings.settingsConnectedServices')}</em>{tr('admin.serverSettings.musicTheyPlayIs')}</li>
              </ol>
            </div>
            <div className="form-row">
              <Field label={tr('settings.security.apiKey')}><input className="input mono" value={lf.apiKey ?? ''} onChange={(e) => setLf({ apiKey: e.target.value.trim() || null })} autoComplete="off" spellCheck={false} /></Field>
              <Field label={tr('admin.serverSettings.sharedSecret')}><input className="input mono" type="password" value={lf.sharedSecret ?? ''} onChange={(e) => setLf({ sharedSecret: e.target.value.trim() || null })} autoComplete="new-password" spellCheck={false} /></Field>
            </div>
          </div>
        )}
        {tab === 'playlistImport' && (
          <div className="form-grid">
            <p className="muted">{tr('admin.playlistImport.intro')} <Link className="link-strong" to={helpPath('admin-import#playlist-import')}>{tr('admin.playlistImport.guide')}</Link></p>
            <Switch checked={pi.enabled} onChange={(v) => setPi({ enabled: v })} label={tr('admin.playlistImport.enable')} hint={tr('admin.playlistImport.enableHint')} />
            <div className="howto">
              <strong><Icon name="info" size={16} /> {tr('admin.playlistImport.redirectUris')}</strong>
              {(['spotify', 'tidal'] as const).map((svc) => (
                <div className="copy-row" key={svc}>
                  <span className="muted" style={{ minWidth: 56, fontWeight: 600 }}>{svc === 'spotify' ? 'Spotify' : 'Tidal'}</span>
                  <code className="mono">{piRedirect(svc)}</code>
                  <button type="button" className="btn btn-sm" onClick={() => void copyText(piRedirect(svc)).then((ok) => (ok ? toast.success(tr('admin.serverSettings.copied')) : toast.error(tr('settings.security.copyFailedSelectThe'))))}><Icon name="copy" size={14} /> {tr('admin.serverSettings.copy')}</button>
                </div>
              ))}
              <p className="muted" style={{ marginTop: 8 }}>{tr('admin.playlistImport.redirectHint')}</p>
            </div>
            <h3>Spotify</h3>
            <div className="howto">
              <ol>
                <li>{tr('admin.playlistImport.spotifyStep1')} <Ext href="https://developer.spotify.com/dashboard">{'developer.spotify.com/dashboard'}</Ext></li>
                <li>{tr('admin.playlistImport.spotifyStep2')}</li>
                <li>{tr('admin.playlistImport.spotifyStep3')}</li>
                <li>{tr('admin.playlistImport.spotifyStep4')}</li>
              </ol>
            </div>
            <div className="form-row">
              <Field label={tr('admin.serverSettings.clientId')}><input className="input mono" value={pi.spotify.clientId ?? ''} onChange={(e) => setPi({ spotify: { ...pi.spotify, clientId: e.target.value.trim() || null } })} autoComplete="off" spellCheck={false} /></Field>
              <Field label={tr('admin.playlistImport.secretOptional')}><input className="input mono" type="password" value={pi.spotify.clientSecret ?? ''} onChange={(e) => setPi({ spotify: { ...pi.spotify, clientSecret: e.target.value.trim() || null } })} autoComplete="new-password" spellCheck={false} /></Field>
            </div>
            <h3>Tidal</h3>
            <div className="howto">
              <ol>
                <li>{tr('admin.playlistImport.tidalStep1')} <Ext href="https://developer.tidal.com/dashboard">{'developer.tidal.com/dashboard'}</Ext></li>
                <li>{tr('admin.playlistImport.tidalStep2')}</li>
                <li>{tr('admin.playlistImport.tidalStep3')}</li>
              </ol>
            </div>
            <div className="form-row">
              <Field label={tr('admin.serverSettings.clientId')}><input className="input mono" value={pi.tidal.clientId ?? ''} onChange={(e) => setPi({ tidal: { ...pi.tidal, clientId: e.target.value.trim() || null } })} autoComplete="off" spellCheck={false} /></Field>
              <Field label={tr('admin.serverSettings.clientSecret')}><input className="input mono" type="password" value={pi.tidal.clientSecret ?? ''} onChange={(e) => setPi({ tidal: { ...pi.tidal, clientSecret: e.target.value.trim() || null } })} autoComplete="new-password" spellCheck={false} /></Field>
            </div>
            <h3>{'YouTube / YouTube Music (Google)'}</h3>
            <div className="howto">
              <ol>
                <li>{tr('admin.playlistImport.googleStep1')} <Ext href="https://console.cloud.google.com/apis/library/youtube.googleapis.com">{'console.cloud.google.com'}</Ext></li>
                <li>{tr('admin.playlistImport.googleStep2')} <Ext href="https://console.cloud.google.com/apis/credentials">{'console.cloud.google.com/apis/credentials'}</Ext></li>
                <li>{tr('admin.playlistImport.googleStep3')}</li>
                <li>{tr('admin.playlistImport.googleStep4')}</li>
              </ol>
            </div>
            <div className="form-row">
              <Field label={tr('admin.serverSettings.clientId')}><input className="input mono" value={pi.google.clientId ?? ''} onChange={(e) => setPi({ google: { ...pi.google, clientId: e.target.value.trim() || null } })} autoComplete="off" spellCheck={false} /></Field>
              <Field label={tr('admin.serverSettings.clientSecret')}><input className="input mono" type="password" value={pi.google.clientSecret ?? ''} onChange={(e) => setPi({ google: { ...pi.google, clientSecret: e.target.value.trim() || null } })} autoComplete="new-password" spellCheck={false} /></Field>
            </div>
            <Field label={tr('admin.playlistImport.apiKeyOptional')}><input className="input mono" type="password" value={pi.google.apiKey ?? ''} onChange={(e) => setPi({ google: { ...pi.google, apiKey: e.target.value.trim() || null } })} autoComplete="new-password" spellCheck={false} /></Field>
          </div>
        )}
        {tab === 'sso' && (
          <div className="form-grid">
            <p className="muted">{tr('admin.serverSettings.letPeopleSignIn')}</p>
            <Switch checked={oi.enabled} onChange={(v) => setOi({ enabled: v })} label={tr('admin.serverSettings.enableSingleSignOn')} hint={tr('admin.serverSettings.showsASignIn')} />
            <div className="howto">
              <strong><Icon name="info" size={16} /> {tr('admin.serverSettings.redirectUriToRegister')}</strong>
              <div className="copy-row">
                <code className="mono">{callbackUrl}</code>
                <button type="button" className="btn btn-sm" onClick={() => void copyText(callbackUrl).then((ok) => (ok ? toast.success(tr('admin.serverSettings.copied')) : toast.error(tr('settings.security.copyFailedSelectThe'))))}><Icon name="copy" size={14} /> {tr('admin.serverSettings.copy')}</button>
              </div>
              {!s.publicUrl && <p className="muted" style={{ marginTop: 8 }}>{tr('admin.serverSettings.setAPublicUrl')}</p>}
            </div>
            <Field label={tr('admin.serverSettings.issuerUrl')} hint={tr('admin.serverSettings.theProvidersIssuerVibe')}>
              <input className="input mono" value={oi.issuer ?? ''} onChange={(e) => setOi({ issuer: e.target.value.trim() || null })} placeholder="https://auth.example.com/application/o/vibe/" spellCheck={false} />
            </Field>
            <div className="form-row">
              <Field label={tr('admin.serverSettings.clientId')}><input className="input mono" value={oi.clientId ?? ''} onChange={(e) => setOi({ clientId: e.target.value.trim() || null })} autoComplete="off" spellCheck={false} /></Field>
              <Field label={tr('admin.serverSettings.clientSecret')}><input className="input mono" type="password" value={oi.clientSecret ?? ''} onChange={(e) => setOi({ clientSecret: e.target.value.trim() || null })} autoComplete="new-password" spellCheck={false} /></Field>
            </div>
            <Field label={tr('admin.serverSettings.buttonLabel')}><input className="input" value={oi.buttonLabel} onChange={(e) => setOi({ buttonLabel: e.target.value })} placeholder={tr('admin.serverSettings.signInWithSso')} /></Field>
            <Switch checked={oi.autoCreateUsers} onChange={(v) => setOi({ autoCreateUsers: v })} label={tr('admin.serverSettings.createAccountsOnFirst')} hint={tr('admin.serverSettings.whenOffOnlyPeople')} />
            <div className="form-row form-row-3">
              <Field label={tr('admin.serverSettings.groupsClaim')} hint={tr('admin.serverSettings.usuallyGroups')}><input className="input mono" value={oi.groupsClaim} onChange={(e) => setOi({ groupsClaim: e.target.value })} placeholder="groups" spellCheck={false} /></Field>
              <Field label={tr('admin.serverSettings.adminGroup')} hint={tr('admin.serverSettings.membersBecomeAdministrators')}><input className="input" value={oi.adminGroup ?? ''} onChange={(e) => setOi({ adminGroup: e.target.value.trim() || null })} placeholder="vibe-admins" /></Field>
              <Field label={tr('admin.serverSettings.allowedGroup')} hint={tr('admin.serverSettings.ifSetOnlyMembers')}><input className="input" value={oi.allowedGroup ?? ''} onChange={(e) => setOi({ allowedGroup: e.target.value.trim() || null })} placeholder="vibe-users" /></Field>
            </div>
          </div>
        )}
        {tab === 'dlna' && (
          <div className="form-grid">
            <p className="muted">
              {tr('admin.serverSettings.shareYourLibrariesWith')} <strong>{tr('admin.serverSettings.localNetwork')}</strong>. {tr('admin.serverSettings.findAutomatically')}
            </p>
            <Switch checked={dl.enabled} onChange={(v) => setDl({ enabled: v })} label={tr('admin.serverSettings.enableDlnaServer')} />
            <div className="form-row">
              <Field label={tr('admin.serverSettings.friendlyName')} hint={tr('admin.serverSettings.whatTvsShowIn')}>
                <input className="input" value={dl.friendlyName ?? ''} onChange={(e) => setDl({ friendlyName: e.target.value || null })} placeholder={s.serverName || 'Vibe'} />
              </Field>
              <Field label={tr('admin.serverSettings.browseAsUser')} hint={tr('admin.serverSettings.requiredDlnaHasNo')}>
                <select className="select" value={dl.userId ?? ''} onChange={(e) => setDl({ userId: e.target.value || null })}>
                  <option value="">{tr('admin.serverSettings.chooseAUserDlna')}</option>
                  {(users.data ?? []).filter((u) => !u.disabled || u.id === dl.userId).map((u) => (
                    <option key={u.id} value={u.id}>{u.displayName || u.username}{u.isAdmin ? ` ${tr('admin.serverSettings.admin')}` : ''}{u.maxContentRating ? ` ${tr('admin.serverSettings.upTo', { maxContentRating: u.maxContentRating })}` : ''}</option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="callout-warning">
              <Icon name="alert" size={18} />
              <p>{tr('admin.serverSettings.dlnaHas')} <strong>{tr('admin.serverSettings.noSignIn')}</strong>{tr('admin.serverSettings.anyoneOnYourNetwork')}</p>
            </div>
          </div>
        )}
        {tab === 'webhooks' && (
          <div className="form-grid">
            <p className="muted">{tr('admin.serverSettings.vibePostsAJson')}</p>
            {s.webhooks.map((w, i) => (
              <div key={w.id} className="webhook-card">
                <div className="webhook-head">
                  <input className="input mono" value={w.url} onChange={(e) => setHook(i, { url: e.target.value })} placeholder="https://example.com/hook" />
                  <input type="checkbox" className="switch" checked={w.enabled} onChange={(e) => setHook(i, { enabled: e.target.checked })} aria-label={tr('admin.branding.enabled')} />
                  <button className="btn btn-sm" onClick={() => test(w)} disabled={!w.url || testing === w.id}>{testing === w.id ? <Spinner size={14} /> : <Icon name="zap" size={14} />} {tr('admin.serverSettings.test')}</button>
                  <button className="btn-icon" onClick={() => set({ webhooks: s.webhooks.filter((_, j) => j !== i) })} aria-label={tr('item.remove')}><Icon name="trash" size={16} /></button>
                </div>
                <div className="row-gap">
                  <select className="select" value={w.format ?? 'mediamax'} onChange={(e) => setHook(i, { format: e.target.value as Webhook['format'] })} aria-label={tr('admin.serverSettings.payloadFormat')}>
                    <option value="mediamax">{tr('admin.serverSettings.vibeJson')}</option>
                    <option value="home-assistant">{tr('admin.serverSettings.homeAssistantFlatJson')}</option>
                  </select>
                  {w.format === 'home-assistant' && <span className="muted">{tr('admin.serverSettings.flatPayloadForHas')}</span>}
                </div>
                <div className="event-chips">
                  {EVENTS.map((ev) => (
                    <label key={ev} className={`check-chip ${w.events.includes(ev) ? 'on' : ''}`}>
                      <input type="checkbox" checked={w.events.includes(ev)} onChange={(e) => setHook(i, { events: e.target.checked ? [...w.events, ev] : w.events.filter((x) => x !== ev) })} /> {ev}
                    </label>
                  ))}
                </div>
              </div>
            ))}
            <button className="btn" onClick={() => set({ webhooks: [...s.webhooks, { id: Math.random().toString(36).slice(2, 10), url: '', events: ['playback.start', 'playback.stop'], enabled: true }] })}>
              <Icon name="plus" size={16} /> {tr('admin.serverSettings.addWebhook')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
