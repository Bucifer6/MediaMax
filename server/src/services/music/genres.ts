// Canonical genre vocabulary: raw tag text -> one canonical style and a broad family, plus which families are
// close neighbours. Pure and offline; matching is on a normalised key so spelling variants collapse.

export type Family = 'Rock' | 'Metal' | 'Punk' | 'Pop' | 'Electronic' | 'Hip Hop' | 'R&B & Soul' | 'Funk & Disco' | 'Jazz'
  | 'Blues' | 'Classical' | 'Country' | 'Folk' | 'Reggae' | 'Latin' | 'World' | 'Soundtrack' | 'Easy Listening'
  | 'Children' | 'Religious' | 'Spoken Word';

export interface StyleInfo { style: string; family: Family | null } // style is the canonical display name

/** Lower-case, strip diacritics, fold `&` / `'n'` / ` n ` to "and" and `-` / `_` to a space, collapse whitespace. */
export function norm(raw: string): string {
  return raw.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]n['’`]/g, ' and ')
    .replace(/[-_]/g, ' ')
    .replace(/\sn\s/g, ' and ')
    .replace(/['’‘`]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

const STYLES: Record<Family, string[]> = {
  Rock: ['Rock', 'Hard Rock', 'Classic Rock', 'Alternative Rock', 'Indie Rock', 'Alternative', 'Indie', 'Progressive Rock', 'Psychedelic Rock',
    'Soft Rock', 'Folk Rock', 'Garage Rock', 'Grunge', 'Glam Rock', 'Southern Rock', 'Art Rock', 'Post Rock', 'Rock and Roll', 'Rockabilly',
    'Surf Rock', 'Britpop', 'Shoegaze', 'Blues Rock', 'Stoner Rock'],
  Metal: ['Metal', 'Heavy Metal', 'Thrash Metal', 'Death Metal', 'Black Metal', 'Doom Metal', 'Power Metal', 'Progressive Metal',
    'Symphonic Metal', 'Metalcore', 'Nu Metal', 'Industrial Metal', 'Speed Metal', 'Folk Metal', 'Gothic Metal'],
  Punk: ['Punk', 'Punk Rock', 'Hardcore', 'Hardcore Punk', 'Post Punk', 'Pop Punk', 'Emo', 'Ska Punk', 'Oi', 'New Wave'],
  Pop: ['Pop', 'Synthpop', 'Electropop', 'Dance Pop', 'Indie Pop', 'Teen Pop', 'K Pop', 'J Pop', 'Europop', 'Art Pop', 'Dream Pop',
    'Power Pop', 'Pop Rock', 'Adult Contemporary', 'Singer Songwriter', 'Eurodance', 'Schlager', 'Chanson'],
  Electronic: ['Electronic', 'House', 'Deep House', 'Progressive House', 'Tech House', 'Techno', 'Trance', 'Drum and Bass', 'Dubstep',
    'Electro', 'EDM', 'Dance', 'Ambient', 'Downtempo', 'Trip Hop', 'IDM', 'Breakbeat', 'Jungle', 'Synthwave', 'Industrial', 'Hardstyle',
    'Chillout', 'Lounge', 'Garage', 'UK Garage', 'Minimal', 'Psytrance', 'Future Bass', 'Electronica'],
  'Hip Hop': ['Hip Hop', 'Rap', 'Trap', 'Gangsta Rap', 'Boom Bap', 'Conscious Hip Hop', 'Underground Hip Hop', 'Hip Hop Rap', 'Drill', 'Grime'],
  'R&B & Soul': ['R&B', 'Soul', 'Neo Soul', 'Contemporary R&B', 'Motown', 'Northern Soul', 'Quiet Storm', 'Rhythm and Blues'],
  'Funk & Disco': ['Funk', 'Disco', 'Nu Disco', 'P Funk', 'Funk Soul', 'Boogie', 'Afrobeat'],
  Jazz: ['Jazz', 'Smooth Jazz', 'Bebop', 'Swing', 'Big Band', 'Cool Jazz', 'Free Jazz', 'Jazz Fusion', 'Fusion', 'Acid Jazz', 'Vocal Jazz',
    'Latin Jazz', 'Hard Bop', 'Dixieland', 'Nu Jazz'],
  Blues: ['Blues', 'Delta Blues', 'Chicago Blues', 'Electric Blues', 'Country Blues', 'Jump Blues', 'Boogie Woogie'],
  Classical: ['Classical', 'Baroque', 'Opera', 'Symphony', 'Chamber Music', 'Orchestral', 'Romantic', 'Contemporary Classical', 'Piano',
    'Choral', 'Minimalism', 'Early Music', 'Modern Classical', 'Concerto'],
  Country: ['Country', 'Bluegrass', 'Country Rock', 'Alt Country', 'Americana', 'Honky Tonk', 'Outlaw Country', 'Country Pop', 'Western'],
  Folk: ['Folk', 'Contemporary Folk', 'Indie Folk', 'Traditional Folk', 'Celtic', 'Acoustic', 'Singer Songwriter Folk', 'Neofolk'],
  Reggae: ['Reggae', 'Dub', 'Ska', 'Dancehall', 'Roots Reggae', 'Rocksteady', 'Reggaeton Roots'],
  Latin: ['Latin', 'Salsa', 'Bossa Nova', 'Samba', 'Reggaeton', 'Tango', 'Bachata', 'Merengue', 'Cumbia', 'Mariachi', 'Latin Pop', 'Flamenco',
    'MPB', 'Tropicalia', 'Latin Rock'],
  World: ['World', 'World Music', 'African', 'Afropop', 'Indian', 'Bollywood', 'Arabic', 'Balkan', 'Klezmer', 'Fado', 'Polka', 'Gypsy',
    'Manele', 'Muzica Populara Romaneasca', 'Highlife', 'Raï', 'Ethnic', 'Folklore'],
  Soundtrack: ['Soundtrack', 'Score', 'Film Score', 'Movie Soundtrack', 'Video Game Music', 'Original Score', 'Musical', 'Anime',
    'Cast Recording', 'TV Soundtrack', 'Themes'],
  'Easy Listening': ['Easy Listening', 'Exotica', 'Space Age Pop', 'Muzak', 'Bossa Lounge', 'Beautiful Music', 'Light Music', 'Elevator Music'],
  Children: ['Children', "Children's Music", 'Kids', 'Nursery Rhymes', 'Lullaby', 'Kids Music'],
  Religious: ['Gospel', 'Christian', 'Contemporary Christian', 'Worship', 'Hymns', 'Spiritual', 'Religious', 'Christian Rock', 'Praise and Worship',
    'Gregorian Chant', 'Devotional', 'Qawwali'],
  'Spoken Word': ['Spoken Word', 'Audiobook', 'Comedy', 'Podcast', 'Poetry', 'Speech', 'Spoken', 'Stand Up', 'Radio Show'],
};

// Alias -> canonical style name (display form).
const ALIASES: Record<string, string> = {
  dnb: 'Drum and Bass', 'drum bass': 'Drum and Bass', 'd and b': 'Drum and Bass', 'drum n bass': 'Drum and Bass',
  hiphop: 'Hip Hop', 'hip hop and rap': 'Hip Hop', 'rap and hip hop': 'Hip Hop',
  rnb: 'R&B', 'r and b': 'R&B', 'rhythm and blues': 'R&B',
  'rock n roll': 'Rock and Roll', 'rocknroll': 'Rock and Roll', 'rock roll': 'Rock and Roll',
  'electronica': 'Electronic', 'electronic music': 'Electronic', electro: 'Electro', 'edm': 'EDM',
  'electronic dance': 'Dance', 'dance music': 'Dance',
  'alt rock': 'Alternative Rock', 'alt': 'Alternative', 'indie': 'Indie',
  'hard rock and metal': 'Hard Rock', 'prog rock': 'Progressive Rock', 'prog': 'Progressive Rock',
  'heavy': 'Heavy Metal', 'hip hop music': 'Hip Hop', 'rap music': 'Rap',
  'classical music': 'Classical', 'classic': 'Classical', 'soul music': 'Soul', 'funk soul': 'Funk Soul',
  'country music': 'Country', 'folk music': 'Folk', 'reggae music': 'Reggae', 'latino': 'Latin', 'latin music': 'Latin',
  'ost': 'Soundtrack', 'soundtracks': 'Soundtrack', 'ost soundtrack': 'Soundtrack', 'original soundtrack': 'Soundtrack',
  'childrens': "Children's Music", "children's": "Children's Music", 'childrens music': "Children's Music", 'kids music': 'Kids Music',
  'k pop': 'K Pop', 'kpop': 'K Pop', 'j pop': 'J Pop', 'jpop': 'J Pop', 'synth pop': 'Synthpop', 'synthpop': 'Synthpop',
  'trip hop': 'Trip Hop', 'triphop': 'Trip Hop', 'lo fi': 'Chillout', 'chill out': 'Chillout',
  'pop music': 'Pop', 'rock music': 'Rock', 'metal music': 'Metal', 'punk music': 'Punk', 'jazz music': 'Jazz',
  'blues music': 'Blues', 'christian and gospel': 'Gospel', 'gospel music': 'Gospel', 'worship music': 'Worship',
  // Localised names (ro, es, fr, it); keys are normalised so diacritics are optional.
  'muzica clasica': 'Classical', 'musica clasica': 'Classical', 'musique classique': 'Classical', 'musica classica': 'Classical',
  'muzica electronica': 'Electronic', 'musica electronica': 'Electronic', 'musique electronique': 'Electronic', 'musica elettronica': 'Electronic',
  'coloana sonora': 'Soundtrack', 'banda sonora': 'Soundtrack', 'bande originale': 'Soundtrack', 'bande originale de film': 'Soundtrack',
  'colonna sonora': 'Soundtrack', 'muzica de film': 'Soundtrack', 'musica de pelicula': 'Soundtrack', 'musique de film': 'Soundtrack', 'musica da film': 'Soundtrack',
  'muzica folk': 'Folk', 'musica folk': 'Folk', 'musique folk': 'Folk', 'folclor': 'Folk',
  'muzica pentru copii': "Children's Music", 'musica infantil': "Children's Music", 'musique pour enfants': "Children's Music",
  'chansons pour enfants': "Children's Music", 'musica per bambini': "Children's Music", 'musica per bambini e ragazzi': "Children's Music",
  'muzica religioasa': 'Religious', 'musica religiosa': 'Religious', 'musique religieuse': 'Religious', 'musica sacra': 'Religious',
  'muzica crestina': 'Christian', 'musica cristiana': 'Christian', 'musique chretienne': 'Christian', 'musica cristiana contemporanea': 'Contemporary Christian',
  'cuvant rostit': 'Spoken Word', 'palabra hablada': 'Spoken Word', 'parole': 'Spoken Word', 'parlato': 'Spoken Word', 'livre audio': 'Audiobook',
  'carte audio': 'Audiobook', 'audiolibro': 'Audiobook', 'muzica jazz': 'Jazz', 'musica jazz': 'Jazz', 'musique jazz': 'Jazz',
  'muzica rock': 'Rock', 'musica rock': 'Rock', 'musique rock': 'Rock', 'rock clasico': 'Classic Rock', 'rock classique': 'Classic Rock', 'rock classico': 'Classic Rock',
  'rock clasic': 'Classic Rock', 'muzica pop': 'Pop', 'musica pop': 'Pop', 'musique pop': 'Pop', 'variete': 'Pop', 'variete francaise': 'Pop',
  'musica leggera': 'Light Music', 'muzica usoara': 'Light Music', 'musica ligera': 'Light Music', 'heavy metal clasic': 'Heavy Metal',
  'muzica country': 'Country', 'musica country': 'Country', 'musique country': 'Country', 'muzica blues': 'Blues', 'musica blues': 'Blues',
  'musique blues': 'Blues', 'musica reggae': 'Reggae', 'muzica reggae': 'Reggae', 'musica latina': 'Latin', 'muzica latina': 'Latin',
  'musique latine': 'Latin', 'musica del mundo': 'World', 'muzica din lumea intreaga': 'World', 'musique du monde': 'World', 'musica del mondo': 'World',
  'muzica lume': 'World', 'muzica ambientala': 'Ambient', 'musica ambiental': 'Ambient', 'musique d ambiance': 'Ambient',
  'musica de ambiente': 'Easy Listening', 'musique d ascenseur': 'Easy Listening', 'muzica de relaxare': 'Easy Listening',
  'musica d atmosfera': 'Easy Listening', 'musica d ambiente': 'Easy Listening',
  'audio book': 'Audiobook', 'audio books': 'Audiobook', 'audiobooks': 'Audiobook',
};

/** Every family, in vocabulary order. */
export const FAMILY_ORDER = Object.keys(STYLES) as Family[];
const STYLE_FAMILY = new Map<string, StyleInfo>(); // normalised key -> canonical info
for (const family of FAMILY_ORDER) for (const style of STYLES[family]) {
  const key = norm(style);
  if (!STYLE_FAMILY.has(key)) STYLE_FAMILY.set(key, { style: style, family });
}
const ALIAS_MAP = new Map<string, string>();
for (const [alias, style] of Object.entries(ALIASES)) ALIAS_MAP.set(norm(alias), norm(style));

/** Genre tags may hold several styles in one string ("Rock, Pop", "Hip-Hop/Rap"). */
export function splitTag(g: string): string[] {
  return g.split(/[/,;]/).map((x) => x.trim()).filter(Boolean);
}

/** Resolve raw tag text to a canonical style and family. Unknown text is kept (trimmed) with no family. */
export function resolveStyle(raw: string): StyleInfo {
  const key = norm(raw);
  const hit = STYLE_FAMILY.get(ALIAS_MAP.get(key) ?? key);
  if (hit) return { style: hit.style, family: hit.family };
  return { style: raw.trim(), family: null };
}

/** Whole-word keywords for tags that are not an exact known style ("australian indie rock"). Checked in order, so
 *  Punk and Metal win over Rock and genre words win over the generic "pop". Never substrings. */
const FAMILY_KEYWORDS: [Family, string[]][] = [
  ['Punk', ['punk', 'hardcore']],
  ['Metal', ['metal', 'thrash', 'grindcore']],
  ['Hip Hop', ['hip hop', 'hiphop', 'rap', 'trap', 'drill', 'grime']],
  ['Electronic', ['house', 'techno', 'trance', 'dubstep', 'electro', 'edm', 'drum and bass', 'ambient', 'synthwave']],
  ['R&B & Soul', ['soul', 'rnb', 'r and b', 'motown']],
  ['Funk & Disco', ['funk', 'disco']],
  ['Jazz', ['jazz', 'bebop']],
  ['Blues', ['blues']],
  ['Reggae', ['reggae', 'dancehall', 'ska']],
  ['Latin', ['latin', 'latino', 'salsa', 'bachata', 'cumbia', 'reggaeton']],
  ['Classical', ['classical', 'baroque', 'opera', 'orchestral']],
  ['Country', ['country', 'bluegrass']],
  ['Folk', ['folk']],
  ['Rock', ['rock']],
  ['Pop', ['pop']],
];

function keywordFamily(part: string): Family | null {
  const padded = ` ${norm(part)} `;
  for (const [family, words] of FAMILY_KEYWORDS) if (words.some((w) => padded.includes(` ${w} `))) return family;
  return null;
}

/** Big genre of one tag: an exact style or alias first, else a whole-word keyword. Null when neither applies.
 *  Combined tags ("Rock, Pop") give the first part that resolves. `resolveStyle` itself is unchanged. */
export function familyOf(tag: string): Family | null {
  for (const part of splitTag(tag)) {
    const fam = resolveStyle(part).family ?? keywordFamily(part);
    if (fam) return fam;
  }
  return null;
}

/** Every family of every part of a combined tag, deduplicated, in part order. */
export function familiesOf(tag: string): Family[] {
  const out: Family[] = [];
  for (const part of splitTag(tag)) {
    const fam = resolveStyle(part).family ?? keywordFamily(part);
    if (fam && !out.includes(fam)) out.push(fam);
  }
  return out;
}

const PAIRS: [Family, Family][] = [
  ['Rock', 'Metal'], ['Rock', 'Punk'], ['Rock', 'Blues'], ['Rock', 'Folk'], ['Pop', 'Electronic'], ['Pop', 'R&B & Soul'],
  ['R&B & Soul', 'Hip Hop'], ['R&B & Soul', 'Funk & Disco'], ['Funk & Disco', 'Electronic'], ['Jazz', 'Blues'], ['Jazz', 'R&B & Soul'],
  ['Folk', 'Country'], ['Latin', 'World'], ['Reggae', 'World'], ['Classical', 'Soundtrack'], ['Easy Listening', 'Jazz'],
];
/** Neighbouring families, symmetric: a family is never related to itself. */
export const RELATED_FAMILIES: Record<Family, Family[]> = Object.fromEntries(FAMILY_ORDER.map((f) => [f, [] as Family[]])) as Record<Family, Family[]>;
for (const [a, b] of PAIRS) { RELATED_FAMILIES[a].push(b); RELATED_FAMILIES[b].push(a); }

export function familyRelation(a: Family | null, b: Family | null): 'same' | 'related' | 'none' {
  if (!a || !b) return 'none';
  if (a === b) return 'same';
  return RELATED_FAMILIES[a].includes(b) ? 'related' : 'none';
}

const CHRISTMAS_WHOLE = new Set(['holiday', 'holidays', 'holiday music']);
const CHRISTMAS_WORDS = ['christmas', 'xmas', 'noel', 'navidad', 'natale', 'craciun', 'weihnacht', 'colind'];
/** Whole words only (Spanish): villancico(s), navideño / navideña (plural too). */
const CHRISTMAS_WHOLE_WORDS = /(^| )(villancicos?|naviden[oa]s?)( |$)/;
/** True for Christmas / holiday tags in English, French, Spanish, Italian, Romanian and German. */
export function isChristmasTag(raw: string): boolean {
  const key = norm(raw);
  return CHRISTMAS_WHOLE.has(key) || CHRISTMAS_WORDS.some((w) => key.includes(w)) || CHRISTMAS_WHOLE_WORDS.test(key);
}
