import { useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { OptionSheet } from '@/components/OptionSheet';
import { Screen, ScreenHeader } from '@/components/Screen';
import { SettingRow, SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { DOWNLOAD_QUALITIES, qualityLabel, useDownloads } from '@/state/downloads';
import { DELETE_AFTER_OPTIONS, STORAGE_LIMIT_OPTIONS, deleteAfterLabel, storageLimitLabel, waitingLabel } from '@/state/smartDownloads';
import { useTheme } from '@/theme';
import { formatBytes } from '@/utils/format';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

type Sheet = 'quality' | 'storage' | 'deleteAfter' | null;

/** Download settings: Wi-Fi only, storage limit, default quality, auto-delete, pause / resume, smart rules of this device. */
export default function DownloadSettings() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xl);
  const d = useDownloads();
  const [sheet, setSheet] = useState<Sheet>(null);
  const s = d.smart;
  const removeRule = (id: string, title: string) =>
    Alert.alert(tr('app.downloads.stopSmartDownloads'), tr('app.downloads.episodesStay', { title }), [
      { text: tr('player.cancel'), style: 'cancel' },
      {
        text: tr('settings.downloadRules.stop'),
        style: 'destructive',
        onPress: () => {
          const rule = d.rules.find((r) => r.id === id);
          if (!rule) return;
          // Offline or a server error: say so instead of an unhandled rejection.
          d.setRule({ id: rule.showId }, null).catch((e: unknown) => Alert.alert(tr('settings.downloadRules.smartDownloads'), e instanceof Error ? e.message : tr('common.couldNotSave')));
        },
      },
    ]);

  return (
    <Screen>
      <ScreenHeader title={tr('app.downloads.downloadSettings')} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace }}>
        <SettingSection title={tr('app.downloads.transfers')}>
          <SettingRow icon={s.paused ? 'play-outline' : 'pause-outline'} label={s.paused ? tr('app.downloads.resumeAllDownloads') : tr('app.downloads.pauseAllDownloads')} onPress={s.paused ? d.resumeAll : d.pauseAll} chevron={false} />
          <SettingRow icon="wifi-outline" label={tr('app.downloads.downloadOnWiFi')} toggle={s.wifiOnly} onToggle={(v) => d.setSmart({ wifiOnly: v })} />
          <SettingRow icon="battery-charging-outline" label={tr('app.downloads.smartDownloadsOnlyWhile')} toggle={s.chargingOnly} onToggle={(v) => d.setSmart({ chargingOnly: v })} />
        </SettingSection>
        {d.waitingFor ? (
          <T variant="small" tone="muted" style={{ marginTop: -t.space.sm, marginBottom: t.space.md, paddingHorizontal: t.space.sm }}>
            {waitingLabel[d.waitingFor]}
          </T>
        ) : null}
        <SettingSection title={tr('app.downloads.storage')}>
          <SettingRow icon="server-outline" label={tr('app.downloads.storageLimit')} value={storageLimitLabel(s.storageLimitGb)} onPress={() => setSheet('storage')} />
          <SettingRow icon="film-outline" label={tr('app.downloads.defaultQuality')} value={qualityLabel(d.defaultQuality)} onPress={() => setSheet('quality')} />
          <SettingRow icon="trash-outline" label={tr('app.downloads.deleteWatchedEpisodes')} value={deleteAfterLabel(s.deleteWatchedAfterHours)} onPress={() => setSheet('deleteAfter')} />
        </SettingSection>
        <T variant="small" tone="muted" style={{ marginTop: -t.space.sm, marginBottom: t.space.lg, paddingHorizontal: t.space.sm }}>
          {formatBytes(d.totalBytes) || '0 B'} {tr('app.downloads.usedWhenTheLimit')}
        </T>
        <SettingSection title={tr('app.downloads.smartDownloadsOnThis')}>
          {d.rules.length ? (
            d.rules.map((r) => (
              <SettingRow
                key={r.id}
                icon="sparkles-outline"
                label={r.showTitle}
                value={tr('app.downloads.next', { keepCount: r.keepCount, value: deleteAfterLabel(r.deleteWatchedAfterHours).toLowerCase() })}
                onPress={() => removeRule(r.id, r.showTitle)}
              />
            ))
          ) : (
            <View style={{ padding: t.space.md }}>
              <T variant="small" tone="muted">
                {tr('app.downloads.openAShowAnd')}
              </T>
            </View>
          )}
        </SettingSection>
        <T variant="small" tone="muted" style={{ paddingHorizontal: t.space.sm }}>
          {tr('app.downloads.newEpisodesAreFetched')}
        </T>
      </ScrollView>
      <OptionSheet
        visible={sheet === 'quality'}
        title={tr('app.settings.defaultDownloadQuality')}
        options={DOWNLOAD_QUALITIES.map((q) => ({ key: q.key, label: q.label, description: q.description, selected: q.key === d.defaultQuality }))}
        onSelect={(k) => {
          setSheet(null);
          d.setDefaultQuality(k);
        }}
        onClose={() => setSheet(null)}
      />
      <OptionSheet
        visible={sheet === 'storage'}
        title={tr('app.downloads.storageLimit')}
        options={STORAGE_LIMIT_OPTIONS.map((gb) => ({ key: String(gb ?? 'none'), label: storageLimitLabel(gb), selected: gb === s.storageLimitGb }))}
        onSelect={(k) => {
          setSheet(null);
          d.setSmart({ storageLimitGb: k === 'none' ? null : Number(k) });
          void d.refreshSmart();
        }}
        onClose={() => setSheet(null)}
      />
      <OptionSheet
        visible={sheet === 'deleteAfter'}
        title={tr('app.downloads.deleteWatchedEpisodes')}
        options={DELETE_AFTER_OPTIONS.map((h) => ({ key: String(h ?? 'never'), label: deleteAfterLabel(h), description: h == null ? undefined : tr('app.downloads.forShowsWithSmart'), selected: h === s.deleteWatchedAfterHours }))}
        onSelect={(k) => {
          setSheet(null);
          d.setSmart({ deleteWatchedAfterHours: k === 'never' ? null : Number(k) });
        }}
        onClose={() => setSheet(null)}
      />
    </Screen>
  );
}
