/**
 * Settings → Playback: the Radio Host (a presenter for anything you play) and Your DJ (commentary, play rules).
 */
import { useEffect, useRef, useState } from 'react';
import type { DjStatus } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { Field, Segmented, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { EnforcedChips, openPlayRules, useDjPrefsSave, useRulePresets } from '../components/PlayRules';
import { createHostVoice, deviceVoices, type HostVoice } from '../player/radioHost';
import { DEVICE_VOICE, radioHostPrefs, yourDjCommentary, type HostChattiness, type RadioHostCategories, type DjRules, type YourDjCommentary } from '../player/djTypes';
import { rulesSummary } from '../player/djRules';
import { useMusic } from '../player/music';
import { t as tr } from '../i18n';
import '../styles/yourdj.css';

const LEVELS: { value: HostChattiness; label: string; title: string }[] = [
  { value: 'off', get label() { return tr('player.off'); }, get title() { return tr('settings.radioHost.noHost'); } },
  { value: 'intros', get label() { return tr('settings.radioHost.justIntros'); }, get title() { return tr('settings.radioHost.aFewWordsAbout'); } },
  { value: 'light', get label() { return tr('settings.light'); }, get title() { return tr('settings.radioHost.introsPlusTheOccasional'); } },
  { value: 'chatty', get label() { return tr('settings.radioHost.chatty'); }, get title() { return tr('settings.radioHost.moreOftenWithA'); } },
];
const CATEGORIES: { key: keyof RadioHostCategories; label: string; hint: string }[] = [
  { key: 'announce', get label() { return tr('settings.radioHost.songAnnouncements'); }, get hint() { return tr('settings.radioHost.thatWasUpNext'); } },
  { key: 'facts', get label() { return tr('settings.radioHost.musicFacts'); }, get hint() { return tr('settings.radioHost.fromYourLibrarysOwn'); } },
  { key: 'jokes', get label() { return tr('settings.radioHost.jokes'); }, get hint() { return tr('settings.radioHost.aLightOneNow'); } },
  { key: 'weather', get label() { return tr('settings.radioHost.weather'); }, get hint() { return tr('settings.radioHost.needsALocationSet'); } },
  { key: 'time', get label() { return tr('settings.radioHost.timeChecks'); }, get hint() { return tr('settings.radioHost.nearTheTopAnd'); } },
  { key: 'stats', get label() { return tr('settings.radioHost.yourListeningStats'); }, get hint() { return tr('settings.radioHost.yourMostPlayedThis'); } },
];
const COMMENTARY: { value: YourDjCommentary; label: string }[] = [{ value: 'off', get label() { return tr('player.off'); } }, { value: 'intros', get label() { return tr('settings.skip.intro'); } }, { value: 'full', get label() { return tr('settings.full'); } }];

function useDjStatus() {
  const [s, setS] = useState<DjStatus | null>(null);
  useEffect(() => {
    api.dj.status().then(setS).catch(() => setS(null));
  }, []);
  return s;
}

/** Device voices load asynchronously in most browsers. */
function useDeviceVoices() {
  const [list, setList] = useState(deviceVoices);
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const up = () => setList(deviceVoices());
    window.speechSynthesis.addEventListener?.('voiceschanged', up);
    up();
    return () => window.speechSynthesis.removeEventListener?.('voiceschanged', up);
  }, []);
  return list;
}

export function RadioHostSettings() {
  const { user } = useApp();
  const save = useDjPrefsSave();
  const status = useDjStatus();
  const m = useMusic();
  const host = radioHostPrefs(user?.preferences);
  const voices = useDeviceVoices();
  const on = host.chattiness !== 'off';
  const serverVoice = !!status?.ai?.serverVoice;
  const sample = useRef<HostVoice | null>(null);
  const [playing, setPlaying] = useState(false);
  const set = (patch: Partial<typeof host>) => {
    const next = { ...host, ...patch };
    void save({ radioHost: { ...next, enabled: next.chattiness !== 'off' } });
  };
  const hear = async () => {
    sample.current?.stop();
    if (playing) return setPlaying(false);
    const ctl = new AbortController();
    const text = user?.displayName ? tr('settings.radioHost.sampleNamed', { name: user.displayName.split(' ')[0] }) : tr('settings.radioHost.sample');
    const v = await createHostVoice({ id: 'sample', kind: 'frontsell', text, placement: 'gap', maxMs: 8000, audioUrl: null, durationMs: null }, host.voice === null || host.voice === undefined ? DEVICE_VOICE : host.voice, ctl.signal);
    if (!v) return;
    sample.current = v;
    setPlaying(true);
    void v.play(0.9).catch(() => {}).finally(() => setPlaying(false));
  };
  useEffect(() => () => sample.current?.stop(), []);
  return (
    <div className="settings-card host-settings" id="radio-host">
      <h2><Icon name="antenna" size={20} /> {tr('settings.radioHost.radioHost')}</h2>
      <p className="muted">{tr('settings.radioHost.likeListeningToThe')}</p>
      <Segmented label={tr('settings.radioHost.radioHost')} value={host.chattiness} onChange={(v) => set({ chattiness: v })} options={LEVELS} className="host-levels" />
      <div className={`switch-group host-cats ${on ? '' : 'is-off'}`} aria-disabled={!on}>
        {CATEGORIES.map((c) => (
          <Switch key={c.key} checked={host.categories[c.key]} disabled={!on || (c.key === 'weather' && status?.ai?.weather === false)} onChange={(v) => set({ categories: { ...host.categories, [c.key]: v } })} label={c.label}
            hint={c.key === 'weather' && status?.ai?.weather === false ? tr('settings.radioHost.noWeatherLocation') : c.hint} />
        ))}
      </div>
      <div className="form-row">
        <Field label={tr('settings.radioHost.voice')} hint={serverVoice ? (status?.ai?.hostName ? tr('settings.radioHost.voiceAutoNamed', { name: status.ai.hostName }) : tr('settings.radioHost.voiceAuto')) : tr('settings.radioHost.voiceDeviceOnly')}>
          <span className="host-voice-row">
            <select className="select" value={host.voice ?? ''} onChange={(e) => set({ voice: e.target.value || null })} disabled={!on && !m.yourDj}>
              <option value="">{serverVoice ? tr('settings.radioHost.automaticServerVoice') : tr('settings.radioHost.automaticThisDevice')}</option>
              <option value={DEVICE_VOICE}>{tr('settings.radioHost.thisDevicesVoice')}</option>
              {voices.length > 0 && (
                <optgroup label={tr('settings.radioHost.deviceVoices')}>
                  {voices.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </optgroup>
              )}
            </select>
            <button type="button" className="btn btn-sm" onClick={() => void hear()} disabled={!voices.length && !('speechSynthesis' in window)}>
              <Icon name={playing ? 'stop' : 'play'} size={14} /> {playing ? tr('settings.downloadRules.stop') : tr('settings.radioHost.hearIt')}
            </button>
          </span>
        </Field>
      </div>
      <Switch checked={m.host.muted} onChange={(v) => m.host.setMuted(v)} label={tr('settings.radioHost.muteTheHostOn')} hint={tr('settings.radioHost.keepsYourChoiceAbove')} />
    </div>
  );
}

export function YourDjSettings() {
  const { user } = useApp();
  const save = useDjPrefsSave();
  const { active, prefs } = useRulePresets();
  const commentary = yourDjCommentary(user?.preferences);
  const [enforced, setEnforced] = useState<DjRules>({});
  useEffect(() => {
    api.dj.rules().then((r) => setEnforced(r.enforced ?? {})).catch(() => setEnforced({}));
  }, []);
  return (
    <div className="settings-card" id="your-dj">
      <h2><Icon name="sparkles" size={20} /> {tr('home.yourDj')}</h2>
      <p className="muted">{tr('settings.radioHost.oneTapOnHome')}</p>
      <div className="form-row">
        <Field label={tr('settings.radioHost.djCommentary')} hint={commentary === 'off' ? tr('settings.radioHost.noTalking') : commentary === 'intros' ? tr('settings.radioHost.aFewWordsWhen') : tr('settings.radioHost.introsPlusALittle')}>
          <Segmented label={tr('settings.radioHost.djCommentary')} value={commentary} onChange={(v) => void save({ yourDj: { commentary: v } })} options={COMMENTARY} />
        </Field>
      </div>
      <div className="rules-settings-row">
        <div>
          <strong>{tr('settings.radioHost.playRules')}</strong>
          <p className="muted small">{active ? `${active.name}: ${rulesSummary(active.rules, 3)}` : tr('settings.radioHost.everythingInLibrary')} {prefs.presets.length ? tr('settings.radioHost.presetsSaved', { count: prefs.presets.length }) : ''} {tr('settings.radioHost.usedByYourDj')}</p>
        </div>
        <button type="button" className="btn" onClick={() => openPlayRules()}><Icon name="filter" size={15} /> {tr('settings.radioHost.playRules')}</button>
      </div>
      <EnforcedChips rules={enforced} />
    </div>
  );
}
