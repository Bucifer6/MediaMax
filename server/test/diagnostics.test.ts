// What the diagnostics file says of everybody who converts films: by it one can see why a film went where it did. (That no secret is in
// the file: help.test.ts. Each administrator gets one file every 30 seconds.)
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PlaybackInfo } from '@mediamax/shared';

const { db } = await import('../src/db.ts');
const { buildApp } = await import('../src/app.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { cardsOf, forgetCards, setAside } = await import('../src/services/cardsAside.ts');
const { filmShows } = await import('../src/services/deviceSpeed.ts');
const { getSession, stopAllSessions } = await import('../src/services/playback.ts');
const { filmWork } = await import('../src/services/transcoder.ts');
const { readZip } = await import('../src/util/zip.ts');
const { FULL_HD, UHD_HDR, card, helper, processor, takesPlace, thisServer } = await import('./computers.ts');
const { removeAll } = await import('./film-fake.ts');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-diagnostics-'));
const app = await buildApp();
after(async () => {
  stopAllSessions();
  await app.close();
  await removeAll(root);
});

let admins = 0;
/** The file as an administrator gets it who hasn't had one yet: its parts by name. */
async function download() {
  const { id } = await createUser({ username: `diagnostics-${++admins}`, password: 'pw-123456', isAdmin: true });
  const { token } = issueToken(id, { deviceId: `diagnostics-${admins}`, deviceName: 'test', platform: 'web' });
  const res = await app.inject({ url: '/api/v1/admin/diagnostics.zip', headers: { authorization: `Bearer ${token}` } });
  assert.equal(res.statusCode, 200, res.body);
  return new Map([...readZip(res.rawPayload)].map(([name, content]) => [name, content.toString('utf8')]));
}
const conversions = async () => JSON.parse((await download()).get('conversions.json')!);

test('it says how fast each device is, by its test and as films have shown, and of each computer how fast its line is and how it is doing', async (t) => {
  thisServer(t, [processor({ fullHd: 2.4 })], { maxConcurrent: 3 });
  const pc = helper(t, 'Garage PC', [processor({ threads: 8, fullHd: 4.8 }), card({ fullHd: 10, hdr4k: 3 })], { use: 'busy', mbps: 940, guest: { freeMemory: 6e9 } });
  const away = helper(t, 'Attic PC', [processor()], { use: 'auto' });
  away.leaves();
  const [its, itsCard] = pc.entries();
  filmShows(its, filmWork(FULL_HD, its), 4, '/films/one.mkv');
  filmShows(its, filmWork(FULL_HD, its), 4.2, '/films/two.mkv');
  filmShows(itsCard, filmWork(UHD_HDR, itsCard), 2.5, '/films/three.mkv');
  takesPlace(t, itsCard);

  const { byRule, server, computers } = await conversions();
  assert.equal(byRule, true);
  const { devices: own, ...here } = server;
  assert.deepEqual(here, { conversions: 0, limit: 3, lineMbps: null });
  const figure = (times: number) => ({ times, at: '2026-12-28T05:00:00.000Z', others: 0 });
  assert.deepEqual(own, [{ device: 'local:cpu', method: 'none', name: 'CPU (a processor, 4 threads)', works: true, aside: false, speed: { fullHd: figure(2.4) }, films: [] }]);

  assert.deepEqual(computers.map((c: { name: string }) => c.name), ['Garage PC', 'Attic PC']);
  const [{ devices, line, ...garage }, attic] = computers;
  assert.deepEqual(garage, {
    id: pc.id, name: 'Garage PC', version: 't', platform: 'linux', state: 'converting', films: 1,
    use: 'busy', reachable: true, takesNew: true, onlyWhenBusy: 'chosen', free: 1, freeMemory: 6e9,
  });
  assert.deepEqual([line.down, line.up], [940, 940]);
  const [cpu, gpu] = devices;
  assert.deepEqual([cpu.device, cpu.speed.fullHd.times], [`worker:${pc.id}:cpu`, 4.8]);
  assert.deepEqual(cpu.films.map((f: { work: { size: number }; values: number[] }) => [f.work.size, f.values]), [[1080, [4, 4.2]]]);
  assert.deepEqual([gpu.device, gpu.speed.fullHd.times, gpu.speed.hdr4k.times], [`worker:${pc.id}:pci:1`, 10, 3]);
  assert.deepEqual(gpu.films.map((f: { work: { hdr: boolean }; values: number[] }) => [f.work.hdr, f.values]), [[true, [2.5]]]);
  assert.deepEqual([attic.state, attic.reachable, attic.line, attic.devices[0].speed], ['away', false, null, null]);
  assert.ok(Date.parse(attic.since) > Date.now() - 60_000, `away since ${attic.since}`);
});

test('a card that is set aside, one that doesn\'t work, and a computer that has sent no hardware report yet', async (t) => {
  thisServer(t, [processor(), card({ key: 'pci:7' }), card({ hw: 'vaapi', key: 'pci:8', works: false, error: 'No capable devices found' })]);
  t.after(() => forgetCards(''));
  setAside({ key: 'local:pci:7', hwAccel: 'nvenc', deviceKey: 'pci:7', name: 'Card', driverVersion: null, pciId: null, why: 'failed', film: null, reportRanAt: null, computer: null });
  const pc = helper(t, 'New PC', []);
  const { server, computers } = await conversions();
  assert.deepEqual(server.devices.map(({ device, works, aside }: Record<string, unknown>) => [device, works, aside]), [['local:cpu', true, false], [`${cardsOf(null)}pci:7`, true, true], ['local:pci:8', false, false]]);
  assert.deepEqual(computers.map(({ id, use, devices }: Record<string, unknown>) => [id, use, devices]), [[pc.id, null, []]]);
});

test('it says where the last films went and why, but names neither a film nor who watches it', async (t) => {
  const [title, viewer] = ['PLANTtitle', 'PLANTviewer'];
  thisServer(t, [processor({ fullHd: 2.4 })]);
  const pc = helper(t, 'Garage PC', [processor({ fullHd: 4.8 }), card({ fullHd: 10 })], { use: 'auto' });
  const now = new Date().toISOString();
  const file = path.join(root, `${title} (2001).mkv`);
  fs.writeFileSync(file, 'a film');
  db.insert('libraries', { id: 'diagnostics-lib', name: 'Films', type: 'movies', paths: '[]', created_at: now });
  db.insert('items', { id: 'diagnostics-1', library_id: 'diagnostics-lib', type: 'movie', title, sort_title: title, duration_ms: 7_200_000, added_at: now, updated_at: now });
  db.insert('media', {
    id: 'diagnostics-1-m', item_id: 'diagnostics-1', path: file, duration_ms: 7_200_000, size: 6, mtime: 0, probed_at: now, container: 'mkv', bitrate: 8000, hdr: 0, video_range: 'null', subs: '[]', audio: '[]',
    width: 1920, height: 1080, video_codec: 'vc1',
  });
  const { id } = await createUser({ username: viewer, password: 'pw-123456' });
  const { token } = issueToken(id, { deviceId: 'diagnostics-player', deviceName: `${viewer}'s TV`, platform: 'web' });
  const started = await app.inject({
    method: 'POST', url: '/api/v1/playback/diagnostics-1', headers: { authorization: `Bearer ${token}` }, payload: { startMs: 0, deviceProfile: { videoCodecs: ['h264'], containers: ['mp4'], audioCodecs: ['aac'] } },
  });
  assert.equal(started.statusCode, 200, started.body);
  const [, itsCard] = pc.entries();
  filmShows(itsCard, filmWork(FULL_HD, itsCard), 9, file);

  const files = await download();
  const said = files.get('conversions.json')!;
  const { computers, lastChoices } = JSON.parse(said);
  const { at, ...last } = lastChoices.at(-1);
  assert.deepEqual(last, { id: getSession((started.json() as PlaybackInfo).sessionId)!.job!.id, to: 'Garage PC · NVIDIA GeForce RTX 3060', toSpare: 10, why: 'comfortable' });
  assert.ok(Date.parse(at) >= Date.parse(now), `chosen at ${at}`);
  assert.deepEqual([computers[0].films, computers[0].devices[1].films[0].values], [1, [9]], 'the film plays there, and has shown something');
  // (This server knows both, by these very words.)
  const film = await app.inject({ url: '/api/v1/items/diagnostics-1', headers: { authorization: `Bearer ${token}` } });
  assert.deepEqual([film.json().title, getSession((started.json() as PlaybackInfo).sessionId)!.ctx.user.displayName], [title, viewer]);
  for (const word of [title, viewer, root]) assert.ok(!said.includes(word), `${word} is in conversions.json`);
  assert.match(files.get('README.txt')!, /^conversions\.json /m);
});

test('whoever is about to share the file reads in it that its logs can name films and who watched them', async () => {
  const readme = (await download()).get('README.txt')!;
  assert.match(readme, /^logs\/ .*titles of films and names of viewers/m);
  assert.match(readme.split('\n').at(-1)!, /titles of films.* names of viewers/);
});
