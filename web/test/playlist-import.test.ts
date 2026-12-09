// Playlists → Import playlists: the pure helpers behind the page (src/pages/playlistImportModel.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const i18n = await import('../src/i18n/index.ts');
const { ApiRequestError } = await import('../src/api/client.ts');
const m = await import('../src/pages/playlistImportModel.ts');
i18n.syncLocale('en');

const ALL = { spotify: true, tidal: true, youtube: true, deezer: true, plex: true, file: true };
const NONE = { spotify: false, tidal: false, youtube: false, deezer: true, plex: true, file: true };

test('source tiles: sign-in sources follow the admin setup; links, Plex and files are always offered', () => {
  const tiles = m.sourceTiles(ALL, false);
  assert.deepEqual(tiles.map((x) => x.id), ['spotify', 'tidal', 'youtube', 'plex', 'link', 'file']);
  assert.ok(tiles.every((x) => x.available && !x.setupLink));

  const off = m.sourceTiles(NONE, false);
  assert.deepEqual(off.filter((x) => !x.available).map((x) => x.id), ['spotify', 'tidal', 'youtube']);
  assert.ok(off.every((x) => !x.setupLink), 'only admins get the settings link');
  assert.equal(m.tileHint(off[0]), 'Ask your admin to set up Spotify');
  assert.equal(m.tileHint(off[2]), 'Ask your admin to set up YouTube');
  // A YouTube or Deezer link can always be pasted, even with Google sign-in not set up.
  assert.equal(off.find((x) => x.id === 'link')!.available, true);

  const admin = m.sourceTiles(NONE, true);
  assert.deepEqual(admin.filter((x) => x.setupLink).map((x) => x.id), ['spotify', 'tidal', 'youtube']);
  assert.equal(m.tileHint(admin[1]), 'Set up Tidal in Server settings');
  assert.equal(m.SETTINGS_PATH, '/admin/settings?tab=playlistImport');

  assert.equal(m.tileHint(tiles[0]), 'Sign in with Spotify');
  assert.equal(m.tileHint(tiles[2]), 'Sign in with Google');
  assert.equal(m.tileKind('spotify'), 'redirect');
  assert.equal(m.tileKind('youtube'), 'device');
  assert.equal(m.tileKind('plex'), 'plex');
});

test('missing sources answer from an older server are treated as not set up (files and links stay on)', () => {
  const tiles = m.sourceTiles({} as never, false);
  assert.deepEqual(tiles.filter((x) => x.available).map((x) => x.id), ['plex', 'link', 'file']);
});

test('unreadable playlists: a reason and a way round it, per source; liked lists have their own', () => {
  const pl = { id: 'p1', name: 'Road trip', trackCount: 20, readable: false, reason: 'server text' };
  assert.match(m.unreadableReason('spotify', pl), /copy it into a playlist of your own in Spotify, or export it with TuneMyMusic and upload the file/);
  assert.match(m.unreadableReason('spotify', { ...pl, id: 'liked' }), /YourLibrary\.json/);
  assert.match(m.unreadableReason('tidal', { ...pl, id: 'liked' }), /TuneMyMusic/);
  assert.match(m.unreadableReason('youtube', { ...pl, id: 'liked' }), /Google Takeout/);
  // Unknown source (e.g. the page lost track of it): the server's own text.
  assert.equal(m.unreadableReason(null, pl), 'server text');
  assert.equal(m.unreadableReason('plex', { ...pl, reason: undefined }), m.unreadableReason(null, { ...pl, reason: undefined }));
  assert.ok(m.unreadableReason('plex', { ...pl, reason: undefined }).length > 0);
});

test('the liked list is shown by its localised name, first; others keep the name they have at the source', () => {
  assert.equal(m.playlistName({ id: 'liked', name: 'Liked Songs' }), 'Liked Songs');
  assert.equal(m.playlistName({ id: 'x', name: 'Gym' }), 'Gym');
  const sorted = m.orderPlaylists([{ id: 'a', name: 'A', trackCount: 1, readable: true }, { id: 'liked', name: 'Liked Songs', trackCount: null, readable: true }]);
  assert.deepEqual(sorted.map((p) => p.id), ['liked', 'a']);
});

test('ticking playlists: unreadable ones never, at most 50, toggling off again', () => {
  const lists = [
    { id: 'a', name: 'A', trackCount: 1, readable: true },
    { id: 'b', name: 'B', trackCount: 1, readable: false },
    { id: 'c', name: 'C', trackCount: 1, readable: true },
  ];
  assert.deepEqual(m.toggleSelected([], 'a', lists), ['a']);
  assert.deepEqual(m.toggleSelected(['a'], 'a', lists), []);
  assert.deepEqual(m.toggleSelected([], 'b', lists), [], 'unreadable');
  assert.deepEqual(m.selectAll(lists), ['a', 'c']);
  const many = Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, trackCount: 1, readable: true }));
  assert.equal(m.selectAll(many).length, 50);
  assert.deepEqual(m.toggleSelected(m.selectAll(many), 'p55', many).length, 50, 'the 51st is refused');
  assert.equal(m.MAX_PLAYLISTS, 50);
});

test('sign-in errors coming back from Spotify / Tidal are explained', () => {
  assert.match(m.signInErrorText('denied'), /didn't allow/i);
  assert.match(m.signInErrorText('expired'), /expired/i);
  assert.match(m.signInErrorText('other_browser'), /same browser/i);
  assert.match(m.signInErrorText('other_browser'), /public address/i);
  assert.match(m.signInErrorText('signin_failed'), /didn't work/i);
  assert.match(m.signInErrorText('disabled'), /turned playlist import off/i);
  assert.equal(m.signInErrorText('whatever'), m.signInErrorText('signin_failed'));
});

test('starting an import: already running and server busy are translated; other errors keep the server text', () => {
  assert.match(m.runErrorText(new ApiRequestError(409, 'conflict', 'Your playlist import is still running')), /already importing/i);
  assert.match(m.runErrorText(new ApiRequestError(429, 'busy', 'x')), /busy/i);
  assert.equal(m.runErrorText(new ApiRequestError(400, 'bad_request', 'Choose at least one playlist')), 'Choose at least one playlist');
});

const result = (o: object = {}) => ({
  sourceId: 's', name: 'Gym', playlistId: 'pl1', created: true, added: 40, matched: 42, check: [], checkTotal: 0, missing: [], missingTotal: 0, ...o,
});
const job = (o: object = {}) => ({ id: 'j', source: 'spotify', state: 'done', phase: 'saving', progress: 1, startedAt: '', finishedAt: '', results: [], error: null, ...o }) as never;

test('results: per playlist line, found count and overall summary', () => {
  assert.equal(m.playlistResultLine(result()), 'Added 40 songs');
  assert.equal(m.playlistResultLine(result({ added: 1 })), 'Added 1 song');
  assert.equal(m.playlistResultLine(result({ created: false, added: 3 })), 'Added 3 new songs to the playlist from your last import');
  assert.equal(m.playlistResultLine(result({ created: false, added: 0 })), 'Nothing new since your last import');
  // Nothing matched on a first import: the server makes no playlist.
  assert.equal(m.playlistResultLine(result({ created: false, added: 0, playlistId: null, matched: 0, missingTotal: 2 })), 'None of these songs are in your library, so no playlist was made');
  assert.equal(m.foundLine(result({ matched: 42, missingTotal: 8 })), '42 of 50 songs found in your library');
  assert.equal(
    m.resultsSummary(job({ results: [result({ missingTotal: 8 }), result({ added: 2, missingTotal: 1 }), result({ error: 'Spotify did not answer', added: 0 })] })),
    '2 playlists imported · 42 songs added · 9 not in your library',
  );
  assert.equal(m.resultsSummary(job({ results: [result()] })), '1 playlist imported · 40 songs added');
  assert.equal(m.resultsSummary(job({ results: [result({ created: false, playlistId: null, added: 0, matched: 0, missingTotal: 2 })] })), '0 playlists imported · 0 songs added · 2 not in your library');
  assert.equal(m.resultsSummary(job({ state: 'failed', error: 'Nothing was imported' })), 'Nothing was imported');
});

test('results: "and N more" past the first 100, match notes and track lines', () => {
  assert.equal(m.moreText(100, 100), null);
  assert.equal(m.moreText(100, 250), 'and 150 more — download the full list');
  assert.match(m.matchNoteText('version'), /different version/i);
  assert.match(m.matchNoteText('ambiguous'), /more than one/i);
  for (const n of ['version', 'artistPartial', 'titleLoose', 'album', 'length', 'ambiguous'] as const) assert.ok(m.matchNoteText(n).length > 5, n);
  assert.equal(m.matchNoteText(undefined), '');
  assert.equal(m.trackLine({ title: 'Song', artists: ['A', 'B'], album: 'LP', itemId: null, status: 'missing' }), 'Song — A, B · LP');
  assert.equal(m.trackLine({ title: 'Song', artists: [], album: null, itemId: null, status: 'missing' }), 'Song');
});

test('progress: phase text and percentage', () => {
  assert.equal(m.phaseText('reading'), 'Reading your playlists…');
  assert.equal(m.phaseText('matching'), 'Finding the songs in your library…');
  assert.equal(m.phaseText('saving'), 'Saving the playlists…');
  assert.equal(m.percent(0.426), 43);
  assert.equal(m.percent(2), 100);
  assert.equal(m.percent(Number.NaN), 0);
});

test('redirect sign-ins: the page remembers which source it sent away, for that session only', () => {
  const ss = new Map<string, string>();
  const storage = { getItem: (k: string) => ss.get(k) ?? null, setItem: (k: string, v: string) => void ss.set(k, v), removeItem: (k: string) => void ss.delete(k) };
  m.rememberPending(storage, 'sess1', 'tidal');
  assert.equal(m.pendingSource(storage, 'other'), null);
  assert.equal(m.pendingSource(storage, 'sess1'), 'tidal');
  ss.set(m.PENDING_KEY, '{nonsense');
  assert.equal(m.pendingSource(storage, 'sess1'), null);
});

test('waiting for a device / Plex sign-in: a 4xx ends it (session gone, import turned off); network and 5xx keep waiting', () => {
  assert.equal(m.signInPollEnded(new ApiRequestError(404, 'not_found', 'That import has ended: start again')), true);
  assert.equal(m.signInPollEnded(new ApiRequestError(403, 'forbidden', 'Playlist import is turned off on this server')), true);
  assert.equal(m.signInPollEnded(new ApiRequestError(400, 'bad_request', 'x')), true);
  assert.equal(m.signInPollEnded(new ApiRequestError(0, 'network', 'Cannot reach the server')), false);
  assert.equal(m.signInPollEnded(new ApiRequestError(502, 'http_error', 'x')), false);
  assert.equal(m.signInPollEnded(new Error('boom')), false);
  assert.match(m.signInEndedText(), /has ended/i);
});

test('a device / Plex sign-in that ended is explained by its code, never in the server\'s English', () => {
  assert.equal(m.signInStateText({ linked: false, error: "You didn't allow access", code: 'denied' }), m.signInErrorText('denied'));
  assert.match(m.signInStateText({ linked: false, error: 'x', code: 'expired' }), /expired/i);
  assert.equal(m.signInStateText({ linked: false, error: 'Google sign-in failed (invalid_client)', code: 'failed' }), m.signInErrorText('failed'));
  assert.equal(m.signInStateText({ linked: false, error: 'from an older server' }), m.signInErrorText('failed'));
});

test('export files: 25 MB at most, checked before uploading; a 413 says the same', () => {
  assert.equal(m.MAX_FILE_MB, 25);
  assert.equal(m.fileTooBig(25 * 1024 * 1024), false);
  assert.equal(m.fileTooBig(25 * 1024 * 1024 + 1), true);
  assert.match(m.fileTooBigText(), /25 MB/);
  assert.equal(m.uploadErrorText(new ApiRequestError(413, 'FST_REQ_FILE_TOO_LARGE', 'request file too large')), m.fileTooBigText());
  assert.equal(m.uploadErrorText(new ApiRequestError(400, 'bad_request', 'No playlists found in that file')), 'No playlists found in that file');
});

test('reading a link or a file while the last one is still being read (409) is explained in the interface language', () => {
  assert.match(m.openErrorText(new ApiRequestError(409, 'still_reading', 'Your last playlist link or file is still being read')), /still being read/);
  assert.equal(m.openErrorText(new ApiRequestError(413, 'FST_REQ_FILE_TOO_LARGE', 'x')), m.fileTooBigText());
  assert.equal(m.openErrorText(new ApiRequestError(400, 'bad_request', 'Paste a Deezer or YouTube playlist link')), 'Paste a Deezer or YouTube playlist link');
});

test('results: the playlist is named as the import named it (a liked list: "Liked Songs (Spotify)"); a cut playlist says so', () => {
  assert.equal(m.resultName({ sourceId: 'liked', name: 'Liked Songs (Spotify)' }), 'Liked Songs (Spotify)');
  assert.equal(m.resultName({ sourceId: 'gym', name: 'Gym' }), 'Gym');
  assert.equal(m.truncatedText({ truncated: true }), 'Only the first 10,000 songs of this playlist were read.');
  assert.equal(m.truncatedText({}), null);
  assert.equal(m.truncatedText({ truncated: true, lookupLimit: 2500 }), 'Only the first 2,500 videos of this playlist were looked up on YouTube. A Google API key set by your server admin lifts this.');
  assert.equal(m.playlistsCutText({ playlistsCut: 500 }), 'Only the first 500 playlists in this file were read.');
  assert.equal(m.playlistsCutText({}), null);
});
