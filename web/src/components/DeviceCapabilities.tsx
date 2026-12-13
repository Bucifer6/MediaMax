import { Fragment, useEffect, useState } from "react";
import { dolbyVisionOverride, initCapabilities, liveDecodeOnThisDevice, setDolbyVisionOverride, setLiveDecodeOnThisDevice, type DolbyVisionOverride, type VideoCaps } from '../player/capabilities';
import { detectDeviceProfile } from '../player/deviceProfile';
import { REMOTE_HELP } from '../tv/spatial';
import { RangeBadge } from './HdrBadge';
import { HelpLink } from './HelpLink';
import { Switch } from './ui';
import { useApp } from '../state/app';
import { t as tr } from '../i18n';

/**
 * Settings → Playback: what this device's player (our hls.js/MSE engine) can play, and on TVs "Decode live TV on this
 * device" (kept on this device: capabilities.ts liveDecodeCapabilities) and the remote keys.
 */
export function DeviceCapabilitiesCard() {
  const { features, user } = useApp();
  const [caps, setCaps] = useState<VideoCaps | null>(null);
  const [dvOverride, setDvOverride] = useState<DolbyVisionOverride>(dolbyVisionOverride);
  const [liveDecode, setLiveDecode] = useState(liveDecodeOnThisDevice);
  useEffect(() => {
    let alive = true;
    void initCapabilities().then((c) => alive && setCaps(c));
    return () => { alive = false; };
  }, [dvOverride]);
  const changeDv = (v: DolbyVisionOverride) => {
    setDolbyVisionOverride(v);
    setCaps(null);
    setDvOverride(v);
  };
  const profile = caps ? detectDeviceProfile() : null;
  const r = caps?.videoRange;
  const tv = typeof document !== 'undefined' && document.documentElement.classList.contains('tv');
  const liveTv = features.liveTv && (user?.allowLiveTv ?? true);
  return (
    <div className="settings-card">
      <h2>{tr('settings.thisDevice')} <HelpLink slug="hdr-dolby-vision" label={tr('settings.deviceCaps.hdrAndDolbyVision')} /></h2>
      {!caps ? <p className="muted">{tr('settings.deviceCaps.checkingWhatThisDevice')}</p> : (
        <dl className="kv">
          <dt>HDR</dt>
          <dd>
            {r?.hdr10 || r?.hlg || r?.dolbyVision ? (
              <span className="media-badges">
                {r.dolbyVision && <RangeBadge format="dolbyvision" label={tr('web.deviceCapabilities.dolbyVision', { value: r.dolbyVisionProfiles?.join(', ') ?? '' })} />}
                {r.hdr10Plus && <RangeBadge format="hdr10plus" />}
                {r.hdr10 && <RangeBadge format="hdr10" />}
                {r.hlg && <RangeBadge format="hlg" />}
              </span>
            ) : tr('web.deviceCapabilities.sdrOnlyHdrVideos')}
            {r?.hdrDisplay ? tr('settings.deviceCaps.hdrDisplay') : ''}
          </dd>
          <dt><label htmlFor="dv-override">{tr('settings.deviceCaps.dolbyVision')}</label></dt>
          <dd>
            <select id="dv-override" className="select" value={dvOverride} onChange={(e) => changeDv(e.target.value as DolbyVisionOverride)}>
              <option value="auto">{tr('settings.deviceCaps.autoDetect')}</option>
              <option value="yes">{tv ? tr('settings.deviceCaps.yesTv') : tr('settings.deviceCaps.yesDevice')}</option>
              <option value="no">{tr('settings.deviceCaps.noPlayTheHdr10')}</option>
            </select>
            <span className="muted"> {dvOverride === 'auto'
              ? r?.dolbyVision ? tr('settings.deviceCaps.detectedProfiles', { list: r.dolbyVisionProfiles?.join(', ') ?? '' }) : tr('settings.deviceCaps.notDetected')
              : tr('settings.deviceCaps.setByYou')}</span>
            <p className="muted small">
              {tr('settings.deviceCaps.manyLgTvs2018')}
            </p>
          </dd>
          <dt>{tr('settings.deviceCaps.videoCodecs')}</dt><dd>{profile?.videoCodecs?.join(', ').toUpperCase() || '—'}{caps.tenBitCodecs.length ? ` ${tr('web.deviceCapabilities.10Bit', { value: caps.tenBitCodecs.join(', ').toUpperCase() })}` : ''}</dd>
          <dt>{tr('settings.deviceCaps.audioCodecs')}</dt><dd>{profile?.audioCodecs?.join(', ').toUpperCase() || '—'}</dd>
          <dt>{tr('settings.deviceCaps.maxResolution')}</dt><dd>{caps.maxHeight ? `${caps.maxHeight}p` : profile?.maxWidth ? tr('settings.deviceCaps.pxWide', { n: profile.maxWidth }) : '—'}</dd>
          <dt>{tr('settings.deviceCaps.player')}</dt><dd>{profile?.player === 'html5' ? tr('settings.deviceCaps.playerHtml5') : tr('settings.deviceCaps.playerOn', { platform: caps.platform === 'tizen' ? 'Samsung Tizen' : caps.platform === 'webos' ? 'LG webOS' : caps.platform === 'vidaa' ? 'Hisense VIDAA' : caps.platform })}</dd>
        </dl>
      )}
      {tv && liveTv && (
        // Off: the server deinterlaces tuner channels for this player. Starts off on Samsung, LG and Hisense TVs (capabilities.ts liveDecodeOnThisDevice).
        <Switch
          checked={liveDecode}
          onChange={(v) => {
            setLiveDecodeOnThisDevice(v);
            setLiveDecode(v);
          }}
          label={tr('settings.liveDecode.label')}
          hint={tr('settings.liveDecode.hint')}
        />
      )}
      {tv && (
        <>
          <h3>{tr('settings.deviceCaps.remoteControl')} <HelpLink slug="remote-buttons" label={tr('settings.deviceCaps.remoteControlButtons')} /></h3>
          <dl className="kv remote-help">
            {REMOTE_HELP.map((k) => <Fragment key={k.keys}><dt>{k.keys}</dt><dd>{k.action}</dd></Fragment>)}
          </dl>
        </>
      )}
    </div>
  );
}
