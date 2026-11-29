import { useEffect, useState } from 'react';
import type { AudioComforts } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { getDeviceId } from '../api/device';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { initAudioCaps, type AudioCaps } from '../player/audioCaps';
import { HelpLink } from './HelpLink';
import { t as tr, type MessageKey } from '../i18n';

/** "+0.12s" / "−0.30s" (same style as the player's sync menu). */
function formatDelay(ms: number) {
  const r = Math.round(ms / 10) * 10;
  return `${r > 0 ? '+' : r < 0 ? '\u2212' : ''}${Math.abs(r / 1000).toFixed(2)}s`;
}

const TOGGLES = ['nightMode', 'dialogueBoost', 'normalize'] as const;

/** Settings → Playback → Audio: listening comforts (all devices) and this device's lip-sync delay. */
export function AudioSettingsCard() {
  const { user, setUser } = useApp();
  const toast = useToast();
  const [caps, setCaps] = useState<AudioCaps | null>(null);
  useEffect(() => {
    let alive = true;
    void initAudioCaps().then((c) => alive && setCaps(c));
    return () => { alive = false; };
  }, []);
  const deviceId = getDeviceId();
  const comforts: AudioComforts = user?.preferences.audio ?? {};
  const deviceDelay = user?.preferences.audioDevices?.[deviceId]?.delayMs ?? 0;
  const [delay, setDelay] = useState(deviceDelay);
  useEffect(() => setDelay(deviceDelay), [deviceDelay]);

  const save = async (patch: { audio?: AudioComforts; audioDevices?: Record<string, AudioComforts> }) => {
    if (!user) return;
    setUser({ ...user, preferences: { ...user.preferences, ...patch, audioDevices: { ...(user.preferences.audioDevices ?? {}), ...(patch.audioDevices ?? {}) } } });
    try {
      setUser(await api.auth.updateMe({ preferences: patch }));
    } catch (e) {
      setUser(user);
      toast.error(e);
    }
  };
  const saveDelay = () => delay !== deviceDelay && void save({ audioDevices: { [deviceId]: delay ? { delayMs: delay } : {} } });

  return (
    <div className="settings-card audio-settings" id="audio">
      <h2>{tr('item.audio')} <HelpLink slug="audio" label={tr('item.audio')} /></h2>
      {TOGGLES.map((key) => (
        <button key={key} type="button" role="switch" aria-checked={!!comforts[key]} className="audio-toggle" onClick={() => void save({ audio: { ...comforts, [key]: !comforts[key] } })}>
          <span>{tr(`settings.audio.${key}` as MessageKey)}<small>{tr(`settings.audio.${key}.hint` as MessageKey)}</small></span>
          <i className="audio-switch" aria-hidden="true" />
        </button>
      ))}
      <div className="audio-delay-row">
        <label htmlFor="audio-lipsync">{tr('settings.audio.lipSyncOnThis')}</label>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDelay((d) => Math.max(-2000, d - 10))} aria-label={tr('settings.audio.soundEarlier')}>−</button>
        <output aria-live="polite">{formatDelay(delay)}</output>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDelay((d) => Math.min(2000, d + 10))} aria-label={tr('settings.audio.soundLater')}>+</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={saveDelay} disabled={delay === deviceDelay}>{tr('settings.audio.save')}</button>
        <input
          id="audio-lipsync"
          type="range"
          min={-2000}
          max={2000}
          step={10}
          value={delay}
          onChange={(e) => setDelay(Number(e.target.value))}
          onPointerUp={saveDelay}
          onKeyUp={saveDelay}
        />
      </div>
      <p className="audio-note">
        {tr('settings.audio.delayNote')} <em>{tr('settings.audio.earlier')}</em> {tr('settings.audio.isShiftedByThe')}
      </p>
      {caps && (
        <dl className="kv">
          <dt>{tr('settings.audio.speakers')}</dt><dd>{caps.maxAudioChannels >= 8 ? '7.1' : caps.maxAudioChannels >= 6 ? '5.1' : tr('settings.audio.stereo')} ({tr('settings.audio.channelsReported', { count: caps.maxAudioChannels })})</dd>
          <dt>{tr('settings.audio.surroundFormats')}</dt><dd>{[caps.audioCodecs.includes('eac3') && 'Dolby Digital Plus', caps.audioCodecs.includes('ac3') && 'Dolby Digital', caps.atmos && 'Dolby Atmos'].filter(Boolean).join(', ') || 'None — surround tracks are converted to AAC by the server'}</dd>
          <dt>{tr('settings.audio.effects')}</dt><dd>{caps.webAudioFx ? tr('settings.audio.appliedInThisBrowser') : tr('settings.audio.appliedByTheServer')}</dd>
        </dl>
      )}
    </div>
  );
}
