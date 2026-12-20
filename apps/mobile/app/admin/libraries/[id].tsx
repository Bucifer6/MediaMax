import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { CreateLibraryRequest, DateAddedSource, Library } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { FolderPicker } from '@/admin/FolderPicker';
import { DATE_ADDED_OPTIONS, LIBRARY_ICONS } from '@/admin/format';
import { AdminPage, Note, notify, SelectField, showError, SwitchField, TextField } from '@/admin/ui';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

type NewType = CreateLibraryRequest['type'];
const TYPES: { value: NewType; label: () => string; hint?: () => string }[] = [
  { value: 'movies', label: () => tr('admin.branding.movies') },
  { value: 'shows', label: () => tr('web.search.tvShows') },
  { value: 'music', label: () => tr('settings.music') },
  { value: 'audiobooks', label: () => tr('web.search.audiobooks'), hint: () => tr('web.libraryForm.authorBookFoldersOr') },
  { value: 'photos', label: () => tr('admin.branding.photos') },
  { value: 'videos', label: () => tr('web.libraryForm.homeVideos') },
  { value: 'musicvideos', label: () => tr('musicVideos.libraryType'), hint: () => tr('musicVideos.libraryHint') },
];

/** Add a library (`new`) or edit one: name, type, folders (typed or browsed on the server), metadata, date added. */
export default function AdminLibraryEdit() {
  const t = useTheme();
  const admin = useAdminApi();
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const libs = useQuery(isNew ? null : 'admin:libraries', () => admin.libraries(), { staleMs: 0 });
  const settings = useQuery(isNew ? 'admin:settings' : null, () => admin.settings());
  const initial: Library | undefined = libs.data?.find((l) => l.id === id);
  const iptv = initial?.type === 'iptv-movies' || initial?.type === 'iptv-shows' || initial?.type === 'podcasts';
  const [name, setName] = useState('');
  const [type, setType] = useState<NewType>('movies');
  const [paths, setPaths] = useState<string[]>([]);
  const [typed, setTyped] = useState('');
  const [fetchMetadata, setFetchMetadata] = useState(true);
  const [dateAdded, setDateAdded] = useState<DateAddedSource>('created');
  const [browse, setBrowse] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (loaded) return;
    if (initial) {
      setName(initial.name);
      if (!iptv) setType(initial.type as NewType);
      setPaths(initial.paths);
      setFetchMetadata(initial.fetchMetadata);
      setDateAdded(initial.dateAdded);
      setLoaded(true);
    } else if (isNew && settings.data) {
      setDateAdded(settings.data.defaultDateAdded ?? 'created');
      setLoaded(true);
    }
  }, [initial, isNew, settings.data, loaded, iptv]);

  const addPath = (p: string) => {
    const v = p.trim();
    if (v) setPaths((ps) => (ps.includes(v) ? ps : [...ps, v]));
  };
  const save = async () => {
    const all = typed.trim() && !paths.includes(typed.trim()) ? [...paths, typed.trim()] : paths;
    if (!iptv && !all.length) return showError(tr('web.libraryForm.addAtLeastOne'));
    setBusy(true);
    try {
      if (initial) await admin.updateLibrary(initial.id, iptv ? { name } : { name, paths: all, fetchMetadata, dateAdded });
      else await admin.createLibrary({ name: name.trim() || TYPES.find((x) => x.value === type)!.label(), type, paths: all, fetchMetadata, dateAdded });
      invalidate('admin:libraries');
      invalidate('libraries');
      notify(initial ? tr('web.libraryForm.libraryUpdated') : tr('web.libraryForm.libraryCreatedScanningStarted'));
      router.back();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  const typeInfo = TYPES.find((x) => x.value === type);
  return (
    <AdminPage
      title={isNew ? tr('home.addLibrary') : tr('admin.guideAdmin.edit', { value: initial?.name ?? '' })}
      loading={!isNew && !libs.data && !libs.error}
      error={!isNew && !libs.data ? libs.error : null}
      onRetry={() => void libs.refresh()}
      footer={
        <View style={{ paddingHorizontal: t.space.gutter, paddingVertical: t.space.sm }}>
          <Button label={isNew ? tr('home.addLibrary') : tr('settings.audio.save')} onPress={() => void save()} loading={busy} block />
        </View>
      }
    >
      {isNew ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
          {TYPES.map((x) => (
            <Focusable
              key={x.value}
              onPress={() => setType(x.value)}
              accessibilityRole="radio"
              accessibilityState={{ checked: type === x.value }}
              accessibilityLabel={x.label()}
              style={{ flexBasis: '30%', flexGrow: 1, alignItems: 'center', gap: 6, paddingVertical: t.space.md, borderRadius: t.radius, borderWidth: 2, borderColor: type === x.value ? t.colors.primary : 'transparent', backgroundColor: t.colors.surface }}
            >
              <Icon name={LIBRARY_ICONS[x.value]} size={26} color={type === x.value ? t.colors.primary : t.colors.textMuted} />
              <T variant="small" weight="600">
                {x.label()}
              </T>
            </Focusable>
          ))}
        </View>
      ) : null}
      {isNew && typeInfo?.hint ? <Note>{typeInfo.hint()}</Note> : null}
      <SettingSection>
        <TextField label={tr('settings.profiles.name')} value={name} onChange={setName} placeholder={typeInfo?.label()} autoCapitalize="words" />
      </SettingSection>
      {!iptv ? (
        <>
          <SettingSection title={tr('admin.serverImport.folders')}>
            {paths.map((p) => (
              <View key={p} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, paddingHorizontal: t.space.md, paddingVertical: 10, borderBottomWidth: 0.5, borderBottomColor: t.colors.border }}>
                <Icon name="folder-outline" size={18} color={t.colors.primary} />
                <T style={{ flex: 1 }} selectable numberOfLines={2}>
                  {p}
                </T>
                <Button icon="close" variant="ghost" size="sm" accessibilityLabel={tr('web.playRules.removeValue', { value: p })} onPress={() => setPaths((ps) => ps.filter((x) => x !== p))} />
              </View>
            ))}
            <TextField label={tr('app.admin.addFolderPath')} value={typed} onChange={setTyped} placeholder="/media/movies" mono />
            <View style={{ flexDirection: 'row', gap: t.space.sm, padding: t.space.md }}>
              <Button
                icon="add"
                label={tr('app.admin.addPath')}
                size="sm"
                variant="secondary"
                disabled={!typed.trim()}
                onPress={() => {
                  addPath(typed);
                  setTyped('');
                }}
              />
              <Button icon="folder-open-outline" label={tr('web.phoneRemote.browse')} size="sm" variant="secondary" onPress={() => setBrowse(true)} />
            </View>
          </SettingSection>
          <SettingSection>
            <SwitchField label={tr('web.libraryForm.fetchOnlineMetadata')} hint={tr('web.libraryForm.postersBackdropsCastAnd')} value={fetchMetadata} onChange={setFetchMetadata} />
            <SelectField
              label={tr('web.library.dateAdded')}
              hint={initial && dateAdded !== initial.dateAdded ? tr('web.libraryForm.appliesToNewlyFound') : tr('web.libraryForm.usedForRecentlyAdded')}
              value={dateAdded}
              options={DATE_ADDED_OPTIONS()}
              onChange={setDateAdded}
            />
          </SettingSection>
        </>
      ) : null}
      <FolderPicker
        visible={browse}
        initialPath={paths[paths.length - 1]}
        onClose={() => setBrowse(false)}
        onPick={(p) => {
          addPath(p);
          setBrowse(false);
        }}
      />
    </AdminPage>
  );
}
