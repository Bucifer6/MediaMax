// The devices of an approved computer on the list of Advanced mode (workers/entries.ts): each comes in by itself, once. What is on the list otherwise, and what
// an administrator does with it, stays, also when his page was opened before.
import { test, after, afterEach, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import type { HwMethodResult, ServerSettings, TranscodeTarget } from '@mediamax/shared';

const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { forgetCards, setAside } = await import('../src/services/cardsAside.ts');
const { speedMemory } = await import('../src/services/keepUp.ts');
const { changeTargets, getKv, getSettings, onTranscodingChange, transcodingUnchanged, updateSettings } = await import('../src/services/settings.ts');
await import('../src/services/transcoder.ts'); // (it forgets the speeds when the settings change)
const { approvedComputers } = await import('../src/services/workers/computers.ts');
const { offerAll, offerDevices } = await import('../src/services/workers/entries.ts');
const { newKeys } = await import('../src/services/workers/proof.ts');
const reg = await import('../src/services/workers/registry.ts');
const { giveTicket } = await import('../src/services/workers/tickets.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { card, processor, report } = await import('./computers.ts');

const app = await buildApp();
const { tx } = db;
const { id: userId } = await createUser({ username: 'lists-devices', password: 'pw-123456', isAdmin: true });
const headers = { authorization: `Bearer ${issueToken(userId, { deviceId: 'lists-devices' }).token}` };
after(() => app.close());

type Transcoding = ServerSettings['transcoding'];
const { targetsRev: _none, ...usual } = getSettings().transcoding;
afterEach(() => {
  for (const id of reg.workerIds()) reg.deleteWorker(id);
  updateSettings({ transcoding: usual });
});

/** Two entries that somebody has made: this server's processor, and a card of it. */
const MINE: TranscodeTarget[] = [{ id: 'mine-1', enabled: true, hwAccel: 'none' }, { id: 'mine-2', enabled: false, hwAccel: 'nvenc', deviceKey: 'pci:9', maxJobs: 2, name: 'Mine' }];
/** The settings are these from now on. */
const set = (transcoding: Partial<Transcoding>) => updateSettings({ transcoding: { ...usual, ...transcoding } });
const advanced = (targets: TranscodeTarget[] = MINE) => set({ mode: 'advanced', targets });
const list = () => getSettings().transcoding.targets!;
const rev = () => getSettings().transcoding.targetsRev!;
/** The list in short: the id of an entry that somebody has made, else what kind of device it is and where. */
const short = (targets = list()) => targets.map(({ id, hwAccel, workerId }) => (workerId ? `${hwAccel} of ${reg.workerName(workerId)}` : id));

const approve = (name: string, publicKey = newKeys().publicKey) => reg.approveComputer({ name, publicKey, approvedBy: 'admin' }).id;
/** Its hardware report comes in, as the program there sends it. */
async function reports(id: string, methods: HwMethodResult[], more: object = {}) {
  const r = await app.inject({ method: 'POST', url: '/api/v1/workers/report', headers: { 'x-worker-ticket': giveTicket(id, 'report') }, payload: { report: { ...report(methods), ...more } } });
  assert.equal(r.statusCode, 200, r.body);
}
/** A settings page is saved: what it sends of `transcoding`. Answers what it hears. */
async function saves(transcoding: Partial<Transcoding>): Promise<Transcoding> {
  const r = await app.inject({ method: 'PUT', url: '/api/v1/settings', headers, payload: { transcoding } });
  assert.equal(r.statusCode, 200, r.body);
  return (r.json() as ServerSettings).transcoding;
}
const offered = (id: string) => approvedComputers().find((c) => c.id === id)!.offered;
/** From now on nothing can be stored in this row. Answers how to make room again (it is there after the test in any case). */
function fullDisk(t: TestContext, row: string) {
  db.exec(`CREATE TRIGGER disk_full BEFORE INSERT ON settings WHEN NEW.key = '${row}' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END`);
  const thereIsRoom = () => db.exec('DROP TRIGGER IF EXISTS disk_full');
  t.after(thereIsRoom);
  return thereIsRoom;
}

/* ------------------------------ they come in ------------------------------ */

for (const [first, methods] of [['processor', [processor()]], ['card', [card()]]] as const) {
  test(`the result of the ${first} comes first, and then the other one: both are at the end of the list, the card before the processor, and nothing else has changed`, async () => {
    advanced();
    const mine = list();
    const id = approve('Garage PC');
    assert.deepEqual(list(), mine, 'nothing is known of its devices yet');
    await reports(id, [...methods], { incomplete: true });
    assert.deepEqual(short(), ['mine-1', 'mine-2', `${first === 'card' ? 'nvenc' : 'none'} of Garage PC`]);
    await reports(id, [processor(), card()]);
    assert.deepEqual(short(), ['mine-1', 'mine-2', 'nvenc of Garage PC', 'none of Garage PC']);
    assert.deepEqual(list().slice(0, 2), mine);
    const [its] = list().slice(2);
    assert.match(its.id, /^[\w-]{1,64}$/, 'an id of its own, as every entry of the list');
    assert.deepEqual([its.enabled, its.deviceKey, its.workerId, its.maxJobs, its.conditions], [true, 'pci:1', id, undefined, undefined]);
  });
}

test('a card goes before the processor of its own computer, wherever that was put, and not before another one\'s', async () => {
  advanced();
  const [garage, shed] = [approve('Garage PC'), approve('Shed PC')];
  await reports(garage, [processor()]);
  await reports(shed, [processor()]);
  updateSettings({ transcoding: { ...getSettings().transcoding, targets: [list()[3], ...list().slice(0, 3)] } });
  assert.deepEqual(short(), ['none of Shed PC', 'mine-1', 'mine-2', 'none of Garage PC']);
  await reports(shed, [processor(), card()]);
  await reports(garage, [processor(), card(), card({ key: 'pci:2', gpuIndex: 1 })]);
  assert.deepEqual(short(), ['nvenc of Shed PC', 'none of Shed PC', 'mine-1', 'mine-2', 'nvenc of Garage PC', 'nvenc of Garage PC', 'none of Garage PC']);
  assert.deepEqual(list().slice(4, 6).map((x) => x.deviceKey), ['pci:1', 'pci:2']);
});

test('a second report adds nothing, and a card that appears later is one entry more', async () => {
  advanced();
  const id = approve('Garage PC');
  await reports(id, [processor(), card()]);
  const [before, number] = [list(), rev()];
  await reports(id, [card(), processor()], { ranAt: '2026-12-29T04:00:00.000Z' });
  assert.deepEqual([list(), rev()], [before, number]);
  await reports(id, [processor(), card(), card({ hw: 'qsv', key: 'pci:2' })]);
  assert.deepEqual(short(), ['mine-1', 'mine-2', 'nvenc of Garage PC', 'qsv of Garage PC', 'none of Garage PC']);
  assert.deepEqual(list().filter((x) => x.hwAccel !== 'qsv'), before);
});

test('an entry that was taken out stays out, also after a restart of this server', async () => {
  advanced();
  const id = approve('Garage PC');
  await reports(id, [processor(), card()]);
  await saves({ targets: list().filter((x) => x.hwAccel !== 'nvenc' || !x.workerId), targetsRev: rev() });
  assert.deepEqual(short(), ['mine-1', 'mine-2', 'none of Garage PC']);
  await reports(id, [processor(), card()]);
  await saves({ mode: 'basic' });
  assert.deepEqual(short((await saves({ mode: 'advanced' })).targets), ['mine-1', 'mine-2', 'none of Garage PC']);

  // Another process has nothing but what is stored.
  const there = (file: string) => JSON.stringify(new URL(`../src/services/${file}`, import.meta.url).href);
  const program = `const { offerDevices } = await import(${there('workers/entries.ts')});
    const { getSettings } = await import(${there('settings.ts')});
    const { writeSync } = await import('node:fs');
    writeSync(1, 'ANSWER ' + JSON.stringify([offerDevices(${JSON.stringify(id)}), getSettings().transcoding.targets]));
    process.exit(0);`;
  const { stdout, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '-e', program], { encoding: 'utf8', timeout: 60_000 });
  assert.deepEqual(JSON.parse(/^ANSWER (.*)$/m.exec(stdout)?.[1] ?? `"${stderr.slice(-300)}"`), [0, list()]);
});

test('Basic mode has no list: at the switch to Advanced the devices of all computers come in at once, and the page hears so', async () => {
  set({ targets: MINE });
  const [garage, shed] = [approve('Garage PC'), approve('Shed PC')];
  await reports(garage, [processor(), card()]);
  await reports(shed, [processor()]);
  approve('Never there');
  assert.deepEqual([short(), offered(garage), rev(), offerDevices(garage)], [['mine-1', 'mine-2'], [], rev(), 0]);
  const now = await saves({ mode: 'advanced' });
  assert.deepEqual(short(now.targets), ['mine-1', 'mine-2', 'nvenc of Garage PC', 'none of Garage PC', 'none of Shed PC']);
  assert.deepEqual([now.targets, now.targetsRev], [list(), rev()]);
  assert.equal(offerAll(), 0);
});

test('only a device that has passed comes in, and one card is one entry, however many ways of converting it has', async (t) => {
  advanced([]);
  const id = approve('Garage PC');
  t.after(() => forgetCards(`worker:${id}:`));
  const fails = (m: HwMethodResult): HwMethodResult => ({ ...m, works: false, encode: { ...m.encode, h264: { ...m.encode.h264, works: false, error: 'it failed' } } });
  setAside({ key: `worker:${id}:pci:3`, hwAccel: 'nvenc', deviceKey: 'pci:3', name: 'A card', driverVersion: null, pciId: null, why: 'it failed', film: null, reportRanAt: report([]).ranAt, computer: 'Garage PC' });
  const aside = card({ key: 'pci:3', gpuIndex: 2 });
  await reports(id, [fails(processor()), fails(card()), card({ hw: 'vaapi', key: 'pci:2', gpuIndex: 1 }), card({ hw: 'qsv', key: 'pci:2', gpuIndex: 1 }), aside]);
  assert.deepEqual([short(), list()[0].deviceKey], [['qsv of Garage PC'], 'pci:2']);
  // Mended there, and tested once more.
  await reports(id, [processor(), card(), card({ hw: 'qsv', key: 'pci:2', gpuIndex: 1 }), aside], { ranAt: '2026-12-29T04:00:00.000Z' });
  assert.deepEqual(list().map((x) => x.deviceKey), ['pci:2', 'pci:1', 'pci:3', 'cpu']);
});

test('a device that has an entry already gets no second one, and when that is taken out it stays out', async () => {
  advanced();
  const id = approve('Garage PC');
  const byHand: TranscodeTarget = { id: 'by-hand', enabled: false, hwAccel: 'vaapi', deviceKey: 'pci:1', workerId: id };
  advanced([byHand, ...MINE]);
  await reports(id, [processor(), card(), card({ hw: 'vaapi' })]);
  assert.deepEqual(short(), ['vaapi of Garage PC', 'mine-1', 'mine-2', 'none of Garage PC']);
  await saves({ targets: list().slice(1), targetsRev: rev() });
  await reports(id, [processor(), card(), card({ hw: 'vaapi' })]);
  assert.deepEqual(short(), ['mine-1', 'mine-2', 'none of Garage PC']);
});

test('the list holds 32 entries: what has no room stays outside, the log says so, and it comes in once there is room', async () => {
  const many = (n: number) => Array.from({ length: n }, (_, i): TranscodeTarget => ({ id: `mine-${i}`, enabled: true, hwAccel: 'none' }));
  const full = () => recentLogLines(2000).filter((l) => l.includes('Garage PC') && l.includes('has room for 32 entries')).length;
  advanced(many(32));
  const before = { list: list(), number: rev() };
  const id = approve('Garage PC');
  await reports(id, [processor(), card()]);
  assert.deepEqual([{ list: list(), number: rev() }, offered(id), full()], [before, [], 1]);
  advanced(many(31));
  await reports(id, [processor(), card()]);
  assert.deepEqual([list().length, short().at(-1), offered(id), full()], [32, 'nvenc of Garage PC', ['pci:1'], 2]);
  await saves({ targets: list().slice(1), targetsRev: rev() });
  assert.equal(list().length, 31, 'a save adds nothing, but for the switch to Advanced mode');
  await reports(id, [processor(), card()]);
  assert.deepEqual([short().slice(-2), offered(id).sort(), full()], [['nvenc of Garage PC', 'none of Garage PC'], ['cpu', 'pci:1'], 2]);
});

test('a computer that was paired by the command: nothing, ever', async () => {
  set({ targets: MINE });
  const { id } = reg.createWorker('By command').worker;
  await reports(id, [processor(), card()]);
  await saves({ mode: 'advanced' });
  await reports(id, [processor(), card()], { ranAt: '2026-12-29T04:00:00.000Z' });
  assert.deepEqual([offerDevices(id), offerDevices('nobody'), offerAll(), short()], [0, 0, 0, ['mine-1', 'mine-2']]);
});

test('what films have shown about speed stays when devices come in or go, and nobody hears that the settings have changed', async () => {
  advanced();
  const kind = { codec: 'h264', above1080: false, hdr: false, burnIn: false } as const;
  let told = 0;
  onTranscodingChange(() => void told++);
  speedMemory.learn('local:cpu', kind, { faster: true }, 1, 1080);
  const id = approve('Garage PC');
  await reports(id, [processor(), card()]);
  assert.equal(list().length, 4);
  reg.deleteWorker(id);
  assert.equal(list().length, 2);
  assert.deepEqual([speedMemory.level('local:cpu', kind, 1).faster, told], [true, 0]);
  speedMemory.clear();
});

test('they can\'t be stored: the report is kept all the same, the log says so, and they come in with the next one', async (t) => {
  advanced();
  const id = approve('Garage PC');
  const thereIsRoom = fullDisk(t, 'server');
  await reports(id, [processor(), card()]);
  assert.deepEqual([reg.workerReport(id)!.methods.length, short(), offered(id)], [2, ['mine-1', 'mine-2'], []]);
  assert.equal(recentLogLines(2000).filter((l) => l.includes('Garage PC') && l.includes('Advanced') && l.includes('disk is full')).length, 1);
  thereIsRoom();
  await reports(id, [processor(), card()]);
  assert.deepEqual(short(), ['mine-1', 'mine-2', 'nvenc of Garage PC', 'none of Garage PC']);
});

/* ------------------------------ a page is saved ------------------------------ */

test('a page that was opened before the devices came in saves its list: they are still there, at its end, and one that it knew and has taken out isn\'t', async () => {
  advanced();
  const [garage, shed] = [approve('Garage PC'), approve('Shed PC')];
  await reports(garage, [processor(), card()]);
  const page = structuredClone({ targets: list(), targetsRev: rev() });
  await reports(shed, [card(), processor()]);
  const now = await saves({ targets: [page.targets[3], page.targets[0]], targetsRev: page.targetsRev });
  assert.deepEqual(short(now.targets), ['none of Garage PC', 'mine-1', 'nvenc of Shed PC', 'none of Shed PC']);
  assert.ok(now.targetsRev! > page.targetsRev, 'the number of the server, not that of the page');

  // The page goes on from the answer.
  assert.deepEqual(short((await saves({ targets: now.targets!.slice(1, 3), targetsRev: now.targetsRev })).targets), ['mine-1', 'nvenc of Shed PC']);
});

test('a page hears the number of the list from the beginning, also before anything has come in', async () => {
  const { transcoding } = (await app.inject({ url: '/api/v1/settings', headers })).json() as ServerSettings;
  assert.equal(typeof transcoding.targetsRev, 'number');
});

test('a list that comes without a number, as from an older phone app, counts as it is sent', async () => {
  advanced();
  const id = approve('Garage PC');
  await reports(id, [processor(), card()]);
  const number = rev();
  assert.equal(list().length, 4);
  const now = await saves({ targets: MINE });
  assert.deepEqual([short(now.targets), now.targetsRev], [['mine-1', 'mine-2'], number]);
});

test('the number is the server\'s own: whatever a page sends, it never goes down and isn\'t taken over', async () => {
  advanced();
  changeTargets((targets) => [...targets, { id: 'new', enabled: true, hwAccel: 'none' }]);
  const number = rev();
  assert.deepEqual([list()[2].added, MINE.map((_, i) => list()[i].added)], [number, [undefined, undefined]]);
  for (const targetsRev of [0, 1e9, -1, 'x', null] as number[]) {
    assert.equal((await saves({ targetsRev })).targetsRev, number);
    assert.equal((await saves({ targets: list(), targetsRev })).targetsRev, number, String(targetsRev));
    assert.deepEqual(short(), ['mine-1', 'mine-2', 'new']);
  }
  changeTargets((targets) => targets.slice());
  assert.equal(rev(), number, 'nothing has changed');
  const film = getSettings().transcoding;
  changeTargets((targets) => [...targets, { id: 'newer', enabled: true, hwAccel: 'none' }]);
  assert.deepEqual([rev() > number, transcodingUnchanged(film)], [true, false]);
  changeTargets((targets) => targets.slice(0, 3));
  assert.equal(transcodingUnchanged(film), true, 'the same settings, whatever the number is');
});

/* ------------------------------ Remove, and Approve once more ------------------------------ */

test('Remove takes the entries of an approved computer along, in Basic mode as well, and those of one by command stay', async () => {
  const { id: command } = reg.createWorker('By command').worker;
  advanced([...MINE, { id: 'its', enabled: true, hwAccel: 'none', workerId: command }]);
  const ids = [approve('Garage PC'), approve('Shed PC')];
  for (const id of ids) await reports(id, [processor(), card()]);
  assert.equal(list().length, 7);
  reg.deleteWorker(ids[0]);
  assert.deepEqual(short(), ['mine-1', 'mine-2', 'none of By command', 'nvenc of Shed PC', 'none of Shed PC']);
  updateSettings({ transcoding: { ...getSettings().transcoding, mode: 'basic' } });
  reg.deleteWorker(ids[1]);
  assert.deepEqual(short(), ['mine-1', 'mine-2', 'none of By command']);
  reg.deleteWorker(command);
  assert.deepEqual(list().map((x) => x.id), ['mine-1', 'mine-2', 'its']);
});

test('Remove can\'t be stored: the computer and its entries are still there, for this server and in the database', async (t) => {
  advanced();
  const id = approve('Garage PC');
  await reports(id, [processor(), card()]);
  const now = () => ({ list: list(), number: rev(), stored: getKv<ServerSettings>('server', null!).transcoding.targets, there: reg.workerPaired(id), offered: offered(id) });
  const before = now();
  assert.equal(before.list.length, 4);
  const thereIsRoom = fullDisk(t, 'server');
  assert.throws(() => reg.deleteWorker(id), /disk is full/);
  assert.deepEqual(now(), before);
  thereIsRoom();
  // A full disk can also show only at the very end, when all of it has been written.
  const fails = t.mock.method(db, 'tx', function (this: typeof db, fn: () => unknown) {
    return Reflect.apply(tx, this, [() => {
      fn();
      throw new Error('database or disk is full');
    }]);
  });
  assert.throws(() => reg.deleteWorker(id), /disk is full/);
  fails.mock.restore();
  assert.deepEqual(now(), before);
  assert.equal(reg.deleteWorker(id), true);
  assert.deepEqual(short(), ['mine-1', 'mine-2']);
});

test('removed and approved again it is another computer: its devices come in again', async () => {
  advanced();
  const { publicKey } = newKeys();
  const first = approve('Garage PC', publicKey);
  await reports(first, [processor(), card()]);
  await saves({ targets: MINE, targetsRev: rev() });
  reg.deleteWorker(first);
  await reports(approve('Garage PC', publicKey), [processor(), card()]);
  assert.deepEqual(short(), ['mine-1', 'mine-2', 'nvenc of Garage PC', 'none of Garage PC']);
});
