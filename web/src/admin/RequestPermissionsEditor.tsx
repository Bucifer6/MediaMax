import type { RequestPermissionKind, RequestPermissionLevel, RequestPermissions, RequestQuotaKind, RequestQuotas } from '@mediamax/shared';
import { Switch } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { t as tr } from '../i18n';
import '../styles/requests.css';

export const DEFAULT_REQUEST_PERMISSIONS: RequestPermissions = {
  movie: 'request', show: 'request', movie4k: 'none', show4k: 'none', music: 'request', book: 'request',
  manageRequests: false, reportIssues: true, watchlistAutoRequest: false,
};
export const DEFAULT_QUOTAS: RequestQuotas = { movie: { limit: 10, days: 7 }, show: { limit: 10, days: 7 }, music: { limit: 10, days: 7 }, book: { limit: 10, days: 7 } };

const ROWS: { key: RequestPermissionKind; label: string; icon: IconName }[] = [
  { key: 'movie', get label() { return tr('admin.branding.movies'); }, icon: 'film' },
  { key: 'show', get label() { return tr('web.requests.shows'); }, icon: 'shows' },
  { key: 'movie4k', get label() { return tr('admin.requestPermissionsEditor.moviesIn4k'); }, icon: 'film' },
  { key: 'show4k', get label() { return tr('admin.requestPermissionsEditor.showsIn4k'); }, icon: 'shows' },
  { key: 'music', get label() { return tr('settings.music'); }, icon: 'music' },
  { key: 'book', get label() { return tr('admin.serverSettings.books'); }, icon: 'book' },
];
const LEVELS: { value: RequestPermissionLevel; label: string; title: string }[] = [
  { value: 'none', get label() { return tr('web.match.no'); }, get title() { return tr('admin.requestPermissionsEditor.cantRequest'); } },
  { value: 'request', get label() { return tr('web.yourDjPanel.request'); }, get title() { return tr('admin.requestPermissionsEditor.needsApproval'); } },
  { value: 'auto', get label() { return tr('player.auto'); }, get title() { return tr('admin.requestPermissionsEditor.approvedAutomatically'); } },
];

/** Per-kind none / request / auto + manager / issues / watchlist switches. */
export function RequestPermissionsEditor({ value, onChange, isAdmin }: { value: RequestPermissions; onChange: (v: RequestPermissions) => void; isAdmin?: boolean }) {
  const set = (p: Partial<RequestPermissions>) => onChange({ ...value, ...p });
  if (isAdmin) return <p className="muted perm-admin-note"><Icon name="shield" size={14} /> {tr('admin.requestPermissionsEditor.administratorsCanRequestEverything')}</p>;
  return (
    <div className="perm-editor">
      <div className="perm-grid" role="table" aria-label={tr('admin.users.requestPermissions')}>
        {ROWS.map((r) => (
          <div className="perm-row" role="row" key={r.key}>
            <span className="perm-label" role="rowheader"><Icon name={r.icon} size={15} /> {r.label}</span>
            <div className="segmented perm-seg" role="radiogroup" aria-label={r.label}>
              {LEVELS.map((l) => (
                <button key={l.value} type="button" role="radio" aria-checked={value[r.key] === l.value} title={l.title} className={value[r.key] === l.value ? 'active' : ''} onClick={() => set({ [r.key]: l.value })}>
                  {l.label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <small className="field-hint">{tr('admin.requestPermissionsEditor.requestNeedsApprovalBy')}</small>
      <div className="switch-group">
        <Switch checked={value.manageRequests} onChange={(v) => set({ manageRequests: v })} label={tr('admin.requestPermissionsEditor.manageRequests')} hint={tr('admin.requestPermissionsEditor.approveDeclineEditAnd')} />
        <Switch checked={value.reportIssues} onChange={(v) => set({ reportIssues: v })} label={tr('admin.requestPermissionsEditor.reportIssues')} hint={tr('admin.requestPermissionsEditor.reportVideoAudioOr')} />
        <Switch checked={value.watchlistAutoRequest} onChange={(v) => set({ watchlistAutoRequest: v })} label={tr('admin.requestPermissionsEditor.autoRequestFromWatchlist')} hint={tr('admin.requestPermissionsEditor.titlesAddedToThe')} />
      </div>
    </div>
  );
}

const QROWS: { key: RequestQuotaKind; label: string; per: string }[] = [
  { key: 'movie', get label() { return tr('admin.branding.movies'); }, get per() { return tr('admin.requestPermissionsEditor.moviesPer'); } },
  { key: 'show', get label() { return tr('settings.tv'); }, get per() { return tr('admin.requestPermissionsEditor.seasonsPer'); } },
  { key: 'music', get label() { return tr('settings.music'); }, get per() { return tr('admin.requestPermissionsEditor.artistsAlbumsPer'); } },
  { key: 'book', get label() { return tr('admin.serverSettings.books'); }, get per() { return tr('admin.requestPermissionsEditor.booksPer'); } },
];

/** "N per X days" for each kind; 0 = unlimited. */
export function QuotaEditor({ value, onChange }: { value: RequestQuotas; onChange: (v: RequestQuotas) => void }) {
  return (
    <div className="quota-grid">
      {QROWS.map((r) => (
        <div className="quota-row" key={r.key}>
          <span className="perm-label">{r.label}</span>
          <input className="input quota-num" type="number" min={0} max={10000} inputMode="numeric" aria-label={tr('admin.requestPermissionsEditor.labelLimit', { label: r.label })} value={value[r.key].limit}
            onChange={(e) => onChange({ ...value, [r.key]: { ...value[r.key], limit: Math.max(0, Math.round(Number(e.target.value) || 0)) } })} />
          <span className="muted">{r.per}</span>
          <input className="input quota-num" type="number" min={1} max={365} inputMode="numeric" aria-label={tr('admin.requestPermissionsEditor.labelDays', { label: r.label })} value={value[r.key].days}
            onChange={(e) => onChange({ ...value, [r.key]: { ...value[r.key], days: Math.max(1, Math.min(365, Math.round(Number(e.target.value) || 1))) } })} />
          <span className="muted">{tr('admin.requestPermissionsEditor.days')}</span>
          {value[r.key].limit === 0 && <span className="quota-unl">{tr('admin.users.unlimited')}</span>}
        </div>
      ))}
      <small className="field-hint">{tr('admin.requestPermissionsEditor.0UnlimitedTvCounts')}</small>
    </div>
  );
}

/** One-line summary of permissions for the users table. */
export function permissionSummary(p: RequestPermissions | undefined): string {
  if (!p) return '';
  const auto = ROWS.filter((r) => p[r.key] === 'auto').map((r) => r.label);
  const req = ROWS.filter((r) => p[r.key] === 'request').map((r) => r.label);
  if (!auto.length && !req.length) return tr('admin.requestPermissionsEditor.noRequests');
  if (auto.length === ROWS.length) return tr('admin.requestPermissionsEditor.autoApproveAll');
  return [auto.length ? tr('admin.requestPermissionsEditor.autoList', { list: auto.join(', ') }) : '', req.length === ROWS.length ? tr('admin.requestPermissionsEditor.needApproval') : req.length ? tr('admin.requestPermissionsEditor.requestList', { list: req.join(', ') }) : ''].filter(Boolean).join(' · ');
}
