// Playlist transfer: reading export files (Spotify account data, Exportify, TuneMyMusic, Soundiiz, Google Takeout,
// generic CSV, M3U, XSPF, JSPF) into the common source-playlist shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monitorEventLoopDelay } from 'node:perf_hooks';

const { parsePlaylistFile } = await import('../src/services/playlistImport/files.ts');
const { normKey } = await import('../src/services/playlistImport/normalise.ts');
const { _longestSlice, _resetLongestSlice } = await import('../src/services/playlistImport/pace.ts');

const buf = (s: string) => Buffer.from(s, 'utf8');
const rejects = (name: string, b: Buffer) =>
  assert.rejects(() => parsePlaylistFile(name, b), (e: any) => e.statusCode === 400 && /^Couldn't read this file: /.test(e.message));

test('Spotify account data playlists: key is the track URI, items without a track are skipped', async () => {
  const json = { playlists: [{ name: 'Road', items: [
    { track: { trackName: 'One', artistName: 'A', albumName: 'Al', trackUri: 'spotify:track:1' } },
    { episode: { name: 'Pod' } },
    { track: null },
    { track: { trackName: 'Two', artistName: 'B', albumName: 'Bl', trackUri: 'spotify:track:2' } },
  ] }, { name: 'Empty', items: [] }] };
  const r = await parsePlaylistFile('Playlist1.json', buf(JSON.stringify(json)));
  assert.equal(r.format, 'spotify-json');
  assert.equal(r.playlists.length, 2);
  assert.equal(r.playlists[0].id, 'Road');
  assert.equal(r.playlists[0].name, 'Road');
  assert.deepEqual(r.playlists[0].tracks.map((t) => t.key), ['spotify:track:1', 'spotify:track:2']);
  assert.deepEqual(r.playlists[0].tracks[0], { key: 'spotify:track:1', title: 'One', artists: ['A'], album: 'Al' });
});

test('Spotify YourLibrary.json: liked songs playlist, albums/artists ignored', async () => {
  const json = { tracks: [{ artist: 'A', album: 'Al', track: 'T', uri: 'spotify:track:9' }], albums: [{ artist: 'X', album: 'Y', uri: 'spotify:album:1' }], artists: [{ name: 'Z', uri: 'spotify:artist:1' }] };
  const r = await parsePlaylistFile('YourLibrary.json', buf(JSON.stringify(json)));
  assert.equal(r.format, 'spotify-library');
  assert.equal(r.playlists.length, 1);
  assert.equal(r.playlists[0].id, 'liked');
  assert.equal(r.playlists[0].name, 'Liked Songs');
  assert.equal(r.playlists[0].tracks[0].key, 'spotify:track:9');
  assert.equal(r.playlists[0].tracks[0].title, 'T');
  assert.deepEqual(r.playlists[0].tracks[0].artists, ['A']);
});

test('Exportify CSV: multi-artist cell splits, name from file, duration and ISRC', async () => {
  const csv = 'Track URI,Track Name,Artist Name(s),Album Name,Duration (ms),ISRC\n'
    + 'spotify:track:a,Get Lucky,"Daft Punk,Pharrell Williams",RAM,369000,GBDUW1300001\n';
  const r = await parsePlaylistFile('My Mix.csv', buf(csv));
  assert.equal(r.format, 'exportify');
  assert.equal(r.playlists[0].id, 'My Mix');
  assert.equal(r.playlists[0].name, 'My Mix');
  const t = r.playlists[0].tracks[0];
  assert.deepEqual(t.artists, ['Daft Punk', 'Pharrell Williams']);
  assert.equal(t.key, 'spotify:track:a');
  assert.equal(t.durationMs, 369000);
  assert.equal(t.isrc, 'GBDUW1300001');
  assert.equal(t.album, 'RAM');
});

test('TuneMyMusic CSV groups rows by playlist name', async () => {
  const csv = 'Track name,Artist name,Album,Playlist name,Type,ISRC\nA,X,Al,One,Playlist,I1\nB,Y,Bl,Two,Playlist,I2\nC,Z,Cl,One,Playlist,\n';
  const r = await parsePlaylistFile('export.csv', buf(csv));
  assert.equal(r.format, 'tunemymusic');
  assert.deepEqual(r.playlists.map((p) => [p.id, p.name, p.tracks.length]), [['One', 'One', 2], ['Two', 'Two', 1]]);
  assert.equal(r.playlists[0].tracks[0].isrc, 'I1');
  assert.equal(r.playlists[0].tracks[0].key, normKey('X', 'A'));
});

test('Soundiiz CSV: one playlist named from the file', async () => {
  const r = await parsePlaylistFile('Chill.csv', buf('title,artist,album,isrc\nSong,Band,Rec,US123\n'));
  assert.equal(r.format, 'soundiiz');
  assert.equal(r.playlists[0].name, 'Chill');
  assert.equal(r.playlists[0].tracks[0].isrc, 'US123');
  assert.deepEqual(r.playlists[0].tracks[0].artists, ['Band']);
});

test('Google Takeout CSV: video ids only', async () => {
  const r = await parsePlaylistFile('Road trip.csv', buf('Video ID,Playlist Video Creation Timestamp\nabc123,2020-01-01T00:00:00+00:00\ndef456,2020-01-02T00:00:00+00:00\n'));
  assert.equal(r.format, 'takeout');
  assert.deepEqual(r.playlists, [{ id: 'Road trip', name: 'Road trip', tracks: [] }]);
  assert.deepEqual(r.videoIds?.get('Road trip'), ['abc123', 'def456']);
});

test('generic CSV: ; separator with BOM and case-insensitive headers', async () => {
  const r = await parsePlaylistFile('list.csv', buf('﻿ARTIST;Song;Album;Duration\nBand;Tune;Rec;200000\n'));
  assert.equal(r.format, 'csv');
  const t = r.playlists[0].tracks[0];
  assert.equal(t.title, 'Tune');
  assert.deepEqual(t.artists, ['Band']);
  assert.equal(t.album, 'Rec');
  assert.equal(t.key, normKey('Band', 'Tune'));
});

test('CSV: quoted field with newline, escaped quotes, CRLF', async () => {
  const r = await parsePlaylistFile('q.csv', buf('artist,title\r\nBand,"Line one\nline ""two"""\r\nOther,Plain\r\n'));
  assert.equal(r.playlists[0].tracks.length, 2);
  assert.equal(r.playlists[0].tracks[0].title, 'Line one\nline "two"');
  assert.equal(r.playlists[0].tracks[1].title, 'Plain');
});

test('M3U: EXTINF artist - title, path kept and used as key', async () => {
  const m3u = '#EXTM3U\n#EXTINF:215,Artist One - Song One\n/music/a/one.mp3\n#EXTINF:-1,No Artist Here\nC:\\music\\two.flac\n/music/bare.mp3\n';
  const r = await parsePlaylistFile('mix.m3u8', buf(m3u));
  assert.equal(r.format, 'm3u');
  assert.equal(r.playlists[0].name, 'mix');
  const [a, b, c] = r.playlists[0].tracks;
  assert.deepEqual([a.title, a.artists, a.durationMs, a.filePath, a.key], ['Song One', ['Artist One'], 215000, '/music/a/one.mp3', '/music/a/one.mp3']);
  assert.deepEqual([b.title, b.artists, b.durationMs], ['No Artist Here', [], null]);
  assert.equal(c.filePath, '/music/bare.mp3');
  assert.equal(c.key, '/music/bare.mp3');
});

test('M3U without header: path lines', async () => {
  const r = await parsePlaylistFile('x.txt', buf('/music/a.mp3\n/music/b.mp3\n'));
  assert.equal(r.format, 'm3u');
  assert.equal(r.playlists[0].tracks.length, 2);
});

test('XSPF', async () => {
  const xml = `<?xml version="1.0"?><playlist version="1" xmlns="http://xspf.org/ns/0/"><title>My &amp; Mix</title><trackList>
    <track><creator>Band</creator><title>Tune &lt;1&gt;</title><album>Rec</album><duration>180000</duration></track>
    <track><title>Solo</title><location>file:///m/solo.mp3</location></track></trackList></playlist>`;
  const r = await parsePlaylistFile('x.xspf', buf(xml));
  assert.equal(r.format, 'xspf');
  assert.equal(r.playlists[0].name, 'My & Mix');
  const [a, b] = r.playlists[0].tracks;
  assert.deepEqual([a.title, a.artists, a.album, a.durationMs, a.key], ['Tune <1>', ['Band'], 'Rec', 180000, normKey('Band', 'Tune <1>')]);
  assert.deepEqual([b.title, b.artists, b.filePath, b.key], ['Solo', [], 'file:///m/solo.mp3', 'file:///m/solo.mp3']);
});

test('XSPF: entities are not expanded', async () => {
  const xml = '<?xml version="1.0"?><!DOCTYPE playlist [<!ENTITY x "BOOM">]><playlist xmlns="http://xspf.org/ns/0/"><trackList><track><creator>A</creator><title>&x;</title></track></trackList></playlist>';
  const r = await parsePlaylistFile('e.xspf', buf(xml));
  assert.ok(!r.playlists[0].tracks.some((t) => t.title.includes('BOOM')));
});

test('JSPF: MusicBrainz recording identifier becomes mbid', async () => {
  const j = { playlist: { title: 'J', track: [
    { creator: 'Band', title: 'Tune', album: 'Rec', duration: 1000, identifier: ['https://musicbrainz.org/recording/b9ad642e-b012-41c7-b72a-42cf4911f9ff'] },
    { creator: 'B', title: 'Other' },
  ] } };
  const r = await parsePlaylistFile('x.jspf', buf(JSON.stringify(j)));
  assert.equal(r.format, 'jspf');
  assert.equal(r.playlists[0].name, 'J');
  assert.equal(r.playlists[0].tracks[0].mbid, 'b9ad642e-b012-41c7-b72a-42cf4911f9ff');
  assert.equal(r.playlists[0].tracks[0].durationMs, 1000);
  assert.equal(r.playlists[0].tracks[1].mbid, null);
});

test('detects by content, not extension', async () => {
  const r = await parsePlaylistFile('data.bin', buf(JSON.stringify({ playlists: [{ name: 'P', items: [{ track: { trackName: 'T', artistName: 'A', albumName: '', trackUri: 'u' } }] }] })));
  assert.equal(r.format, 'spotify-json');
  assert.equal((await parsePlaylistFile('lib.json', buf('artist,title\nA,T\n'))).format, 'csv');
});

test('unreadable input is a 400', async () => {
  await rejects('a.csv', Buffer.alloc(0));
  await rejects('a.csv', buf('  \n '));
  await rejects('a.csv', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]));
  await rejects('a.json', buf('{"foo": 1}'));
  await rejects('a.json', buf('{not json'));
  await rejects('a.csv', buf('hello,world\n1,2\n'));
});

test('more than 10,000 rows keeps the first 10,000 and flags truncated', async () => {
  let csv = 'artist,title\n';
  for (let i = 0; i < 10005; i++) csv += `A${i},T${i}\n`;
  const r = await parsePlaylistFile('big.csv', buf(csv));
  assert.equal(r.playlists[0].tracks.length, 10000);
  assert.equal(r.playlists[0].truncated, true);
  assert.equal(r.playlists[0].tracks[9999].title, 'T9999');
  const small = await parsePlaylistFile('s.csv', buf('artist,title\nA,T\n'));
  assert.ok(!small.playlists[0].truncated);
});

test('XSPF: hostile input stays fast', async () => {
  const head = '<?xml version="1.0"?><playlist xmlns="http://xspf.org/ns/0/"><trackList>';
  for (const unit of ['<!--', '<track>', '<track ', '<![CDATA[', '<!DOCTYPE [', '<title>']) {
    const b = buf(head + unit.repeat(Math.ceil(4_000_000 / unit.length)));
    const t0 = Date.now();
    try { await parsePlaylistFile('h.xspf', b); } catch (e: any) { assert.equal(e.statusCode, 400); }
    assert.ok(Date.now() - t0 < 1000, `${unit} took ${Date.now() - t0} ms`);
  }
});

test('XSPF: path-only entries are kept, titled from the file name and keyed by path', async () => {
  const xml = '<playlist xmlns="http://xspf.org/ns/0/"><trackList><track><location>file:///m/My%20Song.mp3</location></track></trackList></playlist>';
  const t = (await parsePlaylistFile('p.xspf', buf(xml))).playlists[0].tracks[0];
  assert.deepEqual([t.title, t.artists, t.key, t.filePath], ['My Song', [], 'file:///m/My%20Song.mp3', 'file:///m/My%20Song.mp3']);
});

test('Spotify JSON: same-named playlists get distinct ids', async () => {
  const pl = (n: string) => ({ name: n, items: [{ track: { trackName: 'T', artistName: 'A', albumName: '', trackUri: 'u' } }] });
  const r = await parsePlaylistFile('P.json', buf(JSON.stringify({ playlists: [pl('Mix'), pl('Other'), pl('Mix'), pl('Mix')] })));
  assert.deepEqual(r.playlists.map((p) => [p.id, p.name]), [['Mix', 'Mix'], ['Other', 'Other'], ['Mix#2', 'Mix'], ['Mix#3', 'Mix']]);
});

test('Exportify artists: ; separated, or , separated with \\, as an escaped comma', async () => {
  const head = 'Track URI,Track Name,Artist Name(s),Album Name,Duration (ms),ISRC\n';
  const r = await parsePlaylistFile('e.csv', buf(head + 'u1,T,"A;B, Jr",Al,1000,\nu2,T,"Tyler\\, The Creator,Frank Ocean",Al,1000,\n'));
  assert.deepEqual(r.playlists[0].tracks[0].artists, ['A', 'B, Jr']);
  assert.deepEqual(r.playlists[0].tracks[1].artists, ['Tyler, The Creator', 'Frank Ocean']);
});

test('generic CSV durations: ms header, seconds, clock times, big plain numbers', async () => {
  const d = async (header: string, v: string) => (await parsePlaylistFile('d.csv', buf(`artist,title,${header}\nA,T,${v}\n`))).playlists[0].tracks[0].durationMs;
  assert.equal(await d('duration_ms', '215000'), 215000);
  assert.equal(await d('Duration (ms)', '500'), 500);
  assert.equal(await d('duration', '215'), 215000);
  assert.equal(await d('duration', '3:35'), 215000);
  assert.equal(await d('duration', '1:02:03'), 3723000);
  assert.equal(await d('duration', '215000'), 215000);
  assert.equal((await d('duration', '')) ?? null, null);
});

test('Windows-1252 CSV is read; a binary file is still refused', async () => {
  const r = await parsePlaylistFile('x.csv', Buffer.concat([Buffer.from('artist,title\n'), Buffer.from([0x42, 0x65, 0x79, 0x6f, 0x6e, 0x63, 0xe9]), Buffer.from(',Halo\n')]));
  assert.equal(r.playlists[0].tracks[0].artists[0], 'Beyoncé');
  await rejects('x.csv', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]));
});

test('hostile files are read fast and their texts are cut: long blank runs in every format', async () => {
  const big = ' '.repeat(25_000_000);
  const files: [string, string][] = [
    ['csv.csv', `artist,title\nx,a${big}b\n`],
    ['m3u.m3u', `#EXTM3U\n#EXTINF:1${big}x\n/a.mp3\n`],
    ['m3u2.m3u', `#EXTM3U\n#EXTINF:1,${'1'.repeat(1_000_000)}\n/a.mp3\n`],
    ['xspf.xspf', `<playlist xmlns="http://xspf.org/ns/0/"><trackList><track><title>a${big}b</title></track></trackList></playlist>`],
  ];
  for (const [name, text] of files) {
    const t0 = performance.now();
    const r = await parsePlaylistFile(name, buf(text));
    const ms = performance.now() - t0;
    assert.ok(ms < 1000, `${name}: ${Math.round(ms)} ms`);
    const t = r.playlists[0].tracks[0];
    assert.ok(t.title.length <= 500 && t.artists.every((a) => a.length <= 500), `${name}: texts cut`);
  }
  // JSON reads one string in one step, so one this long is refused (see the "one huge string" test).
  await assert.rejects(parsePlaylistFile('json.json', buf(JSON.stringify({ tracks: [{ track: `a${big}b`, artist: 'x' }] }))), (e: any) => /too large or complex/.test(e.message));
  // The reviewer's 60 KB file (7.4 s before): instant.
  const t0 = performance.now();
  await parsePlaylistFile('evil.csv', buf(`artist,title\nx,a${' '.repeat(60_000)}b\n`));
  assert.ok(performance.now() - t0 < 200);
  // A file of nothing but 25 MB of blanks and a letter: refused quickly.
  const t1 = performance.now();
  await rejects('blank.csv', buf(`${big}x`));
  assert.ok(performance.now() - t1 < 1000);
});

test('a playlist in a file that is named "liked" is not taken for the liked list', async () => {
  const r = await parsePlaylistFile('x.csv', buf('Track name,Artist name,Album,Playlist name\nOne,Alpha,A1,liked\n'));
  assert.equal(r.playlists[0].id, 'liked#1');
  assert.equal(r.playlists[0].name, 'liked');
  const lib = await parsePlaylistFile('YourLibrary.json', buf(JSON.stringify({ tracks: [{ artist: 'A', album: 'B', track: 'T', uri: 'spotify:track:1' }] })));
  assert.equal(lib.playlists[0].id, 'liked');
  const takeout = await parsePlaylistFile('liked.csv', buf('Video ID,Playlist Video Creation Timestamp\nabc123,2020\n'));
  assert.equal(takeout.playlists[0].id, 'liked#1');
  assert.deepEqual(takeout.videoIds!.get('liked#1'), ['abc123']);
});

test('a ~20 MB export file never holds the event loop for 150 ms', async () => {
  const rows = ['Track name,Artist name,Album,Playlist name'];
  for (let i = 0; i < 200_000; i++) rows.push(`Some Song Title ${i} (Remastered 2011),Some Artist ${i % 997},Some Album ${i % 300} (Deluxe Edition),List ${i % 40}`);
  const b = buf(rows.join('\n'));
  rows.length = 0; // only the file is live while it is measured
  assert.ok(b.length > 18e6);
  const h = monitorEventLoopDelay({ resolution: 10 });
  h.enable();
  const t0 = performance.now();
  const r = await parsePlaylistFile('big.csv', b);
  const ms = performance.now() - t0;
  h.disable();
  const maxBlockMs = h.max / 1e6;
  console.log(`# ${(b.length / 1e6).toFixed(1)} MB CSV: ${Math.round(ms)} ms, longest event-loop block ${maxBlockMs.toFixed(1)} ms`);
  assert.equal(r.playlists.length, 40);
  assert.ok(maxBlockMs < 150, `event loop blocked ${maxBlockMs} ms`);
});

/**
 * Runs `fn` and returns the longest stretch the code ran between two of its own yields (pace.ts) and the longest
 * event-loop block seen. A GC pause or a busy machine can stretch one run, so a run over `limit` is tried again
 * (3 runs at most) and the best one is returned.
 */
async function bestOfRuns(fn: () => Promise<unknown>, limit = 150): Promise<{ slice: number; block: number }> {
  let best = { slice: Infinity, block: Infinity };
  for (let run = 0; run < 3; run++) {
    _resetLongestSlice();
    const h = monitorEventLoopDelay({ resolution: 10 });
    h.enable();
    await fn();
    h.disable();
    const got = { slice: _longestSlice(), block: h.max / 1e6 };
    if (Math.max(got.slice, got.block) < Math.max(best.slice, best.block)) best = got;
    if (Math.max(best.slice, best.block) < limit) break;
  }
  return best;
}

test('thousands of worst-case rows ("("×499, "ﷺ"×500, feat. and dash chains) never hold the event loop for 150 ms', async () => {
  const hostile = [
    (i: number) => [`a${i}`, '('.repeat(499)],
    (i: number) => [`${'ﷺ'.repeat(500)}${i}`, 'ﷺ'.repeat(500)],
    (i: number) => [`${'A feat. '.repeat(60)}${i}`, `${'x - '.repeat(120)}(${'[ft. '.repeat(90)}`],
    (i: number) => [`${' ('.repeat(249)}${i}`, `${'( - [ feat. '.repeat(45)}`],
  ];
  const csv = ['artist,title'];
  const m3u = ['#EXTM3U'];
  for (let i = 0; i < 6000; i++) {
    const [artist, title] = hostile[i % hostile.length](i);
    csv.push(`${artist.replace(/,/g, ' ')},${title.replace(/,/g, ' ')}`);
    m3u.push(`#EXTINF:200,${artist} - ${title}`, `/music/${i}.flac`);
  }
  for (const [name, text] of [['hostile.csv', csv.join('\n')], ['hostile.m3u', m3u.join('\n')]]) {
    const b = buf(text);
    let tracks = 0;
    const t0 = performance.now();
    const m = await bestOfRuns(async () => (tracks = (await parsePlaylistFile(name, b)).playlists[0].tracks.length));
    console.log(`# ${name} (${(b.length / 1e6).toFixed(1)} MB): ${Math.round(performance.now() - t0)} ms, longest slice ${m.slice.toFixed(1)} ms, longest block ${m.block.toFixed(1)} ms`);
    assert.equal(tracks, 6000);
    assert.ok(m.slice < 150, `${name}: ran ${m.slice} ms without a yield`);
    assert.ok(m.block < 150, `${name}: event loop blocked ${m.block} ms`);
  }
});

test('a file with more than 500 playlists: the first 500 are read and the result says so', async () => {
  const tmm = (n: number) => buf(`Track name,Artist name,Album,Playlist name\n${Array.from({ length: n }, (_, i) => `Song ${i},Artist,Album,List ${i}`).join('\n')}\n`);
  const json = (n: number) => buf(JSON.stringify({ playlists: Array.from({ length: n }, (_, i) => ({ name: `List ${i}`, items: [{ track: { trackName: 'One', artistName: 'A', trackUri: `spotify:track:${i}` } }] })) }));
  for (const [name, make] of [['tmm.csv', tmm], ['Playlist1.json', json]] as const) {
    const cut = await parsePlaylistFile(name, make(501));
    assert.equal(cut.playlists.length, 500, name);
    assert.equal(cut.playlists[499].name, 'List 499');
    assert.equal(cut.playlistsCut, 500, name);
    const whole = await parsePlaylistFile(name, make(500));
    assert.equal(whole.playlists.length, 500);
    assert.equal(whole.playlistsCut, undefined, name);
  }
});

test('JSON of hostile shapes is refused fast as "too large or complex"; large real exports are read, never holding the event loop for 150 ms', async () => {
  const many = (unit: string, n: number) => buf(`[${Array(n).fill(unit).join(',')}]`);
  const hostile: [string, Buffer][] = [
    ['8M {}', many('{}', 8e6)],
    ['8M []', many('[]', 8e6)],
    ['3M {"a":1}', many('{"a":1}', 3e6)],
    ['12M zeros', buf(`{"playlists":[${Array(12e6).fill('0').join(',')}]}`)],
    ['one object, 2M keys', buf(`{${Array.from({ length: 2e6 }, (_, i) => `"k${i}":0`).join(',')}}`)],
    ['100,000 levels deep', buf(`${'['.repeat(1e5)}${']'.repeat(1e5)}`)],
  ];
  for (const [what, b] of hostile) {
    const t0 = performance.now();
    const m = await bestOfRuns(() => assert.rejects(parsePlaylistFile('x.json', b), (e: any) => e.statusCode === 400 && e.message === "Couldn't read this file: it's too large or complex", what));
    console.log(`# ${what} (${(b.length / 1e6).toFixed(1)} MB): refused in ${Math.round(performance.now() - t0)} ms, longest slice ${m.slice.toFixed(1)} ms, longest block ${m.block.toFixed(1)} ms`);
    assert.ok(m.slice < 150 && m.block < 150, `${what}: ${JSON.stringify(m)}`);
  }
  // Under the limits, entries that aren't playlists are walked in slices too.
  const zeros = buf(`{"playlists":[${Array(2.5e6).fill('0').join(',')}]}`);
  const mz = await bestOfRuns(() => parsePlaylistFile('zeros.json', zeros).then(() => undefined, () => undefined));
  assert.ok(mz.slice < 150 && mz.block < 150, `2.5M zeros: ${JSON.stringify(mz)}`);
  // Objects that each have their own keys (a new hidden class each for JSON.parse: seconds) are read in slices.
  const keys = buf(`[${Array.from({ length: 20_000 }, (_, j) => `{${Array.from({ length: 100 }, (_, i) => `"k${j * 100 + i}":0`).join(',')}}`).join(',')}]`);
  const mk = await bestOfRuns(() => assert.rejects(parsePlaylistFile('keys.json', keys), (e: any) => /not a playlist export/.test(e.message)));
  assert.ok(mk.slice < 150 && mk.block < 150, `distinct keys: ${JSON.stringify(mk)}`);

  const library = buf(JSON.stringify({ tracks: Array.from({ length: 20_000 }, (_, i) => ({ artist: `Artist ${i}`, album: `Album ${i % 500}`, track: `Track ${i}`, uri: `spotify:track:${String(i).padStart(22, '0')}` })), albums: [], artists: [] }));
  const lists = buf(JSON.stringify({ playlists: Array.from({ length: 500 }, (_, p) => ({ name: `List ${p}`, lastModifiedDate: '2024-01-01', description: null, numberOfFollowers: 0,
    items: Array.from({ length: 100 }, (_, i) => ({ track: { trackName: `Song ${i}`, artistName: `Artist ${i}`, albumName: `Album ${i}`, trackUri: `spotify:track:${String(p * 100 + i).padStart(22, '0')}` }, episode: null, localTrack: null, audiobook: null, addedDate: '2024-01-01' })) })) }));
  for (const [what, b, check] of [
    ['YourLibrary.json, 20,000 songs', library, (r: any) => assert.equal(r.playlists[0].tracks.length, 20_000 > 10_000 ? 10_000 : 20_000)],
    ['Playlist1.json, 500 × 100 songs', lists, (r: any) => assert.equal(r.playlists.length, 500)],
  ] as const) {
    let r: any;
    const t0 = performance.now();
    const m = await bestOfRuns(async () => (r = await parsePlaylistFile(what.startsWith('Your') ? 'YourLibrary.json' : 'Playlist1.json', b)));
    console.log(`# ${what} (${(b.length / 1e6).toFixed(1)} MB): read in ${Math.round(performance.now() - t0)} ms, longest slice ${m.slice.toFixed(1)} ms, longest block ${m.block.toFixed(1)} ms`);
    check(r);
    assert.ok(m.slice < 150 && m.block < 150, `${what}: ${JSON.stringify(m)}`);
  }
});

test('JSON is read as JSON.parse reads it; "__proto__" is only a key', async () => {
  const { parseJsonPaced } = await import('../src/services/playlistImport/json.ts');
  const plain = (v: any): any => (Array.isArray(v) ? v.map(plain) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v);
  for (const s of ['0', '-1.5e3', '"a\\n\\u00e9\\"b\\\\\\/"', '[]', '{}', '[1,[2,[3,{}]],{"a":[]}]', ' { "a" : 1 , "b" : [ true , false , null ] } ', '{"a":1,"a":2}', '"\\ud83d\\ude00 x"']) {
    assert.deepEqual(plain(await parseJsonPaced(s)), JSON.parse(s), s);
  }
  const o: any = await parseJsonPaced('{"__proto__":{"polluted":1}}');
  assert.equal(({} as any).polluted, undefined);
  assert.deepEqual(Object.keys(o), ['__proto__']);
  for (const bad of ['', '[', '[1,]', '{"a":1,}', '{a:1}', '[1 2]', '"abc', '{"a" 1}', '01', '[1]x', '{,}', '[tru]', '"\\x"', '"\\u12"']) {
    await rejects('x.json', buf(bad.startsWith('[') || bad.startsWith('{') ? bad : `[${bad}]`));
  }
});

/** Runs `fn` with a 1 ms ticker going and returns the longest gap between ticks (the event loop's longest block). */
async function longestGap(fn: () => Promise<unknown>): Promise<number> {
  let gap = 0;
  let last = performance.now();
  const tick = setInterval(() => {
    const t = performance.now();
    gap = Math.max(gap, t - last);
    last = t;
  }, 1);
  try {
    await fn();
    await new Promise((r) => setTimeout(r, 5));
  } finally {
    clearInterval(tick);
  }
  return gap;
}

test('JSON with one huge string or run of whitespace is refused as "too large or complex" without holding the event loop', async () => {
  const MB25 = 25 * 1024 * 1024 - 64;
  const shapes: [string, string][] = [
    ['a 4.3M-character title', `{"tracks":[{"track":"${'A'.repeat(4_300_000)}"}]}`],
    ['13M escaped backslashes', `{"tracks":[{"track":"${'\\\\'.repeat(6_500_000)}"}]}`],
    ['one plain 25 MB string', `{"playlists":"${'x'.repeat(MB25)}"}`],
    ['25 MB of spaces', `[1,${' '.repeat(MB25)}1]`],
  ];
  for (const [what, text] of shapes) {
    const b = buf(text);
    // A GC pause or a busy machine can stretch one run: the best of up to 3 runs counts.
    let best = Infinity;
    for (let run = 0; run < 3 && best >= 150; run++) {
      best = Math.min(best, await longestGap(() => assert.rejects(parsePlaylistFile('x.json', b), (e: any) => e.statusCode === 400 && e.message === "Couldn't read this file: it's too large or complex", what)));
    }
    console.log(`# ${what} (${(b.length / 1e6).toFixed(1)} MB): longest block ${best.toFixed(1)} ms`);
    assert.ok(best < 150, `${what}: event loop blocked ${best} ms`);
  }
});

test('JSON strings: raw control characters are refused as JSON.parse does; strings over 65,536 characters are cut', async () => {
  for (const bad of ['["a\nb"]', '["a\tb"]', '["\u0001"]', '{"a\u001f":1}']) await rejects('x.json', buf(bad));
  const { parseJsonPaced } = await import('../src/services/playlistImport/json.ts');
  assert.equal(((await parseJsonPaced(`["${'é'.repeat(70_000)}"]`)) as string[])[0].length, 65_536);
  assert.equal(((await parseJsonPaced(`["${'\\n'.repeat(70_000)}"]`)) as string[])[0].length, 65_536);
});

test('JSON strings full of escapes keep only their text: 961 strings of 13,000 "\\n" hold ~12 MB, as with JSON.parse', async () => {
  const { setFlagsFromString } = await import('node:v8');
  const { runInNewContext } = await import('node:vm');
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  const { parseJsonPaced } = await import('../src/services/playlistImport/json.ts');
  const text = `[${Array(961).fill(`"${'\\n'.repeat(13_000)}"`).join(',')}]`;
  gc();
  const before = process.memoryUsage().heapUsed;
  const gap = await longestGap(async () => {
    const v = (await parseJsonPaced(text)) as string[];
    gc();
    const grew = (process.memoryUsage().heapUsed - before) / 2 ** 20;
    console.log(`# 961 × 13,000 escapes (${(text.length / 1e6).toFixed(1)} MB): result holds ${grew.toFixed(0)} MB`);
    assert.equal(v.length, 961);
    assert.equal(v[0], '\n'.repeat(13_000));
    assert.ok(grew < 100, `the result holds ${grew} MB`);
  });
  console.log(`# … longest block ${gap.toFixed(1)} ms (a forced GC included)`);
});
