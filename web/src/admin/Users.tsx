import { Fragment, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { CreateUserRequest, DjRules, Library, RequestPermissions, RequestQuotas, User } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { Avatar, AvatarEditor, Badge, Dropdown, EmptyState, ErrorState, Field, Modal, Skeleton, Spinner, Switch, useConfirm } from '../components/ui';
import { Icon } from '../components/Icon';
import { CONTENT_RATINGS, isIptvLibrary, libraryIcon } from '../utils/items';
import { relativeTime } from '../utils/format';
import { AdminHeader } from './AdminRoutes';
import { DEFAULT_QUOTAS, DEFAULT_REQUEST_PERMISSIONS, permissionSummary, QuotaEditor, RequestPermissionsEditor } from './RequestPermissionsEditor';
import { seerrApi } from '../api/seerr';
import { aiApi } from '../api/ai';
import { DjRestrictionsEditor } from './AiDjRestrictions';
import type { Profile, ProfileSettings } from '@mediamax/shared';
import { profilesApi, RATING_CHOICES } from '../api/profiles';
import { ProfileAvatar, ProfileEditor } from '../components/ProfileEditor';
import { ParentalControlsEditor, scheduleProblem } from '../components/ParentalControlsEditor';
import { t as tr } from '../i18n';

type Form = CreateUserRequest & { disabled?: boolean; requestPermissions: RequestPermissions; requestQuotas: RequestQuotas | null };

/** Server defaults for new users' request permissions and quotas. */
function useRequestDefaults() {
  return useAsync(async () => {
    const s = await api.admin.settings();
    return {
      permissions: { ...DEFAULT_REQUEST_PERMISSIONS, ...(s.requests?.defaultPermissions ?? {}) },
      quotas: s.requests?.defaultQuotas ?? { movie: { limit: s.requests?.weeklyLimit ?? 0, days: 7 }, show: { limit: s.requests?.weeklyLimit ?? 0, days: 7 }, music: { limit: s.requests?.weeklyLimit ?? 0, days: 7 }, book: { limit: s.requests?.weeklyLimit ?? 0, days: 7 } },
    };
  }, []);
}

/** Request permissions + quota override, shared by the user form and bulk edit. */
function RequestAccessSection({ perms, onPerms, quotas, onQuotas, defaults, isAdmin }: {
  perms: RequestPermissions; onPerms: (p: RequestPermissions) => void; quotas: RequestQuotas | null; onQuotas: (q: RequestQuotas | null) => void; defaults: RequestQuotas | null; isAdmin?: boolean;
}) {
  return (
    <>
      <section className="perm-section">
        <header><h4><Icon name="inbox" size={16} /> {tr('admin.branding.requests')}</h4></header>
        <RequestPermissionsEditor value={perms} onChange={onPerms} isAdmin={isAdmin} />
      </section>
      {!isAdmin && (
        <section className="perm-section">
          <header>
            <h4><Icon name="clock" size={16} /> {tr('admin.users.requestQuota')}</h4>
            <Switch checked={quotas !== null} onChange={(v) => onQuotas(v ? quotas ?? defaults ?? DEFAULT_QUOTAS : null)} label={tr('admin.users.customQuota')} />
          </header>
          {quotas ? <QuotaEditor value={quotas} onChange={onQuotas} /> : <small className="muted">{tr('admin.users.usesTheServerDefaults')}{defaults ? ` ${tr('admin.users.moviesDaysSeasonsDays', { value: defaults.movie.limit || '∞', days: defaults.movie.days, value2: defaults.show.limit || '∞', days2: defaults.show.days })}` : ''}.</small>}
        </section>
      )}
    </>
  );
}

function UserForm({ initial, libraries, onSaved, onCancel, onAvatarChanged, defaults }: { initial?: User; libraries: Library[]; onSaved: (u: User) => void; onCancel: () => void; onAvatarChanged?: (u: User) => void; defaults: { permissions: RequestPermissions; quotas: RequestQuotas } | null }) {
  const toast = useToast();
  const { user: me, setUser } = useApp();
  const [avatarUrl, setAvatarUrl] = useState(initial?.avatarUrl ?? null);
  const [f, setF] = useState<Form>({
    username: initial?.username ?? '',
    displayName: initial?.displayName ?? '',
    password: '',
    pin: '',
    isAdmin: initial?.isAdmin ?? false,
    maxContentRating: initial?.maxContentRating ?? null,
    libraryIds: initial?.libraryIds ?? null,
    allowLiveTv: initial?.allowLiveTv ?? true,
    allowDownloads: initial?.allowDownloads ?? true,
    allowTranscode: initial?.allowTranscode ?? true,
    allowDvr: initial?.allowDvr ?? false,
    allowExternalSources: initial?.allowExternalSources ?? false,
    requestPermissions: initial?.requestPermissions ?? defaults?.permissions ?? DEFAULT_REQUEST_PERMISSIONS,
    requestQuotas: initial?.requestQuotas ?? null,
    allowRemote: initial?.allowRemote ?? true,
    maxStreams: initial?.maxStreams ?? null,
    disabled: initial?.disabled ?? false,
    showOnSignIn: initial?.showOnSignIn ?? false,
    blockedTags: initial?.blockedTags ?? [],
    allowedTags: initial?.allowedTags ?? [],
    viewingSchedule: initial?.viewingSchedule ?? [],
  });
  const [busy, setBusy] = useState(false);
  // Admin-enforced DJ restrictions (own endpoint; saved with the form).
  const [djr, setDjr] = useState<DjRules | null>(null);
  const [djrDirty, setDjrDirty] = useState(false);
  useEffect(() => {
    // Not loaded: the editor stays hidden, so restrictions edited from an empty list never replace the stored ones.
    if (initial) aiApi.djRestrictions(initial.id).then(setDjr).catch(() => undefined);
    // The id, not the object: an avatar change replaces `initial` and must not wipe unsaved restriction edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial?.id]);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const toggleLib = (id: string) => {
    const cur = f.libraryIds ?? libraries.map((l) => l.id);
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    set('libraryIds', next.length === libraries.length ? null : next);
  };

  const avatarDone = (u: User, msg: string) => {
    setAvatarUrl(u.avatarUrl);
    if (u.id === me?.id) setUser(u);
    onAvatarChanged?.(u);
    toast.success(msg);
  };
  const pinInvalid = !!f.pin && f.pin.length < 4;

  const submit = async () => {
    if (pinInvalid) return toast.show(tr('admin.users.pinMustBe4'), 'error');
    const badSchedule = scheduleProblem(f.viewingSchedule ?? []);
    if (badSchedule) return toast.show(tr(badSchedule), 'error');
    setBusy(true);
    try {
      const body: Form = { ...f, displayName: f.displayName || f.username };
      if (!body.password) delete body.password;
      if (!body.pin) delete body.pin;
      const u = initial ? await api.users.update(initial.id, body) : await api.users.create(body);
      if (initial && djr && djrDirty) await aiApi.setDjRestrictions(initial.id, djr);
      toast.success(initial ? tr('admin.users.userUpdated') : tr('admin.users.userCreated'));
      onSaved(u);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  const isSelf = initial?.id === me?.id;
  return (
    <>
      <div className="form-grid">
        {initial && (
          <div className="field">
            <span className="field-label">{tr('admin.users.profilePicture')}</span>
            <AvatarEditor
              name={f.displayName || f.username}
              url={avatarUrl}
              size={64}
              onUpload={async (file) => {
                try {
                  avatarDone(await api.users.uploadAvatar(initial.id, file), tr('admin.users.pictureUpdated'));
                } catch (e) {
                  toast.error(e);
                }
              }}
              onRemove={async () => {
                try {
                  avatarDone(await api.users.deleteAvatar(initial.id), tr('admin.users.pictureRemoved'));
                } catch (e) {
                  toast.error(e);
                }
              }}
            />
          </div>
        )}
        <div className="form-row">
          <Field label={tr('settings.security.username')}><input className="input" value={f.username} onChange={(e) => set('username', e.target.value)} autoComplete="off" /></Field>
          <Field label={tr('settings.displayName')}><input className="input" maxLength={40} value={f.displayName} onChange={(e) => set('displayName', e.target.value)} /></Field>
        </div>
        <div className="form-row">
          <Field label={initial ? tr('settings.newPassword') : tr('settings.password')} hint={initial ? tr('admin.users.leaveBlankToKeep') : tr('admin.users.optionalForPinOnly')}>
            <input className="input" type="password" value={f.password} onChange={(e) => set('password', e.target.value)} autoComplete="new-password" minLength={8} placeholder={tr('admin.users.atLeast8Characters')} />
          </Field>
          <Field label="PIN" hint={pinInvalid ? tr('admin.users.pinMustBe4') : initial?.hasPin ? tr('admin.users.pinSetDigitsEnter', { value: initial.pinLength ?? 4 }) : tr('admin.users.48DigitsOptional')}>
            <input className="input" inputMode="numeric" value={f.pin} onChange={(e) => set('pin', e.target.value.replace(/\D/g, '').slice(0, 8))} placeholder="••••" maxLength={8} />
          </Field>
        </div>
        <div className="form-row">
          <Field label={tr('admin.users.maximumContentRating')}>
            <select className="select" value={f.maxContentRating ?? ''} onChange={(e) => set('maxContentRating', e.target.value || null)}>
              <option value="">{tr('admin.users.unrestricted')}</option>
              {CONTENT_RATINGS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </Field>
          <Field label={tr('admin.users.maxSimultaneousStreams')} hint={tr('admin.users.leaveEmptyForUnlimited')}>
            <input className="input" type="number" min={1} max={100} inputMode="numeric" value={f.maxStreams ?? ''} placeholder={tr('admin.users.unlimited')} onChange={(e) => set('maxStreams', e.target.value === '' ? null : Math.max(1, Math.floor(Number(e.target.value)) || 1))} />
          </Field>
        </div>
        <div className="field">
          <span className="field-label">{tr('admin.users.libraryAccess')}</span>
          <div className="lib-access">
            <label className="check-chip">
              <input type="checkbox" checked={f.libraryIds == null} onChange={(e) => set('libraryIds', e.target.checked ? null : [])} /> {tr('admin.users.allLibrariesIncludingFuture')}
            </label>
            {libraries.map((l) => (
              <label key={l.id} className="check-chip">
                <input type="checkbox" checked={f.libraryIds == null || f.libraryIds.includes(l.id)} disabled={f.libraryIds == null} onChange={() => toggleLib(l.id)} />
                <Icon name={libraryIcon(l.type)} size={14} /> {l.name} {isIptvLibrary(l.type) && <Badge tone="accent">IPTV</Badge>}
              </label>
            ))}
          </div>
        </div>
        <div className="switch-group">
          <Switch checked={!!f.isAdmin} onChange={(v) => set('isAdmin', v)} label={tr('admin.users.administrator')} hint={tr('admin.users.fullAccessToServer')} disabled={isSelf} />
          <Switch checked={!!f.allowLiveTv} onChange={(v) => set('allowLiveTv', v)} label={tr('nav.liveTv')} />
          <Switch checked={!!f.allowDvr} onChange={(v) => set('allowDvr', v)} label={tr('admin.users.dvrRecording')} />
          <Switch checked={!!f.allowExternalSources} onChange={(v) => set('allowExternalSources', v)} label={tr('admin.users.externalSources')} hint={tr('admin.users.streamsAndCatalogsFrom')} />
          <Switch checked={!!f.allowTranscode} onChange={(v) => set('allowTranscode', v)} label={tr('admin.users.allowTranscoding')} hint={tr('admin.users.whenOffOnlyDirect')} />
          <Switch checked={!!f.allowDownloads} onChange={(v) => set('allowDownloads', v)} label={tr('settings.downloads')} />
          <Switch checked={!!f.allowRemote} onChange={(v) => set('allowRemote', v)} label={tr('admin.users.allowStreamingOutsideThe')} hint={tr('admin.users.whenOffPlaybackOnly')} />
          <Switch checked={!!f.showOnSignIn} onChange={(v) => set('showOnSignIn', v)} label={tr('admin.users.showOnSignIn')} hint={tr('admin.users.listThisUserOn')} />
          {initial && <Switch checked={!!f.disabled} onChange={(v) => set('disabled', v)} label={tr('admin.users.disabled')} hint={tr('admin.users.blocksSignInAnd')} disabled={isSelf} />}
        </div>
        {!f.isAdmin && (
          <ParentalControlsEditor
            value={{ blockedTags: f.blockedTags ?? [], allowedTags: f.allowedTags ?? [], viewingSchedule: f.viewingSchedule ?? [] }}
            onChange={(v) => setF((x) => ({ ...x, ...v }))} />
        )}
        {initial && djr && <DjRestrictionsEditor value={djr} onChange={(r) => { setDjr(r); setDjrDirty(true); }} />}
        <RequestAccessSection perms={f.requestPermissions} onPerms={(p) => set('requestPermissions', p)} quotas={f.requestQuotas} onQuotas={(q) => set('requestQuotas', q)} defaults={defaults?.quotas ?? null} isAdmin={!!f.isAdmin} />
      </div>
      <div className="modal-foot inline">
        <button className="btn btn-ghost" onClick={onCancel}>{tr('player.cancel')}</button>
        <button className="btn btn-primary" onClick={submit} disabled={busy || !f.username.trim() || pinInvalid}>{busy ? <Spinner size={18} /> : initial ? tr('settings.audio.save') : tr('admin.users.createUser')}</button>
      </div>
    </>
  );
}

export function UsersAdmin() {
  const toast = useToast();
  const confirm = useConfirm();
  const { user: me } = useApp();
  const navigate = useNavigate();
  const users = useAsync(() => api.users.list(), []);
  const libs = useAsync(() => api.libraries.list().catch(() => [] as Library[]), []);
  const [edit, setEdit] = useState<User | 'new' | null>(null);
  const defaults = useRequestDefaults();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [defaultsOpen, setDefaultsOpen] = useState(false);
  const toggleSel = (id: string) => setSelected((s0) => {
    const n = new Set(s0);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  // Account profiles are listed under their owner (and are never bulk-edited on their own).
  const owners = (users.data ?? []).filter((u) => !u.parentUserId);
  const profilesOf = (id: string) => (users.data ?? []).filter((u) => u.parentUserId === id);
  const [profileEdit, setProfileEdit] = useState<{ ownerId: string; profile?: Profile } | null>(null);
  const [profileSettingsOpen, setProfileSettingsOpen] = useState(false);
  const openProfile = async (ownerId: string, id?: string) => {
    try {
      setProfileEdit({ ownerId, profile: id ? await profilesApi.get(id) : undefined });
    } catch (e) {
      toast.error(e);
    }
  };
  const selectable = owners.filter((u) => !u.isAdmin);
  const allSel = selectable.length > 0 && selectable.every((u) => selected.has(u.id));

  const resetTotp = async (u: User) => {
    if (!(await confirm({ title: tr('admin.users.resetTwoFactorFor', { displayName: u.displayName || u.username }), get message() { return tr('admin.users.twoFactorAuthenticationIs'); }, get confirmLabel() { return tr('admin.users.resetTwoFactor'); }, danger: true }))) return;
    try {
      const updated = await api.users.resetTotp(u.id);
      users.setData((d) => (d ?? []).map((x) => (x.id === u.id ? updated : x)));
      toast.success(tr('admin.users.twoFactorAuthenticationReset'));
    } catch (e) {
      toast.error(e);
    }
  };

  const remove = async (u: User) => {
    if (!(await confirm({ title: tr('admin.users.deleteDisplayname', { displayName: u.displayName || u.username }), get message() { return tr('admin.users.theirWatchHistoryAnd'); }, get confirmLabel() { return tr('admin.users.deleteUser'); }, danger: true }))) return;
    try {
      await api.users.remove(u.id);
      users.setData((d) => (d ?? []).filter((x) => x.id !== u.id));
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <div>
      <AdminHeader help="admin-users" title={tr('admin.serverSettings.users')} subtitle={tr('admin.users.accountsPlexHomeStyle')} actions={<><button className="btn" onClick={() => setProfileSettingsOpen(true)}><Icon name="users" size={16} /> {tr('admin.users.profileSettings')}</button><button className="btn" onClick={() => setDefaultsOpen(true)}><Icon name="settings" size={16} /> {tr('admin.users.defaultPermissions')}</button><Link className="btn" to="/admin/invites"><Icon name="link" size={16} /> {tr('admin.users.invites')}</Link><button className="btn btn-primary" onClick={() => setEdit('new')}><Icon name="plus" size={16} /> {tr('admin.users.addUser')}</button></>} />
      {users.loading && !users.data ? <Skeleton h={200} /> : users.error ? <ErrorState message={users.error} onRetry={users.reload} /> : !users.data?.length ? <EmptyState icon="users" title={tr('admin.users.noUsers')} /> : (
        <>
        {selected.size > 0 && (
          <div className="users-bulkbar" role="region" aria-label={tr('admin.users.bulkEdit')}>
            <strong>{tr('admin.users.sizeSelected', { size: selected.size })}</strong>
            <span className="grow" />
            <button className="btn btn-sm btn-primary" onClick={() => setBulkOpen(true)}><Icon name="edit" size={14} /> {tr('admin.users.editPermissions')}</button>
            <button className="btn btn-sm btn-ghost" onClick={() => setSelected(new Set())}>{tr('admin.users.clear')}</button>
          </div>
        )}
        <div className="table-wrap">
          <table className="table users-table">
            <thead><tr><th className="td-check"><input type="checkbox" aria-label={tr('admin.users.selectAllNonAdmin')} checked={allSel} onChange={(e) => setSelected(e.target.checked ? new Set(selectable.map((u) => u.id)) : new Set())} /></th><th>{tr('admin.users.user')}</th><th>{tr('admin.users.access')}</th><th>{tr('admin.users.ratingLimit')}</th><th>{tr('admin.users.lastSeen')}</th><th /></tr></thead>
            <tbody>
              {owners.map((u) => (
                <Fragment key={u.id}>
                <tr className={u.disabled ? 'dim' : ''}>
                  <td className="td-check">{!u.isAdmin && <input type="checkbox" aria-label={tr('admin.users.selectDisplayname', { displayName: u.displayName || u.username })} checked={selected.has(u.id)} onChange={() => toggleSel(u.id)} />}</td>
                  <td>
                    <div className="user-cell">
                      <Avatar name={u.displayName || u.username} url={u.avatarUrl} size={36} />
                      <div>
                        <strong>{u.displayName || u.username}</strong> {u.id === me?.id && <Badge tone="muted">{tr('admin.users.you')}</Badge>}
                        <div className="muted">@{u.username}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="badge-row">
                      {u.isAdmin && <Badge tone="primary">{tr('nav.admin')}</Badge>}
                      {u.disabled && <Badge tone="danger">{tr('admin.users.disabled')}</Badge>}
                      {u.hasPin && <Badge tone="muted"><Icon name="lock" size={10} /> PIN</Badge>}
                      {u.totpEnabled && <Badge tone="success"><Icon name="shield" size={10} /> 2FA</Badge>}
                      {u.maxStreams != null && <Badge tone="muted">{tr('admin.invites.streams', { count: u.maxStreams })}</Badge>}
                      {u.allowRemote === false && <Badge tone="warning">{tr('admin.users.homeOnly')}</Badge>}
                      {u.showOnSignIn && <Badge tone="muted"><Icon name="users" size={10} /> {tr('admin.users.onSignInScreen')}</Badge>}
                      {!u.hasPassword && <Badge tone="muted">{tr('settings.profile')}</Badge>}
                      <Badge tone="muted">{u.libraryIds === null ? tr('admin.serverImport.allLibraries') : tr('admin.users.libraries', { libraryIds: u.libraryIds.length })}</Badge>
                      {u.allowLiveTv && <Badge tone="muted">{tr('nav.liveTv')}</Badge>}
                      {u.allowDvr && <Badge tone="muted">{tr('admin.branding.dvr')}</Badge>}
                      {!u.isAdmin && u.requestPermissions?.manageRequests && <Badge tone="accent">{tr('admin.users.requestManager')}</Badge>}
                      {!u.isAdmin && u.requestQuotas && <Badge tone="muted">{tr('admin.users.customQuota')}</Badge>}
                    </div>
                    {!u.isAdmin && u.requestPermissions && <div className="muted user-perm-sum">{permissionSummary(u.requestPermissions)}</div>}
                  </td>
                  <td data-label={tr('admin.users.ratingLimit')}>{u.maxContentRating ?? <span className="muted">{tr('settings.subtitles.off')}</span>}</td>
                  <td className="muted" data-label={tr('admin.users.lastSeen')}>{relativeTime(u.lastSeenAt)}</td>
                  <td className="td-actions">
                    <Dropdown
                      trigger={({ onClick }) => <button className="btn-icon" onClick={onClick} aria-label={tr('item.actions')}><Icon name="more" /></button>}
                      items={[
                        { get label() { return tr('common.edit'); }, icon: 'edit', onClick: () => setEdit(u) },
                        { get label() { return tr('settings.profiles.addProfile'); }, icon: 'users', onClick: () => void openProfile(u.id) },
                        { get label() { return tr('admin.users.yearInReview'); }, icon: 'sparkles', onClick: () => navigate(`/admin/users/${u.id}/wrapped`) },
                        ...(u.totpEnabled ? [{ get label() { return tr('admin.users.resetTwoFactor'); }, icon: 'shield' as const, onClick: () => resetTotp(u) }] : []),
                        ...(u.id !== me?.id ? [{ get label() { return tr('item.delete'); }, icon: 'trash' as const, danger: true, onClick: () => remove(u) }] : []),
                      ]}
                    />
                  </td>
                </tr>
                {profilesOf(u.id).map((p) => (
                  <tr key={p.id} className={`user-profile-row ${p.disabled ? 'dim' : ''}`}>
                    <td className="td-check" />
                    <td>
                      <div className="user-cell">
                        <ProfileAvatar name={p.displayName} url={p.avatarUrl} color={p.profileColor} size={32} />
                        <div>
                          <strong>{p.displayName}</strong>
                          <div className="muted">{tr('admin.users.profile')} {u.displayName || u.username} › {p.displayName}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="badge-row">
                        <Badge tone={p.isKids ? 'accent' : 'muted'}>{p.isKids ? tr('admin.users.kidsProfile') : tr('settings.profile')}</Badge>
                        {p.hasPin && <Badge tone="muted"><Icon name="lock" size={10} /> PIN</Badge>}
                        <Badge tone="muted">{p.libraryIds === null ? tr('admin.serverImport.allLibraries') : tr('admin.users.libraries', { libraryIds: p.libraryIds.length })}</Badge>
                        {p.allowLiveTv && <Badge tone="muted">{tr('nav.liveTv')}</Badge>}
                        {p.requestQuotas && <Badge tone="muted">{tr('admin.users.ownQuota')}</Badge>}
                      </div>
                      {p.requestPermissions && <div className="muted user-perm-sum">{permissionSummary(p.requestPermissions)}</div>}
                    </td>
                    <td data-label={tr('admin.users.ratingLimit')}>{p.maxContentRating ?? <span className="muted">{tr('settings.subtitles.off')}</span>}</td>
                    <td className="muted" data-label={tr('admin.users.lastSeen')}>{relativeTime(p.lastSeenAt)}</td>
                    <td className="td-actions">
                      <button className="btn-icon" onClick={() => void openProfile(u.id, p.id)} aria-label={tr('admin.users.editProfileDisplayname', { displayName: p.displayName })}><Icon name="edit" /></button>
                    </td>
                  </tr>
                ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? tr('admin.users.addUser') : tr('admin.guideAdmin.edit', { value: edit ? (edit as User).displayName || (edit as User).username : '' })} size="lg">
        {edit && (
          <UserForm
            initial={edit === 'new' ? undefined : edit}
            libraries={libs.data ?? []}
            defaults={defaults.data ?? null}
            onCancel={() => setEdit(null)}
            onAvatarChanged={(u) => users.setData((d) => (d ?? []).map((x) => (x.id === u.id ? { ...x, avatarUrl: u.avatarUrl } : x)))}
            onSaved={(u) => {
              users.setData((d) => {
                const arr = d ?? [];
                return arr.some((x) => x.id === u.id) ? arr.map((x) => (x.id === u.id ? u : x)) : [...arr, u];
              });
              setEdit(null);
            }}
          />
        )}
      </Modal>
      <BulkEditModal
        open={bulkOpen}
        users={(users.data ?? []).filter((u) => selected.has(u.id))}
        defaults={defaults.data ?? null}
        onClose={() => setBulkOpen(false)}
        onDone={(list) => {
          users.setData((d) => (d ?? []).map((x) => list.find((y) => y.id === x.id) ?? x));
          setBulkOpen(false);
          setSelected(new Set());
        }}
      />
      <ProfileEditor
        open={!!profileEdit}
        admin
        ownerId={profileEdit?.ownerId}
        profile={profileEdit?.profile}
        libraries={libs.data ?? []}
        onClose={() => setProfileEdit(null)}
        onSaved={() => { setProfileEdit(null); users.reload(); }}
        onDeleted={() => { setProfileEdit(null); users.reload(); }}
      />
      <ProfileSettingsModal open={profileSettingsOpen} onClose={() => setProfileSettingsOpen(false)} />
      <DefaultsModal open={defaultsOpen} initial={defaults.data ?? null} error={defaults.error} onRetry={defaults.reload} onClose={() => setDefaultsOpen(false)} onSaved={() => { setDefaultsOpen(false); defaults.reload(); }} />
    </div>
  );
}

/** Apply request permission changes (and optionally a quota) to several users at once: only what was changed here is sent, so each user keeps the rest. */
function BulkEditModal({ open, users, defaults, onClose, onDone }: { open: boolean; users: User[]; defaults: { permissions: RequestPermissions; quotas: RequestQuotas } | null; onClose: () => void; onDone: (u: User[]) => void }) {
  const toast = useToast();
  const [perms, setPerms] = useState<RequestPermissions>(DEFAULT_REQUEST_PERMISSIONS);
  const [start, setStart] = useState<RequestPermissions>(DEFAULT_REQUEST_PERMISSIONS);
  const [applyQuota, setApplyQuota] = useState(false);
  const [quotas, setQuotas] = useState<RequestQuotas | null>(null);
  const [busy, setBusy] = useState(false);
  const key = open ? users.map((u) => u.id).join() : '';
  const [lastKey, setLastKey] = useState('');
  if (open && key !== lastKey) {
    setLastKey(key);
    const first = users[0]?.requestPermissions ?? defaults?.permissions ?? DEFAULT_REQUEST_PERMISSIONS;
    setStart(first);
    setPerms(first);
    setApplyQuota(false);
    setQuotas(null);
  }
  const save = async () => {
    setBusy(true);
    try {
      const changed = Object.fromEntries(Object.entries(perms).filter(([k, v]) => v !== start[k as keyof RequestPermissions])) as Partial<RequestPermissions>;
      const out = await seerrApi.bulkUsers({ userIds: users.map((u) => u.id), requestPermissions: changed, ...(applyQuota ? { requestQuotas: quotas } : {}) });
      toast.success(tr('admin.users.updatedLengthUserLength2', { count: out.length }));
      onDone(out);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={tr('admin.users.editLengthUserLength2', { count: users.length })} size="lg"
      footer={<><button className="btn btn-ghost" onClick={onClose}>{tr('player.cancel')}</button><button className="btn btn-primary" onClick={() => void save()} disabled={busy || !users.length}>{busy ? <Spinner size={16} /> : tr('admin.users.applyToAll')}</button></>}>
      <div className="form-grid">
        <p className="muted" style={{ margin: 0 }}>{users.map((u) => u.displayName || u.username).join(', ')}</p>
        <section className="perm-section">
          <header><h4><Icon name="inbox" size={16} /> {tr('admin.users.requestPermissions')}</h4></header>
          <RequestPermissionsEditor value={perms} onChange={setPerms} />
        </section>
        <section className="perm-section">
          <header>
            <h4><Icon name="clock" size={16} /> {tr('admin.users.requestQuota')}</h4>
            <Switch checked={applyQuota} onChange={setApplyQuota} label={tr('admin.users.changeQuotaToo')} />
          </header>
          {applyQuota && (
            <>
              <Switch checked={quotas !== null} onChange={(v) => setQuotas(v ? defaults?.quotas ?? DEFAULT_QUOTAS : null)} label={tr('admin.users.customQuota')} hint={tr('admin.users.offTheServerDefaults')} />
              {quotas && <QuotaEditor value={quotas} onChange={setQuotas} />}
            </>
          )}
        </section>
      </div>
    </Modal>
  );
}

/** Server-wide defaults for new users (admin-created, invites, SSO). */
function DefaultsModal({ open, initial, error, onRetry, onClose, onSaved }: {
  open: boolean; initial: { permissions: RequestPermissions; quotas: RequestQuotas } | null; error: string | null; onRetry: () => void; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const [perms, setPerms] = useState<RequestPermissions>(DEFAULT_REQUEST_PERMISSIONS);
  const [quotas, setQuotas] = useState<RequestQuotas>(DEFAULT_QUOTAS);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  if (open && !loaded && initial) {
    setLoaded(true);
    setPerms(initial.permissions);
    setQuotas(initial.quotas);
  }
  if (!open && loaded) setLoaded(false);
  const save = async () => {
    setBusy(true);
    try {
      const cur = await api.admin.settings();
      await api.admin.saveSettingsPatch({ requests: { ...cur.requests, defaultPermissions: perms, defaultQuotas: quotas } });
      toast.success(tr('admin.users.defaultPermissionsSaved'));
      onSaved();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={tr('admin.users.defaultPermissionsForNew')} size="lg"
      footer={<><button className="btn btn-ghost" onClick={onClose}>{tr('player.cancel')}</button><button className="btn btn-primary" onClick={() => void save()} disabled={busy || !loaded}>{busy ? <Spinner size={16} /> : tr('admin.users.saveDefaults')}</button></>}>
      {/* Only the stored defaults are edited: the built-in ones shown after a failed load would be saved over them. */}
      {!loaded ? error ? <ErrorState message={error} onRetry={onRetry} /> : <Skeleton h={220} /> : (
        <div className="form-grid">
          <p className="muted" style={{ margin: 0 }}>{tr('admin.users.appliedToUsersCreated')}</p>
          <section className="perm-section">
            <header><h4><Icon name="inbox" size={16} /> {tr('admin.users.requestPermissions')}</h4></header>
            <RequestPermissionsEditor value={perms} onChange={setPerms} />
          </section>
          <section className="perm-section">
            <header><h4><Icon name="clock" size={16} /> {tr('admin.users.defaultRequestQuota')}</h4></header>
            <QuotaEditor value={quotas} onChange={setQuotas} />
          </section>
        </div>
      )}
    </Modal>
  );
}

const DEFAULT_PROFILE_SETTINGS: ProfileSettings = { enabled: true, maxPerAccount: 6, kidsLiveTv: false, kidsDefaultRating: 'PG', kidsHideUnrated: true, kidsHideExplicit: true };

/** Server-wide account profile settings (stored as ServerSettings.profiles). */
function ProfileSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  // The form shows the stored settings once they are here and only then can be saved: the built-in defaults are never
  // saved over them after a failed or slow load, and a late answer never replaces what was typed.
  const stored = useAsync(async () => (open ? { ...DEFAULT_PROFILE_SETTINGS, ...((await api.admin.settings()).profiles ?? {}) } : null), [open]);
  const [s, setS] = useState<ProfileSettings | null>(null);
  const [busy, setBusy] = useState(false);
  if (open && !s && stored.data && !stored.loading) setS(stored.data);
  if (!open && s) setS(null);
  const set = (p: Partial<ProfileSettings>) => setS((x) => (x ? { ...x, ...p } : x));
  const save = async () => {
    if (!s) return;
    setBusy(true);
    try {
      await api.admin.saveSettingsPatch({ profiles: s });
      toast.success(tr('admin.users.profileSettingsSaved'));
      onClose();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={tr('admin.users.accountProfiles')} size="md"
      footer={<><button className="btn btn-ghost" onClick={onClose}>{tr('player.cancel')}</button><button className="btn btn-primary" onClick={() => void save()} disabled={busy || !s}>{busy ? <Spinner size={16} /> : tr('settings.audio.save')}</button></>}>
      {!s ? stored.error ? <ErrorState message={stored.error} onRetry={stored.reload} /> : <Skeleton h={220} /> : (
        <div className="form-grid">
          <p className="muted" style={{ margin: 0 }}>{tr('admin.users.profilesLetEveryoneIn')}</p>
          <Switch checked={s.enabled} onChange={(v) => set({ enabled: v })} label={tr('admin.users.allowProfiles')} hint={tr('admin.users.accountOwnersCanAdd')} />
          <Field label={tr('admin.users.profilesPerAccount')} hint={tr('admin.users.includingTheOwnersOwn')}>
            <input className="input" type="number" min={1} max={20} value={s.maxPerAccount} onChange={(e) => set({ maxPerAccount: Math.max(1, Math.min(20, Math.floor(Number(e.target.value)) || 1)) })} />
          </Field>
          <Field label={tr('admin.users.defaultRatingLimitFor')}>
            <select className="input" value={s.kidsDefaultRating} onChange={(e) => set({ kidsDefaultRating: e.target.value })}>
              {RATING_CHOICES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </Field>
          <Switch checked={s.kidsHideUnrated} onChange={(v) => set({ kidsHideUnrated: v })} label={tr('admin.users.newKidsProfilesHide')} />
          <Switch checked={s.kidsHideExplicit !== false} onChange={(v) => set({ kidsHideExplicit: v })} label={tr('profiles.kidsSkipExplicit')} />
          <Switch checked={s.kidsLiveTv} onChange={(v) => set({ kidsLiveTv: v })} label={tr('admin.users.kidsProfilesCanWatch')} hint={tr('admin.users.channelsHaveNoAge')} />
        </div>
      )}
    </Modal>
  );
}
