/**
 * Paging through the Movie Match deck on the swipe screen (app/match/[id].tsx): where the next page starts, when to
 * load one, and when there is nothing left to swipe.
 */
import type { MatchDeckResponse, MatchSessionState } from '@/api/types';

type Spot = Pick<MatchSessionState, 'myCursor' | 'deckSize'>;

/** Cards asked for at a time. */
export const DECK_PAGE = 20;

/**
 * Where the next page starts: the end of the slice the server read (`next`; deck positions never move during a
 * session, and a card taken out keeps its place without being sent). Older servers leave `next` out: then the end of
 * the slice asked for, not offset + cards sent, since they too leave out a card this member can no longer open and
 * counting only the cards sent pulled the offset back into the slice just loaded.
 */
export const nextDeckOffset = (r: Pick<MatchDeckResponse, 'offset' | 'total' | 'next'>) => r.next ?? Math.min(r.offset + DECK_PAGE, r.total);

/** A member's place in the deck: a reload from their cursor that found nothing to vote on is not repeated for it. */
export const deckSpot = (cursor: number, deckSize: number) => `${cursor}/${deckSize}`;

/**
 * The page to load next, if any: the next one while the deck has more, else (out of cards while the server still waits
 * for a vote) one reload from the member's cursor, unless one already came back empty from this spot (`spent`).
 */
export function deckLoad(s: Spot, cards: number, offset: number, voting: boolean, spent: string | null): { from: number; replace: boolean } | null {
  if (cards >= 4) return null;
  if (offset < s.deckSize) return { from: Math.max(offset, s.myCursor), replace: false };
  if (!cards && !voting && s.myCursor < s.deckSize && spent !== deckSpot(s.myCursor, s.deckSize)) return { from: s.myCursor, replace: true };
  return null;
}

/** Nothing left to swipe: through the deck, or every card this member can be sent has their vote ("More cards" then). */
export const deckThrough = (s: Spot, offset: number, spent: string | null) => s.myCursor >= s.deckSize || (offset >= s.deckSize && spent === deckSpot(s.myCursor, s.deckSize));
