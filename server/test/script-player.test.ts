import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { Player } from '../../scripts/lib/player.mjs';
import { until } from '../../scripts/lib/programs.mjs';

/* The player of the scripts (conversion-rig.mjs, sharing-evening.mjs, worker-whole-way.mjs) at the end of a film. It has to do what the web app does: an
   error of the web app is one here. After a skip into the last part it is stricter: the web app ends the film there. And what it takes for proof that a film is
   still being made.
   The films here are lists of short parts from a server that is none. */

/** Plays a film whose list has parts of these lengths (seconds), of which the server says from `endsBefore` on that the film has ended before them. */
async function play(t: TestContext, lengths: number[], endsBefore: number, from = 0, transcodes?: string) {
  const asked: number[] = [];
  const films = http.createServer((req, res) => {
    const part = req.url!.match(/seg(\d+)\.ts$/)?.[1];
    if (part === undefined) return void res.end(['#EXTM3U', ...lengths.map((s, n) => `#EXTINF:${s.toFixed(3)},\nseg${n}.ts`), '#EXT-X-ENDLIST', ''].join('\n'));
    asked.push(Number(part));
    if (Number(part) < endsBefore) return void res.end('a part');
    res.writeHead(416).end(JSON.stringify({ error: 'past_end', message: 'The film has ended before this part', statusCode: 416 }));
  });
  await new Promise<void>((resolve) => films.listen(0, '127.0.0.1', resolve));
  const info = { sessionId: 'one', itemId: 'film', isHls: true, method: 'transcode', url: '/list.m3u8', durationMs: lengths.reduce((all, s) => all + s, 0) * 1000 };
  const server = {
    base: `http://127.0.0.1:${(films.address() as AddressInfo).port}`, items: { Film: 'film' }, transcodes, folders: () => (transcodes ? fs.readdirSync(transcodes) : []), isFrom: () => true,
    call: async (_method: string, route: string) => (route === '/playback/film' ? info : null),
  };
  const p = new Player(server, 'viewer', { headers: {} });
  t.after(async () => {
    await p.close();
    films.closeAllConnections();
    films.close();
  });
  await p.play('Film', from);
  return { p, asked };
}

test('a film that ends just before its last part, as its file is a hair longer than its picture, ends there: no error, no stop, and nobody asks again', async (t) => {
  const { p, asked } = await play(t, [30, 30, 30, 0.4], 3, 89.2);
  await until(() => p.dead || p.position > 89.95, 10, 'the end of the picture');
  // (Time for a stop to be noticed, and for the part to be asked for again.)
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual([p.errors, p.dead, p.stops().stops], [[], false, 0]);
  assert.deepEqual(asked, [2, 3]);
});

test('a film that the server ends any earlier has lost what its viewer was to see: that stays an error', async (t) => {
  for (const [lengths, endsBefore] of [[[0.3, 0.3, 0.3, 0.4], 2], [[0.3, 0.3, 0.3, 0.9], 3]] as const) {
    const { p } = await play(t, [...lengths], endsBefore);
    await until(() => p.dead, 10, 'the error');
    assert.match(p.errors.map((e: { what: string }) => e.what).join('\n'), new RegExp(`^part ${endsBefore}: 416 .*past_end.*\nERROR SCREEN$`));
  }
});

test('that a film goes on being made shows only when a part is seen that nobody could have begun before', async (t) => {
  const transcodes = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-made-'));
  t.after(() => fs.rmSync(transcodes, { recursive: true, force: true }));
  // (It was there before the film, so it isn't the film's.)
  fs.mkdirSync(path.join(transcodes, 'another'));
  fs.writeFileSync(path.join(transcodes, 'another', 'seg7.ts'), '');
  const { p } = await play(t, Array(8).fill(0.4), 8, 0, transcodes);
  assert.throws(() => p.sureToBeNew(), /no part of it is there/, 'nobody looks at an empty folder and is content');

  fs.mkdirSync(path.join(transcodes, 'one'));
  for (const name of ['seg0.ts', 'seg1.ts', 'seg2.ts', 'seg3.ts.tmp', 'list.m3u8']) fs.writeFileSync(path.join(transcodes, 'one', name), '');
  // Three are made. The fourth can be under way, so it is the one after that.
  const part = p.sureToBeNew();
  assert.equal(part, 4);
  await p.watchPart(part);
  assert.ok(p.position >= 1.9 && p.position < 2.6, `shown to ${p.position} s, and the part ends at 2 s`);
  // What was shown before counts at once.
  const at = p.position;
  await p.watchPart(1);
  assert.ok(p.position - at < 0.2);

  for (const n of [3, 4, 5, 6]) fs.writeFileSync(path.join(transcodes, 'one', `seg${n}.ts`), '');
  assert.throws(() => p.sureToBeNew(), /all but made/, 'nothing that is shown from here on proves anything');
});

test('a last part that is refused while the one before it is missing stays an error: nothing shows that the film was played to there (the web app is content with it)', async (t) => {
  const { p } = await play(t, [30, 30, 30, 0.4], 3);
  await until(() => p.loaded.size === 1 && p.inHand() > 0, 10, 'the first part');
  void p.skip(90.1, 5);
  await until(() => p.dead, 10, 'the error');
  assert.equal(p.errors.at(-1).what, 'ERROR SCREEN');
});
