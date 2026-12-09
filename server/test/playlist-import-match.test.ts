// Playlist transfer: matching source songs (Spotify, YouTube, files…) to tracks of the user's own library, only among
// the tracks they may access, preferring the same version and flagging loose matches instead of passing them off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { SourceTrack } from '@mediamax/shared';

const { db } = await import('../src/db.ts');
const { createUser } = await import('../src/services/auth.ts');
const n = await import('../src/services/playlistImport/normalise.ts');
const { LibraryIndex, matchTrack } = await import('../src/services/playlistImport/match.ts');

const now = new Date().toISOString();
function lib(id: string) {
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', id, id, 'music', '[]', now);
}
function ensure(row: Record<string, unknown>) {
  if (!db.get('SELECT 1 FROM items WHERE id = ?', row.id)) db.insert('items', { sort_title: row.title, added_at: now, updated_at: now, ...row });
}
interface T { id: string; lib: string; title: string; artist: string; album: string; secs?: number; credits?: string[]; mbid?: string; path?: string; rating?: string; explicit?: boolean }
function track(t: T) {
  const artistId = `${t.lib}:ar:${t.artist}`;
  const albumId = `${t.lib}:al:${t.artist}:${t.album}`;
  ensure({ id: artistId, library_id: t.lib, type: 'artist', title: t.artist });
  ensure({ id: albumId, library_id: t.lib, type: 'album', title: t.album, parent_id: artistId });
  db.insert('items', {
    id: t.id, library_id: t.lib, type: 'track', title: t.title, sort_title: t.title, parent_id: albumId, grandparent_id: artistId,
    duration_ms: t.secs ? t.secs * 1000 : null, path: t.path ?? `/music/${t.id}.flac`, content_rating: t.rating ?? null, explicit: t.explicit ? 1 : 0,
    external_ids: JSON.stringify(t.mbid ? { musicbrainzRecording: t.mbid } : {}),
    extra: JSON.stringify({ tags: { artist: (t.credits ?? [t.artist]).join(' & '), title: t.title, album: t.album } }),
    added_at: now, updated_at: now,
  });
  (t.credits ?? [t.artist]).forEach((name, i) =>
    db.run('INSERT INTO track_artists (track_id, position, name, artist_id, mbid, join_phrase) VALUES (?, ?, ?, ?, ?, ?)', t.id, i, name, null, null, ''));
}
const src = (title: string, artists: string[], extra: Partial<SourceTrack> = {}): SourceTrack => ({ key: `${artists[0]}-${title}`, title, artists, ...extra });

lib('pim-a');
lib('pim-b');
track({ id: 'adele-hello', lib: 'pim-a', title: 'Hello', artist: 'Adele', album: '25', secs: 295 });
track({ id: 'adele-hello-live', lib: 'pim-a', title: 'Hello (Live at the Royal Albert Hall)', artist: 'Adele', album: 'Live at the Royal Albert Hall', secs: 330 });
track({ id: 'lionel-hello', lib: 'pim-a', title: 'Hello', artist: 'Lionel Richie', album: "Can't Slow Down", secs: 251 });
track({ id: 'singking-hello', lib: 'pim-a', title: 'Hello (Karaoke Version)', artist: 'Sing King', album: 'Karaoke Hits', secs: 296 });
track({ id: 'umbrella', lib: 'pim-a', title: 'Umbrella', artist: 'Rihanna', album: 'Good Girl Gone Bad', secs: 275, credits: ['Rihanna', 'JAY-Z'] });
track({ id: 'mbid-track', lib: 'pim-a', title: 'Paranoid Android', artist: 'Radiohead', album: 'OK Computer', secs: 383, mbid: '2a0b2bd8-1e1c-4b8b-8f0e-1a7c0a4b6c01' });
track({ id: 'gurenge', lib: 'pim-a', title: '紅蓮華', artist: 'LiSA', album: '紅蓮華', secs: 239 });
track({ id: 'florence-dog', lib: 'pim-a', title: 'Dog Days Are Over', artist: 'Florence + the Machine', album: 'Lungs', secs: 252 });
track({ id: 'path-track', lib: 'pim-a', title: 'Some Song', artist: 'Some Band', album: 'Some Album', secs: 200, path: '/music/Some Band/Some Album/01 Some Song.flac' });
track({ id: 'only-b', lib: 'pim-b', title: 'Rolling in the Deep', artist: 'Adele', album: '21', secs: 228 });
track({ id: 'rated-r', lib: 'pim-a', title: 'Cleaning Out My Closet', artist: 'Eminem', album: 'The Eminem Show', secs: 297, rating: 'R' });
track({ id: 'explicit-song', lib: 'pim-a', title: 'Without Me', artist: 'Eminem', album: 'The Eminem Show', secs: 290, explicit: true });
track({ id: 'remaster', lib: 'pim-a', title: 'Here Comes the Sun (Remastered 2009)', artist: 'The Beatles', album: 'Abbey Road', secs: 185 });
track({ id: 'cafe', lib: 'pim-a', title: 'Café del Mar', artist: 'Energy 52', album: 'Café del Mar', secs: 400 });
track({ id: 'other-album', lib: 'pim-a', title: 'Yellow', artist: 'Coldplay', album: 'Greatest Hits', secs: 400 });
track({ id: 'blinding', lib: 'pim-a', title: 'Blinding Lights', artist: 'The Weeknd', album: 'After Hours', secs: 200 });
track({ id: 'fix-choir', lib: 'pim-a', title: 'Fix You (Choir Version)', artist: 'Coldplay', album: 'Choir Sessions EP', secs: 300 });
track({ id: 'love-story', lib: 'pim-a', title: 'Love Story', artist: 'Taylor Swift', album: 'Fearless', secs: 235 });

const admin = await createUser({ username: 'pim-admin', password: 'pass1234', isAdmin: true });
const onlyA = await createUser({ username: 'pim-onlya', password: 'pass1234', libraryIds: ['pim-a'] });
const capped = await createUser({ username: 'pim-capped', password: 'pass1234', maxContentRating: 'PG-13' });
const index = LibraryIndex.build(admin);

/* ------------------------------ normalise ------------------------------ */

test('normTitle drops remaster/feat noise, accents and case', () => {
  assert.equal(n.normTitle('Hello (Remastered 2011)'), n.normTitle('Hello'));
  assert.equal(n.normTitle('Hello - 2011 Remaster'), n.normTitle('Hello'));
  assert.equal(n.normTitle('Hello (Remastered)'), n.normTitle('Hello'));
  assert.equal(n.normTitle('Hello - Remastered Version'), n.normTitle('Hello'));
  assert.equal(n.normTitle('Café del Mar'), n.normTitle('Cafe Del Mar'));
  assert.equal(n.normTitle('Umbrella (feat. JAY-Z)'), n.normTitle('Umbrella'));
  assert.equal(n.normTitle('Song - Radio Edit'), n.normTitle('Song'));
  assert.equal(n.normTitle('Song (Mono)'), n.normTitle('Song'));
  // Brackets that are part of the name stay.
  assert.notEqual(n.normTitle("(Don't Fear) The Reaper"), n.normTitle('The Reaper'));
  assert.equal(n.normTitle('紅蓮華'), '紅蓮華');
  // Kana with voicing marks are kept apart from the plain kana.
  assert.notEqual(n.normTitle('ガ'), n.normTitle('カ'));
});

test('normArtist: "The", "&" / "and", accents', () => {
  assert.equal(n.normArtist('The Beatles'), n.normArtist('Beatles'));
  assert.equal(n.normArtist('Simon & Garfunkel'), n.normArtist('Simon and Garfunkel'));
  assert.equal(n.normArtist('Beyoncé'), n.normArtist('BEYONCE'));
  assert.equal(n.normArtist('LiSA'), n.normArtist('lisa'));
});

test('normKey is stable across spellings and keeps versions apart', () => {
  assert.equal(n.normKey('The Beatles', 'Here Comes the Sun - Remastered 2009'), n.normKey('Beatles', 'Here comes the sun'));
  assert.notEqual(n.normKey('Adele', 'Hello'), n.normKey('Adele', 'Hello - Live'));
  assert.notEqual(n.normKey('Adele', 'Hello'), n.normKey('Lionel Richie', 'Hello'));
  assert.notEqual(n.normKey('The Weeknd', 'Blinding Lights (Piano Version)'), n.normKey('The Weeknd', 'Blinding Lights (Spanish Version)'));
  assert.notEqual(n.normKey('The Weeknd', 'Blinding Lights (Piano Version)'), n.normKey('The Weeknd', 'Blinding Lights'));
});

test('normAlbum drops edition noise but keeps other versions apart', () => {
  assert.equal(n.normAlbum('25 (Deluxe Edition)'), n.normAlbum('25'));
  assert.equal(n.normAlbum('Abbey Road (Remastered)'), n.normAlbum('Abbey Road'));
  assert.equal(n.normAlbum('Hello - Single'), n.normAlbum('Hello'));
  assert.notEqual(n.normAlbum("Fearless (Taylor's Version)"), n.normAlbum('Fearless'));
});

test('splitArtists', () => {
  assert.deepEqual(n.splitArtists('Calvin Harris feat. Rihanna'), ['Calvin Harris', 'Rihanna']);
  assert.deepEqual(n.splitArtists('Simon & Garfunkel'), ['Simon', 'Garfunkel']);
  assert.deepEqual(n.splitArtists('Daft Punk, Pharrell Williams'), ['Daft Punk', 'Pharrell Williams']);
  assert.deepEqual(n.splitArtists('Skrillex x Diplo'), ['Skrillex', 'Diplo']);
  assert.deepEqual(n.splitArtists('Drake ft. Rihanna & Future'), ['Drake', 'Rihanna', 'Future']);
  assert.deepEqual(n.splitArtists('Adele'), ['Adele']);
  assert.deepEqual(n.splitArtists('Lil Nas X'), ['Lil Nas X']);
});

test('versionTags reads only the qualifiers, not the song name', () => {
  assert.deepEqual(n.versionTags('Hello'), new Set());
  assert.deepEqual(n.versionTags('Hello - Live'), new Set(['live']));
  assert.deepEqual(n.versionTags('Hello (Live at the Royal Albert Hall)'), new Set(['live']));
  assert.deepEqual(n.versionTags('Hello (Karaoke Version)'), new Set(['karaoke']));
  assert.deepEqual(n.versionTags('Hello [Instrumental]'), new Set(['instrumental']));
  assert.deepEqual(n.versionTags('Wake Me Up - Avicii Remix'), new Set(['remix']));
  assert.deepEqual(n.versionTags('Song (Acoustic Version)'), new Set(['acoustic']));
  assert.deepEqual(n.versionTags('Song - Demo'), new Set(['demo']));
  assert.deepEqual(n.versionTags('Song (Extended Edit)'), new Set(['edit']));
  assert.deepEqual(n.versionTags('Song (Radio Edit)'), new Set(), 'a radio edit is the song');
  assert.deepEqual(n.versionTags('Song (Remastered 2011)'), new Set());
  assert.deepEqual(n.versionTags('Live and Let Die'), new Set(), 'the word in the name is not a tag');
  assert.deepEqual(n.versionTags('Live Forever (Remastered)'), new Set());
  // Qualifiers that keep the same recording.
  for (const t of ['Song (Remastered 2009)', 'Song - 2011 Remaster', 'Song (Mono)', 'Song - Stereo', 'Song (Album Version)', 'Song - Single Version',
    'Song (Original Version)', 'Song (Explicit)', 'Song [Clean]', 'Song (feat. Someone)', 'Song (with Someone)', 'Song [Official Video]',
    'Song (Bonus Track)', 'Song (Deluxe)', 'Song - Radio Edit', 'Song (From "Some Film")', 'Song - Remastered Version']) {
    assert.deepEqual(n.versionTags(t), new Set(), t);
  }
  // Any other qualifier is another recording.
  for (const t of ['Song (Piano Version)', 'Song (Spanish Version)', 'Song (Extended Version)', 'Song - Re-Recorded', 'Song (BBC Session)', "Song (Taylor's Version)"]) {
    assert.deepEqual(n.versionTags(t), new Set(['other']), t);
  }
});

test('versionTags of an album reads its whole name', () => {
  assert.deepEqual(n.albumTags('Live at the Royal Albert Hall'), new Set(['live']));
  assert.deepEqual(n.albumTags('Karaoke Hits Vol 3'), new Set(['karaoke']));
  assert.deepEqual(n.albumTags('MTV Unplugged'), new Set(['live', 'acoustic']));
  assert.deepEqual(n.albumTags('Instrumentals'), new Set(['instrumental']));
  assert.deepEqual(n.albumTags('25 (Live)'), new Set(['live']));
  assert.deepEqual(n.albumTags('25'), new Set());
  assert.deepEqual(n.albumTags('Live Through This'), new Set(), 'an album name starting with "Live"');
  assert.deepEqual(n.albumTags('Alive'), new Set());
});

test('cleanYouTubeTitle', () => {
  assert.deepEqual(n.cleanYouTubeTitle('Adele - Hello (Official Music Video)', 'AdeleVEVO'), { artist: 'Adele', title: 'Hello' });
  assert.deepEqual(n.cleanYouTubeTitle('Hello', 'Adele - Topic'), { artist: 'Adele', title: 'Hello' });
  assert.deepEqual(n.cleanYouTubeTitle('Adele - Hello [HD] (Lyrics)', null), { artist: 'Adele', title: 'Hello' });
  // Version qualifiers stay: they decide which recording is meant.
  assert.deepEqual(n.cleanYouTubeTitle('Adele - Hello (Live at the BRITs) [Official Video]', 'Adele'), { artist: 'Adele', title: 'Hello (Live at the BRITs)' });
  assert.deepEqual(n.cleanYouTubeTitle('Some video', null), { artist: null, title: 'Some video' });
  assert.deepEqual(n.cleanYouTubeTitle('LiSA『紅蓮華』-MUSiC CLiP-', 'LiSA Official YouTube'), { artist: 'LiSA', title: '紅蓮華' });
});

/* -------------------------------- match -------------------------------- */

test('Adele "Hello" picks the studio recording, not the live or karaoke one', () => {
  assert.deepEqual(matchTrack(index, src('Hello', ['Adele'], { durationMs: 296_000 })), { itemId: 'adele-hello', status: 'matched' });
  // Without a duration or album too.
  assert.equal(matchTrack(index, src('Hello', ['Adele'])).itemId, 'adele-hello');
});

test('another artist with the same title gets their own song', () => {
  assert.deepEqual(matchTrack(index, src('Hello', ['Lionel Richie'])), { itemId: 'lionel-hello', status: 'matched' });
});

test('a live source gets the live recording', () => {
  const r = matchTrack(index, src('Hello - Live', ['Adele']));
  assert.equal(r.itemId, 'adele-hello-live');
  assert.equal(r.status, 'matched');
});

test('an unknown artist is missing, never another artist\'s song', () => {
  assert.deepEqual(matchTrack(index, src('Hello', ['Nobody'])), { itemId: null, status: 'missing' });
  assert.deepEqual(matchTrack(index, src('Hello', [])), { itemId: null, status: 'missing' });
  assert.deepEqual(matchTrack(index, src('Totally Unknown Song', ['Adele'])), { itemId: null, status: 'missing' });
});

test('a featured artist in the source artist string still matches the credited track', () => {
  assert.deepEqual(matchTrack(index, src('Umbrella', ['Rihanna feat. JAY-Z'])), { itemId: 'umbrella', status: 'matched' });
  assert.deepEqual(matchTrack(index, src('Umbrella (feat. JAY-Z)', ['Rihanna', 'JAY-Z'])), { itemId: 'umbrella', status: 'matched' });
  // JAY-Z is credited on it too.
  assert.equal(matchTrack(index, src('Umbrella', ['JAY-Z'])).itemId, 'umbrella');
});

test('MBID wins over a different title', () => {
  assert.deepEqual(matchTrack(index, src('Paranoid Android (2017 version)', ['Someone Else'], { mbid: '2A0B2BD8-1E1C-4B8B-8F0E-1A7C0A4B6C01' })), { itemId: 'mbid-track', status: 'matched' });
});

test('exact file path matches', () => {
  assert.deepEqual(matchTrack(index, src('Whatever', ['Whoever'], { filePath: '/music/Some Band/Some Album/01 Some Song.flac' })), { itemId: 'path-track', status: 'matched' });
});

test('non-Latin titles match themselves', () => {
  assert.deepEqual(matchTrack(index, src('紅蓮華', ['LiSA'])), { itemId: 'gurenge', status: 'matched' });
});

test('remasters, accents and "The" are the same song', () => {
  assert.deepEqual(matchTrack(index, src('Here Comes The Sun', ['Beatles'], { album: 'Abbey Road (Remastered)' })), { itemId: 'remaster', status: 'matched' });
  assert.deepEqual(matchTrack(index, src('Cafe Del Mar', ['Energy 52'])), { itemId: 'cafe', status: 'matched' });
  assert.deepEqual(matchTrack(index, src('Cafe Del Mar', ['Energy52'])), { itemId: 'cafe', status: 'matched' }, 'spacing in a name');
  assert.deepEqual(matchTrack(index, src('Cafe Del Mar', ['Energy 53'])), { itemId: null, status: 'missing' }, 'a different artist is not guessed');
});

test('a partial artist match is kept but flagged', () => {
  const r = matchTrack(index, src('Dog Days Are Over', ['Florence']));
  assert.deepEqual(r, { itemId: 'florence-dog', status: 'check', note: 'artistPartial' });
});

test('only a different version in the library: kept, flagged', () => {
  const r = matchTrack(index, src('Hello (Live at the Royal Albert Hall)', ['Lionel Richie']));
  assert.deepEqual(r, { itemId: 'lionel-hello', status: 'check', note: 'version' });
});

test('an unknown qualifier is another recording: flagged, never passed off as the same one', () => {
  for (const t of ['Blinding Lights (Piano Version)', 'Blinding Lights (Spanish Version)', 'Blinding Lights (Extended Version)', 'Blinding Lights - Re-Recorded', 'Blinding Lights (BBC Session)']) {
    assert.deepEqual(matchTrack(index, src(t, ['The Weeknd'], { durationMs: 200_000 })), { itemId: 'blinding', status: 'check', note: 'version' }, t);
  }
  assert.deepEqual(matchTrack(index, src('Blinding Lights - 2020 Remaster', ['The Weeknd'], { durationMs: 200_000 })), { itemId: 'blinding', status: 'matched' });
  // The same qualifier on both sides is an exact match; a different one isn't.
  assert.deepEqual(matchTrack(index, src('Fix You (Choir Version)', ['Coldplay'])), { itemId: 'fix-choir', status: 'matched' });
  assert.deepEqual(matchTrack(index, src('Fix You (Piano Version)', ['Coldplay'])), { itemId: 'fix-choir', status: 'check', note: 'version' });
  assert.deepEqual(matchTrack(index, src('Fix You', ['Coldplay'])), { itemId: 'fix-choir', status: 'check', note: 'version' });
});

test("Taylor's Version is not the 2008 recording", () => {
  const tv = src("Love Story (Taylor's Version)", ['Taylor Swift'], { album: "Fearless (Taylor's Version)", durationMs: 236_000 });
  assert.deepEqual(matchTrack(index, tv), { itemId: 'love-story', status: 'check', note: 'version' });
  track({ id: 'love-story-tv', lib: 'pim-a', title: "Love Story (Taylor's Version)", artist: 'Taylor Swift', album: "Fearless (Taylor's Version)", secs: 236 });
  const idx = LibraryIndex.build(admin);
  assert.deepEqual(matchTrack(idx, tv), { itemId: 'love-story-tv', status: 'matched' });
  assert.deepEqual(matchTrack(idx, src('Love Story', ['Taylor Swift'], { album: 'Fearless', durationMs: 235_000 })), { itemId: 'love-story', status: 'matched' });
});

test('a plain title on a live album or karaoke compilation does not win over the studio take', async () => {
  lib('pim-c');
  track({ id: 'a-live', lib: 'pim-c', title: 'Hello', artist: 'Adele', album: 'Live at the Royal Albert Hall', secs: 330 });
  track({ id: 'a-karaoke', lib: 'pim-c', title: 'Hello', artist: 'Adele', album: 'Karaoke Hits Vol 3', secs: 290 });
  track({ id: 'b-studio', lib: 'pim-c', title: 'Hello', artist: 'Adele', album: '25', secs: 295 });
  const user = await createUser({ username: 'pim-c-user', password: 'pass1234', libraryIds: ['pim-c'] });
  const idx = LibraryIndex.build(user);
  assert.deepEqual(matchTrack(idx, src('Hello', ['Adele'])), { itemId: 'b-studio', status: 'matched' });
  assert.deepEqual(matchTrack(idx, src('Hello - Live', ['Adele'])), { itemId: 'a-live', status: 'matched' });
});

test('candidates that only id order would tell apart: flagged as ambiguous', async () => {
  lib('pim-d');
  track({ id: 'd-greatest', lib: 'pim-d', title: 'Hello', artist: 'Adele', album: 'Greatest Hits', secs: 280 });
  track({ id: 'd-studio', lib: 'pim-d', title: 'Hello', artist: 'Adele', album: '25', secs: 295 });
  const user = await createUser({ username: 'pim-d-user', password: 'pass1234', libraryIds: ['pim-d'] });
  const idx = LibraryIndex.build(user);
  const r = matchTrack(idx, src('Hello', ['Adele']));
  assert.equal(r.status, 'check');
  assert.equal(r.note, 'ambiguous');
  assert.ok(r.itemId === 'd-greatest' || r.itemId === 'd-studio');
  // Any evidence settles it.
  assert.deepEqual(matchTrack(idx, src('Hello', ['Adele'], { durationMs: 295_000 })), { itemId: 'd-studio', status: 'matched' });
  assert.deepEqual(matchTrack(idx, src('Hello', ['Adele'], { album: 'Greatest Hits' })), { itemId: 'd-greatest', status: 'matched' });
  // The same recording twice (same length): either is right.
  track({ id: 'd-copy', lib: 'pim-d', title: 'Hello', artist: 'Adele', album: 'Hits Of 2015', secs: 295 });
  const idx2 = LibraryIndex.build(user);
  assert.equal(matchTrack(idx2, src('Hello', ['Adele'], { durationMs: 295_000 })).status, 'matched');
});

test('duration off by more than 10 s, or another album without a length to confirm it: flagged', () => {
  assert.deepEqual(matchTrack(index, src('Yellow', ['Coldplay'], { album: 'Parachutes', durationMs: 269_000 })), { itemId: 'other-album', status: 'check', note: 'length' });
  assert.deepEqual(matchTrack(index, src('Yellow', ['Coldplay'], { album: 'Greatest Hits', durationMs: 269_000 })), { itemId: 'other-album', status: 'check', note: 'length' }, 'even on the same album');
  assert.deepEqual(matchTrack(index, src('Yellow', ['Coldplay'], { album: 'Parachutes' })), { itemId: 'other-album', status: 'check', note: 'album' });
  // A close length confirms another album; no album and no length is no reason for doubt.
  assert.deepEqual(matchTrack(index, src('Yellow', ['Coldplay'], { album: 'Parachutes', durationMs: 395_000 })), { itemId: 'other-album', status: 'matched' });
  assert.deepEqual(matchTrack(index, src('Yellow', ['Coldplay'], { album: 'Greatest Hits' })), { itemId: 'other-album', status: 'matched' });
  assert.deepEqual(matchTrack(index, src('Yellow', ['Coldplay'])), { itemId: 'other-album', status: 'matched' });
});

test('only tracks the user may access are indexed', async () => {
  assert.equal(matchTrack(index, src('Rolling in the Deep', ['Adele'])).itemId, 'only-b');
  const a = LibraryIndex.build(onlyA);
  assert.deepEqual(matchTrack(a, src('Rolling in the Deep', ['Adele'])), { itemId: null, status: 'missing' });
  const aAsync = await LibraryIndex.buildAsync(onlyA);
  assert.equal(aAsync.size, a.size);
  assert.deepEqual(matchTrack(aAsync, src('Rolling in the Deep', ['Adele'])), { itemId: null, status: 'missing' });
  assert.equal(matchTrack(aAsync, src('Hello', ['Adele'])).itemId, 'adele-hello');
  assert.equal(matchTrack(a, src('Hello', ['Adele'])).itemId, 'adele-hello');
  assert.ok(a.size < LibraryIndex.build(admin).size);
  // An MBID or file path of a track in a library the user can't access doesn't leak it either.
  db.run("UPDATE items SET external_ids = ? WHERE id = 'only-b'", JSON.stringify({ musicbrainzRecording: '11111111-2222-3333-4444-555555555555' }));
  const a2 = LibraryIndex.build(onlyA);
  assert.equal(matchTrack(a2, src('x', ['y'], { mbid: '11111111-2222-3333-4444-555555555555', filePath: '/music/only-b.flac' })).itemId, null);
});

test('rating cap and hidden explicit songs apply (kids profiles)', async () => {
  const c = LibraryIndex.build(capped);
  assert.equal(matchTrack(c, src('Cleaning Out My Closet', ['Eminem'])).itemId, null);
  assert.equal(matchTrack(index, src('Cleaning Out My Closet', ['Eminem'])).itemId, 'rated-r');
  db.run('UPDATE users SET hide_explicit = 1 WHERE id = ?', onlyA.id);
  const { getUser } = await import('../src/services/auth.ts');
  const clean = LibraryIndex.build(getUser(onlyA.id));
  assert.equal(matchTrack(clean, src('Without Me', ['Eminem'])).itemId, null);
  assert.equal(matchTrack(index, src('Without Me', ['Eminem'])).itemId, 'explicit-song');
});

test('a large library builds fast and matching is cheap', async () => {
  lib('pim-big');
  const N = 50_000;
  db.tx(() => {
    for (let a = 0; a < N / 10; a++) {
      const artistId = `big-ar-${a}`;
      const albumId = `big-al-${a}`;
      db.insert('items', { id: artistId, library_id: 'pim-big', type: 'artist', title: `Artist ${a}`, sort_title: `Artist ${a}`, added_at: now, updated_at: now });
      db.insert('items', { id: albumId, library_id: 'pim-big', type: 'album', title: `Album ${a}`, sort_title: `Album ${a}`, parent_id: artistId, added_at: now, updated_at: now });
      for (let t = 0; t < 10; t++) {
        const id = `big-${a}-${t}`;
        const title = `Song ${t} of ${a} (Remastered)`;
        db.insert('items', { id, library_id: 'pim-big', type: 'track', title, sort_title: title, parent_id: albumId, grandparent_id: artistId, duration_ms: 200_000 + t * 1000, path: `/big/${id}.flac`,
          extra: JSON.stringify({ tags: { artist: `Artist ${a}`, title, album: `Album ${a}`, track: String(t) }, mbTags: { MUSICBRAINZ_ALBUMID: 'x'.repeat(36) } }), added_at: now, updated_at: now });
        db.run('INSERT INTO track_artists (track_id, position, name, artist_id, mbid, join_phrase) VALUES (?, ?, ?, ?, ?, ?)', id, 0, `Artist ${a}`, artistId, null, '');
      }
    }
  });
  const t0 = performance.now();
  const big = LibraryIndex.build(admin);
  const buildMs = performance.now() - t0;
  assert.ok(big.size >= N);
  const songs = Array.from({ length: 5000 }, (_, i) => src(`Song ${i % 10} of ${(i * 7) % (N / 10)}`, [`Artist ${(i * 7) % (N / 10)}`], { durationMs: 200_000 + (i % 10) * 1000 }));
  const t1 = performance.now();
  const res = songs.map((s) => matchTrack(big, s));
  const matchMs = performance.now() - t1;
  const wrong = res.findIndex((r, i) => r.status !== 'matched' || r.itemId !== `big-${(i * 7) % (N / 10)}-${i % 10}`);
  assert.equal(wrong, -1, `song ${wrong}: ${JSON.stringify(res[wrong])}`);
  assert.ok(buildMs < 2000, `build took ${buildMs} ms`);
  assert.ok(matchMs < 1000, `matching took ${matchMs} ms`);

  // The background-job variant: same index, without holding the event loop for long.
  const h = monitorEventLoopDelay({ resolution: 5 });
  h.enable();
  const t2 = performance.now();
  const bigAsync = await LibraryIndex.buildAsync(admin);
  const asyncMs = performance.now() - t2;
  h.disable();
  const maxBlockMs = h.max / 1e6;
  assert.equal(bigAsync.size, big.size);
  assert.ok(songs.every((s, i) => matchTrack(bigAsync, s).itemId === res[i].itemId));
  assert.ok(maxBlockMs < 150, `event loop blocked ${maxBlockMs} ms (buildAsync took ${asyncMs} ms)`);
});

test('hostile titles and names normalise fast: long blank runs, unclosed brackets, dashes, feat. chains', () => {
  const hostile: [string, () => unknown][] = [
    ['normKey: 40,000 spaces', () => n.normKey('x', `a${' '.repeat(40_000)}b`)],
    ['normKey: 40,000 tabs and newlines', () => n.normKey('x', `a${'\t\n'.repeat(20_000)}b`)],
    ['analyseTitle: 40,000 "("', () => n.analyseTitle('('.repeat(40_000))],
    ['analyseTitle: 40,000 " ["', () => n.analyseTitle(' ['.repeat(40_000))],
    ['analyseTitle: 40,000 " - "', () => n.analyseTitle(' - '.repeat(40_000))],
    ['analyseTitle: 40,000 "-"', () => n.analyseTitle('-'.repeat(40_000))],
    ['analyseTitle: feat. chain', () => n.analyseTitle(`a${' feat. b'.repeat(20_000)}`)],
    ['normAlbum: 40,000 "("', () => n.normAlbum('('.repeat(40_000))],
    ['albumTags: "live " x 20,000', () => n.albumTags('live '.repeat(20_000))],
    ['normArtist: 40,000 spaces', () => n.normArtist(`a${' '.repeat(40_000)}, the`)],
    ['splitArtists: unclosed (feat. chain', () => n.splitArtists(`a${' (feat. b'.repeat(20_000)}`)],
    ['splitArtists: blank run before a comma', () => n.splitArtists(`a${' '.repeat(40_000)},b`)],
    ['cleanYouTubeTitle: unclosed 『', () => n.cleanYouTubeTitle(`a『${'b'.repeat(40_000)}`, `x${' '.repeat(40_000)}`)],
  ];
  for (const [name, fn] of hostile) {
    const t0 = performance.now();
    fn();
    const ms = performance.now() - t0;
    assert.ok(ms < 50, `${name}: ${ms.toFixed(1)} ms`);
  }
  // Blank runs don't change what a title means; text past 500 characters is not read.
  assert.equal(n.normKey('Adele', 'Hello  \t (Live)'), n.normKey('Adele', 'Hello (Live)'));
  assert.equal(n.normTitle(`${'a'.repeat(600)} b`), 'a'.repeat(n.MAX_NAME));
});

test('clipTrack cuts every text of a source song to its limit', () => {
  const t = n.clipTrack({ key: 'k'.repeat(5000), title: 't'.repeat(5000), artists: Array.from({ length: 80 }, () => 'a'.repeat(900)), album: 'b'.repeat(900), filePath: 'p'.repeat(9000), isrc: 'i'.repeat(200), mbid: null, durationMs: 1000 });
  assert.equal(t.key.length, 2000);
  assert.equal(t.title.length, 500);
  assert.equal(t.artists.length, 50);
  assert.ok(t.artists.every((a) => a.length === 500));
  assert.equal(t.album!.length, 500);
  assert.equal(t.filePath!.length, 2000);
  assert.equal(t.isrc!.length, 64);
  assert.equal(t.mbid, null);
  assert.equal(t.durationMs, 1000);
});

test('nested brackets keep their version tags: the group around a kept inner group is still read whole', () => {
  const a = (t: string) => {
    const r = n.analyseTitle(t);
    return [r.norm, [...r.tags]];
  };
  assert.deepEqual(a('Song (Live at (Wembley))'), ['song', ['live']]);
  assert.deepEqual(a('Hello (Remix [Club])'), ['hello', ['remix']]);
  assert.deepEqual(a('Song (feat. A (B))'), ['song', []]);
  assert.deepEqual(n.versionTags('Hello (Remix [Club])'), new Set(['remix']));
  // Not qualifiers: kept as they were.
  assert.equal(n.analyseTitle('Song ((x))').norm, 'song x');
  assert.deepEqual(a('Song (A (B) C) (Live)'), ['song a b c', ['live']]);
  // A title that happens to hold the marker characters is read as if they weren't there.
  assert.equal(n.analyseTitle('Song 0 (x)').norm, 'song 0 x');
});
