#!/usr/bin/env node
/**
 * Keeps the five latest releases on GitHub and removes the older ones, with their downloads (owner, 2026-12-24).
 *
 *   node scripts/prune-releases.mjs [--published v1.0.57] [--dry-run]
 *
 * Runs by itself as the last job of a published release (.github/workflows/release.yml), and by hand from
 * Actions → Clean up releases. A removed release can't be brought back, so whatever isn't clearly an old release stays:
 *  - drafts, and releases whose tag isn't a version (v1.2.3);
 *  - 1.0.56, which has the last Mac downloads (owner, 2026-12-26);
 *  - git tags, always: the code of every version stays on GitHub;
 *  - --published: the release that was just made, also when it is an old version published again.
 * A trial version (1.2.0-beta.1) counts for none of the five and goes once a newer full release is out.
 *
 * Environment: GITHUB_REPOSITORY and GITHUB_TOKEN (contents: write, or read for a dry run); GITHUB_API_URL.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const KEEP = 5;
/** Stay whatever their age, beside the five latest: README.md and docs/INSTALL.md link to the Mac downloads of 1.0.56. */
const ALWAYS_KEPT = ['v1.0.56'];

const VERSION = /^v(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;

/** The releases to remove, newest first. `list`: GitHub's releases, in any order. */
export function releasesToRemove(list, { keep = KEEP, published = null } = {}) {
  if (!Number.isInteger(keep) || keep < 1) throw new Error(`The number of releases to keep must be 1 or more, not ${keep}`);
  const known = [];
  // By id: pages that shift while they are read can name a release twice, and it must count once.
  for (const release of new Map(list.map((r) => [r.id, r])).values()) {
    const m = VERSION.exec(release.tag_name);
    if (!m || release.draft) continue;
    known.push({ release, numbers: [Number(m[1]), Number(m[2]), Number(m[3])], full: !m[4] && !release.prerelease });
  }
  // A trial version comes before the full release of the same number.
  known.sort((a, b) => b.numbers[0] - a.numbers[0] || b.numbers[1] - a.numbers[1] || b.numbers[2] - a.numbers[2] || Number(b.full) - Number(a.full));
  let newer = 0; // full releases newer than the one looked at
  const remove = [];
  for (const { release, full } of known) {
    if (newer >= (full ? keep : 1) && release.tag_name !== published && !ALWAYS_KEPT.includes(release.tag_name)) remove.push(release);
    if (full) newer++;
  }
  return remove;
}

/** Removes them on GitHub. Answers the tags of the releases removed and of those that could not be. */
export async function pruneReleases({
  repo, token, api = 'https://api.github.com', keep = KEEP, published = null, dryRun = false,
  fetch = globalThis.fetch, log = console.log, wait = (ms) => new Promise((done) => setTimeout(done, ms)),
}) {
  const ask = (url, method = 'GET') => fetch(`${api}/repos/${repo}/releases${url}`, {
    method,
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'user-agent': 'vibe-release', 'x-github-api-version': '2022-11-28' },
    signal: AbortSignal.timeout(30000),
  });

  const list = [];
  for (let page = 1; ; page++) {
    const res = await ask(`?per_page=100&page=${page}`);
    if (!res.ok) throw new Error(`The releases could not be read: HTTP ${res.status}`);
    const batch = await res.json();
    list.push(...batch);
    if (batch.length < 100) break;
  }

  const old = releasesToRemove(list, { keep, published });
  const removed = [];
  const failed = [];
  const gone = new Set();
  let inARow = 0;
  for (const release of old) {
    const tag = release.tag_name;
    if (dryRun) {
      log(`Would remove ${tag}`);
      gone.add(release.id);
      continue;
    }
    // GitHub asks for a second between changes, and says how long to wait when it was too fast all the same.
    if (release !== old[0]) await wait(1000);
    let problem = null;
    try {
      let res = await ask(`/${release.id}`, 'DELETE');
      const pause = Number(res.headers.get('retry-after'));
      if ((res.status === 403 || res.status === 429) && pause > 0 && pause <= 300) {
        await wait(pause * 1000);
        res = await ask(`/${release.id}`, 'DELETE');
      }
      if (res.ok) {
        log(`Removed ${tag}`);
        removed.push(tag);
      } else if (res.status === 404) {
        log(`${tag} was gone already`);
      } else problem = `HTTP ${res.status} ${(await res.text()).slice(0, 300)}`;
    } catch (e) {
      problem = e.message; // no connection, or no answer in time
    }
    if (problem === null) {
      gone.add(release.id);
      inARow = 0;
      continue;
    }
    log(`::warning::${tag} could not be removed: ${problem}`);
    failed.push(tag);
    if (++inARow === 3) break;
  }
  log(`${dryRun ? 'Would stay' : 'On the releases page'}: ${list.filter((r) => !gone.has(r.id)).map((r) => r.tag_name).join(', ')}`);
  return { removed, failed };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Strict: a mistyped --dry-run or --published must stop here, not remove releases.
  const { values } = parseArgs({ options: { published: { type: 'string' }, 'dry-run': { type: 'boolean' } } });
  if (values.published !== undefined && !VERSION.test(values.published)) throw new Error(`--published takes a release's tag, such as v1.0.57, not "${values.published}"`);
  const { GITHUB_REPOSITORY: repo, GITHUB_TOKEN: token, GITHUB_API_URL: api } = process.env;
  if (!repo || !token) throw new Error('GITHUB_REPOSITORY and GITHUB_TOKEN are needed');
  const { failed } = await pruneReleases({ repo, token, api: api || undefined, published: values.published, dryRun: values['dry-run'] });
  if (failed.length) process.exitCode = 1;
}
