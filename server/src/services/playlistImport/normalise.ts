// Playlist transfer: comparing song titles and artist names the way a person would ("Hello (Remastered 2011)" is
// "Hello", "The Beatles" are "Beatles", "Café" is "Cafe"), while keeping what makes a different recording (live,
// remix, karaoke…) apart as version tags. Also turns YouTube video titles into artist + title.

export type VersionTag = 'live' | 'remix' | 'acoustic' | 'instrumental' | 'karaoke' | 'cover' | 'demo' | 'edit';

/** Lower case, accents off ("é" → "e"), letters kept whole otherwise (Japanese voicing marks, Hangul). */
function fold(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase();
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

const BRACKET_RE = /\s*[([{]([^)\]}]*)[)\]}]/g;
const DASH_RE = /\s+[-–—]\s+/;
const TRAILING_FEAT_RE = /\s+(?:feat\.?|ft\.|featuring)\s+.*$/i;

/** The title split into its name and its qualifier texts (bracketed or after " - " parts that qualify). */
function parts(title: string): { name: string; qualifiers: string[]; bare: string } {
  const qualifiers: string[] = [];
  let s = title.replace(BRACKET_RE, (m, inner: string) => {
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
  const bare = title.replace(BRACKET_RE, ' ').split(DASH_RE)[0].replace(TRAILING_FEAT_RE, '');
  return { name: s, qualifiers, bare };
}

const titleWords = (s: string) => words(fold(s.replace(/&/g, ' and ')));

/** Title for comparisons: no remaster / feat. / version / video qualifiers, accents or case. */
export function normTitle(s: string): string {
  return titleWords(parts(s).name) || titleWords(s);
}

/** The title with every bracketed and " - " part removed (a loose key: matches found through it need checking). */
export function bareTitle(s: string): string {
  return titleWords(parts(s).bare);
}

/** normTitle, bareTitle and versionTags of one title at once (the library index reads every track's title). */
export function analyseTitle(s: string): { norm: string; bare: string; tags: Set<VersionTag> } {
  const p = parts(s);
  return { norm: titleWords(p.name) || titleWords(s), bare: titleWords(p.bare), tags: tagsOf(p.qualifiers) };
}

/** Album name for comparisons ("Abbey Road (Remastered)" = "Abbey Road", "25 (Deluxe Edition)" = "25"). */
export const normAlbum = normTitle;

/** Artist name for comparisons: no leading "The", "&" / "+" = "and", accents and case off. */
export function normArtist(s: string): string {
  const f = fold(s).trim().replace(/,\s*the$/, '').replace(/[&+]/g, ' and ');
  return words(f).replace(/^the\s+(?=\S)/, '');
}

/** Version tags of a title, read from its qualifiers only ("Live and Let Die" is not live). */
export function versionTags(title: string): Set<VersionTag> {
  return tagsOf(parts(title).qualifiers);
}

function tagsOf(qualifiers: string[]): Set<VersionTag> {
  const out = new Set<VersionTag>();
  for (const q of qualifiers) for (const t of tagsIn(fold(q))) out.add(t);
  return out;
}

/** A stable key for a song (re-imports remember which songs were added): artist + title + version. */
export function normKey(artist: string, title: string): string {
  const tags = [...versionTags(title)].sort();
  return `${normArtist(artist)}|${normTitle(title)}${tags.length ? `|${tags.join(',')}` : ''}`;
}

const FEAT_RE = /\s*[([]\s*(?:feat\.?|ft\.|featuring)\s+([^)\]]+)[)\]]|\s+(?:feat\.?|ft\.|featuring)\s+/gi;
// " x " only in lower case ("Skrillex x Diplo"; "Malcolm X" stays).
const SPLIT_RE = /\u0000|\s*[,;]\s+|\s*&\s*|\s+(?:x|×|vs\.?|VS\.?|Vs\.?)\s+/;

/** "A & B", "A, B", "A feat. B", "A x B", "A vs. B" → the separate names. */
export function splitArtists(s: string): string[] {
  const marked = s.replace(FEAT_RE, (_m, inner: string | undefined) => `\u0000${inner ?? ''}`);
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
  let t = s.replace(BRACKET_RE, (m, inner: string) => (isNoise(inner) ? '' : m));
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

/**
 * A YouTube video title (and its channel) → artist + title: "Adele - Hello (Official Music Video)" by AdeleVEVO →
 * Adele / Hello; "Hello" by "Adele - Topic" → Adele / Hello; 'LiSA『紅蓮華』' → LiSA / 紅蓮華. Version qualifiers
 * ("(Live at …)") stay in the title. `artist` is null when neither the title nor the channel names one.
 */
export function cleanYouTubeTitle(title: string, channel: string | null): { artist: string | null; title: string } {
  const raw = title.replace(/\s+/g, ' ').trim();
  const jp = /^(.+?)\s*[『「](.+?)[』」]/.exec(raw);
  if (jp) return { artist: jp[1].trim(), title: stripNoise(jp[2]) || jp[2].trim() };
  const t = stripNoise(raw) || raw;
  // Auto-generated "Artist - Topic" channels title videos with the song title alone.
  if (!/\s*-\s*topic$/i.test(channel ?? '')) {
    const m = DASH_RE.exec(t);
    if (m) {
      const artist = t.slice(0, m.index).trim();
      const rest = t.slice(m.index + m[0].length).trim();
      // "Hello - Live" is a title with a qualifier, not "Hello" by "Live".
      if (artist && rest && !isQualifier(rest.replace(BRACKET_RE, ''))) return { artist, title: stripNoise(rest) || rest };
    }
  }
  return { artist: channelArtist(channel), title: t };
}
