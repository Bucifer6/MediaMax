// The app plays the file of a film the server chose and follows it: what a start asks for (src/player/playbackBody.ts),
// what comes after a failure (failurePolicy.ts with fileFollow.ts), and that everything about the picture on screen names
// the file that plays. The rules themselves (fileFollow.ts, filmStart.ts) are the web player's: tested in web/test. The
// app's evening against the real server: server/test/file-choice-apps.test.ts. Run: npm test in apps/mobile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { failureAction } from '../src/player/failurePolicy.ts';
import { fileAnswered, fileFailed, fileFields, fileGone, fileShown, fileStopped, mainLeft, newFollow } from '../src/player/fileFollow.ts';
import { linkedTracks } from '../src/player/filmStart.ts';
import { DRAWN_SUBTITLES, videoPlaybackBody } from '../src/player/playbackBody.ts';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const screen = read('../src/player/VideoPlayerScreen.tsx');
const route = read('../app/player/[id].tsx');

const deviceProfile = { maxBitrate: null, videoCodecs: ['h264'] };
const body = (o = {}) => videoPlaybackBody({ startMs: 0, file: fileFields(newFollow(), 'start'), burn: false, auto: true, measuredBps: 50e6, deviceProfile, comforts: { audioProcessing: { nightMode: true } }, ...o });
/** What the title page prepares and what the player asks for, as warmup.ts and VideoPlayerScreen.tsx fill them in. */
const prepare = (mediaId) => body({ file: fileFields(newFollow({ picked: mediaId }), 'start') });
const play = ({ mediaId, from, audio, sub } = {}) => body({ file: fileFields(newFollow({ picked: mediaId, from, audio, subtitle: sub === 'off' ? null : sub }), 'start') });

/* ------------------------------ what a start asks for ------------------------------ */

test('Play asks for exactly what the title page had prepared', () => {
  assert.deepEqual(play(), prepare());
  assert.deepEqual(play({ mediaId: 'v2' }), prepare('v2'));
});

test('nothing picked: no file and no numbers, but the server may choose', () => {
  // Continue watching and the next episode: the list doesn't say which files a title has.
  assert.deepEqual(play(), {
    startMs: 0, tracksFrom: 'none', subtitleStreamIndex: null, subtitleFormats: ['srt', 'vtt', 'ass'], deviceProfile,
    audioProcessing: { nightMode: true }, adaptive: true, measuredBandwidth: 50_000,
  });
  assert.equal(body({ startMs: undefined }).startMs, undefined, '0 would be the beginning: the server resumes');
  const fixed = body({ auto: false });
  assert.ok(!('adaptive' in fixed) && !('measuredBandwidth' in fixed));
});

test('picked on the title page: the version by its id, tracks with the file they were listed for', () => {
  for (const b of [prepare('v2'), play({ mediaId: 'v2' })]) assert.equal(b.mediaId, 'v2');
  const { mediaId, tracksFrom, audioStreamIndex, subtitleShown } = play({ from: 'm', audio: 0, sub: 4 });
  assert.deepEqual([mediaId, tracksFrom, audioStreamIndex, subtitleShown], [undefined, 'm', 0, 4]);
  assert.equal(play({ from: 'm', sub: 'off' }).subtitleShown, null);
});

test('a subtitle the app can\'t draw is asked for in the picture, by its number in the file it was listed for', () => {
  const listed = {
    id: 'm', audioStreams: [{ index: 0 }, { index: 1 }],
    subtitleStreams: [{ index: 2, codec: 'subrip' }, { index: 3, codec: 'dvd_subtitle' }, { index: 4, codec: 'hdmv_pgs_subtitle' }, { index: 5, codec: 'dvb_subtitle' }, { index: 6, codec: 'ass' }],
  };
  const asked = (sub, audio) => {
    const { follow, burn } = linkedTracks(listed, audio, sub, DRAWN_SUBTITLES);
    const b = body({ file: fileFields(follow, 'start'), burn });
    return [b.audioStreamIndex, b.subtitleShown, b.subtitleStreamIndex, b.burnSubtitles];
  };
  for (const n of [3, 4, 5]) assert.deepEqual(asked(n, 0), [0, n, n, true]);
  for (const n of [2, 6]) assert.deepEqual(asked(n, 1), [1, n, null, undefined]);
  assert.deepEqual(asked('off'), [undefined, null, null, undefined]);
  assert.deepEqual(linkedTracks(undefined, 1, 3, DRAWN_SUBTITLES), { follow: newFollow(), burn: false }, 'the file is gone: its numbers mean nothing');
});

/* ------------------------------ a file that fails ------------------------------ */

/** VideoPlayerScreen.tsx: each stop of a film's stream (a 'picture' or 'nothing' shown) or of its start (`stream_failed`). */
const evening = (first, stops, reconnects = 5) => {
  let f = first;
  const shown = new Set();
  const asked = [];
  for (const stop of stops) {
    const refused = stop === 'refused';
    if (!refused) {
      f = fileAnswered(f, { mediaId: fileFields(f, 'carry').mediaId, mainFile: { mediaId: 'm', bitrate: null, speedOnly: false } });
      if (stop === 'picture') shown.add(f.playing);
      f = fileStopped(stop === 'picture' ? fileShown(f) : f);
    }
    const action = failureAction({
      source: refused ? 'request' : 'player', played: shown.has(fileFields(f, 'carry').mediaId), streamFailed: refused, canPlayOther: fileFailed(f) !== null,
      gone: fileGone(f), mainLeft: mainLeft(f), liveNow: false, offline: false, casting: false, reencoded: false, copyPlayed: false, take: () => reconnects-- > 0,
    });
    if (action === 'otherFile') f = fileFailed(f);
    const { mediaId, forceTranscode } = fileFields(f, 'carry');
    asked.push(action === 'fail' ? 'the message' : `${mediaId}${forceTranscode ? ' converted' : ''}`);
  }
  return asked;
};
const copy = fileAnswered(newFollow(), { mediaId: 'c', mainFile: { mediaId: 'm', bitrate: null, speedOnly: false } });

test('a copy that never shows a picture: the main file, that one converted, then the message', () => {
  assert.deepEqual(evening(copy, ['nothing', 'nothing', 'nothing']), ['m', 'm converted', 'the message']);
  assert.deepEqual(evening(copy, ['refused', 'refused', 'refused']), ['m', 'm converted', 'the message']);
});

test('a copy that disappears while it plays: its own stream first, then the main file', () => {
  assert.deepEqual(evening(copy, ['picture', 'nothing', 'nothing', 'picture', 'nothing']), ['c', 'c', 'm', 'm', 'm'], 'played as it is: the address gives 404');
  assert.deepEqual(evening(copy, ['picture', 'refused']), ['c', 'm'], 'repackaged: the server can\'t start it');
});

test('a dropped connection keeps the file; the message when no reconnect is left', () => {
  assert.deepEqual(evening(copy, ['picture', 'nothing', 'picture', 'nothing', 'picture'], 4), ['c', 'c', 'c', 'c', 'the message']);
});

/* ------------------------------ wiring ------------------------------ */

const between = (text, from, to) => {
  const at = text.indexOf(from);
  assert.ok(at >= 0, from);
  return text.slice(at, text.indexOf(to, at));
};

test('wiring: the warm-up and the player build the same request', () => {
  const warmup = read('../src/player/warmup.ts');
  assert.match(warmup, /return videoPlaybackBody\(\{/);
  assert.match(warmup, /videoPlaybackRequest\(\{ file: fileFields\(newFollow\(\{ picked: mediaId \}\), 'start'\), /);
  assert.match(screen, /videoPlaybackRequest\(\{\s*startMs, file: fileFields\(follow\.current, /);
  assert.doesNotMatch(read('../src/player/playbackBody.ts'), /^import (?!type)/m, 'type imports only: the server\'s test loads it');
});

test('wiring: the tracks picked on the title page go with the file it listed, through the intros too', () => {
  assert.match(read('../src/screens/detail/VideoDetail.tsx'), /from: m\?\.id/);
  assert.match(read('../src/utils/nav.ts'), /q\.set\('from', opts\.from\)/);
  assert.match(route, /const tracks = \{[^\n]*\.\.\.\(from \? \{ from \} : \{\}\)/);
  for (const name of ['VibeEngineScreen', 'ExternalPlayerScreen']) assert.match(read(`../src/player/${name}.tsx`), /\.\.\.fileFields\(newFollow\(\{ picked: mediaId[^\n]*\}\), 'start'\),/, name);
});

test('wiring: only Play, casting, coming back from it and a quality let the server choose; the rest carries on', () => {
  assert.equal([...screen.matchAll(/kind: 'start'/g)].length, 5);
  assert.match(between(screen, 'if (casting === wasCasting.current) return;', '}, [casting]);'), /castLoadRef\.current\(resumeAt\(\), \{ kind: 'start' \}\)[\s\S]*load\(resumeAt\(\), \{ kind: 'start', paused: true \}\)/);
  assert.equal([...between(screen, 'const selectQuality = (', '\n  };').matchAll(/kind: 'start'/g)].length, 2);
  for (const name of ['const retry = (', 'const recover = (', 'const selectAudio = (', 'const seekTo = ']) assert.doesNotMatch(between(screen, name, '\n  }'), /kind:/, name);
});

test('wiring: every pick of a sound track or subtitle is remembered with the file it is a number of', () => {
  assert.match(between(screen, 'const selectAudio = (', '\n  };'), /fileTracks\(follow\.current, \{ audio: index \}\);[\s\S]*player\.audioTrack = /, 'also when the player switches by itself');
  assert.match(between(screen, 'const selectSub = (', '\n  };'), /fileTracks\(follow\.current, \{ subtitle: /);
});

test('wiring: what follows the picture names the file that plays', () => {
  assert.match(between(screen, 'const trickplay = useTrickplay(', '\n  });'), /mediaId: info\?\.mediaId,/);
  assert.match(read('../src/player/Trickplay.tsx'), /api\.trickplay\(itemId, mediaId, ctrl\.signal\)[\s\S]*\}, \[itemId, mediaId, /);
  assert.match(screen, /`\/songid\/items\/\$\{encodeURIComponent\(target\.itemId\)\}`, \{ [^\n]*mediaId: info\?\.mediaId \}/);
  assert.match(between(screen, 'getState: () => {', '\n        },'), /mediaId: /);
  assert.match(between(read('../src/state/remote.tsx'), 'function sameState(', '\n}'), /mediaId/);
  assert.match(screen, /<OnlineSubtitlesSheet [^\n]*mediaId=\{info\?\.mediaId\}/);
  const sheet = read('../src/player/OnlineSubtitlesSheet.tsx');
  assert.match(sheet, /api\.searchSubtitles\(itemId, langs, mediaId\)/);
  assert.match(sheet, /api\.downloadSubtitle\(itemId, \{ [^\n]*mediaId \}\)/);
  const client = read('../src/api/client.ts');
  assert.match(between(client, 'searchSubtitles(', '\n  }'), /mediaId/);
  assert.match(between(client, 'downloadSubtitle(', '\n  }'), /mediaId/);
});

test('wiring: a seek on a Chromecast asks for a new stream where the one it plays doesn\'t reach', () => {
  assert.match(between(screen, 'const castSeek = ', '\n  };'), /streamHas\(/);
  assert.match(between(screen, 'const seekTo = ', '\n  );'), /if \(castingRef\.current\) \{\s*castSeekRef\.current\(target\);/);
});

test('wiring: the answer or error of a load that was replaced says nothing about the film', () => {
  assert.match(between(screen, 'const load = useCallback(', '\n  );'), /await answerOf\(api\.playback\([\s\S]*\} catch \(e\) \{\s*if \(gen !== loadGen\.current\) return;/);
  const cast = between(screen, 'castLoadRef.current = async (', '\n  };');
  assert.match(cast, /const gen = \+\+loadGen\.current;[\s\S]*await answerOf\([\s\S]*\} catch \(e\) \{\s*if \(stale\(\)\) return;/);
});

test('the shared rules are the web player\'s', () => {
  for (const f of ['fileFollow.ts', 'filmStart.ts']) assert.equal(read(`../src/player/${f}`), read(`../../../shared/src/${f}`), `${f}: run npm run sync-types`);
});
