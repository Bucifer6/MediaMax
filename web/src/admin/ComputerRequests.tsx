import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import type { ComputersAsking, JoinRequest } from '@mediamax/shared';
import { ApiRequestError } from '../api/client';
import { api } from '../api/endpoints';
import { Spinner } from '../components/ui';
import { Icon } from '../components/Icon';
import { useServerEvent } from '../hooks';
import { t as tr, type MessageKey } from '../i18n';
import { useToast } from '../state/toast';
import { relativeTime } from '../utils/format';
import { askAgain, type AskAgain } from './askAgain';
import { codeText, requestLine } from './computerLines';
import { oneAtATime } from './oneAtATime';

type Answer = 'approve' | 'decline';

/** So long after the cards have changed nothing on them can be pressed (start): longer than a double click takes, or a hand that is already on its way. */
const STILL_MS = 1000;

/** How long ago that was. (This computer's clock can be behind the server's: what has just been asked for isn't asked for "soon".) */
const ago = (iso: string) => relativeTime(new Date(Math.min(Date.parse(iso), Date.now())).toISOString());

/** The server has no such request any more. */
const isGone = (e: unknown) => e instanceof ApiRequestError && ['request_gone', 'request_unknown'].includes(e.code);
/** Somebody else has answered it, or the computer has gone: it can't be answered any more. */
const isOver = (e: unknown) => isGone(e) || (e instanceof ApiRequestError && e.code === 'request_approved');
/** (The page doesn't know whether it was approved, in another window, or here when the answer about that was lost. So it says where that is to be seen.) */
const goneText = ({ name }: JoinRequest) => tr('admin.workers.asks.gone', { name });

/**
 * One computer that asks. `asked`: its answer that is on its way. `locked`: nothing can be pressed here just now, which is said with aria-disabled: an element
 * that is really disabled loses the focus.
 */
function Request({ r, asked, locked, onAnswer }: { r: JoinRequest; asked: Answer | null; locked: boolean; onAnswer: (r: JoinRequest, answer: Answer) => void }) {
  const code = useId();
  const title = tr('server.notif.computerAsks', { name: r.name });
  const from = requestLine(r, { ago });
  const button = (answer: Answer) => ({
    type: 'button' as const, 'aria-disabled': locked ? true : undefined, 'aria-describedby': code, onClick: () => locked || onAnswer(r, answer),
  });
  return (
    <div className="oc-card" role="group" aria-label={title}>
      <div className="oc-lines">
        <strong className="oc-name">{title}</strong>
        <p className="oc-line muted">{tr(from.key as MessageKey, from.vars)}</p>
      </div>
      <div className="oc-lines">
        {r.before && <p className="oc-line">{tr('admin.workers.asks.before', { name: r.before })}</p>}
        {r.helpsAlready && <p className="oc-line">{tr('admin.workers.asks.helpsAlready', { name: r.helpsAlready })}</p>}
        {r.namesake && <p className="oc-line">{tr('admin.workers.asks.namesake')}</p>}
        <p className="oc-line">{tr('admin.workers.asks.sameCode')}</p>
      </div>
      <div className="oc-answer">
        {/* (A browser that translates pages would take it for a number.) */}
        <p id={code} className="oc-line oc-compare"><span className="muted">{tr('admin.workers.asks.code')}</span> <span className="oc-code" translate="no">{codeText(r.code)}</span></p>
        <div className="oc-actions">
          <button {...button('decline')} className="btn">{asked === 'decline' ? <Spinner size={16} /> : <Icon name="x" size={16} />} {tr('web.requests.decline')}</button>
          <button {...button('approve')} className="btn btn-primary">{asked === 'approve' ? <Spinner size={16} /> : <Icon name="check" size={16} />} {tr('web.requests.approve')}</button>
        </div>
      </div>
    </div>
  );
}

/**
 * The computers that ask whether they may help convert films, the oldest first, each with the code that it shows as well. On Overview, and on top of
 * Other computers. Nothing is there while none asks.
 *
 * Only somebody who has compared the code lets a computer in. But when a card goes, the next one moves up into its place, with its Approve under the pointer: so
 * there is one answer at a time for all of them, and for a moment after a card has come or gone none can be pressed.
 *
 * `everyMs`: how often the server is asked for them, and at once when a line about one comes into the bell. `heading`: of the page or the section, which gets
 * the focus when a card goes with it. `onApproved`: there is one computer more. `onAnswer`: gets all that the server says of new computers, each time, and
 * `asks` is for a page that hears more of that in another way. `onNoAnswer`: a question has failed.
 */
export function ComputerRequests({ everyMs, heading, onApproved, onAnswer, onNoAnswer, asks: given }: {
  everyMs: number; heading: RefObject<HTMLElement | null>; onApproved?: () => void; onAnswer?: (now: ComputersAsking) => void; onNoAnswer?: () => void; asks?: RefObject<AskAgain<ComputersAsking> | null>;
}) {
  const toast = useToast();
  const [requests, setRequests] = useState<JoinRequest[]>([]);
  const [asked, setAsked] = useState<{ id: string; answer: Answer } | null>(null);
  const [one] = useState(() => oneAtATime(setAsked));
  /** The cards that have been where they are for a while: their ids, as in `cards`. Any others have just moved. */
  const [still, setStill] = useState('');
  const cards = requests.map(({ id }) => id).join();
  const own = useRef<AskAgain<ComputersAsking> | null>(null);
  const asks = given ?? own;
  const shown = useRef<ComputersAsking | null>(null);
  /** Those that were answered here: that they go is no news. */
  const answered = useRef(new Set<string>());
  /** The card on which something was pressed last, or has the focus. (In Safari a button that is clicked doesn't get it.) Not what was pressed: that can be an icon, which goes before the card does. */
  const last = useRef<Element | null>(null);

  const show = (now: ComputersAsking) => {
    for (const r of shown.current?.requests ?? []) if (!answered.current.has(r.id) && !now.requests.some(({ id }) => id === r.id)) toast.show(goneText(r));
    shown.current = now;
    setRequests(now.requests);
    onAnswer?.(now);
  };
  useEffect(() => {
    asks.current = askAgain(api.admin.computersAsking, show, everyMs, () => onNoAnswer?.());
    return asks.current.stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useServerEvent((ev) => {
    if (ev.type === 'notification' && ev.notification.kind === 'computer') asks.current?.again();
  });
  useEffect(() => {
    setStill('');
    const timer = setTimeout(() => setStill(cards), STILL_MS);
    return () => clearTimeout(timer);
  }, [cards]);
  useEffect(() => {
    if (!last.current || last.current.isConnected) return;
    last.current = null;
    // (Or the next Tab would begin at the top of the page.)
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [requests, heading]);

  const answer = async (r: JoinRequest, what: Answer) => {
    answered.current.add(r.id);
    try {
      if (what === 'approve') {
        // (It can have got another name: two with the same one can't be told apart.)
        const { name } = await api.admin.approveComputer(r.id);
        toast.success(tr('admin.workers.asks.approved', { name }));
        onApproved?.();
      } else {
        await api.admin.declineComputer(r.id);
        toast.success(tr('admin.workers.asks.declined', { name: r.name }));
      }
    } catch (e) {
      if (isGone(e)) toast.show(goneText(r), 'error');
      else toast.error(e);
      if (!isOver(e)) {
        answered.current.delete(r.id);
        asks.current?.again();
        return;
      }
    }
    const now = shown.current!;
    asks.current?.newest({ ...now, requests: now.requests.filter(({ id }) => id !== r.id) });
  };

  if (!requests.length) return null;
  const note = (e: { target: EventTarget }) => {
    last.current = (e.target as Element).closest('.oc-card');
  };
  return (
    <div className="oc oc-asks" onFocus={note} onClick={note}>
      {requests.map((r) => (
        <Request key={r.id} r={r} asked={asked?.id === r.id ? asked.answer : null} locked={!!asked || still !== cards}
          onAnswer={(of, what) => void one({ id: of.id, answer: what }, () => answer(of, what))} />
      ))}
    </div>
  );
}
