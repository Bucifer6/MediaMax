import { useState, type FormEvent } from 'react';
import type { CreateLiveSourceRequest, DiscoveredTuner, LiveSource, LiveSourceOptions, LiveSourceType, TestSourceResponse } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { Icon, type IconName } from './Icon';
import { Field, Spinner, Switch } from './ui';
import { formatDate } from '../utils/format';
import { t as tr } from '../i18n';

const ACCOUNT_STATUS: Record<string, () => string> = {
  active: () => tr('web.sourceForm.accountStatus.active'), expired: () => tr('web.sourceForm.accountStatus.expired'),
  banned: () => tr('web.sourceForm.accountStatus.banned'), disabled: () => tr('web.sourceForm.accountStatus.disabled'),
};
/** The provider's account status (Xtream sends English words such as "Active"); an unknown one is shown as sent. */
const accountStatusLabel = (status: string) => ACCOUNT_STATUS[status.toLowerCase()]?.() ?? status;

export function AccountInfo({ info }: { info: NonNullable<LiveSource['accountInfo']> }) {
  const expires = info.expiresAt ? new Date(info.expiresAt) : null;
  const days = expires ? Math.round((expires.getTime() - Date.now()) / 86400000) : null;
  return (
    <div className="account-info">
      <span className={`badge ${info.status.toLowerCase() === 'active' ? 'badge-success' : 'badge-warning'}`}>{accountStatusLabel(info.status)}</span>
      {info.isTrial && <span className="badge badge-accent">{tr('web.sourceForm.trial')}</span>}
      <span>
        <Icon name="users" size={14} /> {tr('web.sourceForm.connections', { value: info.activeConnections, max: info.maxConnections })}
      </span>
      <span className={days != null && days < 7 ? 'text-warning' : ''}>
        <Icon name="calendar" size={14} /> {expires ? `${tr('web.sourceForm.expires', { value: formatDate(info.expiresAt) })}${days != null ? ` (${days < 0 ? tr('web.sourceForm.expired') : tr('web.sourceForm.daysShort', { value: days })})` : ''}` : tr('web.sourceForm.noExpiry')}
      </span>
    </div>
  );
}

/** Hardware tuners and set-top boxes: always restreamed, device info instead of an IPTV account. */
export const TUNER_TYPES: LiveSourceType[] = ['tvheadend', 'satip', 'enigma2'];
export const isTuner = (t: LiveSourceType) => TUNER_TYPES.includes(t);

export const SOURCE_TYPES: { value: LiveSourceType; label: string; hint: string; icon: IconName }[] = [
  { value: 'xtream', get label() { return tr('web.sourceForm.xtreamCodes'); }, get hint() { return tr('web.sourceForm.liveVodSeries'); }, icon: 'zap' },
  { value: 'm3u', get label() { return tr('web.sourceForm.m3uPlaylist'); }, get hint() { return tr('web.sourceForm.anyIptvPlaylist'); }, icon: 'list' },
  { value: 'hdhomerun', get label() { return tr('admin.guideAdmin.hdhomerun'); }, get hint() { return tr('web.sourceForm.antennaCableTuner'); }, icon: 'antenna' },
  { value: 'tvheadend', get label() { return tr('web.sourceForm.tvheadend'); }, get hint() { return tr('web.sourceForm.dvbBackendServer'); }, icon: 'server' },
  { value: 'satip', get label() { return tr('web.sourceForm.satIp'); }, get hint() { return tr('web.sourceForm.octopusFritzBoxCable'); }, icon: 'globe' },
  { value: 'enigma2', get label() { return tr('web.sourceForm.enigma2'); }, get hint() { return tr('web.sourceForm.vuDreamboxOpenwebif'); }, icon: 'monitor' },
];
export const sourceTypeInfo = (t: LiveSourceType) => SOURCE_TYPES.find((x) => x.value === t) ?? SOURCE_TYPES[1]!;

const URL_LABEL: Partial<Record<LiveSourceType, string>> = { get xtream() { return tr('web.sourceForm.portalUrl'); }, get m3u() { return tr('web.sourceForm.playlistUrl'); }, get hdhomerun() { return tr('web.sourceForm.deviceUrl'); }, get tvheadend() { return tr('web.sourceForm.tvheadendUrl'); }, get satip() { return tr('admin.guideAdmin.deviceAddress'); }, get enigma2() { return tr('web.sourceForm.receiverUrl'); } };
const URL_HINT: Partial<Record<LiveSourceType, string>> = {
  xtream: 'http://provider.example:8080', m3u: 'https://…/playlist.m3u', hdhomerun: 'http://192.168.1.50', tvheadend: 'http://192.168.1.10:9981', satip: 'http://192.168.178.1', enigma2: 'http://192.168.1.20',
};
const FRITZ_LISTS = [
  { id: 'tvhd', get label() { return tr('web.sourceForm.tvHd'); } },
  { id: 'tvsd', get label() { return tr('web.sourceForm.tvSd'); } },
  { id: 'radio', get label() { return tr('web.sourceForm.radio'); } },
];

function Discover({ kind, onPick }: { kind: 'satip' | 'hdhomerun'; onPick: (d: DiscoveredTuner) => void }) {
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<DiscoveredTuner[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      setFound((await api.livetv.discoverTuners()).filter((d) => d.kind === kind));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="tuner-discover">
      <button type="button" className="btn btn-sm" onClick={run} disabled={busy}>
        {busy ? <Spinner size={14} /> : <Icon name="search" size={14} />} {tr('web.sourceForm.find')} {kind === 'satip' ? tr('web.sourceForm.satIpServers') : tr('web.sourceForm.hdhomerunTuners')} {tr('web.sourceForm.onTheNetwork')}
      </button>
      {err && <span className="text-warning">{err}</span>}
      {found && !found.length && <span className="muted">{tr('web.sourceForm.nothingFoundDiscoveryNeeds')}</span>}
      {found?.map((d) => (
        <button type="button" key={(d.deviceId ?? '') + d.address} className="check-chip" onClick={() => onPick(d)}>
          <Icon name={kind === 'satip' ? 'globe' : 'antenna'} size={14} /> <strong>{d.name}</strong>
          <span className="muted">{d.address.replace(/^https?:\/\//, '')}{d.tunerCount ? ` ${tr('web.sourceForm.tuners', { tunerCount: d.tunerCount })}` : ''}{d.capabilities ? ` · ${d.capabilities}` : ''}</span>
        </button>
      ))}
    </div>
  );
}

export function SourceForm({ initial, onSaved, onCancel, compact }: { initial?: LiveSource; onSaved: (s: LiveSource) => void; onCancel?: () => void; compact?: boolean }) {
  const toast = useToast();
  const [f, setF] = useState<CreateLiveSourceRequest>({
    name: initial?.name ?? '',
    type: initial?.type ?? 'xtream',
    url: initial?.url ?? '',
    username: initial?.username ?? '',
    password: initial?.password ? '' : '',
    epgUrl: initial?.epgUrl ?? '',
    enabled: initial?.enabled ?? true,
    proxyStreams: initial?.proxyStreams ?? true,
    importVod: initial?.importVod ?? true,
    importSeries: initial?.importSeries ?? true,
    userAgent: initial?.userAgent ?? '',
    refreshIntervalHours: initial?.refreshIntervalHours ?? 12,
  });
  const [opts, setOpts] = useState<LiveSourceOptions>(initial?.options ?? {});
  const [test, setTest] = useState<TestSourceResponse | null>(null);
  const [testing, setTesting] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof CreateLiveSourceRequest>(k: K, v: CreateLiveSourceRequest[K]) => setF((x) => ({ ...x, [k]: v }));
  const setOpt = <K extends keyof LiveSourceOptions>(k: K, v: LiveSourceOptions[K]) => setOpts((x) => ({ ...x, [k]: v }));
  const tuner = isTuner(f.type);
  const hasLogin = f.type === 'xtream' || f.type === 'tvheadend' || f.type === 'enigma2';

  const payload = (): CreateLiveSourceRequest => {
    const p: CreateLiveSourceRequest = {
      ...f,
      name: f.name || sourceTypeInfo(f.type).label,
      username: f.username || null,
      epgUrl: f.epgUrl || null,
      userAgent: f.userAgent || null,
    };
    if (tuner) p.options = opts;
    // Leave the stored password untouched when editing and the field is blank.
    if (initial && !f.password) delete p.password;
    else p.password = f.password || null;
    return p;
  };

  const runTest = async () => {
    setTesting(true);
    setTest(null);
    try {
      const r = await api.livetv.testSource({ ...payload(), ...(initial ? { sourceId: initial.id } : {}) });
      setTest(r);
      if (r.ok && f.type === 'tvheadend' && r.profiles?.length && !opts.profile) setOpt('profile', r.profiles.includes('pass') ? 'pass' : r.profiles[0]);
    } catch (e) {
      setTest({ ok: false, message: (e as Error).message });
    } finally {
      setTesting(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const s = initial ? await api.livetv.updateSource(initial.id, payload()) : await api.livetv.createSource(payload());
      toast.success(initial ? tr('web.sourceForm.sourceUpdated') : tr('web.sourceForm.sourceAddedImportingChannels'));
      onSaved(s);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  const pickDevice = (d: DiscoveredTuner) => {
    set('url', d.address);
    if (!f.name) set('name', d.name);
    if (d.kind === 'satip') setOpts((x) => ({ ...x, descriptionUrl: d.descriptionUrl, satipMode: d.isFritzBox ? 'fritzbox' : x.satipMode ?? 'm3u' }));
  };

  const bouquets = test?.bouquets ?? [];
  const selectedBouquets = opts.bouquets ?? [];
  const toggleBouquet = (ref: string) => setOpt('bouquets', selectedBouquets.includes(ref) ? selectedBouquets.filter((b) => b !== ref) : [...selectedBouquets, ref]);
  const fritzLists = opts.fritzLists?.length ? opts.fritzLists : ['tvhd', 'tvsd'];
  const satipMode = opts.satipMode ?? 'm3u';

  return (
    <form onSubmit={submit} className="form-grid">
      {!initial && (
        <div className="type-picker">
          {SOURCE_TYPES.map((t) => (
            <button type="button" key={t.value} className={`type-option ${f.type === t.value ? 'active' : ''}`} onClick={() => { set('type', t.value); setTest(null); }}>
              <Icon name={t.icon} size={24} />
              <span>{t.label}</span>
              <small>{t.hint}</small>
            </button>
          ))}
        </div>
      )}
      {(f.type === 'satip' || f.type === 'hdhomerun') && <Discover kind={f.type} onPick={pickDevice} />}
      <div className="form-row">
        <Field label={tr('settings.profiles.name')}>
          <input className="input" value={f.name} onChange={(e) => set('name', e.target.value)} placeholder={tuner ? sourceTypeInfo(f.type).label : tr('web.sourceForm.myIptv')} />
        </Field>
        <Field label={URL_LABEL[f.type] ?? 'URL'} hint={f.type === 'enigma2' ? tr('web.sourceForm.openwebifAddressStreamsCome') : f.type === 'satip' ? tr('web.sourceForm.ipAddressOfThe') : undefined}>
          <input className="input" value={f.url} onChange={(e) => set('url', e.target.value)} required placeholder={URL_HINT[f.type]} />
        </Field>
      </div>
      {hasLogin && (
        <div className="form-row">
          <Field label={tr('settings.security.username')} hint={f.type === 'xtream' ? undefined : tr('web.sourceForm.optionalOnlyIfThe')}>
            <input className="input" value={f.username ?? ''} onChange={(e) => set('username', e.target.value)} autoComplete="off" />
          </Field>
          <Field label={tr('settings.password')} hint={initial?.password ? tr('web.sourceForm.leaveBlankToKeep') : undefined}>
            <input className="input" type="password" value={f.password ?? ''} onChange={(e) => set('password', e.target.value)} autoComplete="new-password" placeholder={initial?.password ? '••••' : ''} />
          </Field>
        </div>
      )}

      {f.type === 'tvheadend' && (
        <div className="form-row">
          <Field label={tr('web.sourceForm.streamProfile')} hint={tr('web.sourceForm.passSendsTheUntouched')}>
            {test?.profiles?.length ? (
              <select className="select" value={opts.profile ?? 'pass'} onChange={(e) => setOpt('profile', e.target.value)}>
                {test.profiles.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            ) : (
              <input className="input" value={opts.profile ?? ''} onChange={(e) => setOpt('profile', e.target.value)} placeholder="pass" />
            )}
          </Field>
          <Field label={tr('web.sourceForm.authentication')}>
            <select className="select" value={opts.authType ?? 'auto'} onChange={(e) => setOpt('authType', e.target.value as LiveSourceOptions['authType'])}>
              <option value="auto">{tr('web.sourceForm.automaticDigestOrPlain')}</option>
              <option value="digest">{tr('web.sourceForm.digest')}</option>
              <option value="basic">{tr('web.sourceForm.plainBasic')}</option>
            </select>
          </Field>
        </div>
      )}

      {f.type === 'satip' && (
        <>
          <Field label={tr('web.sourceForm.channelList')}>
            <div className="chip-row">
              <label className={`check-chip ${satipMode === 'fritzbox' ? 'on' : ''}`}>
                <input type="radio" name="satip-mode" checked={satipMode === 'fritzbox'} onChange={() => setOpt('satipMode', 'fritzbox')} /> {tr('web.sourceForm.fritzBoxBuiltIn')}
              </label>
              <label className={`check-chip ${satipMode === 'm3u' ? 'on' : ''}`}>
                <input type="radio" name="satip-mode" checked={satipMode === 'm3u'} onChange={() => setOpt('satipMode', 'm3u')} /> {tr('web.sourceForm.m3uWithSatGt')}
              </label>
            </div>
          </Field>
          {satipMode === 'fritzbox' ? (
            <Field label={tr('web.sourceForm.fritzBoxLists')} hint={tr('web.sourceForm.runTheCableChannel')}>
              <div className="chip-row">
                {FRITZ_LISTS.map((l) => (
                  <label key={l.id} className={`check-chip ${fritzLists.includes(l.id) ? 'on' : ''}`}>
                    <input type="checkbox" checked={fritzLists.includes(l.id)} onChange={() => setOpt('fritzLists', fritzLists.includes(l.id) ? fritzLists.filter((x) => x !== l.id) : [...fritzLists, l.id])} /> {l.label}
                  </label>
                ))}
              </div>
            </Field>
          ) : (
            <Field label={tr('web.sourceForm.channelListUrl')} hint={tr('web.sourceForm.channelListUrlHint')}>
              <input className="input" value={opts.playlistUrl ?? ''} onChange={(e) => setOpt('playlistUrl', e.target.value)} placeholder="https://…/astra19.2.m3u" />
            </Field>
          )}
          <div className="form-row">
            <Field label={tr('web.sourceForm.rtspTransport')} hint={tr('web.sourceForm.fritzBoxOnlyStreams')}>
              <select className="select" value={opts.rtspTransport ?? ''} onChange={(e) => setOpt('rtspTransport', (e.target.value || null) as LiveSourceOptions['rtspTransport'])}>
                <option value="">{tr('settings.automatic')}</option>
                <option value="tcp">{tr('web.sourceForm.tcpInterleaved')}</option>
                <option value="udp">{tr('web.sourceForm.udp')}</option>
              </select>
            </Field>
            <Field label={tr('web.sourceForm.deviceDescriptionUrl')} hint={tr('web.sourceForm.filledInByDiscovery')}>
              <input className="input" value={opts.descriptionUrl ?? ''} onChange={(e) => setOpt('descriptionUrl', e.target.value)} placeholder="http://192.168.178.1:49000/satipdesc.xml" />
            </Field>
          </div>
        </>
      )}

      {f.type === 'enigma2' && (
        <>
          <Field label={tr('web.sourceForm.bouquets')} hint={bouquets.length ? tr('web.sourceForm.channelsOfTheTicked') : tr('web.sourceForm.testTheConnectionTo')}>
            {bouquets.length ? (
              <div className="chip-row">
                {bouquets.map((b) => (
                  <label key={b.ref} className={`check-chip ${selectedBouquets.includes(b.ref) ? 'on' : ''}`}>
                    <input type="checkbox" checked={selectedBouquets.includes(b.ref)} onChange={() => toggleBouquet(b.ref)} /> {b.name}
                  </label>
                ))}
              </div>
            ) : (
              <p className="muted">{selectedBouquets.length ? tr('web.sourceForm.bouquetSSelected', { selectedBouquets: selectedBouquets.length }) : tr('web.sourceForm.firstBouquet')}</p>
            )}
          </Field>
          <div className="form-row">
            <Field label={tr('web.sourceForm.streamingPort')}>
              <input className="input" type="number" min={1} max={65535} value={(opts.useTranscoding ? opts.transcodePort : opts.streamPort) ?? ''} placeholder={opts.useTranscoding ? '8002' : '8001'}
                onChange={(e) => setOpt(opts.useTranscoding ? 'transcodePort' : 'streamPort', e.target.value ? Number(e.target.value) : null)} />
            </Field>
            <Field label={tr('web.sourceForm.guideDays')}>
              <input className="input" type="number" min={1} max={14} value={opts.guideDays ?? ''} placeholder="7" onChange={(e) => setOpt('guideDays', e.target.value ? Number(e.target.value) : null)} />
            </Field>
          </div>
          <div className="switch-group">
            <Switch checked={!!opts.streamAuth} onChange={(v) => setOpt('streamAuth', v)} label={tr('web.sourceForm.streamAuthentication')} hint={tr('web.sourceForm.turnOnWhenOpenwebifs')} />
            <Switch checked={!!opts.useTranscoding} onChange={(v) => setOpt('useTranscoding', v)} label={tr('web.sourceForm.useTheReceiversTranscoding')} hint={tr('web.sourceForm.boxesWithAHardware')} />
          </div>
        </>
      )}

      {tuner && (
        <Field label={tr('admin.users.maxSimultaneousStreams')} hint={tr('web.sourceForm.defaultTheNumberOf')}>
          <input className="input" type="number" min={1} max={64} value={opts.maxStreams ?? ''} placeholder={test?.tunerCount ? String(test.tunerCount) : initial?.tunerCount ? String(initial.tunerCount) : tr('player.auto')} onChange={(e) => setOpt('maxStreams', e.target.value ? Number(e.target.value) : null)} />
        </Field>
      )}

      {f.type !== 'hdhomerun' && (
        <Field label={tr('web.sourceForm.epgXmltvUrl')} hint={f.type === 'xtream' ? tr('web.sourceForm.optionalDefaultsToThe') : f.type === 'tvheadend' || f.type === 'enigma2' ? tr('web.sourceForm.optionalTheDevicesOwn') : f.type === 'satip' ? tr('web.sourceForm.optionalOrAddAn') : tr('web.sourceForm.optional')}>
          <input className="input" value={f.epgUrl ?? ''} onChange={(e) => set('epgUrl', e.target.value)} placeholder="https://…/epg.xml.gz" />
        </Field>
      )}
      {!compact && (
        <div className="form-row">
          <Field label={tr('web.sourceForm.userAgentOverride')}>
            <input className="input" value={f.userAgent ?? ''} onChange={(e) => set('userAgent', e.target.value)} placeholder={tr('item.default')} />
          </Field>
          <Field label={tr('admin.guideAdmin.refreshEveryHours')}>
            <input className="input" type="number" min={1} max={168} value={f.refreshIntervalHours ?? 12} onChange={(e) => set('refreshIntervalHours', Number(e.target.value))} />
          </Field>
        </div>
      )}
      <div className="switch-group">
        {f.type === 'xtream' && <Switch checked={!!f.importVod} onChange={(v) => set('importVod', v)} label={tr('web.sourceForm.importVodMovies')} hint={tr('web.sourceForm.createsABrowsableMovie')} />}
        {f.type === 'xtream' && <Switch checked={!!f.importSeries} onChange={(v) => set('importSeries', v)} label={tr('web.sourceForm.importSeries')} hint={tr('web.sourceForm.createsABrowsableTv')} />}
        {!tuner && <Switch checked={!!f.proxyStreams} onChange={(v) => set('proxyStreams', v)} label={tr('web.sourceForm.restreamThroughVibe')} hint={tr('web.sourceForm.hidesProviderCredentialsEnables')} />}
        {!compact && <Switch checked={!!f.enabled} onChange={(v) => set('enabled', v)} label={tr('admin.branding.enabled')} />}
      </div>
      {test && (
        <div className={`test-result ${test.ok ? 'ok' : 'fail'}`}>
          <Icon name={test.ok ? 'checkCircle' : 'alert'} size={20} />
          <div>
            <strong>{test.ok ? tr('web.sourceForm.connectionSuccessful') : tr('web.sourceForm.connectionFailed')}</strong>
            <p>{test.message}</p>
            {test.ok && (
              <p className="muted">
                {[test.liveCount != null && `${test.liveCount} live channels`, test.tunerCount != null && `${test.tunerCount} tuners`, test.vodCount != null && `${test.vodCount} movies`, test.seriesCount != null && `${test.seriesCount} series`].filter(Boolean).join(' · ')}
              </p>
            )}
            {test.deviceInfo?.tuners.length ? <p className="muted">{test.deviceInfo.tuners.join(' · ')}</p> : null}
            {test.warnings?.map((w) => <p key={w} className="text-warning">{w}</p>)}
            {test.accountInfo && <AccountInfo info={test.accountInfo} />}
          </div>
        </div>
      )}
      <div className="form-actions">
        {onCancel && <button type="button" className="btn btn-ghost" onClick={onCancel}>{tr('player.cancel')}</button>}
        <button type="button" className="btn" onClick={runTest} disabled={testing || !f.url}>
          {testing ? <Spinner size={16} /> : <Icon name="zap" size={16} />} {tr('admin.serverImport.testConnection')}
        </button>
        <button className="btn btn-primary" disabled={busy || !f.url}>{busy ? <Spinner size={18} /> : initial ? tr('settings.audio.save') : tr('web.sourceForm.addSource')}</button>
      </div>
    </form>
  );
}
