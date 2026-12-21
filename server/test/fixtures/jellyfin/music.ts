/** Jellyfin apps: a small music database shared by the music tests (call after the app is built). */
import { db } from '../../../src/db.ts';

export interface MusicIds {
  lib: string; secretLib: string;
  arA: string; arB: string; arC: string; arS: string;
  al1: string; al2: string; alX: string; alS: string;
  t0: string; t1: string; t2: string; t3: string; tE: string; t5: string; tX: string; tS: string;
}

export function seedMusic(p: string): MusicIds {
  const now = new Date().toISOString();
  const id = (n: string) => `${p}-${n}`;
  const m: MusicIds = {
    lib: id('music'), secretLib: id('secret'),
    arA: id('arA'), arB: id('arB'), arC: id('arC'), arS: id('arS'),
    al1: id('al1'), al2: id('al2'), alX: id('alX'), alS: id('alS'),
    t0: id('t0'), t1: id('t1'), t2: id('t2'), t3: id('t3'), tE: id('tE'), t5: id('t5'), tX: id('tX'), tS: id('tS'),
  };
  for (const l of [m.lib, m.secretLib]) db.insert('libraries', { id: l, name: l, type: 'music', paths: '[]', created_at: now });
  const item = (iid: string, o: Record<string, unknown>) =>
    db.insert('items', { id: iid, added_at: now, updated_at: now, sort_title: String(o.title).toLowerCase(), ...o });
  const artist = (iid: string, title: string, genre: string, library = m.lib) =>
    item(iid, { library_id: library, type: 'artist', title, genres: JSON.stringify([genre]) });
  artist(m.arA, 'Alpha Band', 'Rock'); artist(m.arB, 'Beta Singer', 'Pop'); artist(m.arC, 'Charlie Feature', 'Pop');
  artist(m.arS, 'Secret Artist', 'Secretgenre', m.secretLib);
  const album = (iid: string, o: Record<string, unknown>) => item(iid, { library_id: m.lib, type: 'album', ...o });
  album(m.al1, { title: 'First Album', parent_id: m.arA, year: 2001, genres: '["Rock"]', duration_ms: 600000 });
  album(m.al2, { title: 'Second Album', parent_id: m.arB, year: 2005, genres: '["Pop"]' });
  album(m.alX, { title: 'Blocked Album', parent_id: m.arA, genres: '["Blockedtag"]' });
  item(m.alS, { library_id: m.secretLib, type: 'album', title: 'Secret Album', parent_id: m.arS, genres: '["Secretgenre"]' });
  const track = (iid: string, title: string, o: Record<string, unknown>) => {
    const library = (o.library_id as string | undefined) ?? m.lib;
    item(iid, { library_id: library, type: 'track', title, duration_ms: 200000, ...o });
    db.insert('media', { id: `${iid}-m`, item_id: iid, path: `/jfm/${iid}.flac`, container: 'flac', duration_ms: 200000, size: 1, mtime: 1 });
  };
  const of1 = { parent_id: m.al1, grandparent_id: m.arA, genres: '["Rock"]' };
  track(m.t0, 'Bonus', { ...of1 });
  track(m.t2, 'First', { ...of1, parent_idx: 1, idx: 1 });
  track(m.t1, 'Second', { ...of1, parent_idx: 1, idx: 2, extra: JSON.stringify({ replayGain: { trackGainDb: -6.5, trackPeak: 0.9, albumGainDb: null, albumPeak: null } }) });
  track(m.tE, 'Rude', { ...of1, parent_idx: 1, idx: 3, explicit: 1 });
  track(m.t3, 'Third', { ...of1, parent_idx: 2, idx: 1 });
  track(m.t5, 'Pop Song', { parent_id: m.al2, grandparent_id: m.arB, genres: '["Pop"]', parent_idx: 1, idx: 1 });
  track(m.tX, 'Hidden Song', { parent_id: m.alX, grandparent_id: m.arA, genres: '["Blockedtag"]' });
  track(m.tS, 'Secret Song', { library_id: m.secretLib, parent_id: m.alS, grandparent_id: m.arS, genres: '["Secretgenre"]' });
  const credit = (track_id: string, position: number, name: string, artist_id: string | null) =>
    db.insert('track_artists', { track_id, position, name, artist_id, join_phrase: '' });
  credit(m.t1, 0, 'Alpha Band', m.arA); credit(m.t1, 1, 'Beta Singer', m.arB); credit(m.t1, 2, 'Gamma Guest', null);
  credit(m.t2, 0, 'Alpha Band', m.arA); credit(m.t2, 1, 'Secret Artist', m.arS);
  credit(m.tE, 0, 'Charlie Feature', m.arC);
  return m;
}
