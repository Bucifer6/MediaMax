/** epgshare01, the default guide: channel names scored against the per-country channel lists, files picked and added once. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const es = await import('../src/services/livetv/epg/epgshare.ts');
const { EPG_PRESETS } = await import('../src/services/livetv/epg/presets.ts');
const { getKv, setKv } = await import('../src/services/settings.ts');

const RO1 = `202611271736\n\n\n-- epg_ripper_RO1 --\n\nAntena.1.HD.ro\nAntena.1.ro\nAntena.Stars.HD.ro\nKanal.D.ro\nPro.TV.HD.ro\nPrima.TV.ro\nTVR.1.HD.ro\nNational.TV.ro\nHappy.Channel.ro\n`;
const RO2 = `-- epg_ripper_RO2 --\nDigi.24.ro\nRealitatea.Plus.ro\nB1.TV.ro\nPro.TV.ro\n`;
const UK1 = `-- epg_ripper_UK1 --\nBBC.One.HD.uk\nITV1.uk\nChannel.4.uk\n`;

test('names and guide ids meet in the middle (dots, case, accents, HD, country suffix)', () => {
  assert.equal(es.nameKey('Antena.1.HD.ro'), 'antena1hd');
  assert.equal(es.nameKey('Antena 1 HD'), 'antena1hd');
  assert.equal(es.nameKey('Televiziunea Română'), 'televiziunearomana');
  assert.equal(es.scoreList(['PRO TV HD', 'Antena 1 HD', 'Kanal D HD', 'Happy Channel H', 'Unknown'], RO1), 3, 'HD-less ids match HD names; a cut-off name does not');
  assert.equal(es.scoreList(['PRO TV HD', 'Antena 1 HD'], UK1), 0);
});

test('the files that carry the channels are picked, near-empty ones are not', () => {
  assert.deepEqual(es.pickFiles([{ file: 'RO1', score: 40 }, { file: 'RO2', score: 12 }, { file: 'UK1', score: 2 }], 160), ['RO1', 'RO2']);
  assert.deepEqual(es.pickFiles([{ file: 'RO1', score: 2 }], 160), [], 'too few matches: nothing');
  assert.deepEqual(es.pickFiles([{ file: 'RO1', score: 40 }, { file: 'HU1', score: 9 }], 100), ['RO1'], 'far below the best: left out');
  assert.deepEqual(es.pickFiles([{ file: 'RO1', score: 60 }], 15000), ['RO1'], 'a huge IPTV list still qualifies');
  assert.equal(es.scoreList(['RO: PRO TV HD', 'RO | Antena 1'], RO1), 2, 'provider prefixes are ignored');
  assert.ok(EPG_PRESETS.some((p) => p.id === 'epgshare01-ro1' && p.url === 'https://epgshare01.online/epgshare01/epg_ripper_RO1.xml.gz'));
});

test('no live channels yet: nothing to look for, and the automatic setup is not used up', async () => {
  const create = async () => assert.fail('nothing to add');
  const r = await es.setupEpgshare(create, { fetcher: async () => '' });
  assert.deepEqual(r, { added: [], scores: [], reason: 'no-channels' });
  assert.deepEqual(getKv('epgshare01.auto', {}), {}, 'no state saved');
});

test('another country is only added for channels the picked files do not carry; prefixes keep countries apart', () => {
  const ro = Array.from({ length: 40 }, (_, i) => `ro${i}`);
  // A Romanian tuner: the Czech list shares a few names ("Prima", "Nova") the Romanian files already carry.
  assert.deepEqual(es.pickFiles([{ file: 'RO1', score: 40, matched: ro }, { file: 'CZ1', score: 12, matched: ro.slice(0, 12) }], 60), ['RO1']);
  // A multi-country IPTV list: the Czech channels are new, so the Czech guide is added too.
  const cz = Array.from({ length: 12 }, (_, i) => `cz${i}`);
  assert.deepEqual(es.pickFiles([{ file: 'RO1', score: 40, matched: ro }, { file: 'CZ1', score: 12, matched: cz }], 60), ['RO1', 'CZ1']);
  // "CZ: Prima" is not counted for the Romanian list; "RO: Prima TV" and an unprefixed name are.
  const list = ['Prima.TV.HD.ro', 'Prima.ro'].join('\n');
  assert.deepEqual(es.matchList(['CZ: Prima', 'RO: Prima TV HD', 'Prima'], list, 'RO'), ['RO: Prima TV HD', 'Prima']);
  assert.equal(es.prefixCountry('UK: BBC One'), 'GB');
  assert.equal(es.prefixCountry('Prima TV'), null);
});

test('setup adds the matching files once, then leaves the admin in charge', async () => {
  db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, created_at) VALUES ('es-src', 'HDHR', 'hdhomerun', 'http://127.0.0.1:9', 1, 1, ?)", new Date().toISOString());
  const names = ['PRO TV HD', 'Antena 1 HD', 'Antena Stars HD', 'Kanal D', 'Prima TV', 'TVR 1 HD', 'National TV', 'Digi 24', 'Realitatea Plus', 'B1 TV'];
  names.forEach((n, i) => db.run('INSERT INTO channels (id, source_id, remote_id, name, stream_url, number) VALUES (?, ?, ?, ?, ?, ?)', `es-${i}`, 'es-src', String(i + 1), n, 'http://x', i + 1));
  const fetcher = async (url: string) => {
    if (url.endsWith('RO1.txt')) return RO1;
    if (url.endsWith('RO2.txt')) return RO2;
    if (url.endsWith('UK1.txt')) return UK1;
    return '-- empty --';
  };
  const created: string[] = [];
  const create = async (p: { id: string; url: string }) => {
    created.push(p.id);
    db.run("INSERT INTO epg_sources (id, name, kind, config, state, priority, enabled, refresh_hours, created_at) VALUES (?, ?, 'xmltv', ?, '{}', 50, 1, 12, ?)", p.id, p.id, JSON.stringify({ preset: p.id, url: p.url }), new Date().toISOString());
  };
  const [r, twin] = await Promise.all([es.setupEpgshare(create, { auto: true, fetcher }), es.setupEpgshare(create, { auto: true, fetcher })]);
  assert.deepEqual(r.added, ['RO1', 'RO2']);
  assert.equal(twin, r, 'two sources refreshing at once share one run');
  assert.deepEqual(created, ['epgshare01-ro1', 'epgshare01-ro2']);
  // Automatic setup runs once: deleted guides are not brought back.
  db.run("DELETE FROM epg_sources WHERE id LIKE 'epgshare01-%'");
  assert.deepEqual((await es.setupEpgshare(create, { auto: true, fetcher })).added, []);
  // The admin's "Find guides automatically" looks again.
  assert.deepEqual((await es.setupEpgshare(create, { fetcher })).added, ['RO1', 'RO2']);
  assert.deepEqual((await es.setupEpgshare(create, { fetcher })).added, [], 'already there: not added twice');

  // The site unreachable: an automatic run is not marked done (it retries later), and says why.
  db.run("DELETE FROM epg_sources WHERE id LIKE 'epgshare01-%'");
  setKv('epgshare01.auto', {});
  const down = async () => {
    throw new Error('ECONNREFUSED');
  };
  const u = await es.setupEpgshare(create, { auto: true, fetcher: down });
  assert.deepEqual(u, { added: [], scores: [], reason: 'unreachable' });
  const st = getKv<{ done?: boolean; triedAt?: number }>('epgshare01.auto', {});
  assert.ok(!st.done && st.triedAt, 'not done: tried, retried after a while');
  // Some lists failing: the files found are added, but setup is not marked done.
  setKv('epgshare01.auto', {});
  const some = async (url: string) => (url.endsWith('UK1.txt') ? Promise.reject(new Error('503')) : fetcher(url));
  const p = await es.setupEpgshare(create, { auto: true, fetcher: some });
  assert.deepEqual(p.added, ['RO1', 'RO2']);
  assert.equal(p.reason, null);
  assert.ok(!getKv<{ done?: boolean }>('epgshare01.auto', {}).done);
  // A manual run that finds nothing does not mark the automatic setup done.
  setKv('epgshare01.auto', {});
  const none = await es.setupEpgshare(create, { fetcher: async () => '-- empty --' });
  assert.deepEqual(none, { added: [], scores: [], reason: 'no-match' });
  assert.deepEqual(getKv('epgshare01.auto', {}), {});
});
