import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import type { ServerSettings, SubtitleOcrJob, SubtitleOcrStatus, SubtitleProviderInfo, SubtitleSettings, SubtitleToolsReport } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { moveItem } from '@/admin/form';
import { relativeTime } from '@/admin/format';
import { JobRow } from '@/admin/JobList';
import { ListField } from '@/admin/SchemaForm';
import { Actions, AdminPage, Badge, Badges, Card, Heading, Note, notify, NumberField, SaveBar, SelectField, showError, SwitchField, TextField } from '@/admin/ui';
import { useSettingsForm } from '@/admin/useSettingsForm';
import { useTheme } from '@/theme';
import { languageName } from '@/utils/format';
import { t as tr } from '@/i18n';

const SUBTITLE_DEFAULTS: SubtitleSettings = {
  providers: [
    { id: 'opensubtitles', enabled: true },
    { id: 'subsro', enabled: true },
  ],
  subsRo: { apiKey: null, baseUrl: 'https://api.subs.ro/v1.0' },
  languages: [],
  sync: false,
  minScore: 0,
  saveMode: 'data',
  ocr: { scheduled: false, preferOverBurnIn: true },
};
const OPENSUBS_DEFAULTS: ServerSettings['openSubtitles'] = { apiKey: null, username: null, password: null, autoLanguages: [] };

/** alass / unrar / 7-Zip / Tesseract found on the server (what each enables). */
function ToolsStatus() {
  const admin = useAdminApi();
  const t = useTheme();
  const [tools, setTools] = useState<SubtitleToolsReport | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(
    (refresh = false) => {
      setBusy(true);
      admin
        .subtitleTools(refresh)
        .then(setTools)
        .catch(() => setTools(null))
        .finally(() => setBusy(false));
    },
    [admin],
  );
  useEffect(() => load(), [load]);
  const rows: { key: keyof SubtitleToolsReport; name: string; what: string }[] = [
    { key: 'alass', name: 'alass', what: tr('admin.subtitleSettings.alassWhat') },
    { key: 'unrar', name: 'unrar', what: tr('admin.subtitleSettings.unrarWhat') },
    { key: 'sevenZip', name: tr('admin.subtitleSettings.7Zip7z'), what: tr('admin.subtitleSettings.sevenZipWhat') },
    { key: 'tesseract', name: 'Tesseract', what: tr('admin.subtitleSettings.tesseractWhat') },
  ];
  return (
    <View style={{ gap: t.space.sm, marginBottom: t.space.lg }}>
      <Heading right={<Button icon="refresh" label={tr('admin.subtitleSettings.checkAgain')} size="sm" variant="secondary" loading={busy} onPress={() => load(true)} />}>{tr('admin.subtitleSettings.subtitleTools')}</Heading>
      <Note>{tr('admin.subtitleSettings.optionalProgramsFoundOn')}</Note>
      <Card>
        {rows.map((r) => {
          const found = tools?.[r.key] ?? null;
          return (
            <View key={r.key} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: t.space.sm }}>
              <Icon name={found ? 'checkmark-circle' : 'close-circle-outline'} size={18} color={found ? t.colors.success : t.colors.textMuted} />
              <View style={{ flex: 1 }}>
                <T weight="600">{r.name}</T>
                <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                  {found ? found : r.what}
                </T>
              </View>
              <Badge label={tools == null ? tr('admin.storage.unknown') : found ? tr('admin.renderers.found') : tr('admin.serverImport.notFound')} tone={found ? 'success' : 'muted'} />
            </View>
          );
        })}
      </Card>
    </View>
  );
}

function ocrDetail(j: SubtitleOcrJob): string {
  return [
    j.language ? languageName(j.language) : null,
    j.format.toUpperCase(),
    j.ocrLanguage ? tr('admin.subtitleSettings.ocrReadWith', { language: j.ocrLanguage }) : null,
    j.cues ? tr('admin.subtitleSettings.ocrLines', { count: j.cues }) : null,
    j.finishedAt ? relativeTime(j.finishedAt) : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Tesseract's state and the OCR queue (refreshes every 3 s while something runs). */
function OcrQueue() {
  const admin = useAdminApi();
  const t = useTheme();
  const [st, setSt] = useState<SubtitleOcrStatus | null>(null);
  const load = useCallback(
    (refresh = false) =>
      admin
        .ocrStatus(refresh)
        .then(setSt)
        .catch(() => setSt(null)),
    [admin],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const busy = !!st?.running || !!st?.queued.length;
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => void load(), 3000);
    return () => clearInterval(id);
  }, [busy, load]);
  const act = async (fn: () => Promise<unknown>, msg?: string) => {
    try {
      await fn();
      if (msg) notify(msg);
      void load();
    } catch (e) {
      showError(e);
    }
  };
  if (!st) return null;
  const e = st.engine;
  return (
    <View style={{ gap: t.space.sm }}>
      <Badges>
        {e.ready ? (
          <Badge label={tr('admin.subtitleSettings.ocrEngine', { version: e.version ?? '?', languages: e.languages.join(', ') })} tone="success" />
        ) : (
          e.problems.map((p) => <Badge key={p} label={p} tone="warning" />)
        )}
      </Badges>
      <Actions>
        <Button icon="refresh" label={tr('admin.subtitleSettings.checkAgain')} size="sm" variant="secondary" onPress={() => void load(true)} />
        <Button icon="play" label={tr('admin.serverSettings.runNow')} size="sm" variant="secondary" disabled={!e.ready || !!st.running || !st.queued.length} onPress={() => void act(admin.ocrRun, tr('admin.subtitleSettings.ocrStarted'))} />
        {st.running ? <Button icon="stop" label={tr('settings.downloadRules.stop')} size="sm" variant="secondary" onPress={() => void act(admin.ocrStop, tr('admin.subtitleSettings.ocrStopping'))} /> : null}
        {st.recent.length ? <Button icon="trash-outline" label={tr('admin.subtitleSettings.ocrClear')} size="sm" variant="ghost" onPress={() => void act(admin.ocrClear)} /> : null}
      </Actions>
      {st.running ? <JobRow j={st.running} detail={ocrDetail(st.running)} progressText={st.running.phase ?? undefined} /> : null}
      <Heading>{`${tr('admin.subtitleSettings.ocrQueue')} · ${st.queued.length}`}</Heading>
      {st.queued.length ? (
        st.queued.slice(0, 20).map((j) => <JobRow key={j.id} j={j} detail={ocrDetail(j)} onRemove={() => void act(() => admin.ocrRemove(j.id))} />)
      ) : (
        <Note>{tr('admin.subtitleSettings.ocrNothingQueued')}</Note>
      )}
      <Heading>{tr('admin.subtitleSettings.ocrRecent')}</Heading>
      {st.recent.length ? st.recent.slice(0, 30).map((j) => <JobRow key={j.id} j={j} detail={ocrDetail(j)} />) : <Note>{tr('admin.subtitleSettings.ocrNothingYet')}</Note>}
    </View>
  );
}

/** Admin → Server settings → Subtitles: OpenSubtitles account, providers (order, on/off), Subs.ro, automatic downloads, sync and storage, tools, OCR. */
export default function AdminSubtitleSettings() {
  const t = useTheme();
  const admin = useAdminApi();
  const f = useSettingsForm();
  const [infos, setInfos] = useState<SubtitleProviderInfo[] | null>(null);
  useEffect(() => {
    admin
      .subtitleProviders()
      .then(setInfos)
      .catch(() => setInfos(null));
  }, [admin]);
  const s = f.draft;
  const os = { ...OPENSUBS_DEFAULTS, ...(s?.openSubtitles ?? {}) };
  const v: SubtitleSettings = {
    ...SUBTITLE_DEFAULTS,
    ...(s?.subtitles ?? {}),
    subsRo: { ...SUBTITLE_DEFAULTS.subsRo, ...(s?.subtitles?.subsRo ?? {}) },
    ocr: { ...SUBTITLE_DEFAULTS.ocr!, ...(s?.subtitles?.ocr ?? {}) },
  };
  const setOs = (p: Partial<ServerSettings['openSubtitles']>) => f.setDraft((d) => (d ? { ...d, openSubtitles: { ...os, ...p } } : d));
  const set = (p: Partial<SubtitleSettings>) => f.setDraft((d) => (d ? { ...d, subtitles: { ...v, ...p } } : d));

  // Rows in the configured order, then any provider the server knows that isn't listed yet (plugins).
  const ordered = [...v.providers];
  for (const i of infos ?? []) if (!ordered.some((o) => o.id === i.id)) ordered.push({ id: i.id, enabled: true });
  const info = (id: string) => infos?.find((i) => i.id === id);
  const label = (id: string) => info(id)?.name ?? (id === 'opensubtitles' ? 'OpenSubtitles' : id === 'subsro' ? 'Subs.ro' : id);

  return (
    <AdminPage
      title={tr('settings.subtitles')}
      loading={!s && !f.q.error}
      error={!s ? f.q.error : null}
      onRetry={() => void f.refresh()}
      refreshing={f.q.refreshing}
      onRefresh={() => void f.refresh()}
      footer={<SaveBar dirty={f.dirty} saving={f.saving} onSave={() => void f.save()} onDiscard={f.discard} />}
    >
      {s ? (
        <View style={{ gap: t.space.xs }}>
          <Note>{tr('admin.serverSettings.letsEveryoneSearchAnd')}</Note>
          <Note>{`${tr('admin.serverSettings.createAFreeApi')} opensubtitles.com/consumers ${tr('admin.serverSettings.andPasteItsKey')}`}</Note>
          <SettingSection title={tr('admin.serverSettings.opensubtitles')}>
            <TextField label={tr('settings.security.apiKey')} mono secure value={os.apiKey ?? ''} onChange={(x) => setOs({ apiKey: x.trim() || null })} />
            <TextField label={tr('settings.security.username')} hint={tr('admin.serverSettings.optionalAnAccountRaises')} value={os.username ?? ''} onChange={(x) => setOs({ username: x || null })} />
            <TextField label={tr('settings.password')} secure value={os.password ?? ''} onChange={(x) => setOs({ password: x || null })} />
          </SettingSection>

          <Heading>{tr('admin.subtitleSettings.providers')}</Heading>
          <Note>{tr('admin.subtitleSettings.searchesAskEveryEnabled')}</Note>
          {ordered.map((p, i) => {
            const inf = info(p.id);
            return (
              <Card key={p.id} style={{ opacity: p.enabled ? 1 : 0.7 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.xs }}>
                  <T weight="700" style={{ flex: 1 }} numberOfLines={1}>
                    {`${i + 1}. ${label(p.id)}`}
                  </T>
                  <Button icon="arrow-up" size="sm" variant="ghost" disabled={i === 0} accessibilityLabel={tr('admin.subtitleSettings.moveValueUp', { value: label(p.id) })} onPress={() => set({ providers: moveItem(ordered, i, -1) })} />
                  <Button icon="arrow-down" size="sm" variant="ghost" disabled={i === ordered.length - 1} accessibilityLabel={tr('admin.subtitleSettings.moveValueDown', { value: label(p.id) })} onPress={() => set({ providers: moveItem(ordered, i, 1) })} />
                </View>
                <Badges>
                  {inf && !inf.builtin ? <Badge label={tr('admin.subtitleSettings.plugin')} /> : null}
                  {inf && !inf.configured ? <Badge label={tr('admin.subtitleSettings.needsApiKey')} tone="warning" /> : null}
                  {!inf && infos ? <Badge label={tr('admin.subtitleSettings.notInstalled')} /> : null}
                </Badges>
                <View style={{ marginHorizontal: -t.space.md, marginBottom: -t.space.md }}>
                  <SwitchField label={`${tr('admin.subtitleSettings.enable')} ${label(p.id)}`} value={p.enabled} onChange={(on) => set({ providers: ordered.map((x) => (x.id === p.id ? { ...x, enabled: on } : x)) })} />
                </View>
              </Card>
            );
          })}

          <Note style={{ marginTop: t.space.md }}>{tr('admin.subtitleSettings.romanianSubtitlesAskSubs')}</Note>
          <SettingSection title="Subs.ro">
            <TextField label={tr('settings.security.apiKey')} mono secure value={v.subsRo.apiKey ?? ''} onChange={(x) => set({ subsRo: { ...v.subsRo, apiKey: x.trim() || null } })} />
            <TextField label={tr('admin.subtitleSettings.apiAddress')} hint={tr('admin.subtitleSettings.changeOnlyIfSubs')} mono value={v.subsRo.baseUrl} onChange={(baseUrl) => set({ subsRo: { ...v.subsRo, baseUrl } })} />
          </SettingSection>

          <SettingSection title={tr('admin.subtitleSettings.automaticDownloads')}>
            <ListField label={tr('admin.subtitleSettings.languages')} hint={tr('admin.subtitleSettings.twoLetterCodesIn')} placeholder={tr('admin.aiSettings.roEn')} value={v.languages} onChange={(languages) => set({ languages: languages.map((x) => x.toLowerCase()) })} />
            <NumberField label={tr('admin.subtitleSettings.minimumMatchScoreMinscore', { minScore: v.minScore })} hint={tr('admin.subtitleSettings.0TakesTheBest')} rules={{ min: 0, max: 100, integer: true }} value={v.minScore} onChange={(x) => set({ minScore: x ?? 0 })} />
          </SettingSection>

          <Note>{tr('admin.subtitleSettings.everySubtitleIsConverted')}</Note>
          <SettingSection title={tr('admin.subtitleSettings.afterDownload')}>
            <SwitchField label={tr('admin.subtitleSettings.syncDownloadedSubtitles')} hint={tr('admin.subtitleSettings.reTimeEachDownload')} value={v.sync} onChange={(sync) => set({ sync })} />
            <SelectField<'data' | 'sidecar'>
              label={tr('admin.subtitleSettings.saveTo')}
              value={v.saveMode}
              options={[
                { value: 'data', label: tr('admin.subtitleSettings.vibesDataFolderWorks') },
                { value: 'sidecar', label: tr('admin.subtitleSettings.nextToTheVideo') },
              ]}
              onChange={(saveMode) => set({ saveMode })}
            />
          </SettingSection>

          <ToolsStatus />

          <Note>{tr('admin.subtitleSettings.ocrIntro')}</Note>
          <SettingSection title={tr('admin.subtitleSettings.ocrTitle')}>
            <SwitchField label={tr('admin.subtitleSettings.ocrPreferText')} hint={tr('admin.subtitleSettings.ocrPreferTextHint')} value={v.ocr!.preferOverBurnIn} onChange={(on) => set({ ocr: { ...v.ocr!, preferOverBurnIn: on } })} />
            <SwitchField label={tr('admin.subtitleSettings.ocrScheduled')} hint={tr('admin.subtitleSettings.ocrScheduledHint')} value={v.ocr!.scheduled} onChange={(on) => set({ ocr: { ...v.ocr!, scheduled: on } })} />
          </SettingSection>
          <OcrQueue />
        </View>
      ) : null}
    </AdminPage>
  );
}
