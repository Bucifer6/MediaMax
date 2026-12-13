import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { DateAddedSource, Library } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { ProgressBar } from '@/components/ProgressBar';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { moveItem } from '@/admin/form';
import { DATE_ADDED_OPTIONS, isIptvLibrary, LIBRARY_ICONS, libraryTypeLabel, relativeTime } from '@/admin/format';
import { AdminPage, Badge, Badges, Body, Card, confirmAction, Note, notify, SelectField, showError, useActionMenu } from '@/admin/ui';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { STORE_BUILD } from '@/storeBuild';

type ScanState = Record<string, { progress?: number; message?: string }>;

export default function AdminLibraries() {
  const t = useTheme();
  const admin = useAdminApi();
  const { socket } = useSession();
  const q = useQuery('admin:libraries', () => admin.libraries(), { staleMs: 0 });
  const settings = useQuery('admin:settings', () => admin.settings(), { staleMs: 0 });
  const [scan, setScan] = useState<ScanState>({});
  useEffect(
    () =>
      socket?.subscribe((ev) => {
        if (ev.type === 'library.scan') {
          setScan((s) => {
            const n = { ...s };
            if (ev.status === 'finished') delete n[ev.libraryId];
            else n[ev.libraryId] = { progress: ev.progress, message: ev.message };
            return n;
          });
          if (ev.status === 'finished') void q.refresh();
        } else if (ev.type === 'library.updated') void q.refresh();
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [socket],
  );
  const list = [...(q.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const changed = () => invalidate('libraries');

  const doScan = async (l: Library, refreshMetadata = false) => {
    try {
      await admin.scanLibrary(l.id, refreshMetadata);
      setScan((s) => ({ ...s, [l.id]: { progress: 0, message: tr('admin.libraries.starting') } }));
      notify(tr('admin.libraries.startedFor', { value: refreshMetadata ? tr('admin.libraries.metadataRefresh') : tr('admin.libraries.scan'), name: l.name }));
    } catch (e) {
      showError(e);
    }
  };
  const scanAll = async () => {
    try {
      await admin.scanAll();
      notify(tr('admin.libraries.scanningAllLibraries'));
    } catch (e) {
      showError(e);
    }
  };
  const recalc = async (l: Library) => {
    try {
      const r = await admin.recalculateDateAdded(l.id);
      notify(l.dateAdded === 'scan' ? tr('admin.libraries.usesTheScanTime', { name: l.name }) : tr('admin.libraries.dateAddedUpdated', { count: r.changed }));
    } catch (e) {
      showError(e);
    }
  };
  const remove = async (l: Library) => {
    if (!(await confirmAction(tr('admin.libraries.deleteLibraryName', { name: l.name }), tr('admin.libraries.itemsAreRemovedFrom'), tr('admin.libraries.deleteLibrary')))) return;
    try {
      await admin.deleteLibrary(l.id);
      q.setData((d) => (d ?? []).filter((x) => x.id !== l.id));
      changed();
    } catch (e) {
      showError(e);
    }
  };
  const move = async (l: Library, dir: -1 | 1) => {
    const i = list.findIndex((x) => x.id === l.id);
    const reordered = moveItem(list, i, dir).map((x, idx) => ({ ...x, sortOrder: idx }));
    q.setData(() => reordered);
    try {
      await Promise.all(reordered.filter((x, idx) => list[idx]?.id !== x.id).map((x) => admin.updateLibrary(x.id, { sortOrder: x.sortOrder })));
      changed();
    } catch (e) {
      showError(e);
      void q.refresh();
    }
  };
  const menu = useActionMenu();
  const more = (l: Library, i: number) =>
    menu.open(l.name, [
      { label: tr('common.edit'), icon: 'create-outline', onPress: () => router.push(`/admin/libraries/${l.id}` as never) },
      { label: tr('admin.metadataSettings.refreshAllMetadata'), icon: 'refresh', onPress: () => void doScan(l, true) },
      ...(isIptvLibrary(l.type) || l.type === 'podcasts' ? [] : [{ label: tr('admin.libraries.recalculateDateAdded'), icon: 'calendar-outline' as const, onPress: () => void recalc(l) }]),
      ...(i > 0 ? [{ label: tr('admin.branding.moveUp'), icon: 'arrow-up' as const, onPress: () => void move(l, -1) }] : []),
      ...(i < list.length - 1 ? [{ label: tr('admin.branding.moveDown'), icon: 'arrow-down' as const, onPress: () => void move(l, 1) }] : []),
      { label: tr('item.delete'), icon: 'trash-outline', destructive: true, onPress: () => void remove(l) },
    ]);
  const saveDefaultDateAdded = async (v: DateAddedSource) => {
    try {
      const s = await admin.saveSettings({ defaultDateAdded: v });
      settings.setData(() => s);
      notify(tr('admin.libraries.defaultForNewLibraries'));
    } catch (e) {
      showError(e);
      void settings.refresh();
    }
  };

  return (
    <AdminPage
      title={tr('nav.libraries')}
      right={<Button icon="add" accessibilityLabel={tr('home.addLibrary')} size="sm" onPress={() => router.push('/admin/libraries/new' as never)} />}
      refreshing={q.refreshing}
      onRefresh={() => void q.refresh()}
    >
      <Note>{tr(STORE_BUILD ? 'admin.libraries.foldersVibeWatchesForMedia' : 'admin.libraries.foldersVibeWatchesFor')}</Note>
      <View style={{ flexDirection: 'row', gap: t.space.sm }}>
        <Button icon="refresh" label={tr('admin.libraries.scanAll')} variant="secondary" size="sm" onPress={() => void scanAll()} />
        <Button icon="add" label={tr('home.addLibrary')} size="sm" onPress={() => router.push('/admin/libraries/new' as never)} />
      </View>
      {settings.data ? (
        <SettingSection>
          <SelectField label={tr('admin.libraries.dateAddedForNew')} value={settings.data.defaultDateAdded ?? 'created'} options={DATE_ADDED_OPTIONS()} onChange={(v) => void saveDefaultDateAdded(v)} />
        </SettingSection>
      ) : null}
      <Body q={q} empty={{ when: (d) => !d.length, title: tr('admin.libraries.noLibrariesYet'), message: tr('admin.libraries.addAFolderOf'), icon: 'library-outline' }}>
        {() =>
          list.map((l, i) => {
            const sc = scan[l.id];
            const scanning = !!sc || l.scanning;
            const pct = sc?.progress != null ? sc.progress : null;
            return (
              <Card key={l.id}>
                <View style={{ flexDirection: 'row', gap: t.space.md, alignItems: 'flex-start' }}>
                  <Icon name={LIBRARY_ICONS[l.type] ?? 'folder-outline'} size={26} color={t.colors.primary} />
                  <View style={{ flex: 1, gap: 3 }}>
                    <T weight="700">{l.name}</T>
                    <T variant="small" tone="muted">
                      {tr('admin.libraries.items', { count: l.itemCount, value: l.itemCount.toLocaleString() })} · {libraryTypeLabel(l.type)} {tr('admin.libraries.lastScan')} {relativeTime(l.lastScanAt)}
                    </T>
                    <Badges>
                      {isIptvLibrary(l.type) && !STORE_BUILD ? <Badge label="IPTV" tone="primary" /> : null}
                      {!l.fetchMetadata ? <Badge label={tr('admin.libraries.localMetadata')} /> : null}
                    </Badges>
                    {l.paths.map((p) => (
                      <T key={p} variant="caption" tone="muted" selectable numberOfLines={2} style={{ fontWeight: '400' }}>
                        {p}
                      </T>
                    ))}
                    {l.skippedNames && l.skippedNames.count > 0 ? (
                      <T variant="small" tone="warning">
                        {tr('admin.libraries.skippedSummary', { count: l.skippedNames.count })}
                      </T>
                    ) : null}
                  </View>
                </View>
                {scanning ? (
                  <View style={{ gap: 4 }}>
                    <ProgressBar value={(pct ?? 0) / 100} indeterminate={pct == null} />
                    <T variant="caption" tone="muted">
                      {sc?.message ?? tr('admin.libraries.scanning')} {pct != null ? `${Math.round(pct)}%` : ''}
                    </T>
                  </View>
                ) : null}
                <View style={{ flexDirection: 'row', gap: t.space.sm }}>
                  <Button icon="refresh" label={tr('admin.libraries.scan')} size="sm" variant="secondary" disabled={scanning} onPress={() => void doScan(l)} />
                  <Button icon="create-outline" label={tr('common.edit')} size="sm" variant="secondary" onPress={() => router.push(`/admin/libraries/${l.id}` as never)} />
                  <Button icon="ellipsis-horizontal" size="sm" variant="ghost" accessibilityLabel={tr('nav.more')} onPress={() => more(l, i)} />
                </View>
              </Card>
            );
          })
        }
      </Body>
      {menu.sheet}
    </AdminPage>
  );
}
