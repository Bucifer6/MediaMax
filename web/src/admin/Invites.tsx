import { useState } from 'react';
import type { CreateInviteRequest, Invite, InviteTemplate, Library } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { useAsync } from '../hooks';
import { Badge, EmptyState, ErrorState, Field, Modal, Skeleton, Spinner, Switch, useConfirm } from '../components/ui';
import { Icon } from '../components/Icon';
import { CONTENT_RATINGS, isIptvLibrary, libraryIcon } from '../utils/items';
import { formatDate, relativeTime } from '../utils/format';
import { copyText } from '../pages/SecuritySettings';
import { AdminHeader } from './AdminRoutes';
import { t as tr } from '../i18n';

const DEFAULT_TEMPLATE: InviteTemplate = {
  libraryIds: null,
  maxContentRating: null,
  allowLiveTv: true,
  allowDownloads: true,
  allowTranscode: true,
  allowDvr: false,
  allowRemote: true,
  maxStreams: null,
};

const EXPIRY = [
  { value: '1', get label() { return tr('admin.invites.1Day'); } },
  { value: '7', get label() { return tr('admin.invites.7Days'); } },
  { value: '30', get label() { return tr('admin.invites.30Days'); } },
  { value: '90', get label() { return tr('admin.invites.90Days'); } },
  { value: '', get label() { return tr('settings.never'); } },
];

function InviteForm({ libraries, onCreated, onCancel }: { libraries: Library[]; onCreated: (i: Invite) => void; onCancel: () => void }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const [expires, setExpires] = useState('7');
  const [maxUses, setMaxUses] = useState<string>('1');
  const [t, setT] = useState<InviteTemplate>(DEFAULT_TEMPLATE);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof InviteTemplate>(k: K, v: InviteTemplate[K]) => setT((x) => ({ ...x, [k]: v }));
  const toggleLib = (id: string) => {
    const cur = t.libraryIds ?? libraries.map((l) => l.id);
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    set('libraryIds', next.length === libraries.length ? null : next);
  };

  const submit = async () => {
    setBusy(true);
    try {
      const body: CreateInviteRequest = {
        note: note.trim() || undefined,
        expiresInDays: expires ? Number(expires) : null,
        maxUses: maxUses ? Math.max(1, Math.floor(Number(maxUses))) : null,
        template: t,
      };
      onCreated(await api.invites.create(body));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="form-grid">
        <Field label={tr('admin.invites.note')} hint={tr('admin.invites.onlyAdminsSeeThis')}>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={tr('admin.invites.forGrandma')} maxLength={200} autoFocus />
        </Field>
        <div className="form-row">
          <Field label={tr('admin.invites.expiresAfter')}>
            <select className="select" value={expires} onChange={(e) => setExpires(e.target.value)}>
              {EXPIRY.map((x) => <option key={x.label} value={x.value}>{x.label}</option>)}
            </select>
          </Field>
          <Field label={tr('admin.invites.maxUses')} hint={tr('admin.users.leaveEmptyForUnlimited')}>
            <input className="input" type="number" min={1} inputMode="numeric" value={maxUses} onChange={(e) => setMaxUses(e.target.value)} placeholder={tr('admin.users.unlimited')} />
          </Field>
        </div>
        <h3 className="form-section-title">{tr('admin.invites.newUsersGet')}</h3>
        <div className="form-row">
          <Field label={tr('admin.users.maximumContentRating')}>
            <select className="select" value={t.maxContentRating ?? ''} onChange={(e) => set('maxContentRating', e.target.value || null)}>
              <option value="">{tr('admin.users.unrestricted')}</option>
              {CONTENT_RATINGS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </Field>
          <Field label={tr('admin.users.maxSimultaneousStreams')} hint={tr('admin.users.leaveEmptyForUnlimited')}>
            <input className="input" type="number" min={1} inputMode="numeric" value={t.maxStreams ?? ''} placeholder={tr('admin.users.unlimited')} onChange={(e) => set('maxStreams', e.target.value === '' ? null : Math.max(1, Math.floor(Number(e.target.value)) || 1))} />
          </Field>
        </div>
        <div className="field">
          <span className="field-label">{tr('admin.users.libraryAccess')}</span>
          <div className="lib-access">
            <label className="check-chip">
              <input type="checkbox" checked={t.libraryIds == null} onChange={(e) => set('libraryIds', e.target.checked ? null : [])} /> {tr('admin.users.allLibrariesIncludingFuture')}
            </label>
            {libraries.map((l) => (
              <label key={l.id} className="check-chip">
                <input type="checkbox" checked={t.libraryIds == null || t.libraryIds.includes(l.id)} disabled={t.libraryIds == null} onChange={() => toggleLib(l.id)} />
                <Icon name={libraryIcon(l.type)} size={14} /> {l.name} {isIptvLibrary(l.type) && <Badge tone="accent">IPTV</Badge>}
              </label>
            ))}
          </div>
        </div>
        <div className="switch-group">
          <Switch checked={t.allowLiveTv} onChange={(v) => set('allowLiveTv', v)} label={tr('nav.liveTv')} />
          <Switch checked={t.allowDvr} onChange={(v) => set('allowDvr', v)} label={tr('admin.users.dvrRecording')} />
          <Switch checked={t.allowTranscode} onChange={(v) => set('allowTranscode', v)} label={tr('admin.users.allowTranscoding')} hint={tr('admin.users.whenOffOnlyDirect')} />
          <Switch checked={t.allowDownloads} onChange={(v) => set('allowDownloads', v)} label={tr('settings.downloads')} />
          <Switch checked={t.allowRemote} onChange={(v) => set('allowRemote', v)} label={tr('admin.users.allowStreamingOutsideThe')} />
        </div>
      </div>
      <div className="modal-foot inline">
        <button className="btn btn-ghost" onClick={onCancel}>{tr('player.cancel')}</button>
        <button className="btn btn-primary" onClick={submit} disabled={busy || (t.libraryIds != null && t.libraryIds.length === 0)}>{busy ? <Spinner size={18} /> : tr('admin.invites.createInvite')}</button>
      </div>
    </>
  );
}

function templateChips(t: InviteTemplate, libraries: Library[]) {
  const libs = t.libraryIds === null ? tr('admin.serverImport.allLibraries') : t.libraryIds.length === 1 ? libraries.find((l) => l.id === t.libraryIds![0])?.name ?? tr('admin.invites.libraryCount', { count: 1 }) : tr('admin.invites.libraryCount', { count: t.libraryIds.length });
  return (
    <div className="badge-row">
      <Badge tone="muted">{libs}</Badge>
      {t.maxContentRating && <Badge tone="muted">≤ {t.maxContentRating}</Badge>}
      {t.allowLiveTv && <Badge tone="muted">{tr('nav.liveTv')}</Badge>}
      {t.allowDvr && <Badge tone="muted">{tr('admin.branding.dvr')}</Badge>}
      {!t.allowTranscode && <Badge tone="muted">{tr('admin.invites.directPlayOnly')}</Badge>}
      {!t.allowDownloads && <Badge tone="muted">{tr('admin.invites.noDownloads')}</Badge>}
      {!t.allowRemote && <Badge tone="warning">{tr('admin.users.homeOnly')}</Badge>}
      {t.maxStreams != null && <Badge tone="muted">{tr('admin.invites.streams', { count: t.maxStreams })}</Badge>}
    </div>
  );
}

function inviteState(i: Invite): { label: string; tone: 'success' | 'muted' | 'danger' } {
  if (i.expiresAt && Date.parse(i.expiresAt) < Date.now()) return { get label() { return tr('admin.invites.expired'); }, tone: 'danger' };
  if (i.maxUses != null && i.uses >= i.maxUses) return { get label() { return tr('admin.invites.usedUp'); }, tone: 'muted' };
  return { get label() { return tr('admin.invites.active'); }, tone: 'success' };
}

export function InvitesAdmin() {
  const toast = useToast();
  const confirm = useConfirm();
  const invites = useAsync(() => api.invites.list(), []);
  const libs = useAsync(() => api.libraries.list().catch(() => [] as Library[]), []);
  const [creating, setCreating] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);

  const copy = async (i: Invite) => {
    if (await copyText(i.url)) toast.success(tr('admin.invites.inviteLinkCopied'));
    else toast.show(tr('admin.invites.copyFailedSelectThe'), 'error');
  };
  const remove = async (i: Invite) => {
    if (!(await confirm({ get title() { return tr('admin.invites.deleteThisInvite'); }, get message() { return tr('admin.invites.theLinkStopsWorking'); }, get confirmLabel() { return tr('admin.invites.deleteInvite'); }, danger: true }))) return;
    try {
      await api.invites.remove(i.code);
      invites.setData((d) => (d ?? []).filter((x) => x.code !== i.code));
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <div>
      <AdminHeader help="admin-users" title={tr('admin.users.invites')} subtitle={tr('admin.invites.shareALinkSo')} actions={<button className="btn btn-primary" onClick={() => setCreating(true)}><Icon name="plus" size={16} /> {tr('admin.invites.newInvite')}</button>} />
      {invites.loading && !invites.data ? <Skeleton h={200} /> : invites.error ? <ErrorState message={invites.error} onRetry={invites.reload} /> : !invites.data?.length ? (
        <EmptyState icon="link" title={tr('admin.invites.noInvitesYet')} message={tr('admin.invites.createAnInviteLink')} action={<button className="btn btn-primary" onClick={() => setCreating(true)}><Icon name="plus" size={16} /> {tr('admin.invites.newInvite')}</button>} />
      ) : (
        <div className="invite-list">
          {invites.data.map((i) => {
            const st = inviteState(i);
            return (
              <div key={i.code} className={`invite-card ${fresh === i.code ? 'fresh' : ''} ${st.tone !== 'success' ? 'dim' : ''}`}>
                <div className="invite-main">
                  <div className="invite-title">
                    <strong>{i.note || tr('admin.invites.invite')}</strong>
                    <Badge tone={st.tone}>{st.label}</Badge>
                  </div>
                  <div className="secret-row">
                    <code className="secret-code mono invite-url">{i.url}</code>
                  </div>
                  <div className="task-meta">
                    <span><Icon name="users" size={13} /> {tr('admin.invites.used', { value: `${i.uses}${i.maxUses != null ? ` / ${i.maxUses}` : ''}` })}</span>
                    <span><Icon name="clock" size={13} /> {i.expiresAt ? `${Date.parse(i.expiresAt) < Date.now() ? tr('admin.invites.expired') : tr('admin.invites.expires')} ${formatDate(i.expiresAt)}` : tr('admin.invites.neverExpires')}</span>
                    <span>{tr('admin.serverImport.created')} {relativeTime(i.createdAt)}</span>
                  </div>
                  {templateChips(i.template, libs.data ?? [])}
                </div>
                <div className="invite-actions">
                  <button className="btn btn-sm" onClick={() => copy(i)}><Icon name="copy" size={14} /> {tr('admin.serverImport.copyLink')}</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => remove(i)} aria-label={tr('admin.invites.deleteInviteNote', { note: i.note ?? i.code })}><Icon name="trash" size={14} /> {tr('item.delete')}</button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <Modal open={creating} onClose={() => setCreating(false)} title={tr('admin.invites.newInvite')} size="lg">
        {creating && (
          <InviteForm
            libraries={libs.data ?? []}
            onCancel={() => setCreating(false)}
            onCreated={(i) => {
              invites.setData((d) => [i, ...(d ?? [])]);
              setCreating(false);
              setFresh(i.code);
              void copyText(i.url).then((ok) => toast.success(ok ? tr('admin.invites.inviteCreatedLinkCopied') : tr('admin.invites.inviteCreated')));
            }}
          />
        )}
      </Modal>
    </div>
  );
}
