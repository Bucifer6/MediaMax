// Who asks a computer that helps to come to this server's version, and when: by itself or by hand, not before its films are over, and without a new one from then
// on. The lines are real ones, and a test plays the computer at the other end (what its program does about it: worker-update.test.ts).
import { test, after, afterEach, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { TranscodeWorkerInfo } from '@mediamax/shared';

const { buildApp } = await import('../src/app.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { config } = await import('../src/config.ts');
const { workerSocketTiming } = await import('../src/routes/workers.ts');
const { jobLoad } = await import('../src/services/gpuSelect.ts');
const { setKv, updateSettings } = await import('../src/services/settings.ts');
const { chooseMachine } = await import('../src/services/transcoder.ts');
const { resetUpdateState, setUpdateEnvironment } = await import('../src/services/updates.ts');
const { helperNow, onHelperChange } = await import('../src/services/workers/helpers.ts');
const { newKeys } = await import('../src/services/workers/proof.ts');
const reg = await import('../src/services/workers/registry.ts');
const { updateLimits } = await import('../src/services/workers/updates.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { FULL_HD, card, entriesOf, processor, report, takesPlace, thisServer } = await import('./computers.ts');
const { sleep, until } = await import('./film-fake.ts');
const { greets, lineTo, saysHello } = await import('./worker-callers.ts');

const [OLDER, MINE, NEWER] = ['2.3.9', '2.4.0', '2.4.1'];
config.version = MINE;
// It looks at each line 50 times a second.
workerSocketTiming.keeps = { pingMs: 100, quietMs: 10_000 };
const HOME = { 'x-forwarded-for': '192.168.1.5' };

const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const { port } = app.server.address() as AddressInfo;
after(() => app.close());

const signedIn = (id: string) => ({ authorization: `Bearer ${issueToken(id, { deviceId: `updates-${id}` }).token}` });
const ana = signedIn((await createUser({ username: 'updates-ana', password: 'pw-123456', isAdmin: true })).id);
const ben = signedIn((await createUser({ username: 'updates-ben', password: 'pw-123456' })).id);

/** The two switches of the Updates page. */
const switches = (autoInstall: boolean, autoCheck = true) => updateSettings({ updates: { autoInstall, autoCheck, includePrereleases: false } });
/** The newest release that this server has heard of. */
function knows(version: string | null) {
  resetUpdateState();
  if (version) setKv('updates.lastCheck', { latest: { version, name: version, notes: '', publishedAt: null, prerelease: false, url: '' } });
}
const { installMs } = updateLimits;
afterEach(async () => {
  switches(true);
  knows(null);
  setUpdateEnvironment({ install: null });
  updateLimits.installMs = installMs;
  config.version = MINE;
  await until('all lines to be gone', () => app.websocketServer.clients.size === 0);
});

/** An approved computer, away at first. `says`: what its program says of itself. */
function computer(t: TestContext, says: object = {}) {
  const keys = newKeys();
  const { id } = reg.approveComputer({ name: 'Garage PC', publicKey: keys.publicKey, approvedBy: 'admin' });
  t.after(() => void reg.deleteWorker(id));
  reg.saveReport(id, reg.normaliseReport(report([card({ fullHd: 20 })]))!);
  let line: Awaited<ReturnType<typeof lineTo>>;
  const requests = () => line.heard.filter((m) => m.type === 'update');
  const update = (): TranscodeWorkerInfo['update'] => reg.listWorkers().find((w) => w.id === id)!.update;
  return {
    id, requests, update,
    /** The one line on which it is. */
    line: () => line,
    comes: async (more: object = {}) => {
      line = await lineTo(port, '/api/v1/workers/link', HOME);
      const types: string[] = [];
      line.ws.on('message', (m) => types.push(JSON.parse(String(m)).type));
      saysHello(await greets(line, keys), keys, 'start-1', { version: OLDER, selfUpdate: true, ...says, ...more });
      await until('what it is told', () => line.abouts.length > 0);
      return types;
    },
    leaves: async (why?: string) => {
      if (why) line.say({ type: 'goodbye', why });
      line.ws.close();
      await until('it to be away', () => !reg.workerOnline(id));
    },
    says: async (state: string, message?: string) => {
      line.say({ type: 'update.state', state, message });
      await looks();
    },
    /** What it was told of its update last. */
    told: () => line.abouts.at(-1).update,
    entry: () => entriesOf(reg.workerReport(id)!, id)[0]!,
    press: async (who = ana) => {
      const r = await app.inject({ method: 'POST', url: `/api/v1/admin/workers/${id}/update`, headers: who });
      return r.statusCode === 200 ? '200' : `${r.statusCode} ${r.json().error}`;
    },
  };
  /** This server has looked at the line several times since then. */
  async function looks() {
    const { pings } = line;
    await until('several looks at its line', () => line.pings >= pings + 2);
  }
}
const FETCH = { type: 'update', version: MINE, install: false };
const INSTALL = { type: 'update', version: MINE, install: true };
/** Its line has been looked at several times. */
const looked = async (pc: ReturnType<typeof computer>) => {
  const { pings } = pc.line();
  await until('several looks at its line', () => pc.line().pings >= pings + 2);
};

/* ---------------------------------- who is asked ---------------------------------- */

test('an older one is asked once on each line, after it has heard which version this server has', async (t) => {
  const pc = computer(t);
  const types = await pc.comes();
  await until('the request', () => pc.requests().length > 0);
  assert.deepEqual(types.filter((type) => type !== 'ping'), ['server', 'welcome', 'about', 'update']);
  await looked(pc);
  assert.deepEqual([pc.requests(), pc.line().abouts.length, pc.told()], [[FETCH], 1, { to: MINE, waits: null }]);
  await pc.leaves();
  assert.equal(pc.update(), undefined, 'nothing is said of one that isn\'t there');
  await pc.comes();
  await until('the request', () => pc.requests().length > 0);
  await looked(pc);
  assert.deepEqual(pc.requests(), [FETCH]);
});

for (const [what, says] of [['the same version', { version: MINE }], ['a newer one', { version: NEWER }], ['an older one that can\'t update itself', { selfUpdate: undefined }], ['one that says it in another way', { selfUpdate: 'yes' }]] as const) {
  test(`not asked, neither by itself nor by hand: ${what}`, async (t) => {
    const pc = computer(t, says);
    await pc.comes();
    await looked(pc);
    assert.equal(await pc.press(), '409 worker_cant_update');
    assert.deepEqual([pc.requests(), pc.told(), pc.update()], [[], null, undefined]);
  });
}

test('a worker by command is never asked', async (t) => {
  const { worker: { id }, key } = reg.createWorker('By command');
  t.after(() => void reg.deleteWorker(id));
  const press = async () => {
    const r = await app.inject({ method: 'POST', url: `/api/v1/admin/workers/${id}/update`, headers: ana });
    return [r.statusCode, r.json().error];
  };
  assert.deepEqual(await press(), [409, 'worker_offline']);
  const line = await lineTo(port, '/api/v1/workers/connect', HOME);
  line.say({ type: 'hello', key, version: OLDER, host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: `http://127.0.0.1:${port}`, runs: [], port: line.own });
  await until('several looks at its line', () => line.pings >= 2);
  assert.deepEqual(await press(), [409, 'worker_cant_update']);
  assert.deepEqual([line.heard.map((m) => m.type), reg.listWorkers().find((w) => w.id === id)!.update], [['welcome'], undefined]);
});

/* ------------------------------- by itself or by hand ------------------------------- */

for (const [install, itself] of [['windows-setup', 'a server that updates itself'], ['docker', 'one that can\'t']] as const) {
  for (const [autoInstall, autoCheck] of [[true, true], [true, false], [false, true], [false, false]]) {
    const automatic = autoInstall && (autoCheck || install === 'docker');
    test(`${itself}, installs by itself: ${autoInstall}, checks: ${autoCheck}: ${automatic ? 'its helpers follow' : 'only by hand'}`, async (t) => {
      setUpdateEnvironment({ install });
      switches(autoInstall!, autoCheck);
      const pc = computer(t);
      await pc.comes();
      await looked(pc);
      assert.deepEqual([pc.requests(), pc.told()], [automatic ? [FETCH] : [], { to: MINE, waits: automatic ? null : 'admin' }]);
      assert.equal(pc.update(), 'wanted');
    });
  }
}

test('it becomes automatic while a computer is there: it is asked then', async (t) => {
  switches(false);
  const pc = computer(t);
  await pc.comes();
  await looked(pc);
  assert.deepEqual(pc.requests(), []);
  switches(true);
  await until('the request', () => pc.requests().length > 0);
  await until('its page to hear of it', () => pc.told().waits === null);
  assert.deepEqual(pc.requests(), [FETCH]);
});

test('by hand: an administrator presses Update, and that holds until it is through, also over a break of the line', async (t) => {
  switches(false);
  const pc = computer(t);
  assert.equal(await pc.press(ben), '403 forbidden');
  assert.equal(await pc.press(), '409 worker_offline');
  await pc.comes();
  assert.equal(await pc.press(), '200');
  await until('the request', () => pc.requests().length > 0);
  await until('its page to hear of it', () => pc.told().waits === null);
  await pc.says('fetching');
  assert.deepEqual([pc.requests(), pc.update()], [[{ ...FETCH, byHand: true }], 'running']);
  await pc.leaves();
  await pc.comes();
  await until('the request', () => pc.requests().length > 0);
  await pc.says('fetched');
  // (An earlier failure counts again: nobody has pressed it once more.)
  assert.deepEqual(pc.requests(), [FETCH, INSTALL]);
  await pc.leaves('update');
  await pc.comes({ version: MINE });
  await looked(pc);
  assert.deepEqual([pc.requests(), pc.update(), pc.told()], [[], undefined, null]);
  // The server's next version is another one, for which nobody has pressed anything.
  config.version = NEWER;
  await until('its page to hear of it', () => pc.told()?.waits === 'admin');
  await looked(pc);
  assert.deepEqual([pc.requests(), pc.update()], [[], 'wanted']);

  const gone = await app.inject({ method: 'POST', url: '/api/v1/admin/workers/nobody/update', headers: ana });
  assert.deepEqual([gone.statusCode, gone.json().error], [404, 'worker_unknown']);
});

test('it has fetched a version by itself, and nobody has asked for it any more: it waits for an administrator', async (t) => {
  const pc = computer(t);
  await pc.comes();
  await until('the request', () => pc.requests().length > 0);
  switches(false);
  await pc.says('fetched');
  assert.deepEqual([pc.requests(), pc.update(), pc.told()], [[FETCH], 'wanted', { to: MINE, waits: 'admin' }]);
  assert.equal(await pc.press(), '200');
  await until('the word to install it', () => pc.requests().length > 1);
  assert.deepEqual(pc.requests(), [FETCH, { ...INSTALL, byHand: true }]);
});

test('an update that went wrong is said and logged, and tried again by hand', async (t) => {
  const pc = computer(t);
  await pc.comes();
  await until('the request', () => pc.requests().length > 0);
  await pc.says('failed', 'It ended\nwith 7.');
  await pc.says('failed', 'It ended\nwith 7.');
  assert.deepEqual([pc.requests(), pc.update()], [[FETCH], 'failed']);
  assert.equal(recentLogLines(2000).filter((l) => l.includes(`Garage PC could not be updated to ${MINE}: It ended with 7.`)).length, 1);
  assert.equal(await pc.press(), '200');
  await until('the request', () => pc.requests().length > 1);
  assert.deepEqual(pc.requests()[1], { ...FETCH, byHand: true });
  await pc.says('fetching');
  assert.equal(pc.update(), 'running');
});

test('one that has this version already, and says that its installation is only half done, can be asked by hand', async (t) => {
  const pc = computer(t, { version: MINE });
  await pc.comes();
  await pc.says('failed');
  assert.deepEqual([pc.requests(), pc.update()], [[], 'failed']);
  assert.equal(await pc.press(), '200');
  await until('the request', () => pc.requests().length > 0);
  assert.deepEqual(pc.requests(), [{ ...FETCH, byHand: true }]);
});

test('a newer one is asked for nothing, whatever it says', async (t) => {
  const pc = computer(t, { version: NEWER });
  await pc.comes();
  await pc.says('failed');
  assert.equal(await pc.press(), '409 worker_cant_update');
  assert.deepEqual([pc.requests(), pc.update()], [[], undefined]);
});

test('what isn\'t one of its words changes nothing', async (t) => {
  const pc = computer(t);
  await pc.comes();
  for (const state of ['done', '', null, 5, ['fetched']]) await pc.says(state as string);
  assert.deepEqual([pc.requests(), pc.update()], [[FETCH], 'wanted']);
});

/* ------------------------------------ the films ------------------------------------ */

test('it isn\'t installed while a film counts there, and from the word to install on it gets none, also of two that start at the same moment', async (t) => {
  thisServer(t, [processor({ fullHd: 3 })]);
  const pc = computer(t);
  await pc.comes();
  const there = () => chooseMachine('a-film', FULL_HD)!.chain.some((e) => e.workerId === pc.id);
  assert.ok(there(), 'it gets films');
  const first = takesPlace(t, pc.entry());
  await pc.says('fetched');
  assert.deepEqual([pc.requests(), pc.told(), pc.update(), there()], [[FETCH], { to: MINE, waits: 'films' }, 'running', true]);

  // The film ends, and in the same moment another one begins.
  jobLoad.delete(first);
  assert.ok(there());
  const second = takesPlace(t, pc.entry());
  await looked(pc);
  assert.deepEqual(pc.requests(), [FETCH]);

  // Whoever hears that something about it has changed can start a film at once.
  const starts: boolean[] = [];
  t.after(onHelperChange(() => starts.push(there(), there())));
  jobLoad.delete(second);
  await until('the word to install it', () => pc.requests().length > 1);
  assert.deepEqual([pc.requests(), starts, there(), helperNow(pc.id).takesNew], [[FETCH, INSTALL], [false, false], false, false]);
  for (const state of ['fetched', 'installing']) {
    await pc.says(state);
    assert.deepEqual([pc.requests().length, pc.update(), there()], [2, 'running', false], state);
  }
  assert.deepEqual(starts, [false, false], 'nothing has changed for whoever looks for a machine');

  // It is back, with the new version.
  await pc.leaves('update');
  await pc.comes({ version: MINE });
  assert.ok(there());
  await looked(pc);
  assert.deepEqual([pc.requests(), pc.update()], [[], undefined]);
});

test('it doesn\'t go within 10 minutes: it gets films again, and isn\'t told to install once more', async (t) => {
  assert.equal(updateLimits.installMs, 600_000);
  updateLimits.installMs = 3000;
  const pc = computer(t);
  await pc.comes();
  await pc.says('fetched');
  assert.equal(helperNow(pc.id).takesNew, false);
  let heard = 0;
  t.after(onHelperChange(() => heard++));
  await until('it to get films again', () => helperNow(pc.id).takesNew);
  assert.equal(heard, 1);
  await looked(pc);
  assert.deepEqual([pc.requests(), pc.update()], [[FETCH, INSTALL], 'failed']);
});

test('nothing comes of the installation: it gets films again at once, and is told to install when it has fetched it anew', async (t) => {
  const pc = computer(t);
  await pc.comes();
  await pc.says('fetched');
  await pc.says('failed');
  assert.equal(helperNow(pc.id).takesNew, true);
  await pc.says('fetching');
  await pc.says('fetched');
  assert.deepEqual([pc.requests(), helperNow(pc.id).takesNew], [[FETCH, INSTALL, INSTALL], false]);
});

test('one that goes to install, or is removed meanwhile, has not failed because nothing more is heard of it', async (t) => {
  updateLimits.installMs = 3000;
  const failures = () => recentLogLines(2000).filter((l) => l.includes('could not be updated')).length;
  const before = failures();
  // (One after the other, so that each is gone soon after the word to install it.)
  for (const goes of [(pc: ReturnType<typeof computer>) => pc.leaves('update'), (pc: ReturnType<typeof computer>) => reg.deleteWorker(pc.id)]) {
    const pc = computer(t);
    await pc.comes();
    await pc.says('fetched');
    assert.deepEqual(pc.requests(), [FETCH, INSTALL]);
    await goes(pc);
  }
  await sleep(updateLimits.installMs + 300);
  assert.equal(failures(), before);
});

/* --------------------------- a release that isn't there --------------------------- */

test('it can\'t reach the place of the release: Admin hears why, and it goes on converting until it has tried again', async (t) => {
  // (A newer release for this server would be no way out.)
  knows(NEWER);
  const pc = computer(t);
  const reason = () => reg.listWorkers().find((w) => w.id === pc.id)!.updateReason;
  await pc.comes();
  await pc.says('fetching');
  assert.deepEqual([pc.update(), reason()], ['running', undefined]);
  await pc.says('offline', 'The remote name could\nnot be resolved');
  assert.deepEqual([pc.requests(), pc.update(), reason(), pc.told()], [[FETCH], 'notYet', 'The remote name could not be resolved', null]);
  assert.equal(helperNow(pc.id).takesNew, true, 'it goes on converting');
  await pc.says('offline');
  assert.deepEqual([pc.update(), reason()], ['notYet', undefined], 'it gives none');
  assert.equal(recentLogLines(2000).filter((l) => l.includes('Garage PC') && l.includes('not be resolved')).length, 0, 'nothing has gone wrong');
  // By hand at once, else it tries again by itself.
  await pc.says('offline', 'no way there');
  assert.equal(await pc.press(), '200');
  await until('the request', () => pc.requests().length > 1);
  assert.deepEqual(pc.requests()[1], { ...FETCH, byHand: true });
  await pc.says('fetching');
  assert.deepEqual([pc.update(), reason()], ['running', undefined]);
  await pc.says('fetched');
  assert.deepEqual(pc.requests().at(-1), INSTALL);
});

for (const [what, version, latest, is] of [
  ['a newer release is known: this server is to be updated first', MINE, NEWER, 'serverFirst'],
  ['none is known: this server\'s own isn\'t there yet', MINE, null, 'notYet'],
  ['only its own and older ones are known', MINE, MINE, 'notYet'],
  ['a trial version, which never gets there, stays quiet', `${NEWER}-beta.1`, NEWER, 'notYet'],
] as const) {
  test(`its release is gone from GitHub, and ${what}`, async (t) => {
    config.version = version;
    knows(latest);
    const pc = computer(t);
    await pc.comes();
    await pc.says('gone');
    assert.deepEqual([pc.requests(), pc.update(), pc.told()], [[{ ...FETCH, version }], is, null]);
    assert.equal(helperNow(pc.id).takesNew, true, 'it goes on converting');
    // It tries again by itself, and this time it is there.
    await pc.says('fetching');
    await pc.says('fetched');
    assert.deepEqual(pc.requests().at(-1), { ...INSTALL, version });
  });
}
