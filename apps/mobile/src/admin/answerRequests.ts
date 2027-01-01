/**
 * The computers that ask whether they may help convert films, as a page of Admin shows them, and what a press on their cards does. The web has the same in
 * web/src/admin/ComputerRequests.tsx. (Without React Native, so that a test can load it: tests/computer-lines.test.mjs.)
 *
 * Only somebody who has compared the code lets a computer in. But when a card goes, the next one moves up into its place, with its Approve under the finger: so
 * there is one answer at a time for all of them, and for a moment after a card has come or gone none can be pressed.
 */
import type { AdminApi } from '@/api/admin';
import { ApiError } from '@/api/client';
import type { ComputersAsking, JoinRequest } from '@/api/types';
import { t as tr } from '@/i18n';
import { askAgain, type AskAgain } from './askAgain';
import { oneAtATime } from './oneAtATime';
import { computerErrorText } from './playback';

/** So long after the cards have changed nothing on them can be pressed (start): longer than a double tap takes, or a finger that is already on its way. As on the web. */
const STILL_MS = 1000;

export type Answer = 'approve' | 'decline';

export interface RequestCards {
  /** The oldest first. */
  requests: JoinRequest[];
  /** The answer that is on its way. */
  asked: { id: string; answer: Answer } | null;
  /** Nothing on any card can be pressed just now. */
  locked: boolean;
}

export interface RequestsPage {
  show: (cards: RequestCards) => void;
  /** All that the server says of new computers, each time. */
  onAnswer: (now: ComputersAsking) => void;
  /** A question has failed. */
  onNoAnswer: () => void;
  /** There is one computer more. */
  onApproved: () => void;
  /** A card that was answered here has gone, and with it what a screen reader was on. */
  onLeft: () => void;
  say: (text: string) => void;
  fail: (why: unknown) => void;
}

export interface AnswerRequests extends Pick<AskAgain<ComputersAsking>, 'again' | 'newest' | 'stop'> {
  /** Somebody has pressed this on the card of that request. */
  press: (id: string, answer: Answer) => void;
}

/** The server has no such request any more. */
const isGone = (e: unknown) => e instanceof ApiError && ['request_gone', 'request_unknown'].includes(e.code);
/** Somebody else has answered it, or the computer has gone: it can't be answered any more. */
const isOver = (e: unknown) => isGone(e) || (e instanceof ApiError && e.code === 'request_approved');
/** (Nobody here knows whether it was approved, in another window, or by an answer that was lost. So it says where that is to be seen.) */
const goneText = ({ name }: JoinRequest) => tr('admin.workers.asks.gone', { name });
const idsOf = (requests: JoinRequest[]) => requests.map(({ id }) => id).join();

export function answerRequests(admin: Pick<AdminApi, 'computersAsking' | 'approveComputer' | 'declineComputer'>, everyMs: number, page: RequestsPage): AnswerRequests {
  let now: ComputersAsking | null = null;
  let asked: RequestCards['asked'] = null;
  let moving = false;
  let still: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  /** Those that were answered here: that they go is no news. */
  const answered = new Set<string>();

  const draw = () => {
    if (!stopped) page.show({ requests: now?.requests ?? [], asked, locked: !!asked || moving });
  };
  const show = (answer: ComputersAsking) => {
    const before = now?.requests ?? [];
    now = answer;
    for (const r of before) if (!answered.has(r.id) && !answer.requests.some(({ id }) => id === r.id)) page.say(goneText(r));
    if (idsOf(before) !== idsOf(answer.requests)) {
      moving = true;
      clearTimeout(still);
      still = setTimeout(() => {
        moving = false;
        draw();
      }, STILL_MS);
    }
    draw();
    page.onAnswer(answer);
  };
  const asks = askAgain(admin.computersAsking, show, everyMs, () => page.onNoAnswer());
  const one = oneAtATime<NonNullable<RequestCards['asked']>>((what) => {
    asked = what;
    draw();
  });

  /** (First the focus, then what is said: a screen reader that is moved stops what it is saying.) */
  const takeAway = (id: string) => {
    if (stopped || !now) return;
    asks.newest({ ...now, requests: now.requests.filter((r) => r.id !== id) });
    page.onLeft();
  };
  const send = async (r: JoinRequest, answer: Answer) => {
    answered.add(r.id);
    try {
      let said: string;
      if (answer === 'approve') {
        // (It can have got another name: two with the same one can't be told apart.)
        const { name } = await admin.approveComputer(r.id);
        said = tr('admin.workers.asks.approved', { name });
        page.onApproved();
      } else {
        await admin.declineComputer(r.id);
        said = tr('admin.workers.asks.declined', { name: r.name });
      }
      takeAway(r.id);
      page.say(said);
    } catch (e) {
      if (isOver(e)) takeAway(r.id);
      else {
        answered.delete(r.id);
        if (!stopped) asks.again();
      }
      page.fail(isGone(e) ? goneText(r) : (computerErrorText(e) ?? e));
    }
  };

  return {
    again: asks.again,
    newest: asks.newest,
    press: (id, answer) => {
      const r = now?.requests.find((x) => x.id === id);
      if (r && !moving && !stopped) void one({ id, answer }, () => send(r, answer));
    },
    stop: () => {
      stopped = true;
      clearTimeout(still);
      asks.stop();
    },
  };
}
