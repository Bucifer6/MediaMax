/** Request permissions (none / needs approval / automatic per kind) and request quotas, as in the web admin. */
import { View } from 'react-native';
import type { RequestPermissionKind, RequestPermissionLevel, RequestPermissions, RequestQuotaKind, RequestQuotas } from '@/api/types';
import { Chip } from '@/components/Chip';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { Note, NumberField, SwitchField } from './ui';

export const DEFAULT_REQUEST_PERMISSIONS: RequestPermissions = {
  movie: 'request',
  show: 'request',
  movie4k: 'none',
  show4k: 'none',
  music: 'request',
  book: 'request',
  manageRequests: false,
  reportIssues: true,
  watchlistAutoRequest: false,
};
export const DEFAULT_QUOTAS: RequestQuotas = { movie: { limit: 10, days: 7 }, show: { limit: 10, days: 7 }, music: { limit: 10, days: 7 }, book: { limit: 10, days: 7 } };

const ROWS: { key: RequestPermissionKind; label: () => string }[] = [
  { key: 'movie', label: () => tr('admin.branding.movies') },
  { key: 'show', label: () => tr('web.requests.shows') },
  { key: 'movie4k', label: () => tr('admin.requestPermissionsEditor.moviesIn4k') },
  { key: 'show4k', label: () => tr('admin.requestPermissionsEditor.showsIn4k') },
  { key: 'music', label: () => tr('settings.music') },
  { key: 'book', label: () => tr('admin.serverSettings.books') },
];
const LEVELS: { value: RequestPermissionLevel; label: () => string }[] = [
  { value: 'none', label: () => tr('web.match.no') },
  { value: 'request', label: () => tr('web.yourDjPanel.request') },
  { value: 'auto', label: () => tr('player.auto') },
];

export function PermissionsEditor({ value, onChange, isAdmin, title }: { value: RequestPermissions; onChange: (v: RequestPermissions) => void; isAdmin?: boolean; title?: string }) {
  const t = useTheme();
  const set = (p: Partial<RequestPermissions>) => onChange({ ...value, ...p });
  if (isAdmin) return <Note>{tr('admin.requestPermissionsEditor.administratorsCanRequestEverything')}</Note>;
  return (
    <>
      <SettingSection title={title ?? tr('admin.users.requestPermissions')}>
        {ROWS.map((r) => (
          <View key={r.key} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, paddingHorizontal: t.space.md, paddingVertical: 8, borderBottomWidth: 0.5, borderBottomColor: t.colors.border }}>
            <T weight="600" style={{ flex: 1 }} numberOfLines={2}>
              {r.label()}
            </T>
            <View style={{ flexDirection: 'row', gap: 4 }} accessibilityRole="radiogroup" accessibilityLabel={r.label()}>
              {LEVELS.map((l) => (
                <Chip key={l.value} label={l.label()} selected={value[r.key] === l.value} onPress={() => set({ [r.key]: l.value })} />
              ))}
            </View>
          </View>
        ))}
        <SwitchField label={tr('admin.requestPermissionsEditor.manageRequests')} hint={tr('admin.requestPermissionsEditor.approveDeclineEditAnd')} value={value.manageRequests} onChange={(v) => set({ manageRequests: v })} />
        <SwitchField label={tr('admin.requestPermissionsEditor.reportIssues')} hint={tr('admin.requestPermissionsEditor.reportVideoAudioOr')} value={value.reportIssues} onChange={(v) => set({ reportIssues: v })} />
        <SwitchField label={tr('admin.requestPermissionsEditor.autoRequestFromWatchlist')} hint={tr('admin.requestPermissionsEditor.titlesAddedToThe')} value={value.watchlistAutoRequest} onChange={(v) => set({ watchlistAutoRequest: v })} />
      </SettingSection>
      <Note style={{ marginTop: -12, marginBottom: 12 }}>{tr('admin.requestPermissionsEditor.requestNeedsApprovalBy')}</Note>
    </>
  );
}

const QROWS: { key: RequestQuotaKind; label: () => string; per: () => string }[] = [
  { key: 'movie', label: () => tr('admin.branding.movies'), per: () => tr('admin.requestPermissionsEditor.moviesPer') },
  { key: 'show', label: () => tr('settings.tv'), per: () => tr('admin.requestPermissionsEditor.seasonsPer') },
  { key: 'music', label: () => tr('settings.music'), per: () => tr('admin.requestPermissionsEditor.artistsAlbumsPer') },
  { key: 'book', label: () => tr('admin.serverSettings.books'), per: () => tr('admin.requestPermissionsEditor.booksPer') },
];

/** "N per X days" for each kind; 0 = unlimited. Rendered as rows inside a SettingSection. */
export function QuotaFields({ value, onChange }: { value: RequestQuotas; onChange: (v: RequestQuotas) => void }) {
  return (
    <>
      {QROWS.map((r) => (
        <View key={r.key} style={{ flexDirection: 'row' }}>
          <View style={{ flex: 1 }}>
            <NumberField
              label={`${r.label()} · ${r.per()}`}
              hint={value[r.key].limit === 0 ? tr('admin.users.unlimited') : undefined}
              value={value[r.key].limit}
              rules={{ min: 0, max: 10000 }}
              onChange={(n) => onChange({ ...value, [r.key]: { ...value[r.key], limit: n ?? 0 } })}
            />
          </View>
          <View style={{ width: 110 }}>
            <NumberField label={tr('admin.requestPermissionsEditor.days')} value={value[r.key].days} rules={{ min: 1, max: 365 }} onChange={(n) => onChange({ ...value, [r.key]: { ...value[r.key], days: n ?? 7 } })} />
          </View>
        </View>
      ))}
    </>
  );
}

/** One-line summary of permissions for the user list. */
export function permissionSummary(p: RequestPermissions | undefined): string {
  if (!p) return '';
  const auto = ROWS.filter((r) => p[r.key] === 'auto').map((r) => r.label());
  const req = ROWS.filter((r) => p[r.key] === 'request').map((r) => r.label());
  if (!auto.length && !req.length) return tr('admin.requestPermissionsEditor.noRequests');
  if (auto.length === ROWS.length) return tr('admin.requestPermissionsEditor.autoApproveAll');
  return [auto.length ? tr('admin.requestPermissionsEditor.autoList', { list: auto.join(', ') }) : '', req.length === ROWS.length ? tr('admin.requestPermissionsEditor.needApproval') : req.length ? tr('admin.requestPermissionsEditor.requestList', { list: req.join(', ') }) : ''].filter(Boolean).join(' · ');
}
