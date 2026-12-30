/**
 * What sharing-evening.mjs goes by when it judges an evening: apart from the script, so that it can be asked about evenings that never were
 * (server/test/sharing-evening.test.ts).
 */
import os from 'node:os';
import { round, say, wait } from './programs.mjs';

/* ------------------------------ a quiet machine ------------------------------ */

/** Answers each time what part of the processor other programs have used since it was asked last, 0 to 1. */
export function watchOthers() {
  const now = () => {
    const { user, system } = process.cpuUsage();
    const busy = os.cpus().reduce((sum, { times }) => sum + times.user + times.nice + times.sys, 0);
    return { at: performance.now(), others: busy - (user + system) / 1000 };
  };
  let last = now();
  return () => {
    const before = last;
    last = now();
    return Math.min(1, Math.max(0, (last.others - before.others) / ((last.at - before.at) * os.cpus().length)));
  };
}

/**
 * Waits until other programs leave this machine alone, for each figure of an evening is about time: right after a build the first speed test can say too little
 * for a film to begin at all. They do when they use less than `quietBelow` of the processor for `inARow` looks. After `mostS` it goes on all the same, and the
 * answer says that it isn't `quiet`. `othersPercent`: the most that they used in one of the last looks. `others`: as watchOthers.
 */
export async function quietMachine({ quietBelow = 0.1, inARow = 5, lookS = 1, mostS = 120, others = watchOthers() } = {}) {
  const begun = performance.now();
  const used = [];
  let told = false;
  for (;;) {
    await wait(lookS);
    used.push(others());
    const last = used.slice(-inARow);
    const most = Math.max(...last);
    const waitedS = (performance.now() - begun) / 1000;
    const answer = { quiet: last.length === inARow && most < quietBelow, waitedS: Math.round(waitedS), othersPercent: Math.round(most * 100) };
    if (answer.quiet || waitedS >= mostS) return answer;
    if (!told && most >= quietBelow) say(`Waiting until this machine is quiet: other programs use ${answer.othersPercent} % of the processor`);
    told ||= most >= quietBelow;
  }
}

/* ----------------------------- who converts what ----------------------------- */

/** Which computer has each conversion, line by line from the server's log. */
export class Conversions {
  /**
   * Each time that a computer was chosen for one: { id, from, to, here, placeHere }. `from`: the one that had it until then (null: it is a new film's), `here`:
   * how many others the server was converting then, `placeHere`: it isn't refused though nobody has room, for its device has a place at the server.
   */
  choices = [];
  /** By a conversion's id: the computer that has it now, or had it last. */
  places = new Map();
  /** Those that take no place now, by the server's word: all of the film is made. With its next run one takes a place again. */
  made = new Set();
  /** Those that nobody watches any more. */
  over = new Set();

  /** `computerOf`: whose a device is, by its name in the log. `here`: the server's own name. `converters`: the commands of those that it has at work now. */
  constructor({ computerOf, here, converters }) {
    Object.assign(this, { computerOf, here, converters });
  }

  /** A line that the server has written. */
  note(line) {
    const [, id, what] = line.match(/Conversion (\S+): (.*)/) ?? [];
    if (!id) return;
    if (what.startsWith('no longer counts as at work')) this.made.add(id);
    else if (/^(goes to|run from part) /.test(what)) this.made.delete(id);
    if (!what.startsWith('goes to ')) return;
    const to = this.computerOf(what.slice('goes to '.length));
    this.choices.push({ id, from: this.places.get(id) ?? null, to, here: this.othersHere(id), placeHere: what.includes('it has a place here') });
    this.places.set(id, to);
  }

  /**
   * How many conversions besides this one the server has: those whose place is there, for the converter of one that has just come isn't there yet, and each
   * converter of which its log has said nothing.
   */
  othersHere(id) {
    const placed = [...this.places].filter(([it, computer]) => computer === this.here && it !== id && !this.made.has(it) && !this.over.has(it));
    const known = [id, ...this.places.keys()];
    return placed.length + this.converters().filter((command) => !known.some((it) => command.includes(`/${it}/`))).length;
  }

  /** Nobody watches these any more (without `ids`: all that there are). */
  end(...ids) {
    for (const id of ids.length ? ids : this.places.keys()) this.over.add(id);
  }
}

/**
 * Whether the server (`here`) has kept to its limit: so many conversions `atOnce`, and one more for each film that was playing and has come on top of that, or
 * whose device had a place there. `most`: so many it had at once, by the converters that were there. A new film without such a place has to have found it full,
 * else the evening has shown nothing of this.
 */
export function keptToLimit(choices, here, most, atOnce) {
  const full = choices.filter((c) => c.here >= atOnce);
  const above = full.filter((c) => c.to === here);
  const playingAbove = above.filter((c) => c.from && c.from !== here).length;
  const [placeHereAbove, newAbove] = [true, false].map((has) => above.filter((c) => !c.from && c.placeHere === has).length);
  const foundItFull = full.filter((c) => !c.from && !c.placeHere).length;
  return { ok: !newAbove && foundItFull > 0 && most <= atOnce + playingAbove + placeHereAbove, most, newAbove, placeHereAbove, playingAbove, foundItFull };
}

/* ----------------------------------- the line ----------------------------------- */

/** What the server has counted on for the line to this worker, in Mbit/s, one after the other, by its log. `byFilms`: films have shown it, and not the test. */
export const lineFigures = (log, name) => log.flatMap(({ text }) => {
  const [, said] = text.match(new RegExp(`The line to worker ${name}: ([\\d.]+ Mbit/s.*)`)) ?? [];
  return said ? [{ mbps: Math.min(...[...said.matchAll(/([\d.]+)(?: Mbit\/s| back)/g)].map((m) => Number(m[1]))), byFilms: said.endsWith('as its films show') }] : [];
});

/**
 * Whether the server has noticed that a line is slower: it counts on no more than this part of what films had shown `before`. Of that it is the lowest figure,
 * for they go up and down by themselves: 30.5, 21.8 and 20.2 Mbit/s within a quarter of a minute in one evening, over a line as fast as ever. Where films had
 * shown nothing the verdict says so. The line's test is no measure for this: it said 16 Mbit/s of the line of which films showed 18 to 30.
 */
export function noticedSlower(before, is, part) {
  const shown = before.filter(({ byFilms }) => byFilms).map(({ mbps }) => mbps);
  if (!shown.length) return { ok: false, beforeMbps: null, afterMbps: is, why: 'films had shown no figure of the line before it was slowed down' };
  const was = Math.min(...shown);
  return { ok: is <= part * was, beforeMbps: was, afterMbps: is };
}

/* ----------------------------------- the end ----------------------------------- */

/**
 * Whether the last films have shown what the figures say. Each was made by the computer that was `asked` for it (`device`: whose it was, by the log), and no more
 * than `within` off that one's figure (`times`), nor off what it had `toSpare`: the same number but at `slowLine`, which gets its films by what its line carries.
 */
export function figuresHold(films, within, slowLine) {
  const near = (times) => Math.abs(times - 1) <= within;
  return films.every(({ asked, device, toSpare, shown, times }) => device === asked && near(times) && (asked === slowLine || near(round(shown / toSpare, 2))));
}

/** Whether nothing of the films is left: no converter and no file at any computer, and one connection of each. */
export const nothingLeft = ({ converters, files, connections }) => (
  [converters, files].every((its) => Object.values(its).every((n) => !n)) && Object.values(connections).every((n) => n === 1)
);
