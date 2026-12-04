import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import type { AiHealthResponse, AiLlmProvider, AiSettings, AiStatus, AiTtsProvider, AutoSubtitleJob, AutoSubtitleSettings, AutoSubtitleStatus, WhisperModelSize } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { relativeTime } from '@/admin/format';
import { JobRow } from '@/admin/JobList';
import { etaText, isLocalUrl, llmPresets, phaseLabel, ttsPresets } from '@/admin/playback';
import { ProviderChain } from '@/admin/ProviderChain';
import { ListField } from '@/admin/SchemaForm';
import { Actions, AdminPage, Badge, Badges, Card, Heading, Note, notify, NumberField, SaveBar, SelectField, showError, SwitchField, TextField } from '@/admin/ui';
import { useSettingsForm } from '@/admin/useSettingsForm';
import { useTheme } from '@/theme';
import { formatBytes } from '@/utils/format';
import { t as tr } from '@/i18n';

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
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

type SubsStatus = AutoSubtitleStatus & { models: Record<WhisperModelSize, { file: string; mb: number; note: string }> };

function jobDetail(j: AutoSubtitleJob): string {
  return [
    j.language.toUpperCase() +
      (j.spokenLanguage && j.spokenLanguage !== j.language ? tr('admin.aiSettings.from', { spokenLanguage: j.spokenLanguage.toUpperCase(), value: j.translated ? ` ${tr('admin.aiSettings.translated')}` : '' }) : ''),
    j.cues ? tr('admin.aiSettings.lines', { cues: j.cues }) : null,
    j.finishedAt ? relativeTime(j.finishedAt) : null,
  ]
    .filter(Boolean)
    .join(' · ');
}
function jobProgress(j: AutoSubtitleJob): string | undefined {
  if (j.status === 'running') return `${phaseLabel(j.phase)} ${etaText(j.etaSeconds)}`.trim() || undefined;
  if (j.status === 'queued' && j.progress > 0) return `${j.progress}${tr('admin.aiSettings.done')} ${phaseLabel(j.phase ?? 'waiting')}`;
  return undefined;
}

/** Admin → AI: provider chains, fallback log, radio host, features, automatic subtitles (with their queue), Ask, recaps. */
export default function AdminAi() {
  const t = useTheme();
  const admin = useAdminApi();
  const f = useSettingsForm();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [subs, setSubs] = useState<SubsStatus | null>(null);
  const [health, setHealth] = useState<AiHealthResponse | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const reload = useCallback(() => {
    admin.aiStatus().then(setStatus).catch(() => undefined);
    admin.aiSubtitles().then(setSubs).catch(() => undefined);
    admin.aiHealth().then(setHealth).catch(() => undefined);
  }, [admin]);
  useEffect(() => reload(), [reload]);
  // Live progress while a job or a download runs.
  useEffect(() => {
    const live = !!subs?.running || subs?.download.state === 'downloading';
    const id = setInterval(reload, live ? 3000 : 20000);
    return () => clearInterval(id);
  }, [subs?.running, subs?.download.state, reload]);
  useEffect(() => {
    if (!f.dirty && f.orig) reload();
  }, [f.dirty, f.orig, reload]);

  const ai: AiSettings | null = f.draft ? { ...AI_DEFAULTS, ...(f.draft.ai ?? {}) } : null;
  const saved = useMemo(() => ({ llm: new Set((f.orig?.ai?.llmProviders ?? []).map((p) => p.id)), tts: new Set((f.orig?.ai?.ttsProviders ?? []).map((p) => p.id)) }), [f.orig]);
  const llm = useMemo(() => llmPresets(), []);
  const tts = useMemo(() => ttsPresets(), []);
  const set = (p: Partial<AiSettings>) => f.setDraft((d) => (d ? { ...d, ai: { ...AI_DEFAULTS, ...(d.ai ?? {}), ...p } } : d));

  const run = async (key: string, fn: () => Promise<unknown>, msg?: string) => {
    setBusy(key);
    try {
      await fn();
      if (msg) notify(msg);
      reload();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  };

  const a = ai?.autoSubtitles;
  const setSub = (p: Partial<AutoSubtitleSettings>) => ai && set({ autoSubtitles: { ...ai.autoSubtitles, ...p } });
  const loc = ai?.weatherLocation ?? null;
  const dl = subs?.download;
  const providerName = (id: string) => (id === 'builtin' ? tr('admin.branding.builtIn') : health?.providers.find((p) => p.id === id)?.name ?? id);

  return (
    <AdminPage
      title={tr('web.askResults.ai')}
      subtitle={tr('admin.aiSettings.oneLanguageModelFor')}
      loading={!ai && !f.q.error}
      error={!ai ? f.q.error : null}
      onRetry={() => void f.refresh()}
      refreshing={f.q.refreshing}
      onRefresh={() => {
        void f.refresh();
        reload();
      }}
      footer={<SaveBar dirty={f.dirty} saving={f.saving} onSave={() => void f.save()} onDiscard={f.discard} />}
    >
      {ai && a ? (
        <View style={{ gap: t.space.xs }}>
          <Heading>{tr('admin.aiSettings.languageModels')}</Heading>
          <Note>{tr('admin.aiSettings.anOrderedFallbackChain')}</Note>
          <ProviderChain<AiLlmProvider> kind="llm" list={ai.llmProviders ?? []} onChange={(llmProviders) => set({ llmProviders })} health={health?.providers ?? []} savedIds={saved.llm} presets={llm} />
          <SettingSection>
            <NumberField
              label={tr('admin.aiSettings.dailyLimitModelCalls')}
              hint={`${tr('admin.aiSettings.keepsFreeTiersFree')}${status ? ` ${tr('admin.aiSettings.today', { used: status.usage.used, value: status.usage.max ? `/${status.usage.max}` : '' })}` : ''}`}
              rules={{ min: 0, integer: true }}
              value={ai.llm.maxRequestsPerDay}
              onChange={(v) => set({ llm: { ...ai.llm, maxRequestsPerDay: v ?? 0 } })}
            />
          </SettingSection>
          {(ai.llmProviders ?? []).some((p) => p.enabled && !isLocalUrl(p.url)) ? <Note tone="warning">{tr('admin.aiSettings.aHostedServiceReceives')}</Note> : null}

          <Heading>{tr('admin.aiSettings.voicesTextToSpeech')}</Heading>
          <Note>{tr('admin.aiSettings.usedByTheDj')}</Note>
          <ProviderChain<AiTtsProvider> kind="tts" list={ai.ttsProviders ?? []} onChange={(ttsProviders) => set({ ttsProviders })} health={health?.providers ?? []} savedIds={saved.tts} presets={tts} />

          <Heading>{tr('admin.aiSettings.providerFallbackLog')}</Heading>
          {health?.events.length ? (
            <Card>
              {health.events.slice(0, 50).map((e, i) => (
                <View key={`${e.at}-${i}`} style={{ gap: 1 }}>
                  <T variant="small" weight="600">{`${providerName(e.from)} → ${providerName(e.to)}`}</T>
                  <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                    {[new Date(e.at).toLocaleString(), e.feature, e.reason].join(' · ')}
                  </T>
                </View>
              ))}
            </Card>
          ) : (
            <Note>{tr('admin.aiSettings.noFallbacksYetWhen')}</Note>
          )}

          <Note style={{ marginTop: t.space.md }}>{tr('admin.aiSettings.bothAreOffBy')}</Note>
          <SettingSection title={tr('admin.aiSettings.radioHostYourDj')}>
            <TextField
              label={tr('admin.aiSettings.weatherLocationName')}
              hint={`${tr('admin.aiSettings.forTheHostsWeather')} ${tr('admin.aiSettings.weatherComesFrom')} ${tr('admin.aiSettings.openMeteo')} ${tr('admin.aiSettings.noKeyDataUnder')}`}
              placeholder={tr('admin.aiSettings.eGBucharest')}
              autoCapitalize="words"
              value={loc?.name ?? ''}
              onChange={(name) => set({ weatherLocation: name || loc ? { name, lat: loc?.lat ?? 0, lon: loc?.lon ?? 0 } : null })}
            />
            {loc ? (
              <>
                <NumberField label={tr('admin.aiSettings.latitude')} rules={{ min: -90, max: 90 }} value={loc.lat} onChange={(v) => set({ weatherLocation: { ...loc, lat: v ?? 0 } })} />
                <NumberField label={tr('admin.aiSettings.longitude')} rules={{ min: -180, max: 180 }} value={loc.lon} onChange={(v) => set({ weatherLocation: { ...loc, lon: v ?? 0 } })} />
              </>
            ) : null}
            <SwitchField label={tr('admin.aiSettings.onlineMusicFactsMusicbrainz')} hint={tr('admin.aiSettings.artistOriginsStartYears')} value={!!ai.onlineFacts} onChange={(onlineFacts) => set({ onlineFacts })} />
            <SelectField<number>
              label={tr('admin.aiSettings.yourDjReplayA')}
              hint={tr('admin.aiSettings.antiRepeatCooldownFor')}
              value={ai.djTrackCooldownDays ?? 7}
              options={[0, 1, 3, 7, 14, 30].map((d) => ({ value: d, label: d === 0 ? tr('admin.aiSettings.noCooldown') : tr('admin.aiSettings.days', { count: d }) }))}
              onChange={(djTrackCooldownDays) => set({ djTrackCooldownDays })}
            />
          </SettingSection>
          {loc ? (
            <Actions>
              <Button icon="close" label={tr('admin.aiSettings.noWeather')} size="sm" variant="ghost" onPress={() => set({ weatherLocation: null })} />
            </Actions>
          ) : null}

          <SettingSection title={tr('admin.branding.features')}>
            <SwitchField label={tr('admin.aiSettings.askNaturalLanguageSearch')} hint={tr('admin.aiSettings.somethingFunnyUnder90')} value={ai.features.ask} onChange={(v) => set({ features: { ...ai.features, ask: v } })} />
            <SwitchField label={tr('admin.aiSettings.previouslyOnRecaps')} hint={tr('admin.aiSettings.spoilerSafeRecapWhen')} value={ai.features.recaps} onChange={(v) => set({ features: { ...ai.features, recaps: v } })} />
            <SwitchField label={tr('admin.aiSettings.automaticSubtitlesSpeechTo')} hint={tr('admin.aiSettings.lastResortWhenNo')} value={ai.features.autoSubtitles} onChange={(v) => set({ features: { ...ai.features, autoSubtitles: v } })} />
            <SwitchField label={tr('admin.aiSettings.letTheAiDj')} hint={tr('admin.aiSettings.offTheDjKeeps')} value={ai.features.dj} onChange={(v) => set({ features: { ...ai.features, dj: v } })} />
          </SettingSection>

          <Note>{`${tr('admin.aiSettings.titlesThatStillHave')} ${tr('admin.aiSettings.autoGeneratedAi')}. ${tr('admin.aiSettings.translatedLineByLine')}`}</Note>
          <SettingSection title={tr('admin.aiSettings.automaticSubtitles')}>
            <SelectField<AutoSubtitleSettings['engine']>
              label={tr('admin.aiSettings.speechToTextEngine')}
              value={a.engine}
              options={[
                { value: 'whisper-cpp', label: tr('admin.aiSettings.whisperCppOnThis') },
                { value: 'api', label: tr('admin.aiSettings.speechToTextApi') },
              ]}
              onChange={(engine) => setSub({ engine })}
            />
            {a.engine === 'whisper-cpp' ? (
              <>
                <SelectField<WhisperModelSize>
                  label={tr('admin.aiSettings.model')}
                  hint={subs?.models[a.model]?.note}
                  value={a.model}
                  options={(['tiny', 'base', 'small', 'medium'] as const).map((m) => ({ value: m, label: `${m} (${subs?.models[m]?.mb ?? '?'} ${tr('admin.aiSettings.mb')}` }))}
                  onChange={(model) => setSub({ model })}
                />
                <NumberField label={tr('admin.aiSettings.cpuThreads')} hint={tr('admin.aiSettings.0HalfTheCores')} rules={{ min: 0, max: 64, integer: true }} value={a.threads} onChange={(v) => setSub({ threads: v ?? 0 })} />
                <TextField label={tr('admin.aiSettings.ownModelFileOptional')} hint={tr('admin.aiSettings.aGgmlBinOf')} mono value={a.modelPath ?? ''} onChange={(x) => setSub({ modelPath: x || null })} />
              </>
            ) : (
              <>
                <TextField label={tr('settings.listenbrainz.apiUrl')} hint={tr('admin.aiSettings.openaiCompatibleEG')} mono keyboardType="url" value={a.apiUrl ?? ''} onChange={(x) => setSub({ apiUrl: x || null })} />
                <TextField label={tr('admin.aiSettings.model')} placeholder="whisper-1" mono value={a.apiModel ?? ''} onChange={(x) => setSub({ apiModel: x || null })} />
                <TextField label={tr('settings.security.apiKey')} placeholder={tr('admin.aiSettings.notNeededForSelf')} mono secure value={a.apiKey ?? ''} onChange={(x) => setSub({ apiKey: x || null })} />
              </>
            )}
            <ListField label={tr('admin.aiSettings.languagesToGenerate')} hint={tr('admin.aiSettings.isoCodesEG')} placeholder={tr('admin.aiSettings.roEn')} value={a.languages} onChange={(languages) => setSub({ languages: languages.map((x) => x.toLowerCase()) })} />
            <TextField label={tr('admin.aiSettings.nightWindowStarts')} placeholder="01:00" keyboardType="numbers-and-punctuation" maxLength={5} value={a.windowStart} error={TIME.test(a.windowStart) ? undefined : 'HH:MM'} onChange={(windowStart) => setSub({ windowStart })} />
            <TextField label={tr('admin.aiSettings.andEnds')} placeholder="07:00" keyboardType="numbers-and-punctuation" maxLength={5} value={a.windowEnd} error={TIME.test(a.windowEnd) ? undefined : 'HH:MM'} onChange={(windowEnd) => setSub({ windowEnd })} />
            <SwitchField label={tr('admin.aiSettings.translateWithTheLanguage')} hint={status?.llmConfigured ? tr('admin.aiSettings.usesTheModelAbove') : tr('admin.aiSettings.needsALanguageModel')} value={a.translate} onChange={(translate) => setSub({ translate })} />
          </SettingSection>
          {a.engine === 'whisper-cpp' ? (
            <Actions>
              <Button icon="download-outline" label={tr('admin.aiSettings.downloadWhisperCppWindows')} size="sm" variant="secondary" loading={busy === 'bin'} disabled={!!busy || dl?.state === 'downloading'} onPress={() => void run('bin', () => admin.aiDownloadWhisper('binary'), tr('admin.aiSettings.downloadingWhisper'))} />
              <Button
                icon="download-outline"
                label={tr('admin.aiSettings.downloadTheModelModel', { model: a.model })}
                size="sm"
                variant="secondary"
                loading={busy === 'model'}
                disabled={!!busy || dl?.state === 'downloading'}
                onPress={() => void run('model', () => admin.aiDownloadWhisper('model', a.model), tr('admin.aiSettings.downloadingModel', { model: a.model }))}
              />
            </Actions>
          ) : null}
          {dl && dl.state !== 'idle' ? (
            <Note tone={dl.state === 'error' ? 'danger' : undefined}>
              {dl.state === 'downloading'
                ? `${tr('admin.updates.downloading')} ${dl.what}: ${formatBytes(dl.received)}${dl.total ? ` ${tr('admin.aiSettings.of', { value: formatBytes(dl.total) })}` : ''}`
                : dl.state === 'ready'
                  ? tr('admin.aiSettings.downloadedWhat', { what: dl.what ?? '' })
                  : tr('admin.aiSettings.downloadFailedError', { error: dl.error ?? '' })}
            </Note>
          ) : null}
          {subs ? (
            subs.engine.ready ? (
              <Note tone="success">{`${tr('admin.aiSettings.ready')}${subs.engine.binary ? ` · ${subs.engine.binary}` : ''}`}</Note>
            ) : (
              subs.engine.problems.map((p) => (
                <Note key={p} tone="warning">
                  {p}
                </Note>
              ))
            )
          ) : null}
          {subs ? (
            <View style={{ gap: t.space.sm, marginBottom: t.space.lg }}>
              <Badges>
                <Badge label={subs.inWindow ? tr('admin.aiSettings.insideTheNightWindow') : tr('admin.aiSettings.outsideTheNightWindow')} tone={subs.inWindow ? 'success' : 'muted'} />
              </Badges>
              <Actions>
                <Button icon="play" label={tr('admin.serverSettings.runNow')} size="sm" variant="secondary" disabled={!subs.enabled || !subs.engine.ready || !!subs.running} onPress={() => void run('run', admin.aiRunSubtitles, tr('admin.aiSettings.startedOneAtATime'))} />
                {subs.running ? <Button icon="stop" label={tr('settings.downloadRules.stop')} size="sm" variant="secondary" onPress={() => void run('stop', admin.aiStopSubtitles, tr('admin.aiSettings.stoppingAfterStep'))} /> : null}
                {subs.recent.length ? <Button icon="trash-outline" label={tr('admin.aiSettings.clearFailedSkipped')} size="sm" variant="ghost" onPress={() => void run('clear', admin.aiClearJobs)} /> : null}
              </Actions>
              {subs.running ? <JobRow j={subs.running} detail={jobDetail(subs.running)} progressText={jobProgress(subs.running)} /> : null}
              <Heading>{`${tr('admin.aiSettings.queue')} · ${subs.queued.length}`}</Heading>
              {subs.queued.length ? (
                subs.queued.slice(0, 20).map((j) => <JobRow key={j.id} j={j} detail={jobDetail(j)} progressText={jobProgress(j)} onRemove={() => void run(`rm${j.id}`, () => admin.aiRemoveJob(j.id))} />)
              ) : (
                <Note>{tr('admin.aiSettings.nothingWaitingTheTask')}</Note>
              )}
              <Heading>{tr('admin.aiSettings.doneRecently')}</Heading>
              {subs.recent.length ? subs.recent.slice(0, 30).map((j) => <JobRow key={j.id} j={j} detail={jobDetail(j)} />) : <Note>{tr('admin.aiSettings.noGeneratedSubtitlesYet')}</Note>}
            </View>
          ) : null}

          <SettingSection title={tr('admin.aiSettings.ask')}>
            <SwitchField label={tr('admin.aiSettings.semanticMatchingOfPlots')} hint={tr('admin.aiSettings.findsFilmsByDescription')} value={ai.ask.embeddings} onChange={(embeddings) => set({ ask: { ...ai.ask, embeddings } })} />
            {ai.ask.embeddings ? (
              <SelectField<'local' | 'api'>
                label={tr('admin.aiSettings.embeddingsFrom')}
                value={ai.ask.embeddingSource}
                options={[
                  { value: 'local', label: tr('admin.aiSettings.thisServerSmallEnglish') },
                  { value: 'api', label: tr('admin.aiSettings.theLanguageModelServer') },
                ]}
                onChange={(embeddingSource) => set({ ask: { ...ai.ask, embeddingSource } })}
              />
            ) : null}
            {ai.ask.embeddings && ai.ask.embeddingSource === 'api' ? (
              <TextField label={tr('admin.aiSettings.embeddingModel')} hint={tr('admin.aiSettings.eGNomicEmbed')} mono value={ai.ask.embeddingModel ?? ''} onChange={(x) => set({ ask: { ...ai.ask, embeddingModel: x || null } })} />
            ) : null}
          </SettingSection>
          {status?.embeddings && ai.ask.embeddings ? (
            <Card>
              <T variant="small" tone="muted">
                {`${tr('admin.aiSettings.xOfY', { value: status.embeddings.count.toLocaleString(), total: status.embeddings.total.toLocaleString() })} ${tr('admin.aiSettings.titlesEmbedded')}${status.embeddings.error ? ` · ${status.embeddings.error}` : ''}`}
              </T>
              <Actions>
                <Button icon="refresh" label={tr('admin.aiSettings.buildNowSaveFirst')} size="sm" variant="secondary" loading={busy === 'emb'} disabled={!!busy} onPress={() => void run('emb', admin.aiBuildEmbeddings, tr('admin.aiSettings.buildingEmbeddings'))} />
              </Actions>
            </Card>
          ) : null}

          <SettingSection title={tr('settings.skip.recap')}>
            <SelectField<number>
              label={tr('admin.aiSettings.offerARecapAfter')}
              hint={tr('admin.aiSettings.alsoOfferedAtThe')}
              value={ai.recaps.minGapDays}
              options={[3, 5, 7, 10, 14, 30].map((d) => ({ value: d, label: tr('admin.serverImport.valueDays', { value: d }) }))}
              onChange={(minGapDays) => set({ recaps: { ...ai.recaps, minGapDays } })}
            />
            <SelectField<number>
              label={tr('admin.aiSettings.episodesToRecap')}
              value={ai.recaps.maxEpisodes}
              options={[1, 2, 3].map((d) => ({ value: d, label: tr('admin.aiSettings.theLastValue', { value: d }) }))}
              onChange={(maxEpisodes) => set({ recaps: { ...ai.recaps, maxEpisodes } })}
            />
          </SettingSection>
        </View>
      ) : null}
    </AdminPage>
  );
}
