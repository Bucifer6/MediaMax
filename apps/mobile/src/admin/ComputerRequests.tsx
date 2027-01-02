import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { View, type HostInstance } from 'react-native';
import { useAdminApi } from '@/api/admin';
import type { ComputersAsking, JoinRequest } from '@/api/types';
import { Button } from '@/components/Button';
import { T } from '@/components/Text';
import { t as tr } from '@/i18n';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { answerRequests, type Answer, type AnswerRequests, type RequestCards } from './answerRequests';
import { aboutRequest } from './playback';
import { Actions, Card, notify, readFrom, showError } from './ui';

/** What a page can do with the questions that are asked here: see `asks` below. */
export type AsksForNew = Pick<AnswerRequests, 'again' | 'newest'>;

const NONE: RequestCards = { requests: [], asked: null, locked: false };

/** One computer that asks. `asked`: its answer that is on its way. `locked`: nothing can be pressed here just now. */
function Request({ r, asked, locked, onPress }: { r: JoinRequest; asked: Answer | null; locked: boolean; onPress: (answer: Answer) => void }) {
  const t = useTheme();
  const { title, from, lines, code } = aboutRequest(r);
  /** (A screen reader says whose it is, and the code to compare: these buttons are the same on every card.) */
  const button = (answer: Answer) => ({ accessibilityHint: `${r.name}. ${tr('admin.workers.asks.code')} ${code}`, loading: asked === answer, disabled: locked && asked !== answer, onPress: () => onPress(answer) });
  return (
    <Card style={{ borderWidth: 1, borderColor: t.colors.primary }}>
      <T weight="700">{title}</T>
      <T variant="small" tone="muted">
        {from}
      </T>
      {lines.map((line) => (
        <T key={line} variant="small">
          {line}
        </T>
      ))}
      <View accessible accessibilityLabel={`${tr('admin.workers.asks.code')} ${code}`} style={{ flexDirection: 'row', alignItems: 'baseline', gap: t.space.sm }}>
        <T variant="small" tone="muted">
          {tr('admin.workers.asks.code')}
        </T>
        <T variant="title" style={{ fontVariant: ['tabular-nums'], letterSpacing: 1 }}>
          {code}
        </T>
      </View>
      <Actions>
        <Button icon="close" label={tr('web.requests.decline')} variant="secondary" {...button('decline')} />
        <Button icon="checkmark" label={tr('web.requests.approve')} {...button('approve')} />
      </Actions>
    </Card>
  );
}

/**
 * The computers that ask whether they may help convert films, the oldest first, each with the code that it shows as well. On Overview, and on top of
 * Other computers. Nothing is there while none asks.
 *
 * `everyMs`: how often the server is asked for them, and at once when a line about one comes into the bell. `heading`: of the page or the section, on which a
 * screen reader goes on when a card goes that was answered here. `onApproved`: there is one computer more. `onAnswer`: gets all that the server says of new
 * computers, each time, and `asks` is for a page that hears more of that in another way, or asks at once. `onNoAnswer`: a question has failed.
 */
export function ComputerRequests({ everyMs, heading, onApproved, onAnswer, onNoAnswer, asks }: {
  everyMs: number;
  heading: RefObject<HostInstance | null>;
  onApproved?: () => void;
  onAnswer?: (now: ComputersAsking) => void;
  onNoAnswer?: () => void;
  asks?: RefObject<AsksForNew | null>;
}) {
  const admin = useAdminApi();
  const t = useTheme();
  const { socket } = useSession();
  const [cards, setCards] = useState(NONE);
  const own = useRef<AnswerRequests | null>(null);
  const page = useRef({ onApproved, onAnswer, onNoAnswer });
  page.current = { onApproved, onAnswer, onNoAnswer };

  // Only while this page is in front: another one of Admin can lie on it, where the same computers are answered, and what goes there is no news here.
  useFocusEffect(
    useCallback(() => {
      const now = answerRequests(admin, everyMs, {
        show: setCards,
        onAnswer: (answer) => page.current.onAnswer?.(answer),
        onNoAnswer: () => page.current.onNoAnswer?.(),
        onApproved: () => page.current.onApproved?.(),
        onLeft: () => readFrom(heading),
        say: notify,
        fail: (why) => showError(why),
      });
      own.current = now;
      if (asks) asks.current = now;
      return () => {
        now.stop();
        own.current = null;
        if (asks) asks.current = null;
        setCards(NONE);
      };
    }, [admin, everyMs, heading, asks]),
  );
  useEffect(
    () =>
      socket?.subscribe((ev) => {
        if (ev.type === 'notification' && ev.notification.kind === 'computer') own.current?.again();
      }),
    [socket],
  );

  if (!cards.requests.length) return null;
  return (
    <View style={{ gap: t.space.sm }}>
      {cards.requests.map((r) => (
        <Request key={r.id} r={r} asked={cards.asked?.id === r.id ? cards.asked.answer : null} locked={cards.locked} onPress={(answer) => own.current?.press(r.id, answer)} />
      ))}
    </View>
  );
}
