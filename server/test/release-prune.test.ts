import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { pruneReleases, releasesToRemove } from '../../scripts/prune-releases.mjs';

/* The releases page keeps the five latest full releases (owner, 2026-12-24). What is removed can't be brought back, so
   everything the script isn't sure about stays. */

let nextId = 1;
const rel = (tag: string, more: { draft?: boolean; prerelease?: boolean } = {}) => ({
  id: nextId++, tag_name: tag, draft: false, prerelease: false, ...more,
});
const tags = (list: { tag_name: string }[]) => list.map((r) => r.tag_name);
const seven = () => ['v1.0.57', 'v1.0.56', 'v1.0.55', 'v1.0.54', 'v1.0.53', 'v1.0.52', 'v0.9.32'].map((t) => rel(t));

test('the five latest full releases stay, the older ones go', () => {
  assert.deepEqual(tags(releasesToRemove(seven())), ['v1.0.52', 'v0.9.32']);
});

test('five releases or fewer: nothing goes', () => {
  assert.deepEqual(releasesToRemove(seven().slice(0, 5)), []);
  assert.deepEqual(releasesToRemove([rel('v1.0.0')]), []);
  assert.deepEqual(releasesToRemove([]), []);
});

test('the latest are the highest versions, whatever order GitHub lists them in', () => {
  const list = ['v1.0.9', 'v1.0.100', 'v1.1.0', 'v1.0.10', 'v1.0.99', 'v2.0.0', 'v0.10.0'].map((t) => rel(t));
  assert.deepEqual(tags(releasesToRemove(list)), ['v1.0.9', 'v0.10.0']);
});

test('drafts and releases that are no version of Vibe are left alone', () => {
  const list = [...seven(), rel('v0.1.0', { draft: true }), rel('plugins'), rel('v1'), rel('v1.0.1.2'), rel('1.0.1'), rel('jellyfin-v1.0.1')];
  assert.deepEqual(tags(releasesToRemove(list)), ['v1.0.52', 'v0.9.32']);
});

test('a trial version counts for none of the five, and goes once a newer full release is out', () => {
  const list = [rel('v1.0.58-beta.1', { prerelease: true }), rel('v1.0.57-beta.2', { prerelease: true }), rel('v1.0.40-beta.1'), rel('v1.0.41', { prerelease: true }), ...seven()];
  assert.deepEqual(tags(releasesToRemove(list)), ['v1.0.57-beta.2', 'v1.0.52', 'v1.0.41', 'v1.0.40-beta.1', 'v0.9.32']);
  // Its name or GitHub's pre-release mark, one of the two is enough: neither takes the place of a full release.
  const one = [rel('v1.0.58-beta.1'), rel('v1.0.59', { prerelease: true }), ...seven()];
  assert.deepEqual(tags(releasesToRemove(one)), ['v1.0.52', 'v0.9.32']);
});

test('a release listed twice counts once', () => {
  const list = seven();
  assert.deepEqual(tags(releasesToRemove([list[0]!, ...list])), ['v1.0.52', 'v0.9.32']);
});

test('only trial versions: nothing goes', () => {
  assert.deepEqual(releasesToRemove([rel('v2.0.0-beta.2', { prerelease: true }), rel('v2.0.0-beta.1', { prerelease: true })]), []);
});

test('the release just published stays, also when it is an old version published again', () => {
  assert.deepEqual(tags(releasesToRemove(seven(), { published: 'v1.0.52' })), ['v0.9.32']);
});

test('1.0.56 stays, with the last Mac downloads, and takes no place of the five', () => {
  const list = ['v1.0.63', 'v1.0.62', 'v1.0.61', 'v1.0.60', 'v1.0.59', 'v1.0.58', 'v1.0.57', 'v1.0.56', 'v1.0.55'].map((t) => rel(t));
  assert.deepEqual(tags(releasesToRemove(list)), ['v1.0.58', 'v1.0.57', 'v1.0.55']);
});

test('a number to keep that makes no sense is refused', () => {
  for (const keep of [0, -1, 1.5, Number.NaN]) assert.throws(() => releasesToRemove(seven(), { keep }), /keep/);
});

/* ---- the calls to GitHub ---- */

/** A stand-in GitHub: `pages` of releases; `answer` says how a removal goes (204 when it says nothing). */
function github(pages: ReturnType<typeof rel>[][], answer: (id: number, nth: number) => { status: number; headers?: Record<string, string> } | undefined = () => undefined) {
  const calls: string[] = [];
  let nth = 0;
  const fetch = async (url: string | URL, init: RequestInit = {}) => {
    const u = new URL(String(url));
    const method = init.method ?? 'GET';
    calls.push(`${method} ${u.pathname}${u.search}`);
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer secret');
    if (method === 'GET') return Response.json(pages[Number(u.searchParams.get('page')) - 1] ?? []);
    const a = answer(Number(u.pathname.split('/').at(-1)), ++nth) ?? { status: 204 };
    return new Response(a.status === 204 ? null : '{"message":"No"}', { status: a.status, headers: a.headers });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls, removed: () => calls.filter((c) => c.startsWith('DELETE')) };
}
function run(gh: ReturnType<typeof github>, more: object = {}) {
  const lines: string[] = [];
  const waits: number[] = [];
  const opts = { repo: 'test/vibe', token: 'secret', api: 'https://api.test', fetch: gh.fetch, log: (s: string) => void lines.push(s), wait: async (ms: number) => void waits.push(ms), ...more };
  return pruneReleases(opts).then((r: { removed: string[]; failed: string[] }) => ({ ...r, lines, waits }));
}

test('removes the older releases by their id, and never a tag', async () => {
  const list = seven();
  const gh = github([list]);
  const r = await run(gh);
  assert.deepEqual(gh.removed(), [`DELETE /repos/test/vibe/releases/${list[5]!.id}`, `DELETE /repos/test/vibe/releases/${list[6]!.id}`]);
  assert.deepEqual([r.removed, r.failed], [['v1.0.52', 'v0.9.32'], []]);
  assert.ok(!gh.calls.some((c) => c.includes('/git/')), gh.calls.join('\n'));
});

test('reads every page before it decides', async () => {
  const old = Array.from({ length: 100 }, (_, i) => rel(`v0.1.${i}`));
  const gh = github([old, seven()]);
  const r = await run(gh);
  assert.equal(r.removed.length, 102);
  assert.ok(!r.removed.some((t: string) => /^v1\.0\.5[3-7]$/.test(t)));
  assert.equal(gh.calls.findIndex((c) => c.startsWith('DELETE')), 2);
});

test('a dry run says what would go and removes nothing', async () => {
  const gh = github([seven()]);
  const r = await run(gh, { dryRun: true });
  assert.deepEqual(gh.removed(), []);
  assert.match(r.lines.join('\n'), /v1\.0\.52[\s\S]*v0\.9\.32/);
});

test('one that is gone already is no failure, and is not said to be removed', async () => {
  const list = seven();
  const r = await run(github([list], (id) => (id === list[5]!.id ? { status: 404 } : undefined)));
  assert.deepEqual([r.removed, r.failed], [['v0.9.32'], []]);
  assert.ok(r.lines.some((l) => /v1\.0\.52 was gone already/.test(l)), r.lines.join('\n'));
});

test('GitHub asks to slow down: waits as long as it says, then tries that one again', async () => {
  const gh = github([seven()], (_id, nth) => (nth === 1 ? { status: 403, headers: { 'retry-after': '7' } } : undefined));
  const r = await run(gh);
  assert.deepEqual([r.removed, r.failed], [['v1.0.52', 'v0.9.32'], []]);
  assert.ok(r.waits.includes(7000), String(r.waits));
});

test('one that fails is named and the others still go; three failures in a row end the run', async () => {
  const list = seven();
  const one = await run(github([list], (id) => (id === list[5]!.id ? { status: 500 } : undefined)));
  assert.deepEqual([one.removed, one.failed], [['v0.9.32'], ['v1.0.52']]);
  const many = [...seven(), ...Array.from({ length: 10 }, (_, i) => rel(`v0.8.${i}`))];
  const gh = github([many], () => ({ status: 403 }));
  const all = await run(gh);
  assert.equal(gh.removed().length, 3);
  assert.deepEqual(all.removed, []);
});

test('three failures that are not in a row do not end the run', async () => {
  const many = Array.from({ length: 13 }, (_, i) => rel(`v1.0.${i}`));
  const r = await run(github([many], (_id, nth) => (nth % 2 ? { status: 500 } : undefined)));
  assert.deepEqual([r.removed.length, r.failed.length], [4, 4]);
});

test('a lost connection counts as a failure of that one release', async () => {
  const list = seven();
  const gh = github([list]);
  const fetch = (async (url: string, init: RequestInit = {}) => {
    if (init.method === 'DELETE' && url.endsWith(`/${list[5]!.id}`)) throw new TypeError('fetch failed');
    return gh.fetch(url, init);
  }) as typeof globalThis.fetch;
  const r = await run(gh, { fetch });
  assert.deepEqual([r.removed, r.failed], [['v0.9.32'], ['v1.0.52']]);
  assert.ok(r.lines.some((l) => /^::warning::v1\.0\.52 .*fetch failed/.test(l)), r.lines.join('\n'));
});

test('a list that can not be read removes nothing', async () => {
  const gh = github([seven()]);
  const fetch = (async (url: string, init: RequestInit = {}) => (init.method === 'DELETE' ? gh.fetch(url, init) : new Response('{"message":"No"}', { status: 502 }))) as typeof globalThis.fetch;
  await assert.rejects(run(gh, { fetch }), /502/);
  assert.deepEqual(gh.removed(), []);
});

/* ---- the command, as the two workflows run it ---- */

async function command(args: string[], removal = 204) {
  const list = seven();
  const gone: string[] = [];
  const server = http.createServer((req, res) => {
    if (req.method === 'DELETE') {
      gone.push(list.find((r) => req.url!.endsWith(`/${r.id}`))!.tag_name);
      res.writeHead(removal).end();
    } else res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(list));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const env = { ...process.env, GITHUB_REPOSITORY: 'test/vibe', GITHUB_TOKEN: 'secret', GITHUB_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  const child = spawn(process.execPath, [fileURLToPath(new URL('../../scripts/prune-releases.mjs', import.meta.url)), ...args], { env });
  let said = '';
  for (const out of [child.stdout, child.stderr]) out.on('data', (d) => (said += d));
  const [code] = await once(child, 'close');
  server.closeAllConnections();
  server.close();
  return { code, gone, said };
}

test('the command removes, only lists with --dry-run, and keeps the release named by --published', async () => {
  const [plain, dry, published] = await Promise.all([command([]), command(['--dry-run']), command(['--published', 'v1.0.52'])]);
  assert.deepEqual([plain.code, plain.gone], [0, ['v1.0.52', 'v0.9.32']], plain.said);
  assert.deepEqual([dry.code, dry.gone], [0, []], dry.said);
  assert.match(dry.said, /Would remove v1\.0\.52/);
  assert.deepEqual([published.code, published.gone], [0, ['v0.9.32']], published.said);
});

test('the command ends with an error when a release could not be removed', async () => {
  const r = await command([], 500);
  assert.equal(r.code, 1, r.said);
  assert.match(r.said, /::warning::v1\.0\.52/);
});

test('a mistyped option removes nothing', async () => {
  const all = [['--dry-run=true'], ['--help'], ['--dryrun'], ['--published'], ['--published', '1.0.52'], ['--published', '--dry-run'], ['v1.0.52']];
  for (const [i, r] of (await Promise.all(all.map((args) => command(args)))).entries()) {
    assert.deepEqual([r.code, r.gone], [1, []], `${all[i]!.join(' ')}: ${r.said}`);
  }
});
