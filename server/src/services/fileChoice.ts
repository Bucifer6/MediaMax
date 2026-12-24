/**
 * Which file of a title to play when it has several: an equal copy that plays without converting its picture is better
 * than converting the main (widest) file. The wrong film must never slip in, so a copy counts only when its edition, the
 * marks in its name and its length say it is the same one, and only with the viewer's language and sound.
 * Pure: playback.ts reads the rows and works out what this device would get from each file.
 */
import type { AudioStream, SubtitleStream } from '@mediamax/shared';
import { parseMovieName } from './parser.js';
import { lang2 } from './playerPrefs.js';

/* ----------------------------- the same film? ----------------------------- */

/** The columns of a `media` row that say whether two files hold the same film. */
export interface CopyRow {
  id: string;
  path: string | null;
  remote_url: string | null;
  probed_at: string | null;
  duration_ms: number | null;
  width: number | null;
  height: number | null;
  bitrate: number | null;
  size: number | null;
  edition: string | null;
}

/** Why a copy was not used. */
export type NotUsed =
  | { why: 'unread' | 'remote' | 'missing' | 'edition' | 'marks' | 'no-length' | 'audio' | 'subtitle' | 'sound' | 'size' | 'converts' | 'space' }
  /** Negative: shorter than the main file. */
  | { why: 'length'; seconds: number };

/** Resume position, chapters, intro markers and watch parties use one position for every copy of a title. */
const MAX_LENGTH_GAP_MS = 2000;

const GAP = '[^\\p{L}\\p{N}]*';
/** `body` as whole words. `joined`: what may be written against it without a space, on either side. */
const words = (body: string, joined = '') =>
  new RegExp(`(?<=(?<![\\p{L}\\p{N}])(?:${joined})?)(?:${body})(?=(?:${joined})?(?![\\p{L}\\p{N}]))`, 'gu');

const THREE_D = '3[^\\p{L}\\p{N}]?d';
/** How a 3D picture is packed. "ou" (over-under) and "tab" (top and bottom) are also words: then every copy has them in its title, equally often. */
const PACKED = `(?:(?:h|half|f|full)${GAP})?(?:sbs|ou|tab|side${GAP}by${GAP}side|over${GAP}(?:and${GAP})?under|top${GAP}(?:and${GAP})?bottom)|mvc`;

/** What may follow "kor", "hard" and "hc". */
const SUBBED = 'sub(?:s|bed|title(?:s|d)?)?';

/**
 * Words in a file name that tell one version of a film from another (lower case, accents removed). A mark too many only
 * means that the main file is converted; one that is missing plays another version, as long as the film, without a word.
 * A dub has none: its sound track says which language it is in (matchAudio).
 */
const MARKS: [mark: string, re: RegExp][] = [
  ...['extended', 'unrated', 'uncut', 'theatrical', 'ultimate', 'remastered', 'imax', 'uncensored', 'censored']
    .map((w): [string, RegExp] => [w, words(`${w}(?:cut|edition)?`)]),
  ...['final cut', 'rough cut', 'special edition', 'open matte', 'fan edit'].map((w): [string, RegExp] => [w, words(w.replace(' ', GAP))]),
  ["director's cut", words(`director${GAP}s?${GAP}cut`)],
  ['assembly cut', words(`assembly${GAP}(?:cut|edition)`)],
  ['alternate version', words(`alternat(?:e|ive)${GAP}(?:cut|ending|version|edition)`)],
  ['workprint', words(`work${GAP}print`)],
  ['reconstructed', words('reconstruct(?:ed|ion)')],
  ['despecialized', words(`de${GAP}speciali[sz]ed`)],
  // The same film with another picture or other sound.
  ['black and white', words(`black${GAP}(?:(?:and|n)${GAP})?white|b${GAP}(?:(?:and|n)${GAP})?w|monochrome|gr[ae]y${GAP}scale`)],
  ['black and chrome', words(`black${GAP}(?:(?:and|n)${GAP})?chrome`)],
  ['noir', words('noir')],
  ['justice is gray', words(`justice${GAP}is${GAP}gr[ae]y`)],
  // Not "color" alone: titles and technical data have it.
  ['colorized', words(`colou?ri[sz]ed|in${GAP}colou?r|colou?r${GAP}version`)],
  // How two Godzilla films call their black-and-white versions.
  ['minus color', words(`minus${GAP}colou?r`)],
  ['orthochromatic', words('orthochromatic')],
  ['sing-along', words(`sing${GAP}a${GAP}long|karaoke`)],
  ['rifftrax', words(`riff${GAP}trax|riffed`)],
  // "Commentaire", "Kommentar", "Comentarios", "Commento", but not the French "comment".
  ['commentary', words('[ck]om+ent(?:a\\p{L}*|o)')],
  // Words in the picture that nobody can turn off, and a film recorded off a cinema's screen.
  ['burned-in subtitles', words(`kor${GAP}${SUBBED}|hard${GAP}(?:coded(?:${GAP}${SUBBED})?|${SUBBED})|hc(?:${GAP}${SUBBED})?`)],
  // Not "ts" or "tc" alone, nor "hd.ts": the extension is part of the name here, and ".ts" is an ordinary file.
  ['cinema recording', words(`(?:hd|hq)?${GAP}cam(?:${GAP}rip)?|tele${GAP}(?:sync|cine)|(?:hd[-_ ]?)?t[sc]${GAP}rip|hd[-_ ]?t[sc]`)],
  // "3DHSBS" counts as "3D HSBS" does.
  ['3d', words(THREE_D, `${PACKED}|bd|blu${GAP}ray`)],
  ['3d', words(PACKED, THREE_D)],
];

const ROMAN = 'i ii iii iv v vi vii viii ix x xi xii xiii xiv xv xvi xvii xviii xix xx'.split(' ');
const NUMBER_WORDS = ('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen ' +
  'nineteen twenty').split(' ');
/** "CD2", "Disc II", "Part Two", "CD1of2". At most two digits: a longer number is the year or the picture size. */
const NUMBERED = words(`(cd|disc|disk|dvd|part|pt)${GAP}(0*\\d{1,2}|${[...ROMAN, ...NUMBER_WORDS].join('|')})(?:of\\d+)?`);

function numberedMark(kind: string, n: string): string {
  const i = Math.max(ROMAN.indexOf(n), NUMBER_WORDS.indexOf(n));
  return `${kind === 'part' || kind === 'pt' ? 'part' : 'disc'} ${i < 0 ? Number(n) : i + 1}`;
}

const plain = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/** Each mark as often as it occurs. */
function marksIn(text: string): string[] {
  const s = plain(text);
  return [...MARKS.flatMap(([mark, re]) => [...s.matchAll(re)].map(() => mark)), ...[...s.matchAll(NUMBERED)].map((m) => numberedMark(m[1], m[2]))];
}

/**
 * The marks in a file's name (not its folder's) and its edition, sorted; '' = none. Repeats stay, because a title can hold
 * a mark word itself: "Saw 3D (2010)" is the flat film, "Saw 3D (2010) 3D HSBS" is not.
 */
export function nameMarks(file: string, edition: string | null): string {
  const name = file.split(/[\\/]/).pop() ?? '';
  const marks = marksIn(name);
  // The scanner reads the edition from the name: a mark in both is one mark.
  const more = marksIn(edition ?? '').filter((m) => !marks.includes(m));
  // A 3D copy is as long as the flat one, so its length never gives it away. "Step Up 3D (2010)" and "Step Up 3 (2010) 3D"
  // both say 3D once: where it stands tells them apart.
  const inTitle = marksIn(parseMovieName(name).title).filter((m) => m === '3d').map(() => '3d-title');
  return [...marks, ...more, ...inTitle].sort().join(' ');
}

/**
 * What an edition says beyond its marks: "Extended Edition" → '', "Criterion" → 'criterion'. The scanner fills the
 * column for some spellings of a name only, so the marks of name and column together tell "Extended" from the plain film.
 */
function editionRest(edition: string | null): string {
  const s = [...MARKS.map(([, re]) => re), NUMBERED].reduce((t, re) => t.replace(re, ' '), plain(edition ?? ''));
  return (s.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w !== 'edition' && w !== 'cut' && w !== 'version').join(' ');
}

/** Whether `other` can stand in for the main file; null = yes. */
export function interchangeable(main: CopyRow, other: CopyRow): NotUsed | null {
  if (other.remote_url) return { why: 'remote' };
  if (!other.path) return { why: 'missing' };
  if (!other.probed_at) return { why: 'unread' };
  if (editionRest(main.edition) !== editionRest(other.edition)) return { why: 'edition' };
  if (nameMarks(main.path ?? '', main.edition) !== nameMarks(other.path, other.edition)) {
    // The reason is the edition when that column shows the difference, else the name.
    return { why: nameMarks('', main.edition) !== nameMarks('', other.edition) ? 'edition' : 'marks' };
  }
  if (!main.duration_ms || !other.duration_ms) return { why: 'no-length' };
  const gap = other.duration_ms - main.duration_ms;
  // Rounded up: "2 s longer" would be allowed.
  if (Math.abs(gap) > MAX_LENGTH_GAP_MS) return { why: 'length', seconds: Math.sign(gap) * Math.ceil(Math.abs(gap) / 1000) };
  return null;
}

/** The size a picture counts as, by the thresholds of `resolutionLabel` (sessionDetails.ts); 0 = smaller or unknown. */
export function sizeClass(width: number | null, height: number | null): number {
  const w = width ?? 0;
  const h = height ?? 0;
  if (w >= 3200 || h >= 2000) return 2160;
  if (w >= 2200 || h >= 1300) return 1440;
  if (w >= 1700 || h >= 1000) return 1080;
  if (w >= 1100 || h >= 700) return 720;
  if (h >= 560) return 576;
  return h >= 470 ? 480 : 0;
}

/* --------------------------------- tracks --------------------------------- */

/** "Commentary", "Comentarios", "Comentariu", "Kommentar", "Commento": one pattern for most languages. */
const COMMENTARY = /[ck]om+ent/;
/** What a sound track is, from its title (lower case, accents removed); the first that fits. */
const SOUND_KINDS: [kind: string, re: RegExp][] = [
  ['description', /des[ck]ri|narr?a[tcz]|hoe?rfilm|\bad\b/],
  // Also by whom: director, diretor, réalisateur, regista, regizor, Regie.
  ['commentary', new RegExp(`${COMMENTARY.source}|direc?tor|realisat|regi[esz]`)],
  ['music', /karaoke|instrumental|isolat|mu[sz]i[ckq]|\bm\s*(?:[&+\/]|and)\s*e\b/],
];
const soundKind = (title: string | null) => SOUND_KINDS.find(([, re]) => re.test(plain(title ?? '')))?.[0] ?? 'normal';

type TrackFacts = Pick<AudioStream, 'language' | 'title'>;
const wording = (s: string | null) => (s ?? '').trim().toLowerCase();
const sameTitle = (a: TrackFacts, b: TrackFacts) => wording(a.title) === wording(b.title);

/**
 * How much a track of the right language and kind is the picked one. A file can hold two dubs ("VFF" and "VFQ", "es" and
 * "es-419"): the exact language and the title tell them apart, or the title alone where one file says "fre" and the other "fra".
 */
const likeness = (from: TrackFacts, t: TrackFacts) =>
  t === from ? 4 : (wording(t.language) === wording(from.language) ? 2 : 0) + (wording(from.title) && sameTitle(t, from) ? 1 : 0);

/**
 * The track of another file that sounds like `from`: same language ('' only matches '') and kind. Of several the most
 * alike, then the one with as many channels, then with the most. That neither has a title says little, so it comes last.
 */
export function matchAudio(from: AudioStream, to: AudioStream[]): AudioStream | null {
  const same = to.filter((t) => lang2(t.language) === lang2(from.language) && soundKind(t.title) === soundKind(from.title));
  return same.sort((a, b) => likeness(from, b) - likeness(from, a) || Number(b.channels === from.channels) - Number(a.channels === from.channels)
    || b.channels - a.channels || Number(sameTitle(b, from)) - Number(sameTitle(a, from)))[0] ?? null;
}

type SubtitleFacts = Pick<SubtitleStream, 'language' | 'title' | 'forced'>;
const subtitleKind = (s: SubtitleFacts) =>
  `${s.forced ? 'forced' : ''} ${COMMENTARY.test(plain(s.title ?? '')) ? 'commentary' : ''} ${/\b(sdh|hearing|cc)\b/i.test(s.title ?? '') ? 'hi' : ''}`;

/** The subtitle of another file in the same language and of the same kind (forced, commentary, hard of hearing): the most alike, else the first. */
export function matchSubtitle<T extends SubtitleFacts>(from: SubtitleFacts, to: T[]): T | null {
  const same = to.filter((t) => lang2(t.language) === lang2(from.language) && subtitleKind(t) === subtitleKind(from));
  return same.sort((a, b) => likeness(from, b) - likeness(from, a) || Number(sameTitle(b, from)) - Number(sameTitle(a, from)))[0] ?? null;
}

/* -------------------------------- the choice -------------------------------- */

/** One file, and what this device would get from it. */
export interface Assessed {
  id: string;
  /** Today's order (getItem), the main file first. */
  order: number;
  sizeClass: number;
  bitrate: number;
  method: 'direct' | 'remux' | 'transcode';
  /** 'refused': direct only because converting isn't permitted. */
  picture: 'kept' | 'converted' | 'refused';
  hdrShown: boolean;
  sourceHdr: boolean;
  /** The picture this device would get. */
  out: { sizeClass: number; hdr: boolean };
  /** The sound this device would get; `objects`: Atmos or DTS:X kept. */
  channels: number;
  objects: boolean;
  /** Set when the chosen sound track or subtitle has no match in this file. */
  tracks: NotUsed | null;
  /** Whether the segment folder has room for this file repackaged. */
  space: boolean;
}

export interface FileChoice {
  id: string;
  /** The rule that decided. 'tracks': the main file lacks the tracks of the copy that is playing. */
  rule: 1 | 3 | 5 | 6 | 'tracks';
  /** Rule 6 only: each copy with the first reason against it. */
  notUsed: { id: string; why: NotUsed }[];
}

/** More copies than this are not looked at. */
export const MAX_COPIES = 4;
/** A copy of this size is enough, unless the viewer picked a 4K quality by hand. */
const ENOUGH = 1080;

/** Rule 4: the best picture first. */
const bestFirst = (a: Assessed, b: Assessed) =>
  b.sizeClass - a.sizeClass || Number(b.hdrShown) - Number(a.hdrShown) || Number(b.method === 'direct') - Number(a.method === 'direct')
  || b.bitrate - a.bitrate || a.order - b.order;

/** Rule 5: the least converting first (tone mapping HDR costs most, then the size). */
const lightestFirst = (a: Assessed, b: Assessed) =>
  Number(a.sourceHdr) - Number(b.sourceHdr) || a.sizeClass - b.sizeClass || b.bitrate - a.bitrate || a.order - b.order;

/** Whether converting `copy` is less work than converting the main file. */
const lighter = (copy: Assessed, main: Assessed) =>
  copy.sourceHdr === main.sourceHdr ? copy.sizeClass < main.sizeClass : !copy.sourceHdr;

/**
 * The file to play. `others`: the copies that are interchangeable, first four count. `from`: the file the track numbers
 * came from; when the main file has no match for them (`main.tracks`), that copy stays ('tracks').
 */
export function chooseFile(main: Assessed, others: Assessed[], o: { byHand4k: boolean; from?: string | null }): FileChoice {
  const playing = main.tracks ? others.find((c) => c.id === o.from) : undefined;
  if (playing) return { id: playing.id, rule: 'tracks', notUsed: [] };
  if (main.picture === 'kept') return { id: main.id, rule: 1, notUsed: [] };

  const copies = others.slice(0, MAX_COPIES);
  const least = o.byHand4k ? main.out.sizeClass : Math.min(main.out.sizeClass, ENOUGH);
  /** What rules it out whether it is converted or not. */
  const worse = (c: Assessed): NotUsed | null => {
    if (c.tracks) return c.tracks;
    if (c.sizeClass < least) return { why: 'size' };
    if (c.channels < main.channels || (main.objects && !c.objects)) return { why: 'sound' };
    return null;
  };
  /** The first reason not to play it as it is. Repackaging writes the whole film to the segment folder. */
  const notReady = (c: Assessed): NotUsed | null =>
    worse(c) ?? (c.method === 'remux' && !c.space ? { why: 'space' } : c.picture === 'kept' ? null : { why: 'converts' });

  const ready = copies.filter((c) => !notReady(c)).sort(bestFirst)[0];
  if (ready) return { id: ready.id, rule: 3, notUsed: [] };

  if (main.picture === 'converted' && main.sizeClass > ENOUGH && main.out.sizeClass <= ENOUGH && !main.out.hdr) {
    const light = copies.filter((c) => c.picture === 'converted' && lighter(c, main) && !worse(c)).sort(lightestFirst)[0];
    if (light) return { id: light.id, rule: 5, notUsed: [] };
  }
  // None is ready, so each has its reason.
  return { id: main.id, rule: 6, notUsed: copies.map((c) => ({ id: c.id, why: notReady(c)! })) };
}
