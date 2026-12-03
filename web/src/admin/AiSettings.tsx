import { useCallback, useEffect, useState } from 'react';
import type { AiHealthResponse, AiLlmProvider, AiSettings, AiStatus, AiTtsProvider, AutoSubtitleJob, AutoSubtitleSettings, AutoSubtitleStatus, WhisperModelSize } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { aiApi, type WhisperModels } from '../api/ai';
import { useToast } from '../state/toast';
import { Badge, Field, PageLoader, ProgressBar, Spinner, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { formatBytes, formatDateTime } from '../utils/format';
import { AdminHeader } from './AdminRoutes';
import { LLM_PRESETS, ProviderChainEditor, TTS_PRESETS, llmFromPreset, ttsFromPreset } from './AiDjSettings';
import { t as tr } from '../i18n';
import '../styles/ai-chain.css';

const AI_DEFAULTS: AiSettings = {
  llm: { provider: 'none', url: null, model: null, apiKey: null, maxRequestsPerDay: 300 },
  features: { dj: true, ask: true, recaps: true, autoSubtitles: false },
  autoSubtitles: { engine: 'whisper-cpp', whisperPath: null, model: 'base', modelPath: null, threads: 0, apiUrl: null, apiModel: null, apiKey: null, languages: [], windowStart: '01:00', windowEnd: '07:00', translate: true, libraryIds: [] },
  ask: { embeddings: false, embeddingSource: 'local', embeddingModel: null },
  recaps: { minGapDays: 7, maxEpisodes: 3 },
  llmProviders: [],
  ttsProviders: [],
  weatherLocation: null,
  onlineFacts: false,
  djTrackCooldownDays: 7,
};

function FallbackLog({ health }: { health: AiHealthResponse | null }) {
  const name = (id: string) => (id === 'builtin' ? tr('admin.branding.builtIn') : health?.providers.find((p) => p.id === id)?.name ?? id);
  if (!health?.events.length) return <p className="muted">{tr('admin.aiSettings.noFallbacksYetWhen')}</p>;
  return (
    <div className="table-wrap">
      <table className="table ai-fallback-log">
        <thead><tr><th>{tr('admin.aiSettings.time')}</th><th>{tr('admin.aiSettings.feature')}</th><th>{tr('admin.aiSettings.fromTo')}</th><th>{tr('admin.aiSettings.reason')}</th></tr></thead>
        <tbody>
          {health.events.slice(0, 50).map((e, i) => (
            <tr key={`${e.at}-${i}`}>
              <td>{formatDateTime(e.at)}</td>
              <td>{e.feature}</td>
              <td>{name(e.from)} → {name(e.to)}</td>
              <td className="muted">{e.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const eta = (s: number | null) => (s == null ? '' : s < 90 ? tr('admin.aiSettings.etaSec', { n: Math.max(1, Math.round(s)) }) : s < 5400 ? tr('admin.aiSettings.etaMin', { n: Math.round(s / 60) }) : tr('admin.aiSettings.etaHours', { n: (s / 3600).toFixed(1) }));
const langList = (t: string) => Array.from(new Set(t.split(/[,\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean)));

function JobRow({ j, onRemove }: { j: AutoSubtitleJob; onRemove?: () => void }) {
  const tone = j.status === 'done' ? 'success' : j.status === 'error' ? 'danger' : j.status === 'skipped' ? 'warning' : j.status === 'running' ? 'primary' : 'muted';
  return (
    <li className="ai-job">
      <div className="ai-job-main">
        <strong>{j.title}</strong>
        <span className="muted">
          {j.language.toUpperCase()}
          {j.spokenLanguage && j.spokenLanguage !== j.language ? tr('admin.aiSettings.from', { spokenLanguage: j.spokenLanguage.toUpperCase(), value: j.translated ? ` ${tr('admin.aiSettings.translated')}` : '' }) : ''}
          {j.cues ? ` ${tr('admin.aiSettings.lines', { cues: j.cues })}` : ''}
          {j.finishedAt ? ` · ${formatDateTime(j.finishedAt)}` : ''}
        </span>
        {j.status === 'running' && (
          <>
            <ProgressBar value={j.progress} />
            <span className="muted">{phaseLabel(j.phase)} {eta(j.etaSeconds)}</span>
          </>
        )}
        {j.status === 'queued' && j.progress > 0 && <span className="muted">{j.progress}{tr('admin.aiSettings.done')} {phaseLabel(j.phase ?? 'waiting')}</span>}
        {j.error && <span className={j.status === 'error' ? 'form-error' : 'muted'}>{j.error}</span>}
      </div>
      <Badge tone={tone}>{tr(`status.job.${j.status}`)}</Badge>
      {onRemove && <button className="btn-icon" onClick={onRemove} aria-label={tr('admin.aiSettings.removeFromTheList')}><Icon name="x" size={16} /></button>}
    </li>
  );
}

/** The server's progress phase ("transcribing 3/12") in the interface language; anything unknown as sent. */
function phaseLabel(phase: string | null): string {
  if (!phase) return '';
  const m = phase.match(/^(transcribing|translating) (\d+)\/(\d+)$/);
  if (m) return tr(`admin.aiSettings.phase.${m[1] as 'transcribing' | 'translating'}`, { done: Number(m[2]), total: Number(m[3]) });
  const fixed: Record<string, 'waiting' | 'extracting' | 'pauses' | 'paused'> = { waiting: 'waiting', 'extracting audio': 'extracting', 'finding pauses': 'pauses', 'paused (resumes in the next window)': 'paused' };
  return fixed[phase] ? tr(`admin.aiSettings.phase.${fixed[phase]}`) : phase;
}

function SubtitleQueue({ status, reload }: { status: AutoSubtitleStatus; reload: () => void }) {
  const toast = useToast();
  const act = async (fn: () => Promise<unknown>, msg?: string) => {
    try {
      await fn();
      if (msg) toast.success(msg);
      reload();
    } catch (e) {
      toast.error(e);
    }
  };
  return (
    <div className="ai-queue">
      <div className="row-gap">
        <Badge tone={status.inWindow ? 'success' : 'muted'}>{status.inWindow ? tr('admin.aiSettings.insideTheNightWindow') : tr('admin.aiSettings.outsideTheNightWindow')}</Badge>
        <button className="btn btn-sm" onClick={() => void act(aiApi.runSubtitles, tr('admin.aiSettings.startedOneAtATime'))} disabled={!status.enabled || !status.engine.ready || !!status.running}><Icon name="play" size={14} /> {tr('admin.serverSettings.runNow')}</button>
        {status.running && <button className="btn btn-sm" onClick={() => void act(aiApi.stopSubtitles, tr('admin.aiSettings.stoppingAfterStep'))}><Icon name="stop" size={14} /> {tr('settings.downloadRules.stop')}</button>}
        {status.recent.length > 0 && <button className="btn btn-sm" onClick={() => void act(() => aiApi.clearJobs('all'))}><Icon name="trash" size={14} /> {tr('admin.aiSettings.clearFailedSkipped')}</button>}
      </div>
      {status.running && <ul className="ai-jobs"><JobRow j={status.running} /></ul>}
      <h4>{tr('admin.aiSettings.queue')} <span className="muted">{status.queued.length}</span></h4>
      {status.queued.length ? (
        <ul className="ai-jobs">{status.queued.slice(0, 20).map((j) => <JobRow key={j.id} j={j} onRemove={() => void act(() => aiApi.removeJob(j.id))} />)}</ul>
      ) : <p className="muted">{tr('admin.aiSettings.nothingWaitingTheTask')}</p>}
      <h4>{tr('admin.aiSettings.doneRecently')}</h4>
      {status.recent.length ? <ul className="ai-jobs">{status.recent.slice(0, 30).map((j) => <JobRow key={j.id} j={j} />)}</ul> : <p className="muted">{tr('admin.aiSettings.noGeneratedSubtitlesYet')}</p>}
    </div>
  );
}

export function AiSettingsAdmin() {
  const toast = useToast();
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [subs, setSubs] = useState<(AutoSubtitleStatus & { models: WhisperModels }) | null>(null);
  const [langText, setLangText] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [health, setHealth] = useState<AiHealthResponse | null>(null);
  const [saved, setSaved] = useState<{ llm: Set<string>; tts: Set<string> }>({ llm: new Set(), tts: new Set() });
  const loaded = (x: AiSettings) => {
    setAi({ ...AI_DEFAULTS, ...x });
    setSaved({ llm: new Set((x.llmProviders ?? []).map((p) => p.id)), tts: new Set((x.ttsProviders ?? []).map((p) => p.id)) });
  };

  const reload = useCallback(() => {
    aiApi.status().then(setStatus).catch(() => {});
    aiApi.subtitles().then(setSubs).catch(() => {});
    aiApi.health().then(setHealth).catch(() => {});
  }, []);
  useEffect(() => {
    api.admin.settings().then((s) => loaded(s.ai ?? AI_DEFAULTS)).catch((e) => toast.error(e));
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Live progress while a job or a download runs.
  useEffect(() => {
    const busyNow = !!subs?.running || subs?.download.state === 'downloading';
    const t = setInterval(reload, busyNow ? 3000 : 20000);
    return () => clearInterval(t);
  }, [subs?.running, subs?.download.state, reload]);

  if (!ai) return <PageLoader />;
  const set = (p: Partial<AiSettings>) => setAi({ ...ai, ...p });
  const setLlm = (p: Partial<AiSettings['llm']>) => set({ llm: { ...ai.llm, ...p } });
  const loc = ai.weatherLocation ?? null;
  const setSub = (p: Partial<AutoSubtitleSettings>) => set({ autoSubtitles: { ...ai.autoSubtitles, ...p } });
  const a = ai.autoSubtitles;

  const save = async () => {
    setBusy('save');
    try {
      const s = await api.admin.saveSettingsPatch({ ai });
      loaded(s.ai ?? AI_DEFAULTS);
      toast.success(tr('admin.aiSettings.aiSettingsSaved'));
      reload();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };
  const run = async (key: string, fn: () => Promise<unknown>, msg: string) => {
    setBusy(key);
    try {
      await fn();
      toast.success(msg);
      reload();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };
  const tag = (t: 'free') => <span className={`ai-tag ai-tag-${t}`}>{tr('admin.aiSettings.tagFree')}</span>;
  const dl = subs?.download;

  return (
    <div className="ai-admin">
      <AdminHeader title="AI" help="admin-ai" subtitle={tr('admin.aiSettings.oneLanguageModelFor')}
        actions={<button className="btn btn-primary" onClick={() => void save()} disabled={busy === 'save'}>{busy === 'save' ? <Spinner size={16} /> : tr('settings.audio.save')}</button>} />

      <section className="settings-card">
        <h2><Icon name="sparkles" size={18} /> {tr('admin.aiSettings.languageModels')}</h2>
        <p className="muted">
          {tr('admin.aiSettings.anOrderedFallbackChain')}
        </p>
        <ProviderChainEditor<AiLlmProvider> kind="llm" list={ai.llmProviders ?? []} onChange={(llmProviders) => set({ llmProviders })} health={health?.providers ?? []} savedIds={saved.llm}
          presets={LLM_PRESETS.map((p) => ({ id: p.id, label: p.label, group: p.group, note: p.note, make: () => llmFromPreset(p) }))} />
        <div className="form-row">
          <Field label={tr('admin.aiSettings.dailyLimitModelCalls')} hint={`${tr('admin.aiSettings.keepsFreeTiersFree')}${status ? ` ${tr('admin.aiSettings.today', { used: status.usage.used, value: status.usage.max ? `/${status.usage.max}` : '' })}` : ''}`}>
            <input className="input" type="number" min={0} value={ai.llm.maxRequestsPerDay} onChange={(e) => setLlm({ maxRequestsPerDay: Math.max(0, Number(e.target.value) || 0) })} />
          </Field>
        </div>
        {(ai.llmProviders ?? []).some((p) => p.enabled && !/localhost|127\.0\.0\.1|^http:\/\/(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(p.url)) && (
          <p className="field-hint">{tr('admin.aiSettings.aHostedServiceReceives')}</p>
        )}
      </section>

      <section className="settings-card">
        <h2><Icon name="volume" size={18} /> {tr('admin.aiSettings.voicesTextToSpeech')}</h2>
        <p className="muted">{tr('admin.aiSettings.usedByTheDj')}</p>
        <ProviderChainEditor<AiTtsProvider> kind="tts" list={ai.ttsProviders ?? []} onChange={(ttsProviders) => set({ ttsProviders })} health={health?.providers ?? []} savedIds={saved.tts}
          presets={TTS_PRESETS.map((p) => ({ id: p.id, label: p.label, group: p.group, note: p.note, make: () => ttsFromPreset(p) }))} />
      </section>

      <section className="settings-card">
        <h2><Icon name="activity" size={18} /> {tr('admin.aiSettings.providerFallbackLog')}</h2>
        <FallbackLog health={health} />
      </section>

      <section className="settings-card">
        <h2><Icon name="music" size={18} /> {tr('admin.aiSettings.radioHostYourDj')}</h2>
        <p className="muted">{tr('admin.aiSettings.bothAreOffBy')}</p>
        <div className="form-row">
          <Field label={tr('admin.aiSettings.weatherLocationName')} hint={tr('admin.aiSettings.forTheHostsWeather')}>
            <input className="input" value={loc?.name ?? ''} placeholder={tr('admin.aiSettings.eGBucharest')} onChange={(e) => set({ weatherLocation: e.target.value || loc ? { name: e.target.value, lat: loc?.lat ?? 0, lon: loc?.lon ?? 0 } : null })} />
          </Field>
          <Field label={tr('admin.aiSettings.latitude')}><input className="input" type="number" step="0.01" min={-90} max={90} value={loc?.lat ?? ''} disabled={!loc} onChange={(e) => loc && set({ weatherLocation: { ...loc, lat: Number(e.target.value) } })} /></Field>
          <Field label={tr('admin.aiSettings.longitude')}><input className="input" type="number" step="0.01" min={-180} max={180} value={loc?.lon ?? ''} disabled={!loc} onChange={(e) => loc && set({ weatherLocation: { ...loc, lon: Number(e.target.value) } })} /></Field>
          {loc && <div className="ai-chain-keyrm"><button className="btn btn-sm btn-ghost" onClick={() => set({ weatherLocation: null })}><Icon name="x" size={14} /> {tr('admin.aiSettings.noWeather')}</button></div>}
        </div>
        <p className="field-hint">
          {tr('admin.aiSettings.weatherComesFrom')} <a href="https://open-meteo.com" target="_blank" rel="noreferrer">{tr('admin.aiSettings.openMeteo')}</a> {tr('admin.aiSettings.noKeyDataUnder')}
        </p>
        <Switch checked={!!ai.onlineFacts} onChange={(v) => set({ onlineFacts: v })} label={tr('admin.aiSettings.onlineMusicFactsMusicbrainz')}
          hint={tr('admin.aiSettings.artistOriginsStartYears')} />
        <div className="form-row">
          <Field label={tr('admin.aiSettings.yourDjReplayA')} hint={tr('admin.aiSettings.antiRepeatCooldownFor')}>
            <select className="input" value={ai.djTrackCooldownDays ?? 7} onChange={(e) => set({ djTrackCooldownDays: Number(e.target.value) })}>
              {[0, 1, 3, 7, 14, 30].map((d) => <option key={d} value={d}>{d === 0 ? tr('admin.aiSettings.noCooldown') : tr('admin.aiSettings.days', { count: d })}</option>)}
            </select>
          </Field>
        </div>
      </section>

      <section className="settings-card">
        <h2><Icon name="zap" size={18} /> {tr('admin.branding.features')}</h2>
        <div className="switch-group">
          <Switch checked={ai.features.ask} onChange={(v) => set({ features: { ...ai.features, ask: v } })} label={tr('admin.aiSettings.askNaturalLanguageSearch')} hint={tr('admin.aiSettings.somethingFunnyUnder90')} />
          <Switch checked={ai.features.recaps} onChange={(v) => set({ features: { ...ai.features, recaps: v } })} label={tr('admin.aiSettings.previouslyOnRecaps')} hint={tr('admin.aiSettings.spoilerSafeRecapWhen')} />
          <Switch checked={ai.features.autoSubtitles} onChange={(v) => set({ features: { ...ai.features, autoSubtitles: v } })} label={tr('admin.aiSettings.automaticSubtitlesSpeechTo')} hint={tr('admin.aiSettings.lastResortWhenNo')} />
          <Switch checked={ai.features.dj} onChange={(v) => set({ features: { ...ai.features, dj: v } })} label={tr('admin.aiSettings.letTheAiDj')} hint={tr('admin.aiSettings.offTheDjKeeps')} />
        </div>
      </section>

      <section className="settings-card">
        <h2><Icon name="subtitles" size={18} /> {tr('admin.aiSettings.automaticSubtitles')}</h2>
        <p className="muted">
          {tr('admin.aiSettings.titlesThatStillHave')} <strong>{tr('admin.aiSettings.autoGeneratedAi')}</strong>. {tr('admin.aiSettings.translatedLineByLine')}
        </p>
        <div className="ai-presets" role="radiogroup" aria-label={tr('admin.aiSettings.speechToTextEngine')}>
          <button role="radio" aria-checked={a.engine === 'whisper-cpp'} className={`ai-preset ${a.engine === 'whisper-cpp' ? 'active' : ''}`} onClick={() => setSub({ engine: 'whisper-cpp' })}><strong>{tr('admin.aiSettings.whisperCppOnThis')}</strong> {tag('free')}</button>
          <button role="radio" aria-checked={a.engine === 'api'} className={`ai-preset ${a.engine === 'api' ? 'active' : ''}`} onClick={() => setSub({ engine: 'api' })}><strong>{tr('admin.aiSettings.speechToTextApi')}</strong> {tag('free')}</button>
        </div>
        {a.engine === 'whisper-cpp' ? (
          <>
            <div className="form-row">
              <Field label={tr('admin.aiSettings.model')} hint={subs?.models[a.model]?.note}>
                <select className="input" value={a.model} onChange={(e) => setSub({ model: e.target.value as WhisperModelSize })}>
                  {(['tiny', 'base', 'small', 'medium'] as const).map((m) => <option key={m} value={m}>{m} ({subs?.models[m]?.mb ?? '?'} {tr('admin.aiSettings.mb')}</option>)}
                </select>
              </Field>
              <Field label={tr('admin.aiSettings.cpuThreads')} hint={tr('admin.aiSettings.0HalfTheCores')}>
                <input className="input" type="number" min={0} max={64} value={a.threads} onChange={(e) => setSub({ threads: Math.max(0, Number(e.target.value) || 0) })} />
              </Field>
            </div>
            <div className="form-row">
              <Field label={tr('admin.aiSettings.whisperCppProgram')} hint={tr('admin.aiSettings.theDownloadedCopyElse')}>
                <input className="input mono" value={tr('admin.aiSettings.downloadedCopyOrPath')} readOnly disabled />
              </Field>
              <Field label={tr('admin.aiSettings.ownModelFileOptional')} hint={tr('admin.aiSettings.aGgmlBinOf')}>
                <input className="input mono" value={a.modelPath ?? ''} onChange={(e) => setSub({ modelPath: e.target.value || null })} />
              </Field>
            </div>
            <div className="row-gap">
              <button className="btn" onClick={() => void run('bin', () => aiApi.downloadWhisper('binary'), tr('admin.aiSettings.downloadingWhisper'))} disabled={!!busy || dl?.state === 'downloading'}><Icon name="download" size={16} /> {tr('admin.aiSettings.downloadWhisperCppWindows')}</button>
              <button className="btn" onClick={() => void run('model', () => aiApi.downloadWhisper('model', a.model), tr('admin.aiSettings.downloadingModel', { model: a.model }))} disabled={!!busy || dl?.state === 'downloading'}><Icon name="download" size={16} /> {tr('admin.aiSettings.downloadTheModelModel', { model: a.model })}</button>
            </div>
            {dl && dl.state !== 'idle' && (
              <p className={dl.state === 'error' ? 'form-error' : 'muted'} role="status">
                {dl.state === 'downloading' ? <>{tr('admin.updates.downloading')} {dl.what}: {formatBytes(dl.received)}{dl.total ? ` ${tr('admin.aiSettings.of', { value: formatBytes(dl.total) })}` : ''}</> : dl.state === 'ready' ? <>{tr('admin.aiSettings.downloadedWhat', { what: dl.what })}</> : <>{tr('admin.aiSettings.downloadFailedError', { error: dl.error })}</>}
              </p>
            )}
          </>
        ) : (
          <div className="form-row">
            <Field label={tr('settings.listenbrainz.apiUrl')} hint={tr('admin.aiSettings.openaiCompatibleEG')}>
              <input className="input mono" value={a.apiUrl ?? ''} onChange={(e) => setSub({ apiUrl: e.target.value || null })} />
            </Field>
            <Field label={tr('admin.aiSettings.model')}><input className="input mono" value={a.apiModel ?? ''} placeholder="whisper-1" onChange={(e) => setSub({ apiModel: e.target.value || null })} /></Field>
            <Field label={tr('settings.security.apiKey')}><input className="input mono" type="password" autoComplete="off" value={a.apiKey ?? ''} placeholder={tr('admin.aiSettings.notNeededForSelf')} onChange={(e) => setSub({ apiKey: e.target.value || null })} /></Field>
          </div>
        )}
        {subs && (
          subs.engine.ready
            ? <p className="muted"><Icon name="checkCircle" size={14} /> {tr('admin.aiSettings.ready')}{subs.engine.binary ? ` · ${subs.engine.binary}` : ''}</p>
            : <ul className="ai-problems">{subs.engine.problems.map((p) => <li key={p}><Icon name="alert" size={14} /> {p}</li>)}</ul>
        )}
        <div className="form-row">
          <Field label={tr('admin.aiSettings.languagesToGenerate')} hint={tr('admin.aiSettings.isoCodesEG')}>
            <input className="input" value={langText ?? a.languages.join(', ')} placeholder={tr('admin.aiSettings.roEn')} onChange={(e) => setLangText(e.target.value)} onBlur={() => {
              if (langText != null) setSub({ languages: langList(langText) });
              setLangText(null);
            }} />
          </Field>
          <Field label={tr('admin.aiSettings.nightWindowStarts')}><input className="input" type="time" value={a.windowStart} onChange={(e) => setSub({ windowStart: e.target.value || '01:00' })} /></Field>
          <Field label={tr('admin.aiSettings.andEnds')}><input className="input" type="time" value={a.windowEnd} onChange={(e) => setSub({ windowEnd: e.target.value || '07:00' })} /></Field>
        </div>
        <Switch checked={a.translate} onChange={(v) => setSub({ translate: v })} label={tr('admin.aiSettings.translateWithTheLanguage')} hint={status?.llmConfigured ? tr('admin.aiSettings.usesTheModelAbove') : tr('admin.aiSettings.needsALanguageModel')} />
        {subs && <SubtitleQueue status={subs} reload={reload} />}
      </section>

      <section className="settings-card">
        <h2><Icon name="search" size={18} /> {tr('admin.aiSettings.ask')}</h2>
        <Switch checked={ai.ask.embeddings} onChange={(v) => set({ ask: { ...ai.ask, embeddings: v } })} label={tr('admin.aiSettings.semanticMatchingOfPlots')}
          hint={tr('admin.aiSettings.findsFilmsByDescription')} />
        {ai.ask.embeddings && (
          <div className="form-row">
            <Field label={tr('admin.aiSettings.embeddingsFrom')}>
              <select className="input" value={ai.ask.embeddingSource} onChange={(e) => set({ ask: { ...ai.ask, embeddingSource: e.target.value as 'local' | 'api' } })}>
                <option value="local">{tr('admin.aiSettings.thisServerSmallEnglish')}</option>
                <option value="api">{tr('admin.aiSettings.theLanguageModelServer')}</option>
              </select>
            </Field>
            {ai.ask.embeddingSource === 'api' && (
              <Field label={tr('admin.aiSettings.embeddingModel')} hint={tr('admin.aiSettings.eGNomicEmbed')}>
                <input className="input mono" value={ai.ask.embeddingModel ?? ''} onChange={(e) => set({ ask: { ...ai.ask, embeddingModel: e.target.value || null } })} />
              </Field>
            )}
          </div>
        )}
        {status?.embeddings && ai.ask.embeddings && (
          <div className="row-gap">
            <span className="muted">{tr('admin.aiSettings.xOfY', { value: status.embeddings.count.toLocaleString(), total: status.embeddings.total.toLocaleString() })} {tr('admin.aiSettings.titlesEmbedded')}{status.embeddings.error ? ` · ${status.embeddings.error}` : ''}</span>
            <button className="btn btn-sm" onClick={() => void run('emb', aiApi.buildEmbeddings, tr('admin.aiSettings.buildingEmbeddings'))} disabled={!!busy}><Icon name="refresh" size={14} /> {tr('admin.aiSettings.buildNowSaveFirst')}</button>
          </div>
        )}
      </section>

      <section className="settings-card">
        <h2><Icon name="chapters" size={18} /> {tr('settings.skip.recap')}</h2>
        <div className="form-row">
          <Field label={tr('admin.aiSettings.offerARecapAfter')} hint={tr('admin.aiSettings.alsoOfferedAtThe')}>
            <select className="input" value={ai.recaps.minGapDays} onChange={(e) => set({ recaps: { ...ai.recaps, minGapDays: Number(e.target.value) } })}>
              {[3, 5, 7, 10, 14, 30].map((d) => <option key={d} value={d}>{tr('admin.serverImport.valueDays', { value: d })}</option>)}
            </select>
          </Field>
          <Field label={tr('admin.aiSettings.episodesToRecap')}>
            <select className="input" value={ai.recaps.maxEpisodes} onChange={(e) => set({ recaps: { ...ai.recaps, maxEpisodes: Number(e.target.value) } })}>
              {[1, 2, 3].map((d) => <option key={d} value={d}>{tr('admin.aiSettings.theLastValue', { value: d })}</option>)}
            </select>
          </Field>
        </div>
      </section>
    </div>
  );
}
