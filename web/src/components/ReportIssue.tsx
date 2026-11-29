import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { IssueKind, Item } from '@mediamax/shared';
import { seerrApi } from '../api/seerr';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { Field, Modal, Spinner } from './ui';
import { Icon, type IconName } from './Icon';
import { notifyIssuesChanged } from '../utils/requests';
import { t as tr } from '../i18n';
import '../styles/requests.css';

export const ISSUE_KINDS: { value: IssueKind; label: string; icon: IconName }[] = [
  { value: 'video', get label() { return tr('item.video'); }, icon: 'video' },
  { value: 'audio', get label() { return tr('item.audio'); }, icon: 'audio' },
  { value: 'subtitle', get label() { return tr('settings.subtitles'); }, icon: 'subtitles' },
  { value: 'other', get label() { return tr('web.search.other'); }, icon: 'info' },
];
const REPORTABLE = new Set(['movie', 'show', 'season', 'episode', 'album', 'track', 'audiobook', 'book', 'video']);

/** Whether the signed-in viewer may report a problem with this item (permission + item type). */
export function useCanReportIssue(item: Pick<Item, 'type'>): boolean {
  const { user } = useApp();
  return !!user && (user.isAdmin || user.requestPermissions?.reportIssues !== false) && REPORTABLE.has(item.type);
}

/** "Report an issue" button + dialog for an item page (Overseerr-style). Hidden without the permission. */
export function ReportIssueButton({ item, className = 'btn', round }: { item: Pick<Item, 'id' | 'type' | 'title'>; className?: string; round?: boolean }) {
  const [open, setOpen] = useState(false);
  const allowed = useCanReportIssue(item);
  if (!allowed) return null;
  return (
    <>
      {round
        ? <button className="btn-round" onClick={() => setOpen(true)} title={tr('web.reportIssue.reportAnIssue')} aria-label={tr('web.reportIssue.reportAnIssue')} data-nav><Icon name="flag" /></button>
        : <button className={className} onClick={() => setOpen(true)} title={tr('web.reportIssue.reportAProblemWith')}><Icon name="flag" size={16} /> {tr('web.reportIssue.reportIssue')}</button>}
      <ReportIssueDialog item={item} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** The report dialog on its own, for pages that open it from a menu (the title page's More menu). */
export function ReportIssueDialog({ item, open, onClose }: { item: Pick<Item, 'id' | 'type' | 'title'>; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [kind, setKind] = useState<IssueKind>('video');
  const [message, setMessage] = useState('');
  const [season, setSeason] = useState('');
  const [episode, setEpisode] = useState('');
  const [busy, setBusy] = useState(false);
  const isShow = item.type === 'show';
  const submit = async () => {
    setBusy(true);
    try {
      const issue = await seerrApi.createIssue({
        itemId: item.id, kind, message: message.trim(),
        ...(isShow && season ? { season: Number(season), ...(episode ? { episode: Number(episode) } : {}) } : {}),
      });
      toast.success(tr('web.reportIssue.thanksTheAdminsHave'));
      notifyIssuesChanged();
      onClose();
      setMessage('');
      navigate(`/issues/${issue.id}`);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} size="md" title={tr('web.reportIssue.reportAProblemWith2', { title: item.title })}
      footer={<><button className="btn btn-ghost" onClick={onClose}>{tr('player.cancel')}</button><button className="btn btn-primary" onClick={() => void submit()} disabled={busy || !message.trim()}>{busy ? <Spinner size={16} /> : <Icon name="flag" size={16} />} {tr('web.reportIssue.report')}</button></>}>
      <div className="form-grid">
        <div className="field">
          <span className="field-label">{tr('web.reportIssue.whatsWrong')}</span>
          <div className="issue-kinds" role="group" aria-label={tr('web.issues.problemType')}>
            {ISSUE_KINDS.map((k) => (
              <button key={k.value} type="button" className="issue-kind" aria-pressed={kind === k.value} onClick={() => setKind(k.value)}><Icon name={k.icon} size={20} /> {k.label}</button>
            ))}
          </div>
        </div>
        {isShow && (
          <div className="form-row">
            <Field label={tr('item.season')} hint={tr('web.sourceForm.optional')}><input className="input" inputMode="numeric" value={season} onChange={(e) => setSeason(e.target.value.replace(/\D/g, '').slice(0, 3))} placeholder={tr('web.requests.all')} /></Field>
            <Field label={tr('web.smartListModal.episode')} hint={tr('web.sourceForm.optional')}><input className="input" inputMode="numeric" value={episode} disabled={!season} onChange={(e) => setEpisode(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder={tr('web.requests.all')} /></Field>
          </div>
        )}
        <Field label={tr('web.reportIssue.describeTheProblem')}>
          <textarea className="textarea" rows={4} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={tr('web.reportIssue.eGAudioIs')} autoFocus />
        </Field>
      </div>
    </Modal>
  );
}
