// Playlist transfer: comparing song titles and artist names the way a person would ("Hello (Remastered 2011)" is
// "Hello", "The Beatles" are "Beatles", "Café" is "Cafe"), while keeping what makes a different recording (live,
// remix, karaoke…) apart as version tags. Also turns YouTube video titles into artist + title.
import type { SourceTrack } from '@mediamax/shared';

/** `other`: a qualifier that isn't known to keep the same recording ("Piano Version", "Taylor's Version", "BBC Session"). */
export type VersionTag = 'live' | 'remix' | 'acoustic' | 'instrumental' | 'karaoke' | 'cover' | 'demo' | 'edit' | 'other';

/** Longest title / artist / album text that is read (longer text is cut): no real name comes near it. */
export const MAX_NAME = 500;

/**
 * Every entry point first collapses whitespace runs to one space (one linear pass) and cuts the text to MAX_NAME, so
 * the regular expressions below only ever see short text without long blank runs: a hostile name can't make them
 * backtrack for long (each is at worst quadratic in a 500-character string, well under a millisecond).
 */
function prep(s: unknown): string {
  let t = typeof s === 'string' ? s : String(s ?? '');
  if (t.length > MAX_NAME * 4) t = t.slice(0, MAX_NAME * 4); // blank runs could make a longer text collapse below the cap
  t = t.replace(/\s+/g, ' ');
  if (t.length > MAX_NAME) {
    t = t.slice(0, MAX_NAME);
    // Don't leave half of a surrogate pair at the end.
    if (/[\uD800-\uDBFF]$/.test(t)) t = t.slice(0, -1);
  }
  return t;
}

const cut = (v: unknown, n: number): string => {
  const t = typeof v === 'string' ? v : String(v ?? '');
  return t.length > n ? t.slice(0, n) : t;
};

/**
 * A source song with every text cut to a sane length (title, artists, album: MAX_NAME; key and file path: 2,000; at
 * most 50 artists). Every reader passes its songs through this, so nothing a service or file sends can be huge.
 */
export function clipTrack(t: SourceTrack): SourceTrack {
  const out: SourceTrack = { ...t, key: cut(t.key, 2000), title: cut(t.title, MAX_NAME), artists: (Array.isArray(t.artists) ? t.artists : []).slice(0, 50).map((a) => cut(a, MAX_NAME)) };
  if (typeof t.album === 'string') out.album = cut(t.album, MAX_NAME);
  if (typeof t.filePath === 'string') out.filePath = cut(t.filePath, 2000);
  if (typeof t.isrc === 'string') out.isrc = cut(t.isrc, 64);
  if (typeof t.mbid === 'string') out.mbid = cut(t.mbid, 64);
  return out;
}

/** Lower case, accents off ("é" → "e"), letters kept whole otherwise (Japanese voicing marks, Hangul). */
function fold(s: string): string {
  // Cut again after NFKD: one character can expand to many ("ﷺ" is 18), and every regex after this reads the result.
  let t = s.normalize('NFKD');
  if (t.length > MAX_NAME) t = t.slice(0, MAX_NAME);
  return t.replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase();
}

/** Words only: punctuation and spacing collapse to single spaces; apostrophes vanish ("Don't" = "Dont"). */
function words(s: string): string {
  return s.replace(/['’‘`´]/g, '').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
}

const TAG_RES: [VersionTag, RegExp][] = [
  ['live', /\b(live|unplugged|in concert)\b/],
  ['acoustic', /\b(acoustic|unplugged)\b/],
  ['instrumental', /\b(instrumental|inst)\b/],
  ['karaoke', /\b(karaoke|backing track|in the style of|originally performed)\b/],
  ['cover', /\b(cover|tribute)\b/],
  ['demo', /\bdemo\b/],
];
const REMIX_RE = /\b(re-?mix(ed)?|rmx|bootleg|mash-?up)\b/;
// "Club Mix" / "Extended Mix" are remixes; "Original Mix", "Stereo Mix", "2009 Mix" are the song itself.
const MIX_RE = /\bmix\b/;
const PLAIN_MIX_RE = /\b(original|stereo|mono|album|single|radio|\d{4})\s+mix\b/;

/** Version tags in one qualifier text (folded). */
function tagsIn(q: string): Set<VersionTag> {
  const out = new Set<VersionTag>();
  for (const [tag, re] of TAG_RES) if (re.test(q)) out.add(tag);
  if (REMIX_RE.test(q) || (MIX_RE.test(q) && !PLAIN_MIX_RE.test(q))) out.add('remix');
  // A radio edit is the song as it is played everywhere, not another version.
  if (/\bedit\b/.test(q) && !/\bradio edit\b/.test(q)) out.add('edit');
  return out;
}

/**
 * Words that make a bracketed or " - " part of a title a qualifier rather than part of the name: versions, remasters,
 * featured artists, release and video noise. "(Don't Fear) The Reaper" keeps its brackets.
 */
const QUALIFIER_RE = new RegExp([
  'remaster\\w*', 'mono', 'stereo', 'version', 'edit', 'live', 're-?mix(ed|es)?', 'mix(ed)?', 'rmx', 'bootleg', 'mash-?up', 'acoustic',
  'unplugged', 'instrumental', 'inst', 'karaoke', 'backing track', 'in the style of', 'originally performed', 'cover',
  'tribute', 'demo', 'in concert', 'feat', 'ft', 'featuring', 'official', 'video', 'audio', 'lyrics?', 'visuali[sz]er',
  'hd', 'hq', '4k', 'explicit', 'clean', 'deluxe', 'bonus', 'single', 'soundtrack', 'ost', 'prod', 'anniversary',
  'edition', 'expanded', 'session', 'recorded', 'original',
].map((w) => `\\b${w}\\b`).join('|') + '|^(from|with)\\b|\\b(19|20)\\d\\d\\b');

const isQualifier = (q: string) => QUALIFIER_RE.test(fold(q).trim());

// The inside excludes opening brackets too, so a failed match never rescans the rest of the title ("((((…" is linear);
// nested brackets are handled innermost first, a round at a time (replaceBrackets).
const BRACKET_RE = /\s*[([{]([^()[\]{}]*)[)\]}]/g;
const HIDDEN_RE = /\uE000(\d+)\uE001/g;

/**
 * `s` with each bracketed part replaced by `fn(whole, inside)`, innermost first, for up to 8 levels of nesting. A part
 * `fn` keeps is hidden behind a marker for the next round, so the group around it is seen whole: "Song (Live at
 * (Wembley))" gives `fn` "(Live at (Wembley))" with "Live at (Wembley)" inside. Each round is one linear pass.
 */
function replaceBrackets(s: string, fn: (whole: string, inside: string) => string): string {
  s = s.replace(/[\uE000\uE001]/g, '');
  const kept: string[] = [];
  const show = (t: string) => (t.includes('\uE000') ? t.replace(HIDDEN_RE, (_m, k: string) => kept[Number(k)]) : t);
  for (let round = 0; round < 8; round++) {
    let found = false;
    s = s.replace(BRACKET_RE, (m: string, inner: string) => {
      found = true;
      const whole = show(m);
      const r = fn(whole, show(inner));
      if (r !== whole) return r;
      kept.push(whole);
      return `\uE000${kept.length - 1}\uE001`;
    });
    if (!found) break;
  }
  return show(s);
}
const DASH_RE = /\s+[-–—]\s+/;
const TRAILING_FEAT_RE = /\s+(?:feat\.?|ft\.|featuring)\s+.*$/i;

/** The title split into its name and its qualifier texts (bracketed or after " - " parts that qualify). */
function parts(title: string): { name: string; qualifiers: string[]; bare: string } {
  const qualifiers: string[] = [];
  let s = replaceBrackets(title, (m, inner) => {
    if (isQualifier(inner)) {
      qualifiers.push(inner);
      return '';
    }
    return m;
  });
  const [head, ...rest] = s.split(DASH_RE);
  s = head;
  for (const p of rest) {
    if (isQualifier(p)) qualifiers.push(p);
    else s += ` - ${p}`;
  }
  const feat = TRAILING_FEAT_RE.exec(s);
  if (feat) {
    qualifiers.push(feat[0]);
    s = s.slice(0, feat.index);
  }
  // Without any bracket or " - " part at all, for a last, loose lookup ("Satisfaction" ~ "(I Can't Get No) Satisfaction").
  const bare = replaceBrackets(title, () => ' ').split(DASH_RE)[0].replace(TRAILING_FEAT_RE, '');
  return { name: s, qualifiers, bare };
}

const titleWords = (s: string) => words(fold(s.replace(/&/g, ' and ')));

/** Qualifiers about the release or the video, not the recording: "feat. X", "with X", "From 'Film'", "prod. X". */
const CREDIT_QUALIFIER_RE = /^\s*[-–—]?\s*(feat\.?|ft\.|featuring|with|from|prod\.?|produced by)\s/;
/**
 * Words of a qualifier that keep the same recording (remaster, year, mono/stereo, radio edit, album/single/original
 * version, explicit/clean, edition and video noise). A qualifier with any other word left is another recording.
 */
const SAME_RECORDING_RE = new RegExp(`\\b(${[
  're-?master\\w*', 'digital(ly)?', '\\d+(st|nd|rd|th)?', 'mono', 'stereo', 'mix', 'radio', 'edit', 'album', 'single', 'original', 'lp', 'ep',
  'version', 'edition', 'deluxe', 'expanded', 'special', 'anniversary', 'bonus', 'track', 'explicit', 'clean', 'official', 'music',
  'video', 'audio', 'lyrics?', 'visuali[sz]er', 'hd', 'hq', '4k', 'soundtrack', 'ost', 'the', 'a', 'of', 'and',
].join('|')})\\b`, 'g');

interface QualifierInfo {
  tags: Set<VersionTag>;
  /** What's left of the qualifiers that aren't known to keep the same recording, sorted ("" when none). */
  other: string;
}

function qualifierInfo(qualifiers: string[]): QualifierInfo {
  const tags = new Set<VersionTag>();
  const other: string[] = [];
  for (const q of qualifiers) {
    const f = fold(q);
    const known = tagsIn(f);
    for (const t of known) tags.add(t);
    if (known.size || CREDIT_QUALIFIER_RE.test(`${f.trim()} `)) continue;
    const rest = words(f).replace(SAME_RECORDING_RE, ' ').replace(/\s+/g, ' ').trim();
    if (rest) other.push(rest);
  }
  if (other.length) tags.add('other');
  return { tags, other: [...new Set(other)].sort().join(' / ') };
}

/** Title for comparisons: no remaster / feat. / version / video qualifiers, accents or case. */
export function normTitle(raw: string): string {
  const s = prep(raw);
  return titleWords(parts(s).name) || titleWords(s);
}

/** The title with every bracketed and " - " part removed (a loose key: matches found through it need checking). */
export function bareTitle(s: string): string {
  return titleWords(parts(prep(s)).bare);
}

/** normTitle, bareTitle and the version (tags + other qualifiers) of one title at once (the index reads every title). */
export function analyseTitle(raw: string): { norm: string; bare: string } & QualifierInfo {
  const s = prep(raw);
  const p = parts(s);
  return { norm: titleWords(p.name) || titleWords(s), bare: titleWords(p.bare), ...qualifierInfo(p.qualifiers) };
}

/**
 * Album name for comparisons: "Abbey Road (Remastered)" = "Abbey Road", "25 (Deluxe Edition)" = "25", but
 * "Fearless (Taylor's Version)" and "25 (Live)" stay apart from "Fearless" and "25".
 */
export function normAlbum(s: string): string {
  const a = analyseTitle(s);
  const tags = [...a.tags].filter((t) => t !== 'other').sort();
  return [a.norm, ...tags, a.other].filter(Boolean).join(' ');
}

const ALBUM_TAG_RES: [VersionTag, RegExp][] = [
  ['live', /\blive (at|in|from|on|aus|au|a|en|bei|im|recordings?|sessions?|album)\b|^live$|\blive$|^live \d|\blive (19|20)\d\d\b|\b(unplugged|in concert)\b/],
  ['acoustic', /\b(acoustic|unplugged)\b/],
  ['karaoke', /\b(karaoke|in the style of)\b/],
  ['instrumental', /\binstrumentals?\b/],
  ['cover', /\b(covers|tribute to|a tribute)\b/],
  ['remix', /\b(remix(es|ed)?|the remixes)\b/],
  ['demo', /\bdemos\b/],
];

/**
 * Version tags an album gives its tracks: from its qualifiers ("25 (Live)") and its whole name ("Live at the Royal
 * Albert Hall", "Karaoke Hits Vol 3", "MTV Unplugged"), so a plain "Hello" there isn't taken for the studio take.
 * Never `other`: "Fearless (Platinum Edition)" doesn't make its songs other recordings.
 */
export function albumTags(raw: string): Set<VersionTag> {
  const album = prep(raw);
  const out = new Set<VersionTag>([...versionTags(album)].filter((t) => t !== 'other'));
  const f = words(fold(album));
  for (const [tag, re] of ALBUM_TAG_RES) if (re.test(f)) out.add(tag);
  return out;
}

/** Artist name for comparisons: no leading "The", "&" / "+" = "and", accents and case off. */
export function normArtist(s: string): string {
  const f = fold(prep(s)).trim().replace(/,\s*the$/, '').replace(/[&+]/g, ' and ');
  return words(f).replace(/^the\s+(?=\S)/, '');
}

/**
 * Version tags of a title, read from its qualifiers only ("Live and Let Die" is not live); `other` for a qualifier
 * not known to keep the same recording.
 */
export function versionTags(title: string): Set<VersionTag> {
  return qualifierInfo(parts(prep(title)).qualifiers).tags;
}

/** A stable key for a song (re-imports remember which songs were added): artist + title + version. */
export function normKey(artist: string, title: string): string {
  const a = analyseTitle(title);
  const tags = [...a.tags].filter((t) => t !== 'other').sort();
  const version = [...tags, a.other].filter(Boolean).join(',');
  return `${normArtist(artist)}|${a.norm}${version ? `|${version}` : ''}`;
}

const FEAT_RE = /\s*[([]\s*(?:feat\.?|ft\.|featuring)\s+([^)\]]+)[)\]]|\s+(?:feat\.?|ft\.|featuring)\s+/gi;
// " x " only in lower case ("Skrillex x Diplo"; "Malcolm X" stays).
const SPLIT_RE = /\u0000|\s*[,;]\s+|\s*&\s*|\s+(?:x|×|vs\.?|VS\.?|Vs\.?)\s+/;

/** "A & B", "A, B", "A feat. B", "A x B", "A vs. B" → the separate names. */
export function splitArtists(s: string): string[] {
  const marked = prep(s).replace(FEAT_RE, (_m, inner: string | undefined) => `\u0000${inner ?? ''}`);
  const out: string[] = [];
  for (const p of marked.split(SPLIT_RE)) {
    const name = p.trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/* ------------------------------- YouTube ------------------------------- */

const YT_NOISE_RE = /\b(official|video|audio|lyrics?|visuali[sz]er|hd|hq|4k|mv|m\/v|clip|explicit|oficial|officiel|full song|color coded|with lyrics)\b/;

/** True for a bracketed or trailing part that's only video noise (a version qualifier like "Live" is kept). */
const isNoise = (q: string) => {
  const f = fold(q);
  return YT_NOISE_RE.test(f) && !tagsIn(f).size;
};

function stripNoise(s: string): string {
  let t = replaceBrackets(s, (m, inner) => (isNoise(inner) ? '' : m));
  t = t.split(/\s+\|\s+/).filter((p, i) => i === 0 || !isNoise(p)).join(' | ');
  t = t.replace(/\s*-[^-]*-\s*$/, (m) => (isNoise(m) ? '' : m)); // "-MUSiC CLiP-"
  t = t.replace(/\s+(?:hd|hq|4k|lyrics?|official (?:music )?video)\s*$/i, '');
  return t.replace(/^["“'«]+|["”'»]+$/g, '').replace(/\s+/g, ' ').trim();
}

function channelArtist(channel: string | null): string | null {
  if (!channel) return null;
  const a = channel
    .replace(/\s*-\s*topic$/i, '')
    .replace(/vevo$/i, '')
    .replace(/\s*(?:official)?\s*(?:youtube)?\s*(?:channel)?\s*$/i, '')
    .trim();
  return a || null;
}

/** 'LiSA『紅蓮華』…' → artist 'LiSA', title '紅蓮華' (found with indexOf: an unclosed 『 can't make it rescan). */
function japaneseQuoted(raw: string): { artist: string; title: string } | null {
  const open = raw.slice(1).search(/[『「]/);
  if (open < 0) return null;
  const o = open + 1;
  const close = raw.slice(o + 2).search(/[』」]/);
  if (close < 0) return null;
  const artist = raw.slice(0, o).trim();
  return artist ? { artist, title: raw.slice(o + 1, o + 2 + close) } : null;
}

/**
 * A YouTube video title (and its channel) → artist + title: "Adele - Hello (Official Music Video)" by AdeleVEVO →
 * Adele / Hello; "Hello" by "Adele - Topic" → Adele / Hello; 'LiSA『紅蓮華』' → LiSA / 紅蓮華. Version qualifiers
 * ("(Live at …)") stay in the title. `artist` is null when neither the title nor the channel names one.
 */
export function cleanYouTubeTitle(title: string, channel: string | null): { artist: string | null; title: string } {
  const raw = prep(title).trim();
  channel = channel === null || channel === undefined ? null : prep(channel);
  const jp = japaneseQuoted(raw);
  if (jp) return { artist: jp.artist, title: stripNoise(jp.title) || jp.title.trim() };
  const t = stripNoise(raw) || raw;
  // Auto-generated "Artist - Topic" channels title videos with the song title alone.
  if (!/\s*-\s*topic$/i.test(channel ?? '')) {
    const m = DASH_RE.exec(t);
    if (m) {
      const artist = t.slice(0, m.index).trim();
      const rest = t.slice(m.index + m[0].length).trim();
      // "Hello - Live" is a title with a qualifier, not "Hello" by "Live".
      if (artist && rest && !isQualifier(replaceBrackets(rest, () => ''))) return { artist, title: stripNoise(rest) || rest };
    }
  }
  return { artist: channelArtist(channel), title: t };
}
