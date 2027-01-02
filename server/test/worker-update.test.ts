import { after, afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import child, { execFile, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { functionsOf, sharedPs1 } from '../../scripts/lib/shared-ps1.mjs';
import { removeAll } from './film-fake.ts';
type UpdateResult = import('../src/worker/update.ts').UpdateResult;
type UpdateState = import('../src/worker/update.ts').UpdateState;

/* How Vibe Worker comes to a newer version: what the program itself does about it, and the script that Windows runs for it with all rights. The whole way, with
   the setup program, is tried on Windows: scripts/worker-setup-test.ps1, "Update". */

const { config } = await import('../src/config.ts');
const { Updates, taskIsThere, updateTiming } = await import('../src/worker/update.ts');
const { recentLogLines } = await import('../src/util/log.ts');

const HOUR = 3_600_000;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-worker-update-'));
after(() => removeAll(root));

/* ------------------------------ the program ------------------------------ */

const [major, minor, patch] = config.version.split('.').map((n) => parseInt(n, 10)) as [number, number, number];
const NEXT = `${major}.${minor}.${patch + 1}`;
const AFTER_NEXT = `${major}.${minor}.${patch + 2}`;
const request = path.join(config.dataDir, 'update-request.json');

const made: { close(): void }[] = [];
/** A test with a PC has a clock of its own, which only goes when it is told to. */
let itsClock = false;
afterEach(() => {
  for (const its of made.splice(0)) its.close();
  mock.timers.reset();
  itsClock = false;
  fs.rmSync(request, { force: true });
});
/** Whatever was begun has got to where it waits for a clock. */
const settled = () => new Promise((done) => setImmediate(done));
const passes = async (ms: number) => {
  mock.timers.tick(ms);
  await settled();
};

const ids = new Set<string>();
let folders = 0;
/** A PC with a paired server, which has `version`, and a task that only notes what it was asked for. What comes of it a test says itself. */
function pc({ version = NEXT as string | null, folder = path.join(root, `updates-${++folders}`), broken = false, busy = false } = {}) {
  if (!itsClock) mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.parse('2027-01-01T20:00:00Z') });
  itsClock = true;
  fs.mkdirSync(folder, { recursive: true });
  const its = { version, broken, folder, busy, said: [] as string[] };
  const updates = new Updates({
    serverVersion: () => its.version, folder, busy: () => its.busy,
    stop: async () => void its.said.push('goodbye'),
    say: (state: UpdateState) => void its.said.push(state),
    run: async (task) => {
      if (its.broken) throw new Error('Access is denied.');
      assert.equal(task, 'Vibe Worker updater');
      const asked = JSON.parse(fs.readFileSync(request, 'utf8')) as { version: string; step: string; id: string };
      assert.deepEqual(Object.keys(asked), ['version', 'step', 'id']);
      // (By that the task knows a request that it has had.)
      assert.match(asked.id, /^[0-9a-f]{32}$/);
      assert.ok(!ids.has(asked.id), 'each request has an id of its own');
      ids.add(asked.id);
      its.said.push(`task: ${asked.step} ${asked.version}`);
    },
  });
  made.push(updates);
  /** What was said since it was asked last. */
  const said = () => its.said.splice(0).join(', ');
  const writes = (result: object) => fs.writeFileSync(path.join(folder, 'result.json'), JSON.stringify(result));
  return {
    its, updates, said, writes,
    asks: async (m: object) => {
      updates.asked({ version: NEXT, install: false, ...m });
      await settled();
      return said();
    },
    /** The task is through. */
    ends: async (reason: UpdateResult['reason'], more: Partial<UpdateResult> = {}) => {
      writes({ ok: reason === null, version: NEXT, step: 'fetch', reason, message: 'What came of it.', at: new Date().toISOString(), installed: config.version, ...more });
      await passes(updateTiming.lookMs);
      return said();
    },
    /** The same PC after a restart of the program. */
    again: () => pc({ version, folder }),
  };
}

test('only the version of its own server is taken, and only a newer one', async () => {
  const REFUSED: [string, object, (string | null)?][] = [
    ["not the server's", { version: AFTER_NEXT }],
    ['the same', { version: config.version }, config.version],
    ['an older one', { version: '0.9.9' }, '0.9.9'],
    ['one before it', { version: `${config.version}-beta.1` }, `${config.version}-beta.1`],
    ["nobody knows the server's", {}, null],
    ...['', 'latest', `v${NEXT}`, `${NEXT}\n`, `${NEXT}/../../x`, `${NEXT}-`, `${NEXT}-${'x'.repeat(41)}`, `${major}.${minor + 1}`, `${NEXT}.1`, '٣.٠.٠'].map((version): [string, object, string] => [JSON.stringify(version), { version }, version]),
    ['a number', { version: 2 }, '2'],
    ['a list', { version: [NEXT] }],
    ['none', { version: undefined }],
  ];
  for (const [what, m, version = NEXT] of REFUSED) {
    const it = pc({ version });
    assert.equal(await it.asks(m), '', what);
    assert.equal(await it.asks({ ...m, install: true, byHand: true }), '', `${what}, by hand`);
    assert.ok(!fs.existsSync(request), what);
  }
  for (const version of [NEXT, `${NEXT}-beta.1`, `${major + 1}.0.0-rc.10`]) assert.equal(await pc({ version }).asks({ version }), `fetching, task: fetch ${version}`);
});

test('paired with a server of the same version: once that comes back with the next one, its request is taken', async () => {
  const it = pc({ version: config.version });
  assert.equal(await it.asks({ version: config.version }), '');
  assert.equal(await it.asks({}), '', "it isn't the server's yet");
  it.its.version = NEXT;
  assert.equal(await it.asks({}), `fetching, task: fetch ${NEXT}`);
});

test('it is fetched first, and installed only when the server says so; before that the worker says goodbye', async () => {
  const it = pc();
  assert.equal(await it.asks({ install: true }), `fetching, task: fetch ${NEXT}`, 'also when the server is in a hurry');
  assert.equal(await it.asks({ install: true }), 'fetching', 'asked again meanwhile, as when the line was cut');
  await passes(10 * updateTiming.lookMs);
  assert.equal(it.said(), '');
  assert.equal(await it.ends(null), 'fetched');
  await passes(48 * HOUR);
  assert.equal(it.said(), '', 'nothing is installed by itself');
  assert.equal(await it.asks({}), 'fetched');
  assert.equal(await it.asks({ install: true }), `installing, goodbye, task: install ${NEXT}`);
  assert.equal(await it.asks({ install: true }), '', 'only once');
  assert.equal(it.updates.failed, null);
});

test('what was fetched is still there after a restart, and a newer version has to be fetched itself', async () => {
  const it = pc();
  await it.asks({});
  await it.ends(null);
  const again = it.again();
  assert.equal(await again.asks({}), 'fetched');
  again.its.version = AFTER_NEXT;
  assert.equal(await again.asks({ version: AFTER_NEXT, install: true }), `fetching, task: fetch ${AFTER_NEXT}`);
});

test('the worker clears away its own request: once there is a result, and at its start one from before', async () => {
  const it = pc();
  await it.asks({});
  assert.ok(fs.existsSync(request), 'the task reads it, and leaves it there');
  for (const reason of ['gone', null] as const) {
    await it.ends(reason);
    assert.ok(!fs.existsSync(request), String(reason));
    await it.asks({ byHand: true, install: reason === null });
    assert.ok(fs.existsSync(request));
  }
  it.again();
  assert.ok(!fs.existsSync(request), 'after a restart it is not done at some later time');
});

test('the server gets a newer version while one is being fetched: that one comes after it', async () => {
  const it = pc();
  await it.asks({});
  it.its.version = AFTER_NEXT;
  assert.equal(await it.asks({ version: AFTER_NEXT }), '');
  assert.equal(await it.ends(null), `fetched, fetching, task: fetch ${AFTER_NEXT}`);
});

test("a version that isn't there, and no way to it: nobody is troubled, and it is tried again after 4 hours", async () => {
  for (const [reason, word] of [['gone', 'gone'], ['offline', 'offline']] as const) {
    const it = pc();
    await it.asks({});
    assert.equal(await it.ends(reason), word, reason);
    assert.equal(it.updates.failed, null, reason);
    assert.equal(await it.asks({}), word, 'asked again it waits');
    const again = it.again();
    await passes(4 * HOUR - 60_000);
    assert.equal(it.said() + again.said(), '', reason);
    await passes(60_000);
    assert.equal(it.said(), `fetching, task: fetch ${NEXT}`, reason);
    assert.equal(again.said(), `fetching, task: fetch ${NEXT}`, 'also after a restart');
    assert.equal(await it.ends(null), 'fetched');
  }
});

test('a file that is not the one of the release, and a setup program that fails: said, and tried again after 24 hours or by hand', async () => {
  for (const step of ['fetch', 'install'] as const) {
    const begin = async () => {
      const it = pc();
      await it.asks({});
      if (step === 'install') {
        await it.ends(null);
        await passes(1000);
        await it.asks({ install: true });
      }
      assert.equal(await it.ends(step === 'fetch' ? 'checksum' : 'setup', { step }), 'failed', step);
      return it;
    };
    const it = await begin();
    assert.equal(it.updates.failed, NEXT);
    assert.equal(await it.asks({ install: true }), 'failed', 'asked again it waits');
    const again = it.again();
    assert.equal(again.updates.failed, NEXT, 'after a restart, too');
    assert.equal(await again.asks({}), 'failed');
    await passes(24 * HOUR - 60_000);
    assert.equal(it.said() + again.said(), '', step);
    await passes(60_000);
    for (const one of [it, again]) {
      assert.equal(one.said(), `fetching, task: fetch ${NEXT}`, 'from the beginning');
      assert.equal(one.updates.failed, null);
    }

    const byHand = await begin();
    assert.equal(await byHand.asks({ byHand: true }), `fetching, task: fetch ${NEXT}`, 'by hand at once');
    assert.equal(byHand.updates.failed, null);
    const other = await begin();
    other.its.version = AFTER_NEXT;
    assert.equal(await other.asks({ version: AFTER_NEXT }), `fetching, task: fetch ${AFTER_NEXT}`, 'and another version has not failed yet');
  }
});

test('when its time has come it is only tried again if the server still has that version', async () => {
  const it = pc();
  await it.asks({});
  await it.ends('gone');
  it.its.version = AFTER_NEXT;
  await passes(5 * HOUR);
  assert.equal(it.said(), '');
});

test('what was installed meanwhile has not failed any more', () => {
  const it = pc();
  for (const version of [config.version, '0.9.9']) {
    it.writes({ ok: false, version, step: 'install', reason: 'setup', message: '', at: new Date().toISOString(), installed: config.version });
    assert.equal(it.again().updates.failed, null);
  }
});

/** A PC on which setup broke off after its first file: this program is the new one already, and Windows still lists the one before. */
function halfDone(more: Partial<UpdateResult> = {}, its: Parameters<typeof pc>[0] = {}) {
  const folder = path.join(root, `updates-${++folders}`);
  const before = pc({ version: config.version, folder });
  before.writes({ ok: false, version: config.version, step: 'install', reason: 'setup', message: '', at: new Date(Date.now() - 1000).toISOString(), installed: '0.9.9', ...more });
  return pc({ version: config.version, folder, ...its });
}

test('setup broke off after its first file, so this program is the new version beside older files: it is said, and tried again after 24 hours or by hand', async () => {
  const it = halfDone();
  assert.equal(it.updates.failed, config.version);
  assert.equal(await it.asks({ version: config.version }), 'failed', 'asked again it waits');
  const byHand = halfDone();
  assert.equal(await byHand.asks({ version: config.version, byHand: true }), `fetching, task: fetch ${config.version}`, 'by hand at once');
  assert.equal(byHand.updates.failed, null);

  await passes(24 * HOUR - 60_000);
  assert.equal(it.said(), '');
  await passes(60_000);
  assert.equal(it.said(), `fetching, task: fetch ${config.version}`);
  // No server asks a worker that is of its own version already, so what is fetched is installed without its word.
  assert.equal(await it.ends(null, { version: config.version, installed: '0.9.9' }), `fetched, installing, goodbye, task: install ${config.version}`);
  assert.equal(await it.ends('setup', { version: config.version, step: 'install', installed: '0.9.9' }), 'failed');
  assert.equal(it.updates.failed, config.version);
});

test('what setup left half done is only gone on with while nothing is converted here', async () => {
  const it = halfDone({}, { busy: true });
  await it.asks({ version: config.version, byHand: true });
  assert.equal(await it.ends(null, { version: config.version, installed: '0.9.9' }), 'fetched');
  await passes(HOUR);
  assert.equal(it.said(), '');
  it.its.busy = false;
  await passes(updateTiming.lookMs);
  assert.equal(it.said(), `installing, goodbye, task: install ${config.version}`);
});

test('half done, it goes on trying: without a network, away from its server, and when its time came while the PC was off', async () => {
  const it = halfDone({}, { version: null });
  await passes(24 * HOUR);
  assert.equal(it.said(), `fetching, task: fetch ${config.version}`);
  assert.equal(await it.ends('offline', { version: config.version, installed: '0.9.9' }), 'offline');
  await passes(4 * HOUR);
  assert.equal(it.said(), `fetching, task: fetch ${config.version}`);

  const late = halfDone({ at: new Date(Date.now() - 48 * HOUR).toISOString() });
  assert.equal(late.updates.failed, config.version);
  // (The task starts with Windows, too, and has the first turn.)
  assert.equal(late.said(), '');
  await passes(updateTiming.installMs);
  assert.equal(late.said(), `fetching, task: fetch ${config.version}`);
});

test('what came of an installation can be written after setup has started this program again', async () => {
  const fetched = { ok: true, step: 'fetch', reason: null };
  const its = { version: config.version, installed: '0.9.9' };
  const failed = halfDone(fetched);
  assert.equal(failed.updates.failed, null);
  assert.equal(await failed.ends('setup', { ...its, step: 'install' }), 'failed');
  assert.equal(failed.updates.failed, config.version);

  const whole = halfDone(fetched);
  assert.equal(await whole.ends(null, { ...its, step: 'install', installed: config.version }), '');
  const silent = halfDone(fetched);
  await passes(updateTiming.installMs);
  assert.equal(silent.said(), 'failed', 'nothing was written at all');
  assert.equal(silent.updates.failed, config.version);
  await passes(48 * HOUR);
  assert.deepEqual([whole.said(), whole.updates.failed], ['', null]);

  // It broke off before the first file: this is the older one, and its server asks at once.
  const older = pc();
  await older.asks({});
  await older.ends(null);
  const again = older.again();
  again.writes({ ok: false, version: NEXT, step: 'install', reason: 'setup', message: '', at: new Date(Date.now() + 1000).toISOString(), installed: config.version });
  again.updates.asked({ version: NEXT, install: true });
  await settled();
  assert.equal([...new Set(again.its.said)].join(), 'failed', 'and it is not tried again at once');
});

test('setup breaks off and is run again, and starts this program in between: it waits for what comes of that before it has anything installed', async () => {
  const it = pc();
  await it.asks({});
  await it.ends(null);
  const between = () => {
    fs.writeFileSync(path.join(it.its.folder, 'installing.json'), '{}');
    return it.again();
  };
  const failed = between();
  assert.equal(await failed.asks({}), 'fetched');
  assert.equal(await failed.asks({ install: true }), 'installing', 'no goodbye, and no second task');
  assert.equal(await failed.asks({ install: true }), 'installing', 'asked again meanwhile');
  assert.ok(!fs.existsSync(request));
  assert.equal(await failed.ends('setup', { step: 'install' }), 'failed');
  assert.equal(failed.updates.failed, NEXT);
  await passes(HOUR);
  assert.equal(failed.said(), '');

  // Nobody is at it, after all: the PC went off, and the task has not come back.
  it.writes({ ok: true, version: NEXT, step: 'fetch', reason: null, message: '', at: new Date().toISOString(), installed: config.version });
  const alone = between();
  assert.equal(await alone.asks({ install: true }), 'installing');
  alone.its.busy = true;
  await passes(updateTiming.installMs);
  assert.equal(alone.said(), '', 'a film has begun meanwhile');
  alone.its.busy = false;
  await passes(updateTiming.lookMs);
  assert.equal(alone.said(), `installing, goodbye, task: install ${NEXT}`);
});

test('by a clock that was wrong nothing waits for years', async () => {
  const it = pc();
  it.writes({ ok: false, version: NEXT, step: 'install', reason: 'setup', message: '', at: '2039-01-01T00:00:00.000Z', installed: config.version });
  assert.equal(await it.again().asks({}), `fetching, task: fetch ${NEXT}`);
});

test("the task can't be started: while fetching that is as without a network, and before the installation a failure", async () => {
  const it = pc({ broken: true });
  assert.equal(await it.asks({}), 'fetching, offline');
  assert.equal(it.updates.failed, null);
  it.its.broken = false;
  await passes(4 * HOUR);
  assert.equal(it.said(), `fetching, task: fetch ${NEXT}`);
  await it.ends(null);
  it.its.broken = true;
  assert.equal(await it.asks({ install: true }), 'installing, goodbye, failed');
  assert.equal(it.updates.failed, NEXT);
  assert.ok(!fs.existsSync(request), 'and the next start of Windows, which starts the task, finds nothing to do');
});

test("whether the task is there: on Windows the log says why it can't be found, elsewhere there is none to look for", async (t) => {
  const system = Object.getOwnPropertyDescriptor(process, 'platform')!;
  let answer: [Error | null, string, string] = [null, '', ''];
  t.mock.method(child, 'execFile', (_file: string, args: string[], _o: object, done: (...o: unknown[]) => void) => {
    assert.deepEqual(args, ['/Query', '/TN', 'Vibe Worker updater']);
    setImmediate(done, ...answer);
  });
  syncBuiltinESMExports();
  t.after(() => {
    Object.defineProperty(process, 'platform', system);
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  /** What it answers, and what the log says of it, where Windows answers with `error` and `said`. */
  const looks = async (platform: string, error: object | null, said = '') => {
    Object.defineProperty(process, 'platform', { ...system, value: platform });
    answer = [error && Object.assign(new Error('Command failed: schtasks.exe /Query'), error), '', said];
    const before = recentLogLines(2000).length;
    const there = await taskIsThere();
    return [there, recentLogLines(2000).slice(before).map((l) => l.replace(/^.*can't be asked for a newer version/, '')).join()];
  };
  assert.deepEqual(await looks('win32', null), [true, '']);
  const WHY: [string, object, string, string][] = [
    ['no task, or no right to see it', { code: 1 }, 'ERROR: Access is denied.\r\n', 'ERROR: Access is denied.'],
    ['no answer in time', { killed: true, signal: 'SIGTERM', code: null }, '', 'Windows has not answered in 60 s'],
    ['it does not start', { code: 'ENOENT', message: 'spawn schtasks.exe ENOENT' }, '', 'spawn schtasks.exe ENOENT'],
  ];
  for (const [what, error, said, why] of WHY) {
    assert.deepEqual(await looks('win32', error, said), [false, `, for the task that updates isn't found: ${why}`], what);
    assert.deepEqual(await looks('linux', error, said), [false, ''], what);
  }
});

test('a task that says nothing: the worker does not wait for it for ever', async () => {
  const it = pc();
  await it.asks({});
  await passes(updateTiming.fetchMs);
  assert.equal(it.said(), 'offline');
  assert.equal(it.updates.failed, null);
  await passes(4 * HOUR);
  assert.equal(it.said(), `fetching, task: fetch ${NEXT}`);
  await it.ends(null);
  await it.asks({ install: true });
  // (An installation that has worked ends this program. Of one that says so and leaves it running nothing has come.)
  assert.equal(await it.ends(null, { step: 'install' }), '');
  assert.ok(fs.existsSync(request));
  await passes(updateTiming.installMs);
  assert.equal(it.said(), 'failed');
  assert.ok(!fs.existsSync(request), 'nor is it done at some later time');
});

test('a result is taken field by field, and only the one of this step', async () => {
  const good = { ok: true, version: NEXT, step: 'fetch', reason: null, message: '', installed: config.version };
  const it = pc();
  await it.asks({});
  const at = () => new Date().toISOString();
  for (const bad of [
    null, [], 'fetched', {}, { ...good }, { ...good, at: 'yesterday' }, { ...good, at: at(), ok: 'true' }, { ...good, at: at(), ok: false }, { ...good, at: at(), reason: 'other' }, { ...good, at: at(), reason: 'gone' },
    { ...good, at: at(), step: 'install' }, { ...good, at: at(), version: AFTER_NEXT }, { ...good, at: at(), message: 5 }, { ...good, at: at(), installed: undefined }, { ...good, at: at(), installed: 'latest' }, { ...good, at: at(), message: 'x'.repeat(70_000) },
  ]) {
    it.writes(bad as object);
    await passes(updateTiming.lookMs);
    assert.equal(it.said(), '', JSON.stringify(bad)?.slice(0, 200));
  }
  // (PowerShell 5.1 can begin a file with a byte order mark.)
  fs.writeFileSync(path.join(it.its.folder, 'result.json'), `\uFEFF${JSON.stringify({ ...good, at: at() })}`);
  await passes(updateTiming.lookMs);
  assert.equal(it.said(), 'fetched');
});

/* ------------------------------ the script, in PowerShell where there is one ------------------------------ */

const powershell = ['powershell.exe', 'pwsh'].find((name) => spawnSync(name, ['-NoProfile', '-Command', 'exit 0']).status === 0);
const skip = !powershell && 'no PowerShell here';
const packaging = new URL('../../packaging/', import.meta.url);
const read = (file: string) => fs.readFileSync(new URL(file, packaging), 'utf8').replace(/\r\n/g, '\n');
const SETUP = (version: string) => `vibe-worker-${version}-windows-x64-setup.exe`;
const sumOf = (what: string) => createHash('sha256').update(what).digest('hex');

/** Where releases can be fetched, by their files. All that was asked for is noted. */
const releases: Record<string, string> = {};
const wanted: string[] = [];
const web = http.createServer((req, res) => {
  wanted.push(req.url!);
  const file = releases[req.url!];
  res.writeHead(file === undefined ? 404 : 200, { 'content-type': 'application/octet-stream' }).end(file);
});
let base = '';
const publish = (version: string, setup: string, sums = `${sumOf('x')}  vibe-${version}-windows-x64-setup.exe\n${sumOf(setup)}  ${SETUP(version)}\n`) => {
  Object.assign(releases, { [`/v${version}/${SETUP(version)}`]: setup, [`/v${version}/SHA256SUMS.txt`]: sums });
};
after(() => void web.close());

let scripts = 0;
const id = () => randomUUID().replaceAll('-', '');
/** A PC with Vibe Worker 1.0.70. Its setup program only notes that it was run, and with what in its file, and is installed then. */
async function installed(more = '') {
  if (!base) {
    await new Promise<void>((done) => web.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
  }
  wanted.length = 0;
  const app = path.join(root, `it's $app [${++scripts}]`);
  const updates = path.join(app, 'updates');
  const asked = path.join(app, 'update-request.json');
  fs.mkdirSync(app);
  const script = read('windows-worker/update-vibe-worker.ps1');
  const values = script.slice(script.indexOf("$ErrorActionPreference = "), script.indexOf('\nfunction '));
  // (Without its accounts, which only Windows has.)
  fs.writeFileSync(path.join(app, 'shared.ps1'), [...functionsOf(sharedPs1(read)).values()].join('\n\n'));
  fs.writeFileSync(path.join(app, 'try.ps1'), [values, ...functionsOf(script).values(), `
    $RequestFile = Join-Path $PSScriptRoot 'update-request.json'
    $script:values = @{ DisplayVersion = '1.0.70'; UpdateBase = '${base}/' }
    function Get-Value($Key, $Name) { [string]$script:values[$Name] }
    function Start-Setup($File) { Write-Host "runs $([IO.File]::ReadAllText($File)), beside $((Get-ChildItem -LiteralPath $UpdatesDir | Where-Object { $_.Name -ne 'taken.json' } | Sort-Object Name | ForEach-Object { $_.Name }) -join ' ')"; $script:values.DisplayVersion = '1.0.71'; 0 }
    ${more}
    Update-Worker
  `].join('\n\n'));
  return {
    app, updates,
    /** Runs it, as the task does, and gives what it said. `ask`: with this request, which the worker takes away after that. What `between` does is done after that, and before the script runs. */
    run: async (ask?: unknown, between = () => {}) => {
      if (ask !== undefined) fs.writeFileSync(asked, typeof ask === 'string' ? ask : JSON.stringify(ask && typeof ask === 'object' && !Array.isArray(ask) && !('id' in ask) ? { ...ask, id: id() } : ask));
      const before = fs.existsSync(asked) && fs.readFileSync(asked, 'utf8');
      between();
      const said = await new Promise<string>((done, fail) => {
        execFile(powershell!, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(app, 'try.ps1')], { encoding: 'utf8' }, (e, stdout, stderr) => (e ? fail(new Error(`${stdout}${stderr}`)) : done(stdout.trim())));
      });
      assert.equal(fs.existsSync(asked) && fs.readFileSync(asked, 'utf8'), before, 'the request is as it was');
      if (ask !== undefined) fs.rmSync(asked);
      return said;
    },
    result: () => {
      const { at, message, ...its } = JSON.parse(fs.readFileSync(path.join(updates, 'result.json'), 'utf8')) as UpdateResult;
      assert.ok(Math.abs(Date.parse(at) - Date.now()) < 60_000 && message, `${at} ${message}`);
      return its;
    },
    /** (Without the note of the request that it had last, which always stays.) */
    files: () => {
      if (!fs.existsSync(updates)) return null;
      const its = fs.readdirSync(updates).sort();
      assert.ok(its.includes('taken.json'), String(its));
      return its.filter((name) => name !== 'taken.json');
    },
  };
}
const fetched = { ok: true, version: '1.0.71', step: 'fetch', reason: null, installed: '1.0.70' };
const isInstalled = { ...fetched, step: 'install', installed: '1.0.71' };

test('the script fetches the release from its one place, checks it, and only runs it when that is asked for as well', { skip }, async () => {
  publish('1.0.71', 'the new setup');
  const it = await installed();
  assert.equal(await it.run({ version: '1.0.71', step: 'fetch' }), '');
  assert.deepEqual(it.result(), fetched);
  assert.deepEqual(it.files(), ['fetched.json', 'result.json', SETUP('1.0.71')]);
  assert.deepEqual(wanted, ['/v1.0.71/SHA256SUMS.txt', `/v1.0.71/${SETUP('1.0.71')}`]);
  assert.equal(await it.run({ version: '1.0.71', step: 'install' }), `runs the new setup, beside installing.json result.json ${SETUP('1.0.71')}`);
  assert.deepEqual(it.result(), isInstalled);
  assert.deepEqual(it.files(), ['result.json']);
  assert.equal(wanted.length, 2, 'nothing more is fetched for that');
});

test('without a request for a newer version it does nothing at all', { skip }, async () => {
  const it = await installed();
  const OF_NONE = [
    undefined, { version: '1.0.70', step: 'fetch' }, { version: '1.0.69', step: 'install' }, { version: '1.0.70-beta.1', step: 'fetch' }, { version: 'latest', step: 'fetch' }, { version: '1.0.71\n', step: 'fetch' },
    { version: '../1.0.71', step: 'fetch' }, { version: ['1.0.71'], step: 'fetch' }, { version: '1.0.71' }, { version: '1.0.71', step: 'other' }, { step: 'fetch' }, 'not JSON', '[]', '', JSON.stringify({ version: '1.0.71', step: 'fetch', more: 'x'.repeat(5000) }),
  ];
  for (const ask of OF_NONE) {
    assert.equal(await it.run(ask), '', JSON.stringify(ask)?.slice(0, 100));
    assert.equal(it.files(), null, JSON.stringify(ask)?.slice(0, 100));
  }
  assert.deepEqual(wanted, []);
  const none = await installed("$script:values.DisplayVersion = ''");
  await none.run({ version: '1.0.71', step: 'fetch' });
  assert.equal(none.files(), null, 'Windows knows of no Vibe Worker');
});

test('a request is known by its id: without a proper one it is none, and one that was taken is not taken again', { skip }, async () => {
  publish('1.0.71', 'the new setup');
  const it = await installed();
  for (const bad of [undefined, null, '', 5, [id()], id().slice(1), `${id()}0`, id().toUpperCase().replace(/\d/g, 'A'), `${id()}\n`]) {
    assert.equal(await it.run({ version: '1.0.71', step: 'fetch', id: bad }), '', JSON.stringify(bad));
    assert.equal(it.files(), null, JSON.stringify(bad));
  }
  const first = { version: '1.0.71', step: 'fetch', id: id() };
  await it.run(first);
  assert.equal(wanted.length, 2);
  const { at } = JSON.parse(fs.readFileSync(path.join(it.updates, 'result.json'), 'utf8')) as UpdateResult;
  // As at the next start of Windows, when the worker hasn't come to take it away.
  await it.run(first);
  const install = { version: '1.0.71', step: 'install', id: id() };
  assert.equal((JSON.parse(fs.readFileSync(path.join(it.updates, 'result.json'), 'utf8')) as UpdateResult).at, at, 'nothing was done');
  assert.match(await it.run(install), /^runs the new setup/);
  fs.writeFileSync(path.join(it.updates, 'fetched.json'), '{}');
  assert.equal(await it.run(install), '');
  assert.deepEqual(it.files(), ['fetched.json', 'result.json']);
});

test('a request that is written while another one is worked on is done after it', { skip }, async () => {
  publish('1.0.71', 'the new setup');
  // (The task is queued then, so the script runs once more.)
  const it = await installed(`function Start-Setup { [IO.File]::WriteAllText($RequestFile, '{"version":"1.0.72","step":"fetch","id":"${id()}"}'); $script:values.DisplayVersion = '1.0.71'; 0 }`);
  await it.run({ version: '1.0.71', step: 'fetch' });
  const asked = path.join(it.app, 'update-request.json');
  fs.writeFileSync(asked, JSON.stringify({ version: '1.0.71', step: 'install', id: id() }));
  await assert.rejects(it.run(), /the request is as it was/);
  assert.equal(it.result().version, '1.0.71');
  delete releases[`/v1.0.72/${SETUP('1.0.72')}`];
  delete releases['/v1.0.72/SHA256SUMS.txt'];
  await it.run();
  assert.deepEqual(it.result(), { ...fetched, ok: false, version: '1.0.72', reason: 'gone', installed: '1.0.70' });
});

test('when the PC went off while setup had the worker ended, the script has it go on, and never while setup is at it', { skip }, async () => {
  publish('1.0.71', 'the new setup');
  // (What setup notes until Windows starts again is a key of the registry. Here it is a file.)
  const it = await installed(`
    function Resume-Worker { Write-Host 'it goes on' }
    function Test-Path($LiteralPath) { if ($LiteralPath -like 'HKLM:*') { return Microsoft.PowerShell.Management\\Test-Path -LiteralPath (Join-Path $PSScriptRoot $LiteralPath.Split([char]92)[-1]) }; Microsoft.PowerShell.Management\\Test-Path -LiteralPath $LiteralPath }
    if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'stopped')) { $script:values.Stopped = '1' }`);
  const put = (name: string, what: string | null) => (what === null ? fs.rmSync(path.join(it.app, name)) : fs.writeFileSync(path.join(it.app, name), what));
  put('vibe-worker.exe', 'the program');
  assert.equal(await it.run(), '', 'nothing was ended');
  put('stopped', '');
  assert.equal(await it.run(), 'it goes on');
  put('At work', '');
  assert.equal(await it.run(), '', 'setup is at it');
  put('At work', null);
  put('vibe-worker.exe', '');
  assert.equal(await it.run(), '', 'there is no program yet');
  put('vibe-worker.exe', 'the program');
  // What is half installed comes before it, and runs setup anyway. A request is done after it.
  assert.match(await it.run({ version: '1.0.71', step: 'fetch' }), /^it goes on$/);
  assert.equal(it.result().step, 'fetch');
  fs.renameSync(path.join(it.updates, 'fetched.json'), path.join(it.updates, 'installing.json'));
  assert.match(await it.run(), /^runs the new setup/);
  // The names are those that the script of setup uses.
  const its = read('windows-worker/vibe-worker-setup.ps1');
  for (const script of [its, read('windows-worker/update-vibe-worker.ps1')]) assert.match(script, /"\$RegistryKey\\At work"/);
  assert.match(its, /\$RegistryKey\.Substring\(6\)\)\\At work", \[Microsoft\.Win32\.RegistryKeyPermissionCheck\]::Default, \[Microsoft\.Win32\.RegistryOptions\]::Volatile\)/);
});

test('in the folder of the settings the script changes nothing, wherever that leads', { skip }, async () => {
  publish('1.0.71', 'the new setup');
  const it = await installed("$RequestFile = Join-Path (Join-Path $PSScriptRoot 'settings') 'update-request.json'");
  const [settings, elsewhere] = [path.join(it.app, 'settings'), path.join(it.app, 'elsewhere')];
  const what = JSON.stringify({ version: '1.0.71', step: 'fetch', id: id() });
  fs.mkdirSync(elsewhere);
  for (const name of ['update-request.json', 'another']) fs.writeFileSync(path.join(elsewhere, name), what);
  fs.symlinkSync(elsewhere, settings, 'junction');
  await it.run();
  assert.deepEqual(fs.readdirSync(elsewhere).sort(), ['another', 'update-request.json']);
  for (const name of fs.readdirSync(elsewhere)) assert.equal(fs.readFileSync(path.join(elsewhere, name), 'utf8'), what);
  assert.ok(fs.lstatSync(settings).isSymbolicLink());
  // In words: it deletes and writes only in its own folder.
  const code = read('windows-worker/update-vibe-worker.ps1').replace(/<#[^]*?#>/g, '').replace(/^\s*#.*$/gm, '');
  assert.deepEqual(code.split('\n').filter((line) => line.includes('$RequestFile')).map((line) => line.trim().replace(/=.*Join-Path.*/, '= its path')), ['$RequestFile = its path', '$its = Read-Values $RequestFile']);
});

test('a release that is not there, no answer, and a file that is another one: what is said of each, and nothing stays', { skip }, async () => {
  publish('1.0.72', 'something else', `${sumOf('the new setup')} *${SETUP('1.0.72')}\r\n`);
  publish('1.0.73', 'the new setup', `${sumOf('x')}  vibe-1.0.73-windows-x64-setup.exe\n`);
  publish('1.0.74', 'the new setup');
  delete releases[`/v1.0.74/${SETUP('1.0.74')}`];
  const it = await installed();
  for (const [version, reason] of [['1.0.79', 'gone'], ['1.0.72', 'checksum'], ['1.0.73', 'gone'], ['1.0.74', 'gone']]) {
    assert.equal(await it.run({ version, step: 'fetch' }), '');
    assert.deepEqual(it.result(), { ...fetched, ok: false, version, reason });
    assert.deepEqual(it.files(), ['result.json']);
  }
  publish('1.0.71', 'the new setup');
  // Nobody listens there; and a drive on which nothing can be kept.
  for (const more of ["$script:values.UpdateBase = 'http://127.0.0.1:9'", "function Save-File { throw 'There is not enough space on the disk.' }"]) {
    const other = await installed(more);
    await other.run({ version: '1.0.71', step: 'fetch' });
    assert.deepEqual(other.result(), { ...fetched, ok: false, reason: 'offline' });
    assert.deepEqual(other.files(), ['result.json']);
  }
});

test('what was fetched is compared once more before it runs', { skip }, async () => {
  publish('1.0.71', 'the new setup');
  const it = await installed();
  const failed = { ...fetched, ok: false, step: 'install', reason: 'checksum' };
  for (const change of [(file: string) => fs.appendFileSync(file, '!'), (file: string) => fs.rmSync(file)]) {
    await it.run({ version: '1.0.71', step: 'fetch' });
    change(path.join(it.updates, SETUP('1.0.71')));
    assert.equal(await it.run({ version: '1.0.71', step: 'install' }), '');
    assert.deepEqual(it.result(), failed);
    assert.deepEqual(it.files(), ['result.json']);
  }
  assert.equal(await it.run({ version: '1.0.71', step: 'install' }), '', 'and what was never fetched not at all');
  assert.deepEqual(it.result(), failed);
});

test('a setup program that fails, or that Windows does not run', { skip }, async () => {
  publish('1.0.71', 'the new setup');
  // 7: refused, nothing is changed. 9: all files are there, and Windows lists it.
  for (const [how, version] of [['7', '1.0.70'], ["$script:values.DisplayVersion = '1.0.71'; 9", '1.0.71'], ["throw 'This program is blocked by group policy.'", '1.0.70']]) {
    const it = await installed(`function Start-Setup { Write-Host 'runs'; ${how} }`);
    await it.run({ version: '1.0.71', step: 'fetch' });
    assert.equal(await it.run({ version: '1.0.71', step: 'install' }), 'runs', 'once');
    assert.deepEqual(it.result(), { ...fetched, ok: false, step: 'install', reason: 'setup', installed: version });
    assert.deepEqual(it.files(), ['result.json']);
  }
});

/** A PC on which the setup program ends with these codes, one after the other. Only at 0 Windows lists the new version. */
const breaksOff = async (codes: number[], more = '') => {
  publish('1.0.71', 'the new setup');
  const it = await installed(`
    function Start-Sleep { }
    function Start-Setup($File) {
      $all = @([IO.File]::ReadAllText("$PSScriptRoot/codes").Split(','))
      [IO.File]::WriteAllText("$PSScriptRoot/codes", ($all[1..$all.Count] -join ','))
      Write-Host "runs $([IO.File]::ReadAllText($File)): $($all[0])"
      if ($all[0] -eq '0') { $script:values.DisplayVersion = '1.0.71' }
      [int]$all[0]
    }
    ${more}`);
  fs.writeFileSync(path.join(it.app, 'codes'), codes.join());
  await it.run({ version: '1.0.71', step: 'fetch' });
  return it;
};
const runs = (...codes: number[]) => codes.map((code) => `runs the new setup: ${code}`).join('\n');
const brokenOff = { ...fetched, ok: false, step: 'install', reason: 'setup' };
const kept = ['installing.json', 'result.json', SETUP('1.0.71')];

test('setup breaks off while it copies, as when an icon starts just then: it is run again at once, a few times', { skip }, async () => {
  const it = await breaksOff([5, 5, 0]);
  assert.equal(await it.run({ version: '1.0.71', step: 'install' }), runs(5, 5, 0));
  assert.deepEqual(it.result(), isInstalled);
  assert.deepEqual(it.files(), ['result.json']);
});

test('when it breaks off each time, all stays that is needed to go on: at the next start of Windows, or as soon as the worker asks', { skip }, async () => {
  const it = await breaksOff([5, 5, 5, 0]);
  assert.equal(await it.run({ version: '1.0.71', step: 'install' }), runs(5, 5, 5));
  assert.deepEqual(it.result(), brokenOff);
  assert.deepEqual(it.files(), kept);
  assert.equal(await it.run(), runs(0), 'as with Windows');
  assert.deepEqual(it.result(), isInstalled);
  assert.deepEqual(it.files(), ['result.json']);

  const asks = await breaksOff([5, 5, 5, 0]);
  await asks.run({ version: '1.0.71', step: 'install' });
  wanted.length = 0;
  assert.equal(await asks.run({ version: '1.0.71', step: 'fetch' }), '', 'while it is only to be fetched nothing is installed');
  assert.deepEqual(asks.result(), fetched);
  assert.deepEqual([wanted, asks.files()], [[], kept], 'it is still there');
  assert.equal(await asks.run({ version: '1.0.71', step: 'install' }), runs(0));
  assert.deepEqual(asks.result(), isInstalled);

  const changed = await breaksOff([5, 5, 5, 0]);
  await changed.run({ version: '1.0.71', step: 'install' });
  fs.appendFileSync(path.join(changed.updates, SETUP('1.0.71')), '!');
  assert.equal(await changed.run({ version: '1.0.71', step: 'fetch' }), '');
  assert.deepEqual([changed.result(), changed.files()], [fetched, ['fetched.json', 'result.json', SETUP('1.0.71')]], 'what is another file by now is fetched anew');
  assert.equal(await changed.run({ version: '1.0.71', step: 'install' }), runs(0));
});

test('once setup has broken off all stays until Windows lists the new version, also when a later run is refused', { skip }, async () => {
  const it = await breaksOff([5, 7, 7, 0]);
  assert.equal(await it.run({ version: '1.0.71', step: 'install' }), runs(5, 7));
  assert.deepEqual([it.result(), it.files()], [brokenOff, kept]);
  assert.equal(await it.run(), runs(7), 'as with Windows');
  assert.deepEqual([it.result(), it.files()], [brokenOff, kept], 'also of one that was begun earlier');
  assert.equal(await it.run(), runs(0));
  assert.deepEqual([it.result(), it.files()], [isInstalled, ['result.json']]);
});

test('on a full drive the fetched file goes, so that there is room to say what has happened', { skip }, async () => {
  const it = await breaksOff([5, 5, 5], `
    function Write-Values([string]$File, $Values) {
      if ($Values.step -eq 'install' -and (Test-Path -LiteralPath (Join-Path $UpdatesDir '${SETUP('1.0.71')}'))) { throw 'There is not enough space on the disk.' }
      [IO.File]::WriteAllText($File, (ConvertTo-Json $Values -Compress))
    }`);
  await it.run({ version: '1.0.71', step: 'install' });
  assert.deepEqual(it.result(), brokenOff);
  assert.deepEqual(it.files(), ['installing.json', 'result.json']);
});

test('the PC went off while setup ran: at the next start it is compared again and run to its end, and only as long as that is newer', { skip }, async () => {
  publish('1.0.71', 'the new setup');
  const off = async (more = '') => {
    const it = await installed(`${more}\nif (Test-Path -LiteralPath "$PSScriptRoot/off") { [IO.File]::Delete("$PSScriptRoot/off"); function Start-Setup { exit 0 } }`);
    await it.run({ version: '1.0.71', step: 'fetch' });
    fs.writeFileSync(path.join(it.app, 'off'), '');
    await it.run({ version: '1.0.71', step: 'install' });
    assert.deepEqual(it.files(), ['installing.json', 'result.json', SETUP('1.0.71')]);
    return it;
  };
  const it = await off();
  assert.match(await it.run(), /^runs the new setup, beside installing\.json /);
  assert.deepEqual(it.result(), isInstalled);
  assert.deepEqual(it.files(), ['result.json']);

  // Windows listed it already when the PC went off.
  const listed = await off("if (Test-Path -LiteralPath \"$PSScriptRoot/listed\") { $script:values.DisplayVersion = '1.0.71' }");
  fs.writeFileSync(path.join(listed.app, 'listed'), '');
  assert.equal(await listed.run(), '');
  assert.deepEqual([listed.result(), listed.files()], [isInstalled, ['result.json']]);

  const changed = await off();
  fs.appendFileSync(path.join(changed.updates, SETUP('1.0.71')), '!');
  assert.equal(await changed.run(), '');
  assert.deepEqual([changed.result().reason, changed.files()], ['checksum', ['result.json']]);

  // Somebody has installed one by hand meanwhile.
  const newer = await off("if (Test-Path -LiteralPath \"$PSScriptRoot/newer\") { $script:values.DisplayVersion = '1.0.72' }");
  fs.writeFileSync(path.join(newer.app, 'newer'), '');
  assert.equal(await newer.run(), '');
  assert.deepEqual(newer.files(), ['result.json']);
});

test('it goes to no other place than its own, and runs the setup program so that nobody is asked', () => {
  const script = read('windows-worker/update-vibe-worker.ps1');
  const code = script.replace(/<#[^]*?#>/g, '').replace(/^\s*#.*$/gm, '');
  assert.deepEqual([...code.matchAll(/https?:\/\/[^'"\s]+/g)].map(String), ['https://github.com/Bucifer6/MediaMax/releases/download']);
  const starts = functionsOf(script).get('Start-Setup') ?? '';
  for (const word of ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/FROMUPDATER=1', '/DIR=']) assert.ok(starts.includes(word), word);
});
