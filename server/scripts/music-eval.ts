// Evaluate radio / mix picks: how well they stay in the seed's kind of music, and that Christmas songs stay out.
//
// Usage (use a COPY of a data folder: opening the database runs migrations, and the feature map is rebuilt):
//   MEDIAMAX_DATA=<copy of a data folder> node --import tsx server/scripts/music-eval.ts [--user <username>] [--seeds 20]
//
// Picks --seeds random analysed, non-Christmas tracks that have a family (seeded PRNG, so a run repeats), and for each
// seed and each mode (radio, mix) builds 50 tracks with buildMix. Prints the seed, its family, the share of picks in the
// same family, the share in the same or a related family, and the number of Christmas picks. Ends with the averages and
// exits 1 when any non-Christmas seed produced a Christmas pick, and 3 when any run errored or none completed.
// First prints, for every track, which source decided its family (own tags, online recording tags, album, artist or none),
// before (as if no online tags were stored) and after (with the stored MusicBrainz, ListenBrainz and Last.fm tags);
// the "learned" row counts tracks whose family only comes from a style learned from sound.
// Then prints the style learner's held-out check, from evaluate(buildModel(map), map):
//   learner: N held-out songs, accuracy X %, at high confidence Y % of Z songs, override precision P % of Q songs, trusted yes/no
// ("override precision" = of the songs predicted at confidence 0.8 or more in a family other than the one their album
// and artist alone give, the share predicted right; "trusted" = at least 85 % right at confidence 0.8 or more over at
// least 50 such songs, and an override precision of at least 85 % over at least 30 songs), or
//   learner: not enough tagged songs with measured sound
import { db } from '../src/db.js';
import { getUser, listUsers } from '../src/services/auth.js';
import { familySourceCounts, getFeatureMap, type FamilySourceGroup } from '../src/services/music/featureMap.js';
import { familyRelation } from '../src/services/music/genres.js';
import { buildMix } from '../src/services/dj/mix.js';
import { buildModel, evaluate, isTrusted } from '../src/services/music/learner.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const seedCount = Math.max(1, Number(arg('seeds') ?? 20) || 20);

/** Small seeded PRNG (mulberry32) so the same data gives the same seeds. */
function mulberry32(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const username = arg('user');
const users = listUsers();
const found = username ? users.find((u) => u.username.toLowerCase() === username.toLowerCase()) : users.find((u) => u.isAdmin) ?? users[0];
if (!found) {
  console.error(username ? `No user "${username}"` : 'No users in this data folder');
  process.exit(2);
}
const user = getUser(found.id);

const map = getFeatureMap();
const pool = [];
for (let i = 0; i < map.size; i++) {
  const t = map.at(i);
  if (t.energy != null && !t.christmas && t.family) pool.push(t);
}
pool.sort((a, b) => (a.id < b.id ? -1 : 1));
if (!pool.length) {
  console.error('No analysed, non-Christmas tracks with a family to use as seeds');
  process.exit(2);
}
const rnd = mulberry32(20261208);
for (let i = pool.length - 1; i > 0; i--) {
  const j = Math.floor(rnd() * (i + 1));
  [pool[i], pool[j]] = [pool[j], pool[i]];
}
const seeds = pool.slice(0, seedCount);

const pct = (x: number) => (x * 100).toFixed(0).padStart(3) + '%';
const sums: Record<string, { same: number; rel: number; xmas: number; n: number }> = { radio: { same: 0, rel: 0, xmas: 0, n: 0 }, mix: { same: 0, rel: 0, xmas: 0, n: 0 } };
let xmasRuns = 0;
let errorRuns = 0;
let missingPicks = 0;
const coverage = { before: familySourceCounts(false), after: familySourceCounts(true) };
const tracksTotal = Object.values(coverage.after).reduce((a, n) => a + n, 0) || 1;
console.log('family decided by   before   after');
for (const g of ['own', 'online', 'album', 'artist', 'learned', 'none'] as FamilySourceGroup[]) {
  console.log(`${g.padEnd(18)} ${pct(coverage.before[g] / tracksTotal).padStart(7)} ${pct(coverage.after[g] / tracksTotal).padStart(7)}`);
}
const model = buildModel(map);
const ev = model ? evaluate(model, map) : null;
if (ev && ev.samples) {
  const p = (x: number, n: number) => (n ? `${(x * 100).toFixed(1)} %` : 'n/a');
  console.log(`learner: ${ev.samples} held-out songs, accuracy ${p(ev.accuracy, ev.samples)}, at high confidence ${p(ev.highAccuracy, ev.highSamples)} of ${ev.highSamples} songs, `
    + `override precision ${p(ev.overridePrecision, ev.overrideSamples)} of ${ev.overrideSamples} songs, trusted ${isTrusted(ev) ? 'yes' : 'no'}`);
} else console.log('learner: not enough tagged songs with measured sound');
console.log('');
console.log(`user ${user.username}, ${map.size} tracks in the map, ${pool.length} eligible seeds, ${seeds.length} used\n`);
console.log('mode   seed                                          family          same  +rel  xmas  picks');
for (const seed of seeds) {
  const title = db.get<{ title: string }>('SELECT title FROM items WHERE id = ?', seed.id)?.title ?? seed.id;
  for (const mode of ['radio', 'mix'] as const) {
    let ids: string[] = [];
    try {
      ids = buildMix(user, { seedItemId: seed.id, count: 50, mode }).tracks.map((t) => t.item.id);
    } catch (e) {
      errorRuns++;
      console.log(`${mode.padEnd(6)} ${title.slice(0, 44).padEnd(45)} ${String(seed.family).padEnd(15)} error: ${(e as Error).message}`);
      continue;
    }
    const picks = ids.map((id) => map.byId(id)).filter((t) => !!t);
    if (picks.length < ids.length) {
      missingPicks += ids.length - picks.length;
      console.warn(`warning: ${ids.length - picks.length} pick(s) of ${seed.id} (${mode}) are not in the feature map`);
    }
    const n = picks.length || 1;
    const same = picks.filter((t) => t!.family === seed.family).length / n;
    const rel = picks.filter((t) => ['same', 'related'].includes(familyRelation(seed.family, t!.family))).length / n;
    const xmas = picks.filter((t) => t!.christmas).length;
    if (xmas) xmasRuns++;
    const s = sums[mode];
    s.same += same; s.rel += rel; s.xmas += xmas; s.n++;
    console.log(`${mode.padEnd(6)} ${title.slice(0, 44).padEnd(45)} ${String(seed.family).padEnd(15)} ${pct(same)}  ${pct(rel)}  ${String(xmas).padStart(4)}  ${picks.length}`);
  }
}
console.log('');
for (const mode of ['radio', 'mix']) {
  const s = sums[mode];
  const n = s.n || 1;
  console.log(`${mode.padEnd(6)} average same-family share ${(s.same / n).toFixed(3)}, same-or-related ${(s.rel / n).toFixed(3)}, Christmas picks ${s.xmas} (${s.n} runs)`);
}
const completed = (sums.radio.n + sums.mix.n);
console.log(`runs completed ${completed}, errored ${errorRuns}, picks missing from the feature map ${missingPicks}`);
if (errorRuns || !completed) {
  console.log(`FAIL: ${errorRuns ? `${errorRuns} run(s) errored` : 'no run completed'}`);
  process.exit(3);
}
console.log(xmasRuns ? `FAIL: ${xmasRuns} run(s) from a non-Christmas seed picked Christmas songs` : 'OK: no Christmas picks from non-Christmas seeds');
process.exit(xmasRuns ? 1 : 0);
