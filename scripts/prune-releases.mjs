#!/usr/bin/env node
/**
 * Keeps the five latest releases on GitHub and removes the older ones, with their downloads (owner, 2026-12-24).
 *
 *   node scripts/prune-releases.mjs [--published v1.0.57] [--dry-run]
 *
 * Runs by itself as the last job of a published release (.github/workflows/release.yml), and by hand from
 * Actions → Clean up releases. A removed release can't be brought back, so whatever isn't clearly an old release stays:
 *  - drafts, and releases whose tag isn't a version (v1.2.3);
 *  - git tags, always: the code of every version stays on GitHub;
 *  - --published: the release that was just made, also when it is an old version published again.
 * A trial version (1.2.0-beta.1) counts for none of the five and goes once a newer full release is out.
 *
 * Environment: GITHUB_REPOSITORY and GITHUB_TOKEN (contents: write, or read for a dry run); GITHUB_API_URL.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const KEEP = 5;

const VERSION = /^v(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;

/** The releases to remove, newest first. `list`: GitHub's releases, in any order. */
export function releasesToRemove(list, { keep = KEEP, published = null } = {}) {
  if (!Number.isInteger(keep) || keep < 1) throw new Error(`The number of releases to keep must be 1 or more, not ${keep}`);
  const known = [];
  for (const release of list) {
    const m = VERSION.exec(release.tag_name);
    if (!m || release.draft) continue;
    known.push({ release, numbers: [Number(m[1]), Number(m[2]), Number(m[3])], full: !m[4] && !release.prerelease });
  }
  // A trial version comes before the full release of the same number.
  known.sort((a, b) => b.numbers[0] - a.numbers[0] || b.numbers[1] - a.numbers[1] || b.numbers[2] - a.numbers[2] || Number(b.full) - Number(a.full));
  let newer = 0; // full releases newer than the one looked at
  const remove = [];
  for (const { release, full } of known) {
    if (newer >= (full ? keep : 1) && release.tag_name !== published) remove.push(release);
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
  let inARow = 0;
  for (const release of old) {
    const tag = release.tag_name;
    if (dryRun) {
      log(`Would remove ${tag}`);
      continue;
    }
    // GitHub asks for a second between changes, and says how long to wait when it was too fast all the same.
    if (removed.length + failed.length > 0) await wait(1000);
    let res = await ask(`/${release.id}`, 'DELETE');
    const pause = Number(res.headers.get('retry-after'));
    if ((res.status === 403 || res.status === 429) && pause > 0 && pause <= 300) {
      await wait(pause * 1000);
      res = await ask(`/${release.id}`, 'DELETE');
    }
    if (res.ok || res.status === 404) {
      log(`Removed ${tag}`);
      removed.push(tag);
      inARow = 0;
    } else {
      log(`::warning::${tag} could not be removed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
      failed.push(tag);
      if (++inARow === 3) break;
    }
  }
  const gone = new Set(dryRun ? old.map((r) => r.tag_name) : removed);
  log(`${dryRun ? 'Would stay' : 'On the releases page'}: ${list.filter((r) => !gone.has(r.tag_name)).map((r) => r.tag_name).join(', ')}`);
  return { removed, failed };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  const { GITHUB_REPOSITORY: repo, GITHUB_TOKEN: token, GITHUB_API_URL: api } = process.env;
  if (!repo || !token) throw new Error('GITHUB_REPOSITORY and GITHUB_TOKEN are needed');
  const { failed } = await pruneReleases({ repo, token, api: api || undefined, published: value('--published'), dryRun: args.includes('--dry-run') });
  if (failed.length) process.exitCode = 1;
}
