import { normArtist } from '../playlistImport/normalise.js';

/**
 * Names that stand for no artist: what the scanner files compilations and songs without an artist tag under ("Various
 * Artists", "Unknown Artist"), and what other programs and MusicBrainz ("[unknown]") write there, in several languages.
 * Whole names only: "Unknown Mortal Orchestra" and "Diverse" are artists.
 */
const NAMES = [
  'Various Artists', 'Various', 'VA', 'V.A.', 'Unknown Artist', 'Unknown', 'No Artist',
  'Verschiedene Künstler', 'Verschiedene Interpreten', 'Diverse Interpreten', 'Diverse Künstler', 'Unbekannter Künstler', 'Unbekannter Interpret',
  'Artistes divers', 'Divers artistes', 'Artistes variés', 'Artiste inconnu',
  'Varios Artistas', 'Artistas Varios', 'Varios Intérpretes', 'Artista desconocido', 'Vários Intérpretes', 'Artista desconhecido',
  'Artisti Vari', 'Vari Artisti', 'Autori Vari', 'Artista sconosciuto',
  'Artiști diverși', 'Diverși artiști', 'Diverși interpreți', 'Artist necunoscut',
  'Diverse artiesten', 'Verschillende artiesten', 'Onbekende artiest',
  'Blandade artister', 'Diverse artister', 'Diverse kunstnere', 'Okänd artist', 'Ukjent artist', 'Ukendt kunstner', 'Eri esittäjiä', 'Tuntematon esittäjä', 'Tuntematon artisti',
  'Różni wykonawcy', 'Różni artyści', 'Nieznany wykonawca', 'Nieznany artysta', 'Různí interpreti', 'Různí umělci', 'Rôzni interpreti', 'Neznámý interpret', 'Neznámý umělec',
  'Különböző előadók', 'Vegyes előadók', 'Ismeretlen előadó', 'Çeşitli Sanatçılar', 'Bilinmeyen Sanatçı',
  'Разные исполнители', 'Различные исполнители', 'Неизвестный исполнитель', 'Різні виконавці', 'Невідомий виконавець', 'Διάφοροι καλλιτέχνες', 'Άγνωστος καλλιτέχνης',
  'ヴァリアス・アーティスト', 'ヴァリアス・アーティスツ', 'オムニバス', '不明なアーティスト', '群星', '未知艺术家', '未知藝術家', '여러 아티스트', '알 수 없는 아티스트',
];

/** The names above as normArtist writes them, for callers that have a normalised name; '' is a missing one. */
export const PLACEHOLDER_NAMES: ReadonlySet<string> = new Set(['', ...NAMES.map(normArtist)]);

/** MusicBrainz's special purpose artists: Various Artists, [unknown], [no artist], [anonymous] and [traditional]. */
const PLACEHOLDER_MBIDS: ReadonlySet<string> = new Set([
  '89ad4ac3-39f7-470e-963a-56509c546377', '125ec42a-7229-4250-afc5-e057484327fe', 'eec63d3c-3b81-4ad4-b1e4-7c147d4d2b61',
  'f731ccc4-e22a-43af-a747-64213329e088', '9be7f096-97ec-4615-8957-8d40b5dcbc41',
]);

/** This artist's name, or its MusicBrainz id, stands for several artists or for nobody known. */
export function isPlaceholderArtist(name: string, mbid?: string | null): boolean {
  if (mbid && PLACEHOLDER_MBIDS.has(mbid.toLowerCase())) return true;
  const n = normArtist(name);
  return n ? PLACEHOLDER_NAMES.has(n) : !name.trim(); // a name of signs only ("!!!") is a name
}
