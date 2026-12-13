/**
 * Paging through the Movie Match deck on the swipe page (pages/Match.tsx): where the next page starts, what to load
 * next, and when there is nothing left to swipe. Deck positions never move during a session (a card taken out keeps
 * its place and is no longer sent), so the page reads the deck by position.
 */
import type { MatchDeckResponse, MatchSessionState } from '@mediamax/shared';

type Spot = Pick<MatchSessionState, 'myCursor' | 'deckSize'>;

/** Cards asked for at a time. */
export const DECK_PAGE = 20;

/**
 * Where the next page starts: the end of the slice the server read (`next`). Without it (older servers), after the
 * cards sent: that can only start the next page early (a card left out of the page), never skip a card.
 */
export const nextDeckOffset = (d: Pick<MatchDeckResponse, 'offset' | 'cards' | 'next'>) => d.next ?? d.offset + d.cards.length;

/** A member's place in the deck: a reload from their cursor that found nothing to swipe is not repeated from it. */
export const deckSpot = (s: Spot) => `${s.myCursor}/${s.deckSize}`;

/**
 * The page to load next, if any. With 4 cards or fewer in hand: the next page while the deck has more; else, out of
 * cards while the server still waits for a vote from this member (a vote that failed), one reload from their cursor,
 * unless one already came back empty from this place (`spent`) or a vote is still on its way.
 */
export function deckLoad(s: Spot, cards: number, offset: number, voting: boolean, spent: string | null): { from: number; replace: boolean } | null {
  if (cards > 4) return null;
  if (offset < s.deckSize) return { from: Math.max(offset, s.myCursor), replace: false };
  if (!cards && !voting && s.myCursor < s.deckSize && spent !== deckSpot(s)) return { from: s.myCursor, replace: true };
  return null;
}

/** Nothing left to swipe ("More cards"): through the deck, or a reload from the cursor came back empty. */
export const deckThrough = (s: Spot, cards: number, offset: number, spent: string | null) =>
  !cards && (s.myCursor >= s.deckSize || (offset >= s.deckSize && spent === deckSpot(s)));

/** The cards of a page this member has not voted on yet. */
export const freshCards = <T extends { id: string }>(d: { cards: T[]; myVotes: Record<string, unknown> }) => d.cards.filter((c) => !d.myVotes[c.id]);

/** The hand after a page: its fresh cards after the ones in hand, each card once (or instead of them, `replace`). */
export function mergeDeck<T extends { id: string }>(hand: T[], d: { cards: T[]; myVotes: Record<string, unknown> }, replace: boolean): T[] {
  const fresh = freshCards(d);
  if (replace) return fresh;
  const have = new Set(hand.map((c) => c.id));
  return [...hand, ...fresh.filter((c) => !have.has(c.id))];
}
