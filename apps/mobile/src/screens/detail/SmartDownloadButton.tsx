import { useState } from 'react';
import { Alert } from 'react-native';
import type { Item } from '@/api/types';
import { Button } from '@/components/Button';
import { OptionSheet } from '@/components/OptionSheet';
import { useDownloads } from '@/state/downloads';
import { KEEP_OPTIONS, deleteAfterLabel } from '@/state/smartDownloads';
import { useCapabilities } from '@/state/session';
import { t as tr } from '@/i18n';

/**
 * Show page: smart downloads ("keep the next N unwatched episodes on this device") and "download all episodes".
 * Rules live on the server per device; the downloads provider fetches / deletes episodes as they are watched.
 */
export function SmartDownloadButton({ show }: { show: Item }) {
  const caps = useCapabilities();
  const d = useDownloads();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!caps.downloads || !d.supported) return null;
  const rule = d.ruleFor(show.id);

  const choose = async (key: string) => {
    setOpen(false);
    setBusy(true);
    try {
      if (key === 'all') await d.downloadShow(show.id);
      else await d.setRule(show, key === 'off' ? null : Number(key));
    } catch (e) {
      Alert.alert(tr('settings.downloadRules.smartDownloads'), e instanceof Error ? e.message : tr('common.couldNotSave'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button icon={rule ? 'sparkles' : 'sparkles-outline'} label={rule ? tr('app.smartDownloadButton.next', { keepCount: rule.keepCount }) : undefined} variant="secondary" size="lg" onPress={() => setOpen(true)} loading={busy} accessibilityLabel={tr('app.smartDownloadButton.smartDownload')} />
      <OptionSheet
        visible={open}
        title={tr('app.smartDownloadButton.smartDownload')}
        sections={[
          {
            title: tr('app.smartDownloadButton.keepTheNextUnwatched', { value: deleteAfterLabel(rule?.deleteWatchedAfterHours ?? d.smart.deleteWatchedAfterHours).toLowerCase() }),
            options: [
              { key: 'off', label: tr('player.off'), selected: !rule },
              ...KEEP_OPTIONS.map((n) => ({ key: String(n), label: tr('app.smartDownloadButton.nextEpisodes', { count: n }), selected: rule?.keepCount === n, description: d.smart.wifiOnly ? tr('app.smartDownloadButton.downloadsOnWiFi') : undefined })),
            ],
          },
          { title: tr('app.smartDownloadButton.downloadNow'), options: [{ key: 'all', label: tr('admin.arrSettings.allEpisodes'), icon: 'download-outline' }] },
        ]}
        onSelect={(k) => void choose(k)}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
