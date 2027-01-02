// The computers that an administrator has approved (workers/computers.ts), beside those that were paired by the command: each kind in a row of its own, both
// the same for whoever asks about a computer (workers/registry.ts), and what Approve and Remove change.
import { test, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { TranscodeWorkerInfo } from '@mediamax/shared';

const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { createApiKey, createUser, issueToken } = await import('../src/services/auth.ts');
const { getKv, kvVersion, setKv } = await import('../src/services/settings.ts');
const computers = await import('../src/services/workers/computers.ts');
const { helpers, lossLimits, noteLoss, onHelperChange, setUse, useOf } = await import('../src/services/workers/helpers.ts');
const { newKeys, proves, signed } = await import('../src/services/workers/proof.ts');
const reg = await import('../src/services/workers/registry.ts');
const { readZip } = await import('../src/util/zip.ts');
const { card, processor, report } = await import('./computers.ts');

const app = await buildApp();
const { tx } = db;
after(() => app.close());

const [BY_COMMAND, APPROVED] = ['transcodeWorkers', 'approvedComputers'];
const KINDS = ['command', 'approved'] as const;
const rowOf = { command: BY_COMMAND, approved: APPROVED };
const newKey = () => newKeys().publicKey;
const approve = (name: string, publicKey = newKey()) => reg.approveComputer({ name, publicKey, approvedBy: 'admin' });
const infoOf = (id: string): TranscodeWorkerInfo => reg.listWorkers().find((w) => w.id === id)!;
/** Until the end of the test it is there. */
const forNow = (t: TestContext, w: TranscodeWorkerInfo) => {
  t.after(() => void reg.deleteWorker(w.id));
  return w;
};
const pair = (t: TestContext, kind: (typeof KINDS)[number], name: string) => forNow(t, kind === 'command' ? reg.createWorker(name).worker : approve(name));

/** From now on nothing can be stored in this row. Answers how to make room again (it is there after the test in any case). */
function fullDisk(t: TestContext, row: string) {
  db.exec(`CREATE TRIGGER disk_full BEFORE INSERT ON settings WHEN NEW.key = '${row}' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END`);
  const thereIsRoom = () => db.exec('DROP TRIGGER IF EXISTS disk_full');
  t.after(thereIsRoom);
  return thereIsRoom;
}

/* ------------------------------ both kinds ------------------------------ */

/** Each kind lies in its own row: an older version of this server reads the command's, and fails on a record there that has no `keyHash`. */
function eachInItsRow() {
  for (const r of getKv<object[]>(BY_COMMAND, [])) assert.deepEqual(['keyHash' in r, 'publicKey' in r], [true, false], BY_COMMAND);
  for (const r of getKv<{ computers: object[] }>(APPROVED, { computers: [] }).computers) assert.deepEqual(['keyHash' in r, 'publicKey' in r], [false, true], APPROVED);
}

for (const kind of KINDS) test(`every function of the registry that takes the id of a computer, for one that is ${kind === 'command' ? 'paired by the command' : 'approved'}`, async (t) => {
  const called = new Set<string>();
  /** The registry. What is called of it is noted, and the rows are looked at after each call. */
  const its = Object.fromEntries(Object.entries(reg).map(([name, f]) => [name, typeof f !== 'function' ? f : (...a: unknown[]) => {
    called.add(name);
    const answer = (f as (...a: unknown[]) => unknown)(...a);
    eachInItsRow();
    return answer;
  }])) as unknown as typeof reg;
  const other = pair(t, kind === 'command' ? 'approved' : 'command', 'The other one');
  const before = { ...infoOf(other.id) };
  const { id } = pair(t, kind, 'Garage PC');
  const othersRow = kvVersion(rowOf[kind === 'command' ? 'approved' : 'command']);
  const hears: any[] = [];
  const send = (m: object) => void hears.push(m);
  const [HERE, ELSEWHERE] = ['192.168.1.5', '192.168.1.6'];

  // Paired, and never there yet.
  assert.deepEqual([its.workerPaired(id), its.workerName(id), its.workerOnline(id), its.workerReport(id), its.workerFfmpegVersion(id), its.workerGuest(id)], [true, 'Garage PC', false, null, null, null]);
  assert.deepEqual([its.workerOneAddress(id), its.fromItsLine(id, ELSEWHERE), its.workerPauses(id), its.storedLine(id), its.runsAt(id)], [false, true, true, undefined, []]);
  assert.deepEqual([its.pauseWorker(id, true), its.requestDetection(id), await its.requestCardTest(id, { hwAccel: 'nvenc', deviceKey: 'pci:1' })], [false, false, 'unreachable']);
  assert.deepEqual([infoOf(id).paired, infoOf(id).address, infoOf(id).lastSeenAt, its.isTaken(id, 'start-1'), its.updatesFrom(id)], [kind, null, null, false, null]);

  // Its line is there.
  const guest = { paused: false, battery: false, inUse: false, onlyWhenUnused: false, fullScreen: false, free: 0.5, freeMemory: 8e9 };
  its.attach(id, {
    type: 'hello', version: '1.0.50', host: 'garage', platform: 'win32', arch: 'x64', ffmpegVersion: 'ffmpeg version 8.1.3', serverUrl: 'http://192.168.1.20:8484', cardTests: true, guest, oneAddress: true, startId: 'start-1', selfUpdate: true,
  }, send, () => {}, `::ffff:${HERE}`);
  assert.deepEqual(hears.splice(0), [{ type: 'welcome', workerId: id, name: 'Garage PC', partReports: true }]);
  assert.deepEqual([its.workerOnline(id), its.workerFfmpegVersion(id), its.workerGuest(id), its.workerOneAddress(id), its.workerPauses(id)], [true, 'ffmpeg version 8.1.3', guest, true, false]);
  assert.deepEqual([its.isTaken(id, 'start-1'), its.isTaken(id, 'start-2'), its.updatesFrom(id)], [false, true, '1.0.50']);
  assert.deepEqual([its.fromItsLine(id, HERE), its.fromItsLine(id, ELSEWHERE), infoOf(id).address], [true, false, HERE]);
  its.lineComesFrom(id, send, ELSEWHERE);
  assert.deepEqual([its.fromItsLine(id, HERE), its.fromItsLine(id, ELSEWHERE), infoOf(id).address], [false, true, ELSEWHERE]);

  // What is stored of it.
  its.saveReport(id, reg.normaliseReport(report([card(), processor()]))!);
  assert.deepEqual(its.workerReport(id)!.methods.map((m) => m.hwAccel), ['nvenc', 'none']);
  const line = { down: 940, up: 600, at: '2026-12-30T05:00:00.000Z' };
  its.storeLine(id, line);
  assert.deepEqual([its.storedLine(id), infoOf(id).networkMbps], [line, 600]);
  assert.equal(its.renameWorker(id, ' Shed PC ')!.name, 'Shed PC');
  assert.equal(its.workerName(id), 'Shed PC');
  assert.equal(its.pauseWorker(id, true), true);

  // What it is asked.
  its.requestLineTest(id);
  its.requestSpeedTest(id, ['cpu']);
  its.requestUpdate(id, '1.0.70', false, true);
  assert.equal(its.requestDetection(id), true);
  const tested = its.requestCardTest(id, { hwAccel: 'nvenc', deviceKey: 'pci:1' });
  its.onWorkerMessage(id, { type: 'card.tested', card: { hwAccel: 'nvenc', deviceKey: 'pci:1' }, result: 'works', error: null }, send);
  assert.deepEqual(await tested, { works: true, error: null });
  const run = its.startRemoteJob(id, `film-${kind}`, ['-i', '/m/a.mkv', '/t/ff.m3u8'], { input: '/m/a.mkv', outDir: '/t' });
  assert.deepEqual(its.runsAt(id), [run]);
  assert.deepEqual(hears.splice(0).map((m) => m.type), ['pause', 'line.test', 'speeds.test', 'update', 'detect', 'detect', 'job.start']);

  // It is gone, and what is known of it is still there.
  its.detach(id, send);
  assert.deepEqual([its.workerOnline(id), its.runsAt(id), its.workerFfmpegVersion(id), its.storedLine(id)], [false, [], 'ffmpeg version 8.1.3', line]);
  const { state, paused, gone, lastSeenAt, address, host } = infoOf(id);
  assert.deepEqual([state, paused, gone!.why, typeof lastSeenAt, address, host], ['away', true, null, 'string', ELSEWHERE, 'garage']);
  assert.equal(kvVersion(rowOf[kind === 'command' ? 'approved' : 'command']), othersRow, 'the row of the other kind was never written');

  assert.deepEqual([its.deleteWorker(id), its.workerPaired(id), its.workerName(id), its.deleteWorker(id)], [true, false, 'Worker', false]);
  assert.deepEqual(infoOf(other.id), before, 'nothing of the other one has changed');

  const takesId = Object.entries(reg).filter(([, f]) => typeof f === 'function' && /^(?:async )?(?:function \w+)?\(?(?:id|workerId)\b/.test(String(f))).map(([name]) => name);
  assert.ok(takesId.includes('deleteWorker') && takesId.includes('workerName'), String(takesId));
  assert.deepEqual(takesId.filter((name) => !called.has(name)), [], 'not tried here');
});

test('one that is approved and was never there is waited for: nobody has to run a command on it', (t) => {
  assert.deepEqual(KINDS.map((kind) => pair(t, kind, `Never there, ${kind}`).state), ['new', 'testing']);
});

test('the key of the command lets in only the computer that it was made for, never an approved one', (t) => {
  const { worker, key } = reg.createWorker('By command');
  forNow(t, worker);
  const publicKey = newKey();
  forNow(t, approve('Approved', publicKey));
  assert.equal(reg.workerForKey(key)!.id, worker.id);
  for (const odd of [publicKey, '', undefined]) assert.equal(reg.workerForKey(odd), null);
});

/* --------------------------------- Approve --------------------------------- */

test('approved again it is the same computer under its new name; after Remove it is another one', (t) => {
  const publicKey = newKey();
  assert.deepEqual([computers.standing(publicKey), computers.computerWithKey(publicKey)], ['unknown', null]);
  const first = approve('Garage PC', publicKey);
  assert.deepEqual([computers.standing(publicKey), computers.computerWithKey(publicKey)!.id], ['known', first.id]);
  reg.saveReport(first.id, reg.normaliseReport(report([processor()]))!);

  const again = reg.approveComputer({ name: 'Workshop PC', publicKey, approvedBy: 'another admin' });
  assert.deepEqual([again.id, again.name, again.createdAt, again.report!.methods.length], [first.id, 'Workshop PC', first.createdAt, 1]);
  assert.deepEqual(computers.approvedComputers().map((c) => [c.id, c.name, c.approvedBy]), [[first.id, 'Workshop PC', 'another admin']]);

  assert.equal(reg.deleteWorker(first.id), true);
  assert.deepEqual([computers.standing(publicKey), computers.computerWithKey(publicKey), computers.approvedComputers()], ['removed', null, []]);
  const later = forNow(t, approve('Garage PC', publicKey));
  assert.notEqual(later.id, first.id);
  assert.deepEqual([later.name, later.report, computers.standing(publicKey)], ['Garage PC', null, 'known']);
  assert.ok(!getKv<{ removed: { publicKey: string }[] }>(APPROVED, null!).removed.some((r) => r.publicKey === publicKey), 'nor is it one of the removed any more');
});

test('whoever approves a computer expects help from it: Automatically, also after Never, but Only when the server is busy stays', (t) => {
  const publicKey = newKey();
  const { id, use } = forNow(t, approve('Garage PC', publicKey));
  assert.deepEqual([use, useOf(id), helpers()], ['auto', 'auto', []]);
  for (const [chosen, then] of [['never', 'auto'], ['busy', 'busy'], ['auto', 'auto']] as const) {
    setUse(id, chosen);
    assert.equal(approve('Garage PC', publicKey).use, then, chosen);
    assert.equal(useOf(id), then, chosen);
  }
});

test('that a computer is to help is told once it is stored for good', (t) => {
  const publicKey = newKey();
  const { id } = forNow(t, approve('Garage PC', publicKey));
  setUse(id, 'never');
  const told: unknown[] = [];
  t.after(onHelperChange(() => void told.push(useOf(id))));
  const thereIsRoom = fullDisk(t, 'workerComputers');
  assert.throws(() => approve('Garage PC', publicKey), /disk is full/);
  assert.deepEqual(told, []);
  thereIsRoom();
  t.mock.method(db, 'tx', function (this: typeof db, fn: () => unknown) {
    const answer = Reflect.apply(tx, this, [fn]);
    told.push('stored');
    return answer;
  });
  approve('Garage PC', publicKey);
  assert.deepEqual(told, ['stored', 'auto']);
});

test('a name is made the same way wherever a computer gets one', (t) => {
  const publicKey = newKey();
  const { id } = forNow(t, approve('Garage PC', publicKey));
  const given = {
    pair: (name: string) => forNow(t, reg.createWorker(name).worker).name,
    rename: (name: string) => reg.renameWorker(id, name)!.name,
    approve: (name: string) => approve(name, publicKey).name,
  };
  const film = '\u{1F3AC}';
  const names = { '  Shed \t PC\n': 'Shed PC', [`${'x'.repeat(59)}${film}y`]: `${'x'.repeat(59)}${film}`, '\u202eCP dehS\u202c': 'CP dehS', ' \u200b ': 'Worker', '': 'Worker' };
  for (const [name, shown] of Object.entries(names)) {
    // (Approve first: it puts a number behind a name that another one has.)
    for (const way of ['approve', 'rename', 'pair'] as const) assert.equal(given[way](name), shown, `${way}: ${JSON.stringify(name)}`);
    for (const w of reg.listWorkers()) if (w.id !== id) reg.deleteWorker(w.id);
  }
  // With a number behind it a picture isn't cut in half either.
  const family = '\u{1F468}\u200d\u{1F469}';
  const long = `${'x'.repeat(54)}${family}yyy`;
  assert.deepEqual([forNow(t, approve(long)).name, forNow(t, approve(long)).name], [long, `${'x'.repeat(54)}\u{1F468} (2)`]);
});

test('no two computers have one name: the next one gets a number, 60 characters at most in all', (t) => {
  const named = (name: string, publicKey?: string) => forNow(t, approve(name, publicKey)).name;
  const mine = newKey();
  assert.deepEqual([named('Laptop', mine), named('Laptop'), named('LAPTOP')], ['Laptop', 'Laptop (2)', 'LAPTOP (3)']);
  assert.equal(named('laptop', mine), 'laptop', 'its own name is no other one\'s');
  forNow(t, reg.createWorker('Shed PC').worker);
  assert.equal(named('shed pc'), 'shed pc (2)', 'nor may it be the name of one that was paired by the command');
  const long = 'x'.repeat(61);
  assert.deepEqual([named(long), named(long)], ['x'.repeat(60), `${'x'.repeat(56)} (2)`]);
  // (A picture is one character, whatever it takes to store it.)
  const films = '\u{1F3AC}'.repeat(60);
  assert.deepEqual([named(films), named(films)], [films, `${'\u{1F3AC}'.repeat(56)} (2)`]);
  assert.deepEqual([named('  '), named('')], ['Worker', 'Worker (2)']);
});

for (const full of [APPROVED, 'workerComputers']) test(`the disk is full at the row ${full}: Approve and Remove say so, and nothing has changed`, (t) => {
  const [known, removed, unknown] = [newKey(), newKey(), newKey()];
  const { id } = forNow(t, approve('Garage PC', known));
  setUse(id, 'never');
  reg.deleteWorker(approve('Sold PC', removed).id);
  const now = () => ({ computers: reg.listWorkers(), row: getKv(APPROVED, null), use: useOf(id), standing: [known, removed, unknown].map(computers.standing) });
  const before = now();
  assert.deepEqual(before.standing, ['known', 'removed', 'unknown']);

  const thereIsRoom = fullDisk(t, full);
  for (const key of [known, removed, unknown]) assert.throws(() => approve('Shed PC', key), /disk is full/);
  assert.throws(() => reg.deleteWorker(id), /disk is full/);
  assert.deepEqual(now(), before);
  thereIsRoom();
  assert.deepEqual([approve('Shed PC', known).name, useOf(id)], ['Shed PC', 'auto']);
});

/* --------------------------------- Remove --------------------------------- */

for (const kind of KINDS) test(`the disk is full while a computer is removed that is there (${kind}): it stays as it was, line and all, and can be removed later`, (t) => {
  const { id } = pair(t, kind, 'Sold PC');
  const heard: string[] = [];
  reg.attach(id, { type: 'hello', version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1' }, (m) => void heard.push(m.type), () => void heard.push('cut'), '192.168.1.5');
  setUse(id, 'auto');
  const { times } = lossLimits;
  t.after(() => void (lossLimits.times = times));
  lossLimits.times = 1;
  noteLoss(id);
  heard.length = 0;
  const told: boolean[] = [];
  t.after(reg.onWorkerChange(() => void told.push(reg.workerPaired(id))));
  const now = () => ({ ...infoOf(id), lastSeenAt: null });
  const before = now();
  assert.deepEqual([before.online, before.last, helpers()], [true, 'lostOften', [id]]);

  for (const row of [rowOf[kind], 'workerComputers']) {
    const thereIsRoom = fullDisk(t, row);
    assert.throws(() => reg.deleteWorker(id), /disk is full/, row);
    assert.deepEqual([now(), helpers(), heard, told], [before, [id], [], []], row);
    thereIsRoom();
  }
  assert.equal(reg.deleteWorker(id), true);
  assert.deepEqual([reg.workerPaired(id), useOf(id), helpers(), heard.at(-1), told], [false, null, [], 'cut', [false]]);
});

test('an approved computer hears that it was removed before its line is cut', (t) => {
  const happens = Object.fromEntries(KINDS.map((kind) => {
    const { id } = pair(t, kind, `Sold PC, ${kind}`);
    const heard: unknown[] = [];
    reg.attach(id, { type: 'hello', version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1' }, (m) => void heard.push(m), (at) => void heard.push(at ? 'cut' : 'asked to close'), '192.168.1.5');
    heard.length = 0;
    reg.deleteWorker(id);
    return [kind, heard];
  }));
  assert.deepEqual(happens, { command: ['cut'], approved: [{ type: 'removed' }, 'cut'] });
});

test('of the computers that were removed the last 50 are known', () => {
  const keys = Array.from({ length: 51 }, newKey);
  const remove = (key: string, i: number) => reg.deleteWorker(approve(`Sold ${i}`, key).id);
  keys.slice(0, 50).forEach(remove);
  assert.deepEqual(new Set(keys.slice(0, 50).map(computers.standing)), new Set(['removed']));
  remove(keys[50], 50);
  assert.deepEqual([keys[0], keys[1], keys[50]].map(computers.standing), ['unknown', 'removed', 'removed']);
  const { removed } = getKv<{ removed: { publicKey: string; name: string; at: string }[] }>(APPROVED, null!);
  assert.deepEqual([removed.length, Object.keys(removed[49]).sort(), removed[49].name], [50, ['at', 'name', 'publicKey'], 'Sold 50']);
  assert.ok(Math.abs(Date.parse(removed[49].at) - Date.now()) < 60_000, removed[49].at);
});

test('Activity says who has removed which computer, of both kinds', async (t) => {
  const admin = await createUser({ username: 'removes-computers', displayName: 'Paula', password: 'pw-123456', isAdmin: true });
  const viewer = await createUser({ username: 'removes-nothing', password: 'pw-123456' });
  const signedIn = (userId: string) => ({ authorization: `Bearer ${issueToken(userId, { deviceId: `d-${userId}` }).token}` });
  const remove = async (id: string, headers: Record<string, string>) => (await app.inject({ method: 'DELETE', url: `/api/v1/admin/workers/${id}`, headers })).statusCode;
  const lines = () => db.all<{ user_id: string; user_name: string; message: string }>("SELECT * FROM activity WHERE type = 'worker.remove' ORDER BY id").map((l) => [l.user_id, l.user_name, l.message]);

  const [byCommand, approved] = KINDS.map((kind) => pair(t, kind, `Garage PC, ${kind}`).id);
  assert.deepEqual([await remove(approved, signedIn(viewer.id)), await remove('nobody', signedIn(admin.id)), lines()], [403, 404, []]);
  assert.deepEqual([await remove(byCommand, signedIn(admin.id)), await remove(approved, { 'x-api-key': createApiKey(admin.id, 'ha').key })], [200, 200]);
  assert.equal(await remove(approved, signedIn(admin.id)), 404, 'it is gone already');
  assert.deepEqual(lines(), KINDS.map((kind) => [admin.id, 'Paula', `Paula removed the computer Garage PC, ${kind}`]));
});

/* --------------------------------- the rows --------------------------------- */

test('what a later version keeps beside the computers stays, and a damaged row counts as an empty one', (t) => {
  const { id } = forNow(t, approve('Garage PC'));
  setKv(APPROVED, { ...getKv<object>(APPROVED, {}), later: { a: 1 } });
  reg.renameWorker(id, 'Shed PC');
  assert.deepEqual(getKv<{ later: object }>(APPROVED, null!).later, { a: 1 });
  const [good, key] = [computers.approvedComputers()[0], newKey()];
  const odd = [null, 'x', 5, [], {}, { ...good, id: undefined }, { ...good, id: 5 }, { ...good, name: null }, { ...good, publicKey: undefined }, { ...good, publicKey: 'x' }];
  setKv(APPROVED, { computers: [...odd, good], removed: [null, 'x', {}, { publicKey: 5 }, { publicKey: key, name: 'Sold PC', at: '2026-12-30T05:00:00.000Z' }] });
  assert.deepEqual([computers.approvedComputers(), reg.workerIds(), reg.workerName(id)], [[good], [id], 'Shed PC'], 'a computer beside entries that are none');
  assert.deepEqual([good.publicKey, key, newKey()].map(computers.standing), ['known', 'removed', 'unknown']);
  assert.equal(forNow(t, approve('Shed PC')).name, 'Shed PC (2)');
  for (const damaged of [{ computers: odd, removed: odd }, null, 5, 'text', [], { computers: {}, removed: 'none' }]) {
    setKv(APPROVED, damaged);
    assert.deepEqual([computers.approvedComputers(), computers.standing(newKey()), reg.workerPaired(id)], [[], 'unknown', false], JSON.stringify(damaged));
  }
  const row = getKv<object>(APPROVED, {});
  forNow(t, approve('Hall PC'));
  assert.deepEqual([row, computers.approvedComputers().map((c) => c.name)], [{ computers: {}, removed: 'none' }, ['Hall PC']]);
});

test('this server\'s own keys: made when they are needed first, then always the same, and never in the diagnostics file', async (t) => {
  assert.equal(getKv('workerServerKey', null), null);
  const thereIsRoom = fullDisk(t, 'workerServerKey');
  assert.throws(computers.serverKeys, /disk is full/, 'keys that are gone after a restart are none');
  thereIsRoom();
  const keys = computers.serverKeys();
  assert.equal(proves(Buffer.from('a word'), Buffer.from(keys.publicKey, 'base64url'), signed(Buffer.from('a word'), keys.privateKey)), true);
  const restarted: typeof computers = await import('../src/services/workers/computers.ts?restarted');
  assert.notEqual(restarted.serverKeys, computers.serverKeys);
  assert.deepEqual([computers.serverKeys(), restarted.serverKeys(), getKv('workerServerKey', null)], [keys, keys, { format: 1, ...keys }]);

  forNow(t, approve('Garage PC'));
  const admin = await createUser({ username: 'reads-diagnostics', password: 'pw-123456', isAdmin: true });
  const { rawPayload } = await app.inject({ url: '/api/v1/admin/diagnostics.zip', headers: { authorization: `Bearer ${issueToken(admin.id, { deviceId: 'diagnostics' }).token}` } });
  const files = [...readZip(rawPayload)].map(([name, content]) => ({ name, text: content.toString('utf8') }));
  const stored = JSON.parse(files.find((f) => f.name === 'settings.json')!.text);
  assert.ok(APPROVED in stored, 'the other rows are in it');
  assert.ok(!('workerServerKey' in stored));
  for (const { name, text } of files) assert.ok(!text.includes(keys.privateKey), name);
});
