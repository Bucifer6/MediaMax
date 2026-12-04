import { useCallback, useEffect, useState } from 'react';
import { Linking, View } from 'react-native';
import type { KaraokeSettings, StemsStatus } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { mb } from '@/admin/playback';
import { Actions, AdminPage, Card, Note, NumberField, SaveBar, SelectField, showError, SwitchField, TextField } from '@/admin/ui';
import { useSettingsForm } from '@/admin/useSettingsForm';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

const KARAOKE_DEFAULTS: KaraokeSettings = { stemsEnabled: false, stemsModelUrl: null, stemsModelSha256: null, writeLrcSidecars: false, stemsEngine: 'auto', stemsBackend: 'auto', stemsThreads: null };

/** Admin → Server settings → Karaoke & lyrics: .lrc writing and AI stem separation (where it runs, the model download). */
export default function AdminKaraokeSettings() {
  const t = useTheme();
  const admin = useAdminApi();
  const f = useSettingsForm();
  const [st, setSt] = useState<StemsStatus | null>(null);
  const refresh = useCallback(() => {
    admin
      .stemsStatus()
      .then(setSt)
      .catch(() => undefined);
  }, [admin]);
  useEffect(() => refresh(), [refresh]);
  const busy = !!st?.model?.downloading || st?.native?.download?.state === 'downloading' || st?.ortDownload?.state === 'downloading';
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(refresh, 1000);
    return () => clearInterval(id);
  }, [busy, refresh]);
  // A save changes what the server reports (model, engine): read it again afterwards.
  useEffect(() => {
    if (!f.dirty) refresh();
  }, [f.dirty, refresh]);

  const s = f.draft;
  const k: KaraokeSettings = { ...KARAOKE_DEFAULTS, ...(s?.karaoke ?? {}) };
  const set = (p: Partial<KaraokeSettings>) => f.setDraft((d) => (d ? { ...d, karaoke: { ...KARAOKE_DEFAULTS, ...(d.karaoke ?? {}), ...p } } : d));
  const model = st?.model;
  const nat = st?.native;
  const server = st?.engine === 'server';

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      showError(e);
    } finally {
      refresh();
    }
  };

  return (
    <AdminPage
      title={tr('admin.serverSettings.karaokeLyrics')}
      loading={!s && !f.q.error}
      error={!s ? f.q.error : null}
      onRetry={() => void f.refresh()}
      refreshing={f.q.refreshing}
      onRefresh={() => {
        void f.refresh();
        refresh();
      }}
      footer={<SaveBar dirty={f.dirty} saving={f.saving} onSave={() => void f.save()} onDiscard={f.discard} />}
    >
      {s ? (
        <View style={{ gap: t.space.xs }}>
          <Note>{`${tr('admin.karaokeSettings.lyricsComeFromEdits')} .lrc/.txt ${tr('admin.karaokeSettings.filesNextToThe')} ${tr('admin.karaokeSettings.prepareAi')} ${tr('admin.karaokeSettings.inThePlayerThe')}`}</Note>
          <SettingSection>
            <SwitchField label={tr('admin.karaokeSettings.allowWritingLrcFiles')} hint={tr('admin.karaokeSettings.whenSavingLyricsThe')} value={k.writeLrcSidecars} onChange={(writeLrcSidecars) => set({ writeLrcSidecars })} />
            <SwitchField label={tr('admin.karaokeSettings.enableAiStemSeparation')} hint={tr('admin.karaokeSettings.downloadsTheSeparationModel')} value={k.stemsEnabled} onChange={(stemsEnabled) => set({ stemsEnabled })} />
          </SettingSection>
          {k.stemsEnabled ? (
            <>
              <SettingSection title={tr('admin.karaokeSettings.separation')}>
                <TextField label={tr('admin.karaokeSettings.modelUrl')} hint={tr('admin.karaokeSettings.emptyTheDefaultHt')} placeholder={tr('admin.karaokeSettings.defaultHtDemucsV4')} mono value={k.stemsModelUrl ?? ''} onChange={(x) => set({ stemsModelUrl: x.trim() || null })} />
                {k.stemsModelUrl ? (
                  <TextField label={tr('admin.karaokeSettings.modelSha256')} hint={tr('admin.karaokeSettings.requiredForACustom')} mono value={k.stemsModelSha256 ?? ''} onChange={(x) => set({ stemsModelSha256: x.trim() || null })} />
                ) : null}
                <SelectField<NonNullable<KaraokeSettings['stemsEngine']>>
                  label={tr('admin.karaokeSettings.separateOn')}
                  hint={tr('admin.karaokeSettings.automaticOnThisServer')}
                  value={k.stemsEngine ?? 'auto'}
                  options={[
                    { value: 'auto', label: tr('settings.automatic') },
                    { value: 'server', label: tr('admin.updates.thisServer') },
                    { value: 'browser', label: tr('admin.karaokeSettings.theAdministratorsBrowser') },
                  ]}
                  onChange={(stemsEngine) => set({ stemsEngine })}
                />
                {(k.stemsEngine ?? 'auto') !== 'browser' ? (
                  <>
                    <SelectField<'auto' | 'cpu'>
                      label={tr('admin.karaokeSettings.serverProcessor')}
                      hint={tr('admin.karaokeSettings.automaticUsesTheGpu')}
                      value={k.stemsBackend ?? 'auto'}
                      options={[
                        { value: 'auto', label: tr('admin.karaokeSettings.automaticGpuWhenAvailable') },
                        { value: 'cpu', label: tr('admin.karaokeSettings.cpuOnly') },
                      ]}
                      onChange={(stemsBackend) => set({ stemsBackend })}
                    />
                    <NumberField label={tr('admin.karaokeSettings.serverCpuThreads')} hint={tr('admin.karaokeSettings.emptyAllCoresBut')} placeholder={tr('settings.automatic')} rules={{ min: 1, max: 256, integer: true, nullable: true }} value={k.stemsThreads ?? null} onChange={(stemsThreads) => set({ stemsThreads })} />
                  </>
                ) : null}
              </SettingSection>
              {f.dirty ? <Note>{tr('admin.karaokeSettings.saveToSeeThe')}</Note> : null}
              {nat && !f.dirty ? (
                <Card>
                  <T weight="700">{`${tr('admin.karaokeSettings.separation')} ${server ? tr('admin.karaokeSettings.onThisServer') : tr('admin.karaokeSettings.inTheAdministratorsBrowser')}`}</T>
                  <T variant="small" tone="muted">
                    {server
                      ? nat.ready
                        ? tr('admin.karaokeSettings.nativeAiRuntimeReady', {
                            version: nat.version,
                            value: nat.lastBackend ? tr('admin.karaokeSettings.lastRunOn', { value: nat.lastBackend === 'cpu' ? tr('admin.karaokeSettings.theCpu') : tr('admin.karaokeSettings.theGpu', { lastBackend: nat.lastBackend }) }) : '',
                            value2: nat.queued ? ` ${tr('admin.karaokeSettings.trackSQueued', { queued: nat.queued })}` : '',
                          })
                        : nat.download?.state === 'downloading'
                          ? tr('admin.karaokeSettings.downloadingTheNativeAi', { value: mb(nat.download.received), value2: nat.download.total ? ` ${tr('common.ofTotal', { total: mb(nat.download.total) })}` : '' })
                          : tr('admin.karaokeSettings.theNativeAiRuntime', { version: nat.version })
                      : nat.supported
                        ? tr('admin.karaokeSettings.setToTheBrowser')
                        : tr('admin.karaokeSettings.thisServerCantRun', { reason: nat.reason ?? '' })}
                  </T>
                  {nat.download?.state === 'error' ? (
                    <T variant="small" tone="danger">
                      {tr('admin.karaokeSettings.nativeAiRuntimeDownload', { error: nat.download.error ?? '' })}
                    </T>
                  ) : null}
                  {server && nat.gpuProblem ? (
                    <T variant="small" tone="danger">
                      {tr('admin.karaokeSettings.theGpuGaveUnusable', { gpuProblem: nat.gpuProblem })}
                    </T>
                  ) : null}
                </Card>
              ) : null}
              {model && !f.dirty ? (
                <Card>
                  <T weight="700">{model.name}</T>
                  <T variant="small" tone="muted">
                    {model.ready
                      ? tr('admin.karaokeSettings.downloaded', { value: mb(model.bytes), value2: model.verified ? tr('admin.karaokeSettings.sha256Verified') : tr('admin.karaokeSettings.notPinnedBySha') })
                      : model.downloading
                        ? tr('admin.karaokeSettings.downloadingOf', { value: mb(model.downloading.received), value2: mb(model.downloading.total) })
                        : tr('admin.karaokeSettings.notDownloadedYet')}
                    {!server && !st?.ort
                      ? st?.ortDownload?.state === 'downloading'
                        ? ` ${tr('admin.karaokeSettings.downloadingTheAiRuntime', { value: mb(st.ortDownload.received), value2: st.ortDownload.total ? ` ${tr('common.ofTotal', { total: mb(st.ortDownload.total) })}` : '' })}`
                        : ` ${tr('admin.karaokeSettings.theAiRuntimeOnnxruntime')}`
                      : ''}
                  </T>
                  {!server && st?.ortDownload?.state === 'error' ? (
                    <T variant="small" tone="danger">
                      {tr('admin.karaokeSettings.aiRuntimeDownloadFailed', { error: st.ortDownload.error ?? '' })}
                    </T>
                  ) : null}
                  {model.error ? (
                    <T variant="small" tone="danger">
                      {model.error}
                    </T>
                  ) : null}
                  <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                    {model.licence}
                  </T>
                  <Actions>
                    {!model.ready && !model.downloading ? <Button icon="download-outline" label={tr('admin.karaokeSettings.downloadModelNow')} size="sm" onPress={() => void act(admin.stemsDownloadModel)} /> : null}
                    {model.downloading ? <Button label={tr('admin.karaokeSettings.cancelDownload')} size="sm" variant="secondary" onPress={() => void act(admin.stemsCancelModel)} /> : null}
                    {model.homepage ? <Button icon="open-outline" label={tr('admin.karaokeSettings.projectPage')} size="sm" variant="ghost" onPress={() => void Linking.openURL(model.homepage!)} /> : null}
                  </Actions>
                </Card>
              ) : null}
            </>
          ) : null}
        </View>
      ) : null}
    </AdminPage>
  );
}
