import { useEffect, useState } from 'react';
import { Switch, View } from 'react-native';
import type { HomeRowConfig, HomeRowType, Item } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Input } from '@/components/Input';
import { SettingSection } from '@/components/SettingRow';
import { Sheet } from '@/components/Sheet';
import { T } from '@/components/Text';
import { moveItem } from '@/admin/form';
import { parseRowLimit, rid } from '@/admin/brandingColors';
import { ActionRow, AdminPage, Card, MultiSelectField, SaveBar, SelectField, TextField } from '@/admin/ui';
import { ROW_TYPES } from '@/admin/branding/options';
import { Hint, useBrandingSlice } from '@/admin/branding/studio';
import { useApi } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

const SPOTLIGHT_TYPES = new Set(['movies', 'shows', 'iptv-movies', 'iptv-shows']);

/** Top 10 pins: titles always first, in this order (search to add, reorder, unpin). */
function PinnedTitles({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const t = useTheme();
  const api = useApi();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Item[]>([]);
  const [titles, setTitles] = useState<Record<string, string>>({});
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setResults([]);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      api
        .search(term, 10, ctrl.signal)
        .then((r) => setResults(r.items.filter((i) => i.type === 'movie' || i.type === 'show')))
        .catch(() => undefined);
    }, 300);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q, api]);
  useEffect(() => {
    const missing = ids.filter((id) => !(id in titles));
    if (!missing.length) return;
    void Promise.all(missing.map((id) => api.item(id).then((it) => [id, it.title] as const).catch(() => [id, tr('admin.branding.unavailableTitle')] as const))).then((pairs) =>
      setTitles((x) => ({ ...x, ...Object.fromEntries(pairs) })),
    );
  }, [ids, titles, api]);
  const fresh = results.filter((it) => !ids.includes(it.id));
  return (
    <SettingSection title={tr('admin.branding.pinnedTitles')}>
      <View style={{ padding: t.space.md, gap: t.space.sm }}>
        <Hint>{tr('admin.branding.alwaysFirstInThis')}</Hint>
        {ids.map((id, i) => (
          <View key={id} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <T style={{ flex: 1 }} numberOfLines={1}>
              {i + 1}. {titles[id] ?? '…'}
            </T>
            <Button icon="chevron-up" size="sm" variant="ghost" accessibilityLabel={tr('admin.branding.movePinUp')} disabled={i === 0} onPress={() => onChange(moveItem(ids, i, -1))} />
            <Button icon="chevron-down" size="sm" variant="ghost" accessibilityLabel={tr('admin.branding.movePinDown')} disabled={i === ids.length - 1} onPress={() => onChange(moveItem(ids, i, 1))} />
            <Button icon="close" size="sm" variant="ghost" accessibilityLabel={tr('admin.branding.unpin')} onPress={() => onChange(ids.filter((x) => x !== id))} />
          </View>
        ))}
        {ids.length < 10 ? (
          <>
            <Input icon="search" value={q} onChangeText={setQ} placeholder={tr('admin.branding.searchAMovieOr')} accessibilityLabel={tr('admin.branding.searchTitlesToPin')} autoCapitalize="none" autoCorrect={false} />
            {fresh.map((it) => (
              <Button
                key={it.id}
                icon="add"
                variant="ghost"
                size="sm"
                label={`${it.title}${it.year ? ` (${it.year})` : ''} · ${it.type === 'show' ? tr('hero.show') : tr('roulette.movie')}`}
                onPress={() => {
                  setTitles((x) => ({ ...x, [it.id]: it.title }));
                  onChange([...ids, it.id]);
                  setQ('');
                }}
              />
            ))}
          </>
        ) : null}
      </View>
    </SettingSection>
  );
}

/** The settings of one row, by type. */
function RowEditor({ row, onChange }: { row: HomeRowConfig; onChange: (patch: Partial<HomeRowConfig>) => void }) {
  const api = useApi();
  const admin = useAdminApi();
  const types = ROW_TYPES();
  const spec = types.find((x) => x.value === row.type);
  const libs = useQuery('admin:libraries', () => admin.libraries());
  const needsCollections = row.type === 'collection';
  const needsPlaylists = row.type === 'playlist';
  const collections = useQuery(needsCollections ? 'admin:branding:collections' : null, () => api.collections());
  const playlists = useQuery(needsPlaylists ? 'admin:branding:playlists' : null, () => api.playlists());
  const genres = useQuery(row.type === 'genre' ? 'admin:branding:genres' : null, () => api.genres());
  const libraries = libs.data ?? [];
  const libraryOptions = (none: string) => [{ value: '' as string, label: none }, ...libraries.map((l) => ({ value: l.id, label: l.name }))];
  const genreList = genres.data ?? [];
  const items = (needsCollections ? collections.data : playlists.data) ?? [];
  return (
    <>
      <SettingSection>
        <SelectField<HomeRowType> label={tr('admin.branding.rowType')} hint={spec?.hint} value={row.type} options={types.map((x) => ({ value: x.value, label: x.label }))} onChange={(type) => onChange({ type })} />
        <TextField label={tr('admin.branding.title')} value={row.title ?? ''} placeholder={spec?.label} onChange={(title) => onChange({ title })} autoCapitalize="sentences" />
        <TextField label={tr('admin.branding.limit')} value={row.limit != null ? String(row.limit) : ''} placeholder="20" keyboardType="number-pad" onChange={(v) => onChange({ limit: parseRowLimit(v) })} />
        {row.type === 'library-recent' ? <SelectField label={tr('nav.libraries')} value={row.libraryId ?? ''} options={libraryOptions(tr('admin.branding.chooseALibrary'))} onChange={(v) => onChange({ libraryId: v || undefined })} /> : null}
        {row.type === 'genre' ? (
          <>
            {genreList.length ? (
              <SelectField
                label={tr('admin.branding.genre')}
                value={row.genre ?? ''}
                options={[{ value: '', label: '—' }, ...(row.genre && !genreList.includes(row.genre) ? [row.genre] : []).concat(genreList).map((g) => ({ value: g, label: g }))]}
                onChange={(v) => onChange({ genre: v || undefined })}
              />
            ) : (
              <TextField label={tr('admin.branding.genre')} value={row.genre ?? ''} placeholder={tr('admin.branding.genreEGComedy')} onChange={(v) => onChange({ genre: v || undefined })} autoCapitalize="words" />
            )}
            <SelectField label={tr('nav.libraries')} value={row.libraryId ?? ''} options={libraryOptions(tr('admin.branding.anyLibrary'))} onChange={(v) => onChange({ libraryId: v || undefined })} />
          </>
        ) : null}
        {row.type === 'mdblist' ? <TextField label={tr('admin.branding.mdblistListUrl')} value={row.mdblistList ?? ''} placeholder="https://mdblist.com/lists/user/list-name" keyboardType="url" onChange={(v) => onChange({ mdblistList: v.trim() || undefined })} /> : null}
        {needsCollections || needsPlaylists ? (
          <SelectField
            label={needsCollections ? tr('admin.branding.collection') : tr('admin.branding.playlist')}
            value={row.itemId ?? ''}
            options={[{ value: '', label: needsCollections ? tr('admin.branding.chooseACollection') : tr('admin.branding.chooseAPlaylist') }, ...items.map((c) => ({ value: c.id, label: c.title }))]}
            onChange={(v) => onChange({ itemId: v || undefined })}
          />
        ) : null}
        {row.type === 'spotlight' ? (
          <>
            <MultiSelectField
              label={tr('nav.libraries')}
              hint={tr('admin.branding.noLibraryTickedAll')}
              options={libraries.filter((l) => SPOTLIGHT_TYPES.has(l.type)).map((l) => ({ value: l.id, label: l.name }))}
              selected={row.libraryIds ?? []}
              onChange={(v) => onChange({ libraryIds: v && v.length ? v : undefined })}
            />
            <SelectField
              label={tr('admin.branding.itemTypes')}
              value={row.itemTypes?.length === 1 ? row.itemTypes[0]! : 'both'}
              options={[
                { value: 'both', label: tr('admin.branding.moviesAndShows') },
                { value: 'movie', label: tr('admin.branding.moviesOnly') },
                { value: 'show', label: tr('admin.branding.showsOnly') },
              ]}
              onChange={(v) => onChange({ itemTypes: v === 'both' ? undefined : [v] })}
            />
            <SelectField
              label={tr('admin.branding.rotation')}
              value={row.rotation ?? 'load'}
              options={[
                { value: 'load', label: tr('admin.branding.newPicksEveryVisit') },
                { value: 'daily', label: tr('admin.branding.samePicksAllDay') },
              ]}
              onChange={(rotation) => onChange({ rotation })}
            />
          </>
        ) : null}
      </SettingSection>
      {row.type === 'top10' ? <PinnedTitles ids={row.pinnedItemIds ?? []} onChange={(p) => onChange({ pinnedItemIds: p.length ? p : undefined })} /> : null}
    </>
  );
}

/** The home screen every app shows: row order, types, titles and options. */
export default function BrandingRows() {
  const t = useTheme();
  const s = useBrandingSlice(['homeRows'] as const);
  const rows = s.draft?.homeRows;
  const [editing, setEditing] = useState<string | null>(null);
  const types = ROW_TYPES();
  const setRows = (next: HomeRowConfig[]) => s.set('homeRows', next);
  const update = (id: string, patch: Partial<HomeRowConfig>) => rows && setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const current = rows?.find((r) => r.id === editing);
  return (
    <AdminPage
      title={tr('admin.branding.homeRows')}
      right={rows ? <Button icon="add" size="sm" accessibilityLabel={tr('admin.branding.addRow')} onPress={() => { const r: HomeRowConfig = { id: rid(), type: 'recent', enabled: true }; setRows([...rows, r]); setEditing(r.id); }} /> : undefined}
      refreshing={s.q.refreshing}
      onRefresh={() => void s.q.refresh()}
      loading={!rows && s.q.loading}
      error={!rows ? s.q.error : null}
      onRetry={() => void s.q.refresh()}
      footer={<SaveBar dirty={s.dirty} saving={s.saving} onSave={() => void s.save()} onDiscard={s.discard} label={tr('admin.branding.publish')} />}
    >
      <Hint>{tr('app.admin.rowsIntro')}</Hint>
      {rows?.map((r, i) => {
        const spec = types.find((x) => x.value === r.type);
        return (
          <Card key={r.id} style={{ opacity: r.enabled ? 1 : 0.6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
              <View style={{ flex: 1, gap: 2 }}>
                <T weight="700" numberOfLines={1}>
                  {r.title || spec?.label || r.type}
                </T>
                <T variant="caption" tone="muted" numberOfLines={2} style={{ fontWeight: '400' }}>
                  {r.title ? `${spec?.label ?? r.type} · ` : ''}
                  {spec?.hint}
                </T>
              </View>
              <Switch value={r.enabled} onValueChange={(enabled) => update(r.id, { enabled })} accessibilityLabel={tr('admin.branding.enabled')} trackColor={{ true: t.colors.primary }} />
            </View>
            <View style={{ flexDirection: 'row', gap: 4 }}>
              <Button icon="create-outline" label={tr('common.edit')} size="sm" variant="secondary" onPress={() => setEditing(r.id)} />
              <View style={{ flex: 1 }} />
              <Button icon="chevron-up" size="sm" variant="ghost" accessibilityLabel={tr('admin.branding.moveUp')} disabled={i === 0} onPress={() => setRows(moveItem(rows, i, -1))} />
              <Button icon="chevron-down" size="sm" variant="ghost" accessibilityLabel={tr('admin.branding.moveDown')} disabled={i === rows.length - 1} onPress={() => setRows(moveItem(rows, i, 1))} />
              <Button icon="trash-outline" size="sm" variant="ghost" accessibilityLabel={tr('admin.branding.removeRow')} onPress={() => setRows(rows.filter((x) => x.id !== r.id))} />
            </View>
          </Card>
        );
      })}
      {rows ? (
        <SettingSection>
          <ActionRow icon="add-circle-outline" label={tr('admin.branding.addRow')} onPress={() => { const r: HomeRowConfig = { id: rid(), type: 'recent', enabled: true }; setRows([...rows, r]); setEditing(r.id); }} />
        </SettingSection>
      ) : null}
      <Sheet visible={!!current} onClose={() => setEditing(null)} title={current ? current.title || types.find((x) => x.value === current.type)?.label : undefined}>
        {current ? (
          <View style={{ marginHorizontal: -16 }}>
            <RowEditor row={current} onChange={(p) => update(current.id, p)} />
          </View>
        ) : null}
        <Button label={tr('common.done')} block onPress={() => setEditing(null)} />
      </Sheet>
    </AdminPage>
  );
}
