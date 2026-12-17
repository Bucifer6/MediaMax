import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { DjEnergyCurve, DjMixRequest, DjMixTrack, DjPhrase, DjPhraseType, DjStatus, DjTransitionPreference, Item } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { useMusic } from '../player/music';
import { djEngine, type DeckState, type DjOptions, type DjState } from '../player/djEngine';
import { transitionLabel, type KeyLockMode } from '../player/djMixer';
import { Icon } from '../components/Icon';
import { Badge, Field, Img, PageHeader, Spinner, Switch } from '../components/ui';
import { formatClock, formatDuration } from '../utils/format';
import { itemTypeLabel } from '../utils/items';
import { HelpLink } from '../components/HelpLink';
import { advancedDjEnabled } from '../player/djAccess';
import { formatLocale, t as tr } from '../i18n';
import '../styles/dj.css';

const CURVES: { value: DjEnergyCurve; label: string; hint: string }[] = [
  { value: 'steady', get label() { return tr('web.dj.steady'); }, get hint() { return tr('web.dj.holdsTheVibeOf'); } },
  { value: 'build', get label() { return tr('web.dj.build'); }, get hint() { return tr('web.dj.startsMellowAndClimbs'); } },
  { value: 'peak', get label() { return tr('web.dj.peakTime'); }, get hint() { return tr('web.dj.buildsToAPeak'); } },
  { value: 'wave', get label() { return tr('web.dj.waves'); }, get hint() { return tr('web.dj.risesAndFallsIn'); } },
  { value: 'chill', get label() { return tr('web.dj.chill'); }, get hint() { return tr('web.dj.lowEnergyThroughout'); } },
];
const LENGTHS: { value: number | 'continuous'; label: string }[] = [
  { value: 30, get label() { return tr('web.dj.30Min'); } },
  { value: 60, get label() { return tr('web.dj.1Hour'); } },
  { value: 90, get label() { return tr('web.dj.90Min'); } },
  { value: 'continuous', get label() { return tr('web.dj.nonStop'); } },
];

function useDj(): DjState {
  const [s, setS] = useState<DjState>(() => djEngine().snapshot());
  useEffect(() => djEngine().subscribe(setS), []);
  return s;
}

const KEY_LABEL: Record<string, string> = { get perfect() { return tr('web.dj.sameKey'); }, get compatible() { return tr('web.dj.harmonic'); }, get energy() { return tr('web.dj.energyBoost'); }, get clash() { return tr('web.dj.keyChange'); }, get unknown() { return tr('web.dj.key'); } };
const PHRASE_LABEL: Record<DjPhraseType, string> = { get intro() { return tr('web.segmentTools.intro'); }, get verse() { return tr('web.dj.verse'); }, get buildup() { return tr('web.dj.build'); }, get drop() { return tr('web.dj.drop'); }, get breakdown() { return tr('web.dj.breakdown'); }, get outro() { return tr('web.dj.outro'); } };
const TRANSITIONS: { value: DjTransitionPreference; label: string; hint: string }[] = [
  { value: 'auto', get label() { return tr('player.auto'); }, get hint() { return tr('web.dj.picksPerPairOf'); } },
  { value: 'smooth', get label() { return tr('settings.smooth'); }, get hint() { return tr('web.dj.longBlendsAndFilter'); } },
  { value: 'energetic', get label() { return tr('settings.energetic'); }, get hint() { return tr('web.dj.bassSwapsAndEcho'); } },
  { value: 'minimal', get label() { return tr('settings.minimal'); }, get hint() { return tr('web.dj.shortPlainCrossfades'); } },
];

/** Song structure under a deck's progress bar: one coloured block per phrase, mix-out marker on top. */
function PhraseStrip({ phrases, durationMs }: { phrases: DjPhrase[]; durationMs: number }) {
  if (!phrases.length || durationMs <= 0) return null;
  return (
    <div className="dj-phrases" aria-label={tr('web.dj.songStructure')}>
      {phrases.map((p, i) => (
        <i
          key={i}
          className={`dj-phrase dj-phrase-${p.type}`}
          style={{ left: `${(p.startMs / durationMs) * 100}%`, width: `${(Math.max(0, Math.min(durationMs, p.endMs) - p.startMs) / durationMs) * 100}%`, opacity: 0.45 + 0.55 * p.energy }}
          title={tr('web.dj.typeBarsBars', { type: PHRASE_LABEL[p.type], bars: p.bars })}
        >
          {i === 0 || phrases[i - 1].type !== p.type ? <span>{PHRASE_LABEL[p.type]}</span> : null}
        </i>
      ))}
    </div>
  );
}

function Meta({ t }: { t: DjMixTrack }) {
  const a = t.analysis;
  return (
    <span className="dj-meta">
      {a?.bpm ? <span title={tr('web.dj.tempo')}>{Math.round(a.bpm)} BPM</span> : <span className="muted">{tr('web.dj.bpm')}</span>}
      {a?.camelot ? <span className="dj-key" title={a.key ?? ''}>{a.camelot}</span> : null}
      {a ? <span className="dj-energy" title={tr('web.dj.energyRound', { round: Math.round(a.energy * 100) })}><i style={{ width: `${Math.round(a.energy * 100)}%` }} /></span> : null}
    </span>
  );
}

function Deck({ d, side, live, mixOutMs }: { d: DeckState; side: 'A' | 'B'; live: boolean; mixOutMs: number | null }) {
  const t = d.track;
  const dur = d.durationMs || t?.analysis?.durationMs || 0;
  return (
    <div className={`dj-deck ${live ? 'live' : ''} ${t ? '' : 'empty'}`} style={{ ['--deck-gain' as string]: d.gain }}>
      <div className="dj-deck-label">{tr('web.dj.deck')} {side}{live && <span className="live-dot" />}</div>
      {t ? (
        <>
          <div className="dj-deck-main">
            <Img src={t.item.posterUrl} alt="" className="dj-art" width={160} />
            <div className="dj-deck-info">
              <strong className="dj-title">{t.item.title}</strong>
              <span className="muted">{t.item.grandparentTitle}</span>
              <Meta t={t} />
              {Math.abs(d.rate - 1) > 0.001 && <span className="dj-rate">{d.rate > 1 ? '+' : ''}{((d.rate - 1) * 100).toFixed(1)}{tr('web.dj.tempo2')}</span>}
            </div>
          </div>
          <div className="dj-progress" aria-label={tr('web.dj.of', { value: formatClock(d.positionMs), value2: formatClock(dur) })}>
            <i style={{ width: `${dur ? Math.min(100, (d.positionMs / dur) * 100) : 0}%` }} />
            {live && mixOutMs != null && dur > 0 && <b className="dj-mixmark" style={{ left: `${Math.min(100, (mixOutMs / dur) * 100)}%` }} title={tr('web.dj.mixPoint')} />}
          </div>
          {t.analysis?.phrases?.length ? <PhraseStrip phrases={t.analysis.phrases} durationMs={dur} /> : null}
          <div className="dj-times muted"><span>{formatClock(d.positionMs)}</span>{d.loading ? <Spinner size={14} /> : null}<span>{formatClock(dur)}</span></div>
        </>
      ) : (
        <div className="dj-deck-idle muted">{tr('web.dj.waitingForTheNext')}</div>
      )}
    </div>
  );
}

const VOICE_KEY = 'mm.dj.voice';
const readVoice = () => {
  try {
    return localStorage.getItem(VOICE_KEY) !== '0';
  } catch {
    return true;
  }
};

/** AI DJ: describe the mix in your own words. */
function AskTheDj({ onAsk, ai, nowArtist }: { onAsk: (prompt: string) => Promise<void>; ai: NonNullable<DjStatus['ai']>; nowArtist: string | null }) {
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const examples = [
    tr('web.dj.example1'), tr('web.dj.example2'), tr('web.dj.example3'), tr('web.dj.example4'),
    ...(nowArtist ? [tr('web.dj.somethingLike', { artist: nowArtist })] : [tr('web.dj.example5')]),
  ];
  const ask = async (p: string) => {
    if (!p.trim() || busy) return;
    setBusy(true);
    try {
      await onAsk(p.trim());
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="dj-ask">
      <div className="dj-ask-head">
        <span className="dj-ai-badge"><Icon name="sparkles" size={14} /> {tr('admin.serverSettings.aiDj')}</span>
        <h2>{tr('web.dj.whatDoYouFeel')}</h2>
        <p className="muted">{tr('web.dj.describeItInYour')} {ai.hostName} {tr('web.dj.buildsTheMix')}{ai.llm ? '' : ` ${tr('web.dj.builtInUnderstandingAn')}`}.</p>
      </div>
      <form className="dj-ask-form" onSubmit={(e) => { e.preventDefault(); void ask(prompt); }}>
        <input className="input input-lg" value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={tr('web.dj.eGChilled90s')} maxLength={500} aria-label={tr('web.dj.describeYourMix')} />
        <button className="btn btn-primary btn-lg" disabled={!prompt.trim() || busy}>{busy ? <Spinner size={18} /> : <Icon name="play" size={18} />} {tr('web.dj.playIt')}</button>
      </form>
      <div className="chip-row" aria-label={tr('web.dj.examples')}>
        {examples.map((x) => <button key={x} className="chip" onClick={() => void ask(x)} disabled={busy}>{x}</button>)}
      </div>
    </section>
  );
}

function Setup({ onStart, seed }: { onStart: (req: DjMixRequest, continuous: boolean) => Promise<void>; seed: Item | null }) {
  const [curve, setCurve] = useState<DjEnergyCurve>('steady');
  const [length, setLength] = useState<number | 'continuous'>('continuous');
  const [harmonic, setHarmonic] = useState(true);
  const [genres, setGenres] = useState<string[]>([]);
  const [bpmMin, setBpmMin] = useState('');
  const [bpmMax, setBpmMax] = useState('');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Item | null>(seed);
  const [busy, setBusy] = useState(false);
  useEffect(() => setPicked(seed), [seed]);
  // Genres from music libraries only (movie/TV genres would just be noise here).
  const allGenres = useAsync(async () => {
    const libs = (await api.libraries.list()).filter((l) => l.type === 'music');
    const lists = await Promise.all(libs.map((l) => api.items.genres(l.id).catch(() => [] as string[])));
    return [...new Set(lists.flat())].sort((a, b) => a.localeCompare(b));
  }, []);
  const results = useAsync(async () => {
    if (q.trim().length < 2) return [] as Item[];
    const r = await api.items.search(q.trim(), 20);
    return r.items.filter((i) => ['track', 'album', 'artist', 'playlist'].includes(i.type)).slice(0, 8);
  }, [q]);

  const start = async () => {
    setBusy(true);
    try {
      await onStart({
        seedItemId: picked?.id, curve, harmonic, genres: genres.length ? genres : undefined,
        durationMin: length === 'continuous' ? 20 : length,
        bpmMin: bpmMin ? Number(bpmMin) : undefined, bpmMax: bpmMax ? Number(bpmMax) : undefined,
      }, length === 'continuous');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dj-setup">
      <section>
        <h2 className="section-title">{tr('web.dj.startFrom')}</h2>
        {picked ? (
          <div className="dj-seed">
            <Img src={picked.posterUrl} alt="" className="dj-seed-art" width={96} />
            <div><strong>{picked.title}</strong><div className="muted">{itemTypeLabel(picked.type)}{picked.grandparentTitle || picked.parentTitle ? ` · ${picked.grandparentTitle ?? picked.parentTitle}` : ''}</div></div>
            <button className="btn btn-ghost btn-sm" onClick={() => setPicked(null)}>{tr('admin.guideAdmin.change')}</button>
          </div>
        ) : (
          <>
            <input className="input" placeholder={tr('web.dj.aSongAlbumArtist')} value={q} onChange={(e) => setQ(e.target.value)} />
            {!!results.data?.length && (
              <ul className="dj-results">
                {results.data.map((i) => (
                  <li key={i.id}><button onClick={() => { setPicked(i); setQ(''); }}><Img src={i.posterUrl} alt="" width={64} /><span><strong>{i.title}</strong><small className="muted">{itemTypeLabel(i.type)}{i.grandparentTitle ? ` · ${i.grandparentTitle}` : i.parentTitle ? ` · ${i.parentTitle}` : ''}</small></span></button></li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
      <section>
        <h2 className="section-title">{tr('web.dj.energy')}</h2>
        <div className="dj-curves" role="radiogroup" aria-label={tr('web.dj.energyCurve')}>
          {CURVES.map((c) => (
            <button key={c.value} role="radio" aria-checked={curve === c.value} className={`dj-curve ${curve === c.value ? 'active' : ''}`} onClick={() => setCurve(c.value)}>
              <CurveIcon curve={c.value} />
              <strong>{c.label}</strong>
              <small>{c.hint}</small>
            </button>
          ))}
        </div>
      </section>
      <section className="dj-options">
        <div className="field">
          <span className="field-label" id="dj-length">{tr('web.dj.length')}</span>
          <div className="chip-row" role="radiogroup" aria-labelledby="dj-length">
            {LENGTHS.map((l) => <button key={String(l.value)} role="radio" aria-checked={length === l.value} className={`chip ${length === l.value ? 'active' : ''}`} onClick={() => setLength(l.value)}>{l.label}</button>)}
          </div>
        </div>
        {!!allGenres.data?.length && (
          <div className="field">
            <span className="field-label" id="dj-genres">{tr('roulette.genres')} <small className="muted">{tr('web.dj.noneSelectedYourWhole')}</small></span>
            <div className="chip-row" role="group" aria-labelledby="dj-genres">
              {allGenres.data.slice(0, 40).map((g) => {
                const on = genres.includes(g);
                return <button key={g} aria-pressed={on} className={`chip ${on ? 'active' : ''}`} onClick={() => setGenres(on ? genres.filter((x) => x !== g) : [...genres, g])}>{g}</button>;
              })}
            </div>
          </div>
        )}
        <div className="form-row">
          <Field label={tr('web.dj.minBpm')}><input className="input" type="number" min={50} max={220} placeholder={tr('web.dj.any')} value={bpmMin} onChange={(e) => setBpmMin(e.target.value)} /></Field>
          <Field label={tr('web.dj.maxBpm')}><input className="input" type="number" min={50} max={220} placeholder={tr('web.dj.any')} value={bpmMax} onChange={(e) => setBpmMax(e.target.value)} /></Field>
        </div>
        <Switch checked={harmonic} onChange={setHarmonic} label={tr('web.dj.harmonicMixing')} hint={tr('web.dj.preferSongsInCompatible')} />
      </section>
      <MixerSettings />
      <button className="btn btn-primary btn-lg dj-start" onClick={() => void start()} disabled={busy}>
        {busy ? <Spinner size={18} /> : <Icon name="play" size={18} />} {tr('web.dj.startTheMix')}
      </button>
    </div>
  );
}

/** DJ settings: transition feel, tempo matching with key lock, what happens to the tempo after a transition. */
function MixerSettings() {
  const engine = djEngine();
  const [o, setO] = useState<DjOptions>(() => engine.getOptions());
  const support = engine.keyLockSupport();
  const set = (patch: Partial<DjOptions>) => {
    engine.setOptions(patch);
    setO(engine.getOptions());
  };
  const keyLockHint = !support.native && !support.worklet
    ? tr('web.dj.thisBrowserCantChange')
    : o.keyLock === 'worklet' || (!support.native && support.worklet)
      ? tr('web.dj.vibesOwnWsolaTime')
      : tr('web.dj.theBrowsersBuiltIn');
  return (
    <section className="dj-options dj-mixer-settings">
      <div className="field">
        <span className="field-label" id="dj-transitions">{tr('web.dj.transitions')}</span>
        <div className="chip-row" role="radiogroup" aria-labelledby="dj-transitions">
          {TRANSITIONS.map((x) => (
            <button key={x.value} role="radio" aria-checked={o.transitions === x.value} className={`chip ${o.transitions === x.value ? 'active' : ''}`} title={x.hint} onClick={() => set({ transitions: x.value })}>{x.label}</button>
          ))}
        </div>
        <small className="muted">{TRANSITIONS.find((x) => x.value === o.transitions)?.hint}. {tr('web.dj.phraseNote')}</small>
      </div>
      <div className="form-row">
        <Field label={tr('web.dj.tempoMatchingKeyLock')} hint={keyLockHint}>
          <select className="input" value={o.keyLock} onChange={(e) => set({ keyLock: e.target.value as KeyLockMode })}>
            <option value="auto">{tr('settings.automatic')}</option>
            <option value="native" disabled={!support.native}>{tr('web.dj.browserTimeStretch')}</option>
            <option value="worklet" disabled={!support.worklet}>{tr('web.dj.wsolaAudioworklet')}</option>
            <option value="off">{tr('web.dj.offNeverChangeTempo')}</option>
          </select>
        </Field>
        <Field label={tr('web.dj.largestTempoChange')} hint={tr('web.dj.songsFurtherApartAfter')}>
          <select className="input" value={o.maxStretchPct} onChange={(e) => set({ maxStretchPct: Number(e.target.value) })}>
            {[4, 6, 8, 10, 12, 16].map((n) => <option key={n} value={n}>±{n}%{n === 6 ? ` ${tr('web.dj.default')}` : ''}</option>)}
          </select>
        </Field>
        <Field label={tr('web.dj.afterATransition')}>
          <select className="input" value={o.afterTransition === 'stay' ? 'stay' : String(o.glideBars)} onChange={(e) => (e.target.value === 'stay' ? set({ afterTransition: 'stay' }) : set({ afterTransition: 'glide', glideBars: Number(e.target.value) }))}>
            {[4, 8, 16, 32].map((n) => <option key={n} value={n}>{tr('web.dj.glideBackToIts', { n })}</option>)}
            <option value="stay">{tr('web.dj.stayAtTheMatched')}</option>
          </select>
        </Field>
      </div>
    </section>
  );
}

function CurveIcon({ curve }: { curve: DjEnergyCurve }) {
  const pts = Array.from({ length: 21 }, (_, i) => {
    const p = i / 20;
    const y = curve === 'build' ? 0.25 + 0.65 * p : curve === 'peak' ? (p < 0.7 ? 0.35 + 0.6 * (p / 0.7) : 0.95 - 0.4 * ((p - 0.7) / 0.3)) : curve === 'wave' ? 0.55 + 0.3 * Math.sin(2 * Math.PI * 2 * p) : curve === 'chill' ? 0.1 : 0.75;
    return `${(p * 60).toFixed(1)},${(30 - y * 26).toFixed(1)}`;
  });
  return <svg viewBox="0 0 60 32" className="dj-curve-icon" aria-hidden="true"><polyline points={pts.join(' ')} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

export default function DjPage() {
  const s = useDj();
  const music = useMusic();
  const toast = useToast();
  const navigate = useNavigate();
  const { user } = useApp();
  const [sp] = useSearchParams();
  const seedId = sp.get('seed');
  const seed = useAsync(async () => (seedId ? api.items.get(seedId).catch(() => null) : null), [seedId]);
  const status = useAsync(() => api.dj.status().catch(() => null), []);
  const engine = djEngine();
  const active = s.status === 'playing' || s.status === 'paused' || s.status === 'loading';
  const live = s.decks[s.live];
  const next = s.queue[s.index + 1] ?? null;
  const upcoming = useMemo(() => s.queue.slice(s.index + 1), [s.queue, s.index]);

  const [voice, setVoiceState] = useState(readVoice);
  // The AI DJ (prompt, spoken host: may use a language model / speech service) is part of the opt-in Advanced DJ.
  const advanced = advancedDjEnabled(user);
  const ai = advanced ? status.data?.ai ?? null : null;
  useEffect(() => engine.setVoice(voice, ai), [voice, ai, engine]);
  const setVoice = (v: boolean) => {
    setVoiceState(v);
    try {
      localStorage.setItem(VOICE_KEY, v ? '1' : '0');
    } catch {
      /* private mode */
    }
  };

  const start = async (req: DjMixRequest, continuous: boolean) => {
    try {
      music.pause();
      const o = engine.getOptions();
      const allowKeyShift = o.keyLock !== 'off' && engine.keyLockSupport().worklet;
      // Mix mode: the closest songs, then the best key and tempo match among them (kept on top-ups via mix.request).
      req = { mode: 'mix', transitions: o.transitions, maxStretchPct: o.maxStretchPct, allowKeyShift, ...req };
      const mix = await api.dj.mix(req);
      if (!mix.tracks.length) throw new Error(tr('app.dj.noTracksMatchedTry'));
      // Prompt mixes come back with the resolved settings; top-ups reuse those instead of re-reading the prompt.
      await engine.start(mix, mix.request ?? req, mix.continuous ?? continuous);
      // The setup form is long: bring the decks (top of the booth) into view.
      window.scrollTo({ top: 0 });
    } catch (e) {
      toast.error(e);
    }
  };
  const nowArtist = music.current?.grandparentTitle ?? null;
  const love = () => {
    const it = engine.love();
    if (it) toast.success(tr('web.dj.titleAddedToFavourites', { title: it.title }));
  };

  const saveAsPlaylist = async () => {
    try {
      const date = new Date().toLocaleDateString(formatLocale(), { day: 'numeric', month: 'short' });
      const pl = await api.playlists.create({ title: tr('web.dj.djMixDate', { date }), itemIds: engine.allTrackIds() });
      toast.success(tr('web.dj.savedAsAPlaylist'));
      navigate(`/item/${pl.id}`);
    } catch (e) {
      toast.error(e);
    }
  };

  const analysed = status.data && status.data.total > 0 ? status.data.analyzed / status.data.total : 1;

  return (
    <div className="page dj-page">
      <PageHeader
        title={<>DJ <HelpLink slug="dj-mode" label={tr('web.dj.djMode')} /></>}
        subtitle={active ? undefined : tr('web.dj.beatMatchedMixesFrom')}
        actions={active ? (
          <>
            <button className="btn" onClick={() => void saveAsPlaylist()}><Icon name="playlist" size={16} /> {tr('settings.listenbrainz.saveAsPlaylist')}</button>
            <button className="btn btn-ghost" onClick={() => engine.stop()}><Icon name="x" size={16} /> {tr('web.dj.endMix')}</button>
          </>
        ) : undefined}
      />

      {analysed < 1 && status.data && (
        <p className="dj-analysis-note muted">
          <Icon name="info" size={14} /> <span>{tr('admin.aiSettings.xOfY', { value: status.data.analyzed, total: status.data.total })} {tr('web.dj.tracksAnalysedForTempo')}</span>
          {user?.isAdmin && !status.data.running && <button className="btn btn-sm btn-ghost" onClick={() => void api.dj.analyze().then(() => toast.success(tr('web.dj.analysisStartedSeeAdmin')))}>{tr('web.dj.analyseNow')}</button>}
        </p>
      )}

      {!active ? (
        <>
          {s.status === 'ended' && <p className="muted">{tr('web.dj.thatMixHasFinished')}</p>}
          {s.status === 'error' && <p className="form-error">{s.error}</p>}
          {!advanced && (
            <p className="dj-analysis-note muted">
              <Icon name="info" size={14} /> <span>{tr('web.dj.everyAlbumAndPlaylist')} <Link to="/settings/playback">{tr('web.dj.settingsPlayback')}</Link>.</span>
            </p>
          )}
          {ai?.enabled && <AskTheDj ai={ai} nowArtist={nowArtist} onAsk={(prompt) => start({ prompt }, false)} />}
          {ai?.enabled && <div className="dj-voice"><Switch checked={voice} onChange={setVoice} label={tr('web.dj.djVoiceHostnameTalks', { hostName: ai.hostName })} hint={ai.serverVoice ? tr('web.dj.usesTheServersDj') : tr('web.dj.usesYourBrowsersBuilt')} /></div>}
          {ai?.enabled && <h2 className="section-title dj-or">{tr('web.dj.orSetItUp')}</h2>}
          <Setup onStart={start} seed={seed.data ?? null} />
        </>
      ) : (
        <div className="dj-booth">
          {s.summary && (
            <p className="dj-summary"><span className="dj-ai-badge"><Icon name="sparkles" size={12} /> {s.understoodBy === 'llm' ? 'AI' : 'DJ'}</span> {s.summary}</p>
          )}
          {s.hostSpeaking && <div className="dj-subtitle" role="status" aria-live="polite"><strong>{ai?.hostName ?? 'DJ'}:</strong> {s.hostSpeaking}</div>}
          <div className="dj-decks">
            <Deck d={s.decks[0]} side="A" live={s.live === 0} mixOutMs={s.live === 0 ? next?.transition?.mixOutMs ?? null : null} />
            <div className="dj-mixer">
              <div className="dj-fader" aria-label={tr('web.dj.crossfader')} role="meter" aria-valuemin={-1} aria-valuemax={1} aria-valuenow={s.crossfader}>
                <i style={{ left: `${((s.crossfader + 1) / 2) * 100}%` }} />
              </div>
              <div className="dj-controls">
                {s.status === 'paused' ? (
                  <button className="btn btn-primary btn-icon-lg" onClick={() => void engine.resume()} aria-label={tr('common.resume')}><Icon name="play" size={26} /></button>
                ) : (
                  <button className="btn btn-primary btn-icon-lg" onClick={() => engine.pause()} aria-label={tr('player.pause')} disabled={s.status === 'loading'}><Icon name="pause" size={26} /></button>
                )}
                <button className="btn" onClick={() => engine.mixNow()} disabled={!next || s.transitioning} title={tr('web.dj.startTheNextTransition')}><Icon name="shuffle" size={16} /> {tr('web.dj.mixNow')}</button>
                <button className="btn btn-ghost" onClick={() => engine.skipNext()} disabled={!next || s.transitioning} title={tr('web.dj.skipTheUpcomingTrack')}><Icon name="next" size={16} /> {tr('web.dj.skipNext')}</button>
                <button className="btn btn-ghost" onClick={love} title={tr('web.dj.loveThisTrackAdds')}><Icon name="heart" size={16} /> {tr('web.dj.love')}</button>
                {ai?.enabled && <button className={`btn btn-ghost ${voice ? 'active' : ''}`} aria-pressed={voice} onClick={() => setVoice(!voice)} title={tr('web.dj.djVoice')}><Icon name={voice ? 'volume' : 'mute'} size={16} /> {tr('settings.radioHost.voice')}</button>}
              </div>
              {s.transition && <Badge tone="accent">{s.transition.label}… {Math.round(s.transition.progress * 100)}%</Badge>}
              <small className="muted dj-keylock" title={tr('web.dj.tempoMatchingWithKey')}>{s.keyLock === 'native' ? tr('web.dj.keyLockBrowser') : s.keyLock === 'worklet' ? tr('web.dj.keyLockWsola') : tr('web.dj.noTempoMatching')}</small>
            </div>
            <Deck d={s.decks[1]} side="B" live={s.live === 1} mixOutMs={s.live === 1 ? next?.transition?.mixOutMs ?? null : null} />
          </div>

          <section className="dj-queue">
            <h2 className="section-title">{tr('item.upNext')} {s.continuous && <small className="muted">{tr('web.dj.nonStop2')} {s.fetching ? tr('web.dj.pickingMore') : ''}</small>}</h2>
            <EnergyStrip tracks={s.queue} index={s.index} />
            {upcoming.length === 0 ? (
              <p className="muted">{s.continuous ? tr('web.dj.choosingTheNextTracks') : tr('web.dj.thisIsTheLast')}</p>
            ) : (
              <ol className="dj-list">
                {upcoming.map((t, i) => (
                  <li key={`${t.item.id}-${i}`} className={i === 0 ? 'next' : ''}>
                    {t.transition && (
                      <div className="dj-transition">
                        <span className={`dj-style dj-style-${t.transition.style} dj-fx-${t.transition.fx ?? 'none'}`} title={t.transition.reason}>{transitionLabel(t.transition)}</span>
                        {t.transition.outPhrase && t.transition.inPhrase && <span title={t.transition.phraseAligned ? tr('web.dj.onPhraseBoundaries') : tr('web.dj.onTheBar')}>{PHRASE_LABEL[t.transition.outPhrase]} → {PHRASE_LABEL[t.transition.inPhrase]}</span>}
                        {t.transition.style === 'blend' && Math.abs(t.transition.tempoRatio - 1) > 0.001 && <span>{t.transition.tempoRatio > 1 ? '+' : ''}{((t.transition.tempoRatio - 1) * 100).toFixed(1)}{tr('web.dj.tempoKeyLocked')}</span>}
                        <span>{KEY_LABEL[t.transition.keyMatch]}</span>
                        {t.transition.bpmDelta != null && <span>{t.transition.bpmDelta < 0.05 ? tr('web.dj.sameTempo') : tr('web.dj.tempo3', { bpmDelta: t.transition.bpmDelta })}</span>}
                        <span>{(t.transition.crossfadeMs / 1000).toFixed(0)} s</span>
                      </div>
                    )}
                    <div className="dj-row">
                      <Img src={t.item.posterUrl} alt="" className="dj-row-art" width={64} />
                      <div className="dj-row-info"><strong>{t.item.title}</strong><span className="muted">{t.item.grandparentTitle}</span></div>
                      <Meta t={t} />
                      <span className="muted dj-row-dur">{formatDuration(t.item.durationMs)}</span>
                      {i > 0 && <button className="btn-icon" aria-label={tr('web.dj.removeTitle', { title: t.item.title })} onClick={() => engine.removeAt(s.index + 1 + i)}><Icon name="x" size={14} /></button>}
                    </div>
                  </li>
                ))}
              </ol>
            )}
            {live.track && <p className="muted dj-now">{tr('web.dj.now')} {live.track.item.title} · {live.track.item.grandparentTitle}</p>}
          </section>
        </div>
      )}
    </div>
  );
}

function EnergyStrip({ tracks, index }: { tracks: DjMixTrack[]; index: number }) {
  if (tracks.length < 2) return null;
  return (
    <div className="dj-strip" aria-label={tr('web.dj.energyOfTheMix')}>
      {tracks.map((t, i) => (
        <i key={`${t.item.id}-${i}`} className={i < index ? 'past' : i === index ? 'now' : ''} style={{ height: `${Math.round(15 + (t.analysis?.energy ?? 0.4) * 85)}%` }} title={`${t.item.title}${t.analysis?.bpm ? tr('web.dj.bpm2', { value: Math.round(t.analysis.bpm) }) : ''}${t.analysis?.camelot ? ` · ${t.analysis.camelot}` : ''}`} />
      ))}
    </div>
  );
}
