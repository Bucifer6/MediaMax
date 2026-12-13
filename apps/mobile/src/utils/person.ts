/** Pure helpers for the Discover person page (app/person/[id].tsx). */
import type { DiscoverPerson } from '@/api/types';
import { getLocale, t as tr } from '@/i18n';

/** One row of the filmography list: a section heading, or up to `cols` credits side by side. */
export type CreditRow<C> = { kind: 'heading'; key: string; title: string } | { kind: 'cards'; key: string; cards: C[] };

/**
 * The filmography as list rows (a heading per section, then its credits `cols` to a row), so a FlatList mounts only
 * the rows on screen instead of every card (up to 80 cast and 60 crew credits) at once. Empty sections are left out.
 */
export function creditRows<C>(sections: readonly { key: string; title: string; credits: readonly C[] }[], cols: number): CreditRow<C>[] {
  const n = Math.max(1, Math.floor(cols));
  const rows: CreditRow<C>[] = [];
  for (const s of sections) {
    if (!s.credits.length) continue;
    rows.push({ kind: 'heading', key: `${s.key}:title`, title: s.title });
    for (let i = 0; i < s.credits.length; i += n) rows.push({ kind: 'cards', key: `${s.key}:${i}`, cards: s.credits.slice(i, i + n) });
  }
  return rows;
}

/**
 * A TMDB date ("1948-12-21") written out in the interface language ("December 21, 1948", "21 decembrie 1948"). Read
 * in UTC: the date has no time, and local midnight west of Greenwich would be the day before. As given if unreadable.
 */
export function longDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d);
  } catch {
    return iso;
  }
}

/** The lines under a person's name: what they are known for, when (and where) they were born, when they died. */
export function personFacts(p: Pick<DiscoverPerson, 'knownFor' | 'birthday' | 'placeOfBirth' | 'deathday'>): string[] {
  const born = p.birthday
    ? p.placeOfBirth
      ? tr('app.person.bornIn', { date: longDate(p.birthday), place: p.placeOfBirth })
      : tr('app.person.born', { date: longDate(p.birthday) })
    : null;
  const died = p.deathday ? tr('app.person.died', { date: longDate(p.deathday) }) : null;
  return [p.knownFor, born, died].filter((line): line is string => !!line);
}
