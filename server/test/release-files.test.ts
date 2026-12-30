import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { filesOf, missingFiles } from '../../scripts/release-files.mjs';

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

function command(...args: string[]) {
  const script = fileURLToPath(new URL('../../scripts/release-files.mjs', import.meta.url));
  const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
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

test('the release asks for its files before anything is published', () => {
  const yml = fs.readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8');
  const job = /\n {2}github-release:\n([^]*?)\n {2}[a-z-]+:\n/.exec(yml)?.[1] ?? '';
  const steps = ['uses: actions/checkout@', 'uses: actions/download-artifact@', 'run: node scripts/release-files.mjs release "$VERSION"', 'uses: actions/attest@', 'uses: softprops/action-gh-release@'];
  // The checkout comes first: it empties the folder into which the files are fetched.
  const found = [...job.matchAll(/uses: \S+@|run: node .*/g)].map((m) => m[0]);
  assert.deepEqual(found, steps);
  assert.match(job, /\n {10}VERSION: \$\{\{ needs\.version\.outputs\.version \}\}\n {8}run: node scripts\/release-files\.mjs /);
});
