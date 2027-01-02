import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { appIsOut } from '../../scripts/app-is-out.mjs';
import { filesOf, missingFiles } from '../../scripts/release-files.mjs';
import { APP_IS_OUT } from '../src/services/workers/asking.ts';

/* What a release must have before it is published: each file by its exact name, with something in it, and with its line
   in SHA256SUMS.txt, by which the updater and people at home compare what they have fetched. */

const V = '1.0.70';
const SERVER = [`vibe-${V}-windows-x64-setup.exe`, `vibe-${V}-windows-x64.zip`, `vibe-${V}-linux-x64.tar.gz`, `vibe-${V}-linux-arm64.tar.gz`];
const WORKER = `vibe-worker-${V}-windows-x64-setup.exe`;
const sumsOf = (names: string[]) => names.map((name) => `${'a1'.repeat(32)}  ${name}\n`).join('');

/** A folder with these files, each with its line in the sums, as the release job has it before publishing. */
function release(t: TestContext, names: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-release-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const name of names) fs.writeFileSync(path.join(dir, name), 'content');
  fs.writeFileSync(path.join(dir, 'SHA256SUMS.txt'), sumsOf(names));
  return dir;
}

test('the files of a release, with the worker app and without it', () => {
  assert.deepEqual(filesOf(V, { app: false }), SERVER);
  assert.deepEqual(filesOf(V, { app: true }), [...SERVER, WORKER]);
});

test('all there: nothing to say, whatever else lies beside them', (t) => {
  assert.deepEqual(missingFiles(release(t, SERVER), V, { app: false }), []);
  const others = [`vibe-android-phone-${V}.apk`, `vibe-webos-${V}.ipk`, 'vibe-webos.manifest.json', `vibe-${V}-linux-x64.tar.gz.sha256`];
  assert.deepEqual(missingFiles(release(t, [...SERVER, WORKER, ...others]), V, { app: true }), []);
});

test('a file that is missing is named, each of them', (t) => {
  for (const name of [...SERVER, WORKER]) {
    const dir = release(t, [...SERVER, WORKER]);
    fs.rmSync(path.join(dir, name));
    assert.deepEqual(missingFiles(dir, V, { app: true }), [`${name} is missing`]);
  }
});

test('an empty file is named, each of them', (t) => {
  for (const name of [...SERVER, WORKER]) {
    const dir = release(t, [...SERVER, WORKER]);
    fs.writeFileSync(path.join(dir, name), '');
    assert.deepEqual(missingFiles(dir, V, { app: true }), [`${name} is empty`]);
  }
});

test('a file without its line in the sums is named, each of them; a line for a similar name is none for it', (t) => {
  for (const name of [...SERVER, WORKER]) {
    const dir = release(t, [...SERVER, WORKER]);
    const others = [...SERVER, WORKER].filter((other) => other !== name);
    fs.writeFileSync(path.join(dir, 'SHA256SUMS.txt'), sumsOf([...others, `${name}.sha256`, `old-${name}`]) + `${name}\n`);
    assert.deepEqual(missingFiles(dir, V, { app: true }), [`${name} has no line in SHA256SUMS.txt`]);
  }
});

test('no sums at all: every file is without its line', (t) => {
  const dir = release(t, SERVER);
  fs.rmSync(path.join(dir, 'SHA256SUMS.txt'));
  assert.deepEqual(missingFiles(dir, V, { app: false }), SERVER.map((name) => `${name} has no line in SHA256SUMS.txt`));
});

test('a file of another version is named, in place of the right one and beside it', (t) => {
  for (const name of [...SERVER, WORKER]) {
    for (const version of ['1.0.69', '1.0.7', '1.0.70-beta.1']) {
      const other = name.replace(V, version);
      const beside = release(t, [...SERVER, WORKER, other]);
      assert.deepEqual(missingFiles(beside, V, { app: true }), [`${other} is not of version ${V}`]);
      fs.rmSync(path.join(beside, name));
      assert.deepEqual(missingFiles(beside, V, { app: true }), [`${name} is missing`, `${other} is not of version ${V}`]);
    }
  }
});

test('a trial version has files of its own', (t) => {
  const trial = '1.1.0-beta.1';
  const dir = release(t, SERVER.map((name) => name.replace(V, trial)));
  assert.deepEqual(missingFiles(dir, trial, { app: false }), []);
  assert.equal(missingFiles(dir, '1.1.0', { app: false }).length, 8);
});

test("the worker's setup program does not stand in for the server's", (t) => {
  const setup = SERVER[0]!;
  const dir = release(t, [...SERVER.filter((name) => name !== setup), WORKER]);
  for (const app of [true, false]) assert.deepEqual(missingFiles(dir, V, { app }), [`${setup} is missing`]);
});

test("a release without the app: nobody asks for the worker's setup program", (t) => {
  const dir = release(t, SERVER);
  assert.deepEqual(missingFiles(dir, V, { app: false }), []);
  assert.deepEqual(missingFiles(dir, V, { app: true }), [`${WORKER} is missing`]);
});

/* ---- the command, as the release runs it ---- */

const scripts = fileURLToPath(new URL('../../scripts/', import.meta.url));
function command(...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(scripts, 'release-files.mjs'), ...args], { encoding: 'utf8' });
  return { code: status, said: stdout + stderr };
}

test('the command ends with an error and names every fault', (t) => {
  const dir = release(t, SERVER);
  const whole = command(dir, V);
  assert.equal(whole.code, 0, whole.said);
  const withApp = command(dir, V, '--with-app');
  assert.equal(withApp.code, 1, withApp.said);
  assert.ok(withApp.said.includes(`${WORKER} is missing`), withApp.said);

  fs.rmSync(path.join(dir, SERVER[1]!));
  fs.writeFileSync(path.join(dir, SERVER[2]!), '');
  const broken = command(dir, V);
  assert.equal(broken.code, 1, broken.said);
  for (const fault of [`${SERVER[1]} is missing`, `${SERVER[2]} is empty`]) assert.ok(broken.said.includes(fault), broken.said);
});

test('a command that is not written right is no yes', (t) => {
  const dir = release(t, [...SERVER, WORKER]);
  assert.equal(command(dir, V, '--with-app').code, 0);
  for (const args of [[], [dir], [dir, V, 'more'], [dir, V, '--withapp'], [path.join(dir, 'elsewhere'), V]]) {
    const r = command(...args);
    assert.equal(r.code, 1, `${args.join(' ')}: ${r.said}`);
  }
});

/* ---- whether the worker app goes along ---- */

test('whether the app is out is read from the server, and nothing else is taken for it', () => {
  const { status, stdout } = spawnSync(process.execPath, [path.join(scripts, 'app-is-out.mjs')], { encoding: 'utf8' });
  assert.deepEqual([status, stdout], [0, `${APP_IS_OUT}\n`]);

  const line = (value: string) => `const a = 1;\nexport const APP_IS_OUT: boolean = ${value};\nconst b = 2;\n`;
  assert.deepEqual([appIsOut(line('true')), appIsOut(line('false'))], [true, false]);
  for (const text of ['', line("process.env.X === '1'"), line('true') + line('false'), line('true').replace('export', '// export')]) assert.throws(() => appIsOut(text), /APP_IS_OUT/, text);
});

/* ---- the workflows, read as text ---- */

const workflow = (name: string) => fs.readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8');
const releaseYml = workflow('release.yml');
const appYml = workflow('worker-app.yml');
/** The lines of one job, to the next one. */
function jobOf(yml: string, name: string) {
  const job = new RegExp(`\\n {2}${name}:\\n([^]*?)(?=\\n {2}[a-z-]+:\\n|$)`).exec(yml)?.[1];
  assert.ok(job, `there is a job ${name}`);
  return job;
}
const needsOf = (job: string) => (/^ {4}needs: (.+)$/m.exec(job)?.[1] ?? '').replace(/[[\]\s]/g, '').split(',').filter(Boolean);
const conditionOf = (job: string) => /^ {4}if: (.+)$/m.exec(job)?.[1] ?? null;

interface Known { results?: Record<string, string>; app?: boolean; publish?: boolean; inputs?: Record<string, unknown>; event?: string; action?: string; label?: string; labels?: string[]; cancelled?: boolean }
/** What GitHub makes of an expression. Its words for and, or, equal and not mean the same in JavaScript; a name that isn't known is an error here. */
function work(expression: string, { results = {}, app = false, publish = true, inputs = {}, event = 'push', action, label, labels = [], cancelled = false }: Known): unknown {
  const version: Record<string, string> = { version: V, prerelease: 'false', publish: `${publish}`, app: `${app}` };
  const js = expression.replace(/^\$\{\{|\}\}$/g, '')
    .replace(/github\.event\.pull_request\.labels\.\*\.name/g, () => JSON.stringify(labels))
    .replace(/needs\.version\.outputs\.(\w+)/g, (_, name: string) => JSON.stringify(version[name]))
    .replace(/needs\.([\w-]+)\.result/g, (_, name: string) => JSON.stringify(results[name]))
    .replace(/inputs\.(\w+)/g, (_, name: string) => JSON.stringify(inputs[name] ?? ''));
  const known = {
    github: { event_name: event, event: { action, label: { name: label } }, ref: 'refs/pull/7/merge', run_id: 4711, repository: 'somebody/vibe', repository_owner: 'somebody', sha: 'abc' },
    cancelled: () => cancelled,
    contains: (list: string[], what: string) => list.includes(what),
    startsWith: (text: string, begins: string) => text.startsWith(begins),
    format: (text: string, ...given: string[]) => text.replace(/\{(\d)\}/g, (_, n: string) => given[Number(n)]!),
  };
  return new Function(...Object.keys(known), `return (${js});`)(...Object.values(known));
}
/** A text with what GitHub puts into it. */
const filled = (text: string, known: Known) => text.replace(/\$\{\{[^]*?\}\}/g, (expression) => String(work(expression, known)));

test('the release asks for its files before anything is published', () => {
  const job = jobOf(releaseYml, 'github-release');
  const steps = (ending: string) => ['uses: actions/checkout@', 'uses: actions/download-artifact@', `run: node scripts/release-files.mjs release "$VERSION"${ending}`, 'uses: actions/attest@', 'uses: softprops/action-gh-release@'];
  // The checkout comes first: it empties the folder into which the files are fetched. And Vibe Worker's is asked for when it goes along.
  for (const [app, ending] of [[true, ' --with-app'], [false, '']] as const) {
    const found = [...job.matchAll(/uses: \S+@|run: node .*/g)].map((m) => filled(m[0], { app }).trimEnd());
    assert.deepEqual(found, steps(ending));
  }
  assert.match(job, /\n {10}VERSION: \$\{\{ needs\.version\.outputs\.version \}\}\n {8}run: node scripts\/release-files\.mjs /);
});

test('with the app neither image nor release goes out before both of its jobs are green, and without it nobody waits for them', () => {
  for (const name of ['docker', 'github-release']) {
    const job = jobOf(releaseYml, name);
    for (const needed of ['version', 'binaries', 'worker-app', 'worker-beside']) assert.ok(needsOf(job).includes(needed), `${name} waits for ${needed}`);
    const condition = conditionOf(job)!;
    for (const app of [true, false]) {
      for (const made of ['success', 'failure', 'skipped']) {
        for (const beside of ['success', 'failure', 'skipped']) {
          const known = { app, results: { version: 'success', binaries: 'success', docker: 'success', 'worker-app': made, 'worker-beside': beside } };
          const what = `${name}, app ${app}, made ${made}, beside ${beside}`;
          assert.equal(work(condition, known), !app || (made === 'success' && beside === 'success'), what);
          assert.equal(work(condition, { ...known, results: { ...known.results, binaries: 'failure' } }), false, `${what}, without the server's`);
          assert.equal(work(condition, { ...known, cancelled: true }), false, `${what}, cancelled`);
          if (name === 'github-release') assert.equal(work(condition, { ...known, publish: false }), false, `${what}, a trial run`);
        }
      }
    }
  }
});

test('which jobs of a release run, with the app and without it', () => {
  /** What becomes of each job. `publish` false: a trial run. `bad`: those that fail when they run. */
  const outcome = ({ app, publish = true }: { app: boolean; publish?: boolean }, ...bad: string[]) => {
    const results: Record<string, string> = {};
    const before: Record<string, Set<string>> = {};
    for (const name of ['version', 'binaries', 'worker-app', 'worker-beside', 'docker', 'android-apps', 'webos', 'github-release', 'prune-releases']) {
      const job = jobOf(releaseYml, name);
      const needs = needsOf(job);
      for (const needed of needs) assert.ok(results[needed], `${name} comes after ${needed}`);
      before[name] = new Set(needs.flatMap((needed) => [needed, ...before[needed]!]));
      const condition = conditionOf(job);
      // GitHub leaves a job out when any one before it wasn't green, also far before, unless its condition asks for that itself.
      const may = /cancelled\(\)/.test(condition ?? '') || [...before[name]].every((one) => results[one] === 'success');
      const runs = may && (!condition || work(condition, { app, publish, results }));
      results[name] = !runs ? 'skipped' : bad.includes(name) ? 'failure' : 'success';
    }
    const its = (of: string) => Object.keys(results).filter((name) => results[name] === of).join(' ');
    return { failed: its('failure'), skipped: its('skipped') };
  };
  assert.deepEqual(outcome({ app: true }), { failed: '', skipped: '' });
  assert.deepEqual(outcome({ app: false }), { failed: '', skipped: 'worker-app worker-beside' });
  assert.deepEqual(outcome({ app: true }, 'worker-app'), { failed: 'worker-app', skipped: 'worker-beside docker github-release prune-releases' });
  assert.deepEqual(outcome({ app: true }, 'worker-beside'), { failed: 'worker-beside', skipped: 'docker github-release prune-releases' });
  for (const app of [true, false]) assert.match(outcome({ app }, 'binaries').skipped, /docker github-release/);
  assert.deepEqual(outcome({ app: false }, 'android-apps'), { failed: 'android-apps', skipped: 'worker-app worker-beside' });
  // A trial run tries all of it, the image too, and publishes nothing.
  assert.deepEqual(outcome({ app: true, publish: false }), { failed: '', skipped: 'github-release prune-releases' });
  assert.deepEqual(outcome({ app: false, publish: false }), { failed: '', skipped: 'worker-app worker-beside github-release prune-releases' });
});

/** The step that decides what a run makes and whether it publishes that, in a folder with only what it reads of the repository. `programs`: what stands in for those that ask elsewhere. */
function versionStep(t: TestContext, programs: Record<string, string>) {
  const step = /\n {6}- id: v\n(?: {8}env:\n(?: {10}.+\n)+)? {8}shell: bash\n {8}run: \|\n((?: {10}.*\n|\n)+)/.exec(jobOf(releaseYml, 'version'))![1]!.replace(/^ {10}/gm, '');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-version-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const file of ['package.json', 'scripts/app-is-out.mjs', 'server/src/config.ts', 'server/src/services/workers/asking.ts']) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.copyFileSync(new URL(`../../${file}`, import.meta.url), path.join(root, file));
  }
  fs.mkdirSync(path.join(root, 'bin'));
  for (const [name, code] of Object.entries(programs)) fs.writeFileSync(path.join(root, 'bin', name), `#!/bin/sh\n${code}\n`, { mode: 0o755 });
  const run = (ref: string, inputs: Record<string, unknown>) => {
    fs.rmSync(path.join(root, 'output'), { force: true });
    const { status, stdout, stderr } = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', filled(step, { inputs })], {
      cwd: root, encoding: 'utf8',
      env: {
        PATH: [path.join(root, 'bin'), path.dirname(process.execPath), process.env.PATH].join(':'), GITHUB_REPOSITORY: 'somebody/vibe', GITHUB_REF: ref, GITHUB_REF_NAME: ref.replace(/^refs\/\w+\//, ''),
        GITHUB_SHA: 'abc', GITHUB_OUTPUT: path.join(root, 'output'),
      },
    });
    return { status, said: stdout + stderr };
  };
  return { root, run };
}

test('a version that is tagged at another commit is refused, and the error says whether it is released', (t) => {
  const [, number] = /version: '(.+)',/.exec(fs.readFileSync(new URL('../src/config.ts', import.meta.url), 'utf8'))!;
  const tagged = (commit: string) => `printf '${commit}\\trefs/tags/v${number}\\n'`;
  const asks = `[ "$1 $2" = "api repos/somebody/vibe/releases/tags/v${number}" ] || exit 9\n`;
  const byHand = { publish: true, with_app: true };
  for (const [gh, said] of [
    [`${asks}echo '{}'`, 'and released'],
    [`${asks}echo 'gh: Not Found (HTTP 404)' >&2; exit 1`, 'but not released'],
    [`${asks}echo 'gh: Bad gateway (HTTP 502)' >&2; exit 1`, 'and GitHub doesn\'t say whether it is released'],
  ]) {
    const { run } = versionStep(t, { git: tagged('def'), gh: gh! });
    const { status, said: all } = run('refs/heads/main', byHand);
    assert.equal(status, 1, all);
    assert.deepEqual(all.match(/^::error::.*$/gm), [`::error::v${number} is already tagged at commit def, ${said}. Bump the version to publish this commit.`]);
  }
  // From the tag's own commit it goes on, and so does a run that publishes nothing. Nobody is asked then.
  const own = versionStep(t, { git: tagged('abc'), gh: 'exit 9' });
  assert.equal(own.run('refs/heads/main', byHand).status, 0);
  const other = versionStep(t, { git: tagged('def'), gh: 'exit 9' });
  assert.equal(other.run('refs/heads/main', { ...byHand, publish: false }).status, 0);
  assert.match(jobOf(releaseYml, 'version'), /\n {10}GH_TOKEN: \$\{\{ github\.token \}\}\n/, 'gh asks nobody without it');
});

test('the app goes along once it is out, and in a trial run when that is chosen', (t) => {
  assert.match(jobOf(releaseYml, 'version'), /\n {6}app: \$\{\{ steps\.v\.outputs\.app \}\}\n/);
  const [, number] = /version: '(.+)',/.exec(fs.readFileSync(new URL('../src/config.ts', import.meta.url), 'utf8'))!;

  // No tag is there yet.
  const { root, run } = versionStep(t, { git: '' });
  const asking = path.join(root, 'server/src/services/workers/asking.ts');
  const app = (out: boolean, ref: string, inputs: Record<string, unknown>) => {
    fs.writeFileSync(asking, fs.readFileSync(asking, 'utf8').replace(/(APP_IS_OUT: boolean = )\w+/, `$1${out}`));
    const { status, said } = run(ref, inputs);
    assert.equal(status, 0, said);
    return /^app=(.*)$/m.exec(fs.readFileSync(path.join(root, 'output'), 'utf8'))?.[1];
  };
  assert.equal(app(APP_IS_OUT, `refs/tags/v${number}`, {}), 'true', 'as it is now the next release has it');
  for (const out of [true, false]) {
    assert.equal(app(out, `refs/tags/v${number}`, {}), `${out}`, 'a release goes by the server');
    for (const chosen of [true, false]) {
      assert.equal(app(out, 'refs/heads/main', { publish: true, with_app: chosen }), `${out}`, 'one that is published by hand as well, whatever is chosen');
      assert.equal(app(out, 'refs/heads/main', { publish: false, with_app: chosen }), `${chosen}`, 'a trial run by what is chosen');
    }
  }
  assert.match(releaseYml, /\n {6}with_app:\n(?: {8}.+\n)*? {8}default: true\n/, 'which is on at first');
});

test('the table of downloads says which setup program is for which computer, once there are two', () => {
  const table = (app: boolean) => /\| Platform \| File \|\n[^]*?\n\s*\n/.exec(filled(jobOf(releaseYml, 'github-release'), { app, results: {} }))![0].trimEnd().split('\n').map((line) => line.trim()).filter(Boolean);
  const [withApp, without] = [table(true), table(false)];
  assert.equal(withApp.at(-1), `| Vibe Worker: lets **another** Windows PC help convert films | \`${WORKER}\` |`);
  const server = (rows: string[]) => rows.filter((row) => row.includes(SERVER[0]!));
  assert.match(server(withApp).join('\n'), /^\| Windows [^|\n]*the computer with your films[^|\n]*\|[^|\n]*\|$/);
  assert.equal(server(without).length, 1);
  assert.ok(!without.join('\n').match(/worker|the computer with your films/i), without.join('\n'));
  assert.equal(without.length, withApp.length - 1);
});

test("Vibe Worker's own workflow: both parts, each where it belongs", () => {
  const runs = (known: Known) => ['app', 'beside'].filter((name) => work(conditionOf(jobOf(appYml, name))!, known)).join(' ');
  assert.equal(runs({ event: 'pull_request' }), 'app');
  assert.equal(runs({ event: 'pull_request', labels: ['another'] }), 'app');
  assert.equal(runs({ event: 'pull_request', labels: ['another', 'beside'] }), 'app beside');
  // Only the label that asks for the second part begins anything. Any other leaves the run that is going on alone: it is in a group of its own.
  const group = (known: Known) => filled(/^ {2}group: (.+)$/m.exec(appYml)![1]!, known);
  const push: Known = { event: 'pull_request', action: 'synchronize' };
  const labeled = (label: string, labels = [label]): Known => ({ event: 'pull_request', action: 'labeled', label, labels });
  assert.equal(runs(labeled('beside')), 'app beside');
  assert.equal(group(labeled('beside')), group(push));
  for (const labels of [['another'], ['another', 'beside']]) {
    assert.equal(runs(labeled('another', labels)), '');
    assert.notEqual(group(labeled('another', labels)), group(push));
  }
  assert.notEqual(group({ event: 'workflow_dispatch', inputs: { part: 'app' } }), group({ event: 'workflow_dispatch', inputs: { part: 'beside' } }));
  // The release calls it twice. Both programs are made by then, and each is tried as people get it.
  for (const [name, part, needed] of [['worker-app', 'app', ['version']], ['worker-beside', 'beside', ['version', 'binaries', 'worker-app']]] as const) {
    const job = jobOf(releaseYml, name);
    assert.match(job, /\n {4}uses: \.\/\.github\/workflows\/worker-app\.yml\n/);
    assert.match(job, /\n {6}version: \$\{\{ needs\.version\.outputs\.version \}\}/);
    assert.deepEqual([needsOf(job), /\n {6}part: (\w+)/.exec(job)?.[1]], [needed, part]);
    assert.equal(runs({ event: 'workflow_dispatch', inputs: { part } }), part);
  }
});

test('a pull request that changes what Vibe Worker is made of has it tried on Windows', () => {
  const list = [.../^ {4}paths:\n((?: {6}(?:- '.+'|#.*)\n)+)/m.exec(appYml)![1]!.matchAll(/^ {6}- '(.+)'$/gm)].map((m) => m[1]!);
  const listed = (file: string) => list.some((one) => path.matchesGlob(file, one));
  const src = fileURLToPath(new URL('../src/', import.meta.url));

  /** What the program takes from the server's folders and the trial isn't started for, and why. */
  const leftOut: Record<string, string> = {
    'config.ts': 'its version changes with every release, and the program is packed with one of its own',
    'db.ts': 'the server has the same database, and every test of both opens it',
    'services/settings.ts': 'nearly all of it is the server\'s; the program only keeps its own values with it',
    'services/transcoder.ts': 'nearly all of it is the server\'s and it changes often; the program runs the converter with it, which its tests in ci.yml do on Windows too',
    'services/deviceSpeed.ts': 'the server chooses by it; the program\'s page takes one table of factors from it',
    'services/gpuSelect.ts': 'the server chooses by it; the program\'s page takes names of devices from it',
    'threadpool.ts': 'one number for Node, the same on every system',
    'util/deviceName.ts': 'works on text alone, the same on every system',
    'util/freeMemory.ts': 'asks Node alone on Windows',
    'util/ids.ts': 'the same on every system',
    'util/log.ts': 'every test of both writes with it',
    'util/misc.ts': 'the same on every system',
    'util/net.ts': 'the same on every system',
    'util/semver.ts': 'works on text alone, the same on every system',
    'util/shownName.ts': 'works on text alone, the same on every system',
  };
  const own = [path.join(src, 'worker-entry.ts'), ...fs.readdirSync(path.join(src, 'worker')).map((name) => path.join(src, 'worker', name))];
  const taken = new Set(own.flatMap((file) => [...fs.readFileSync(file, 'utf8').matchAll(/(?:\bfrom|\bimport|\bimport\()\s*'(\.[^']+)\.js'/g)].map((m) => path.relative(src, path.resolve(path.dirname(file), `${m[1]}.ts`)))));
  const outside = [...taken].filter((file) => !own.includes(path.join(src, file))).sort();
  assert.ok(outside.includes('services/workers/protocol.ts') && outside.includes('services/transcoder.ts'), 'both ways of importing are found');
  for (const file of own) assert.ok(listed(`server/src/${path.relative(src, file)}`), file);
  assert.deepEqual(outside.filter((file) => !listed(`server/src/${file}`)), Object.keys(leftOut).sort(), 'each is on the list of worker-app.yml, or left out here with its reason');

  // And what the job makes the program with.
  const scripts = [...jobOf(appYml, 'app').matchAll(/\bnode (scripts\/\S+\.mjs)/g)].map((m) => m[1]!);
  assert.ok(scripts.includes('scripts/fetch-ffmpeg.mjs'));
  assert.deepEqual([...scripts, 'scripts/ffmpeg.json'].filter((file) => !listed(file)), []);
  // Every line stands for a file that is there.
  const root = fileURLToPath(new URL('../../', import.meta.url));
  assert.deepEqual(list.filter((one) => !fs.globSync(one, { cwd: root }).length), []);
});

test('the whole way from both setup programs to an update is tried wherever both are tried on one PC, and in no other job', () => {
  const [way, beside] = [jobOf(appYml, 'whole-way'), jobOf(appYml, 'beside')];
  assert.equal(conditionOf(way), conditionOf(beside));
  const names = ['app', 'beside', 'whole-way'].map((name) => /^ {4}name: (.+)$/m.exec(jobOf(appYml, name))![1]);
  assert.equal(new Set(names).size, 3, 'it has a name of its own');
  const script = 'worker-whole-way.mjs';
  assert.deepEqual(['app', 'beside', 'whole-way'].filter((name) => jobOf(appYml, name).includes(script)), ['whole-way']);

  // A release tries the setup programs that people get. Only the version after it is made here, in both cases, and nowhere where something is published from.
  const taken = (job: string) => [...job.matchAll(/^ {6}- if: (.+)\n {8}uses: actions\/download-artifact@.*\n {8}with:\n {10}name: (.+)\n {10}path: (.+)$/gm)].map((m) => m.slice(1));
  assert.deepEqual(taken(way), taken(beside));
  assert.equal(taken(way).length, 2);
  const steps = way.split(/\n {6}- /);
  const builds = steps.find((step) => step.includes('scripts/build-worker-installer.mjs'))!;
  assert.doesNotMatch(builds, /^ {8}if: /m, 'the next version is always made');
  const made = (event: string) => {
    const run = /\n {8}run: \|\n((?: {10}.*\n?|\n)+)/.exec(builds)![1]!.replace(/^ {10}/gm, '');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-whole-way-'));
    try {
      // (In place of node and npm something that only says what it was asked for.)
      for (const name of ['node', 'npm']) fs.writeFileSync(path.join(root, name), `#!/bin/sh\necho "${name} $*" >> "${root}/asked"\n`, { mode: 0o755 });
      const { status, stderr } = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', run], { cwd: root, encoding: 'utf8', env: { PATH: `${root}:${process.env.PATH}`, VERSION: '9.9.9', GITHUB_EVENT_NAME: event } });
      assert.equal(status, 0, stderr);
      const asked = fs.readFileSync(path.join(root, 'asked'), 'utf8').split('\n');
      return asked.flatMap((line) => {
        const [, what, version] = /scripts\/build-(installer|worker-installer)\.mjs --version (\S+)/.exec(line) ?? [];
        return what ? [`${what} ${version} ${/--out (\S+)/.exec(line)?.[1] ?? 'release'}`] : [];
      }).sort();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  };
  const next = ['installer 9.9.10 build/next', 'worker-installer 9.9.10 build/next'];
  assert.deepEqual(made('push'), next);
  assert.deepEqual(made('pull_request'), ['installer 9.9.10 build/next', 'installer 9.9.9 release', ...next.slice(1), 'worker-installer 9.9.9 release']);

  // What it leaves behind when something is wrong gets a name under which nothing is published.
  const kept = steps.find((step) => step.includes('actions/upload-artifact@'))!;
  assert.match(kept, /^if: failure\(\) \|\| cancelled\(\)\n/, 'also of a job that has reached its time limit');
  assert.doesNotMatch(/\n {10}name: (.+)/.exec(kept)![1]!, /^vibe-/);
});

test("of Vibe Worker's files the release gets the setup program and its checksum, by their names", () => {
  // github-release takes all that lies in artifacts with such a name, each time into one folder.
  const named = [...appYml.matchAll(/uses: actions\/upload-artifact@.*\n {8}with:\n {10}name: (.+)\n {10}path: \|\n((?: {12}.+\n)+)/g)].filter(([, name]) => name!.startsWith('vibe-'));
  assert.equal(named.length, 1);
  const files = named[0]![2]!.replaceAll('${{ env.VERSION }}', V).split('\n').map((line) => line.trim()).filter(Boolean);
  assert.deepEqual(files, [`release/${WORKER}`, `release/${WORKER}.sha256`]);
  // The test beside a server takes both programs from there, and lays them where nothing is published from.
  const taken = [...jobOf(appYml, 'beside').matchAll(/uses: actions\/download-artifact@.*\n {8}with:\n {10}name: (.+)\n {10}path: (.+)\n/g)].map(([, name, to]) => [name, to]);
  assert.deepEqual(taken, [['vibe-windows-x64', 'build/setups'], [named[0]![1], 'build/setups']]);
});
