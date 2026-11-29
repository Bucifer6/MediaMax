/** Choosing a channel's guide: a guide that only holds old programmes for the channel must not win. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { resolveMatches } = await import('../src/services/livetv/epg/epg.ts');

test('a guide with programmes from now on beats a higher-confidence guide with only old ones', () => {
  const now = Date.now();
  const iso = (h: number) => new Date(now + h * 3600000).toISOString();
  const created = new Date().toISOString();
  db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, created_at) VALUES ('rs-src', 'HDHR', 'hdhomerun', 'http://127.0.0.1:9', 1, 1, ?)", created);
  db.run("INSERT INTO channels (id, source_id, remote_id, name, stream_url, number) VALUES ('rs-ch', 'rs-src', '2', 'Antena 1 HD', 'http://x', 2)");
  for (const [id, prio] of [['rs-tuner', 50], ['rs-share', 50]] as const) {
    db.run("INSERT INTO epg_sources (id, name, kind, config, state, priority, enabled, refresh_hours, created_at) VALUES (?, ?, 'xmltv', '{}', '{}', ?, 1, 12, ?)", id, id, prio, created);
  }
  db.run("INSERT INTO epg_channels (epg_source_id, id, name, programmes) VALUES ('rs-tuner', '2', 'Antena 1 HD', 5)");
  db.run("INSERT INTO epg_channels (epg_source_id, id, name, programmes) VALUES ('rs-share', 'Antena.1.HD.ro', 'Antena 1 HD', 5)");
  // The tuner's guide matched by number (more confident) but holds only yesterday's programmes.
  db.run("INSERT INTO epg_match_candidates (channel_id, epg_source_id, guide_channel_id, confidence, method, offset_minutes) VALUES ('rs-ch', 'rs-tuner', '2', 0.99, 'number', 0)");
  db.run("INSERT INTO epg_match_candidates (channel_id, epg_source_id, guide_channel_id, confidence, method, offset_minutes) VALUES ('rs-ch', 'rs-share', 'Antena.1.HD.ro', 0.95, 'name', 0)");
  const prog = (id: string, key: string, from: number, to: number) =>
    db.run("INSERT INTO programs (id, source_id, epg_channel_id, title, start, end) VALUES (?, ?, ?, 'Show', ?, ?)", id, key.split(':')[0], key, iso(from), iso(to));
  prog('rs-p1', 'rs-tuner:2', -30, -28);
  prog('rs-p2', 'rs-share:Antena.1.HD.ro', -1, 1);

  resolveMatches(['rs-ch']);
  assert.equal(db.get<{ guide_source_id: string }>("SELECT guide_source_id FROM channels WHERE id = 'rs-ch'")!.guide_source_id, 'rs-share');

  // Once the tuner's guide has current programmes again, priority/confidence decides as before.
  prog('rs-p3', 'rs-tuner:2', -1, 1);
  resolveMatches(['rs-ch']);
  assert.equal(db.get<{ guide_source_id: string }>("SELECT guide_source_id FROM channels WHERE id = 'rs-ch'")!.guide_source_id, 'rs-tuner');
});

test("a tuner's channels prefer guide channels from the country most of them match", () => {
  const now = Date.now();
  const iso = (h: number) => new Date(now + h * 3600000).toISOString();
  const created = new Date().toISOString();
  db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, created_at) VALUES ('ct-src', 'HDHR 2', 'hdhomerun', 'http://127.0.0.1:9', 1, 1, ?)", created);
  for (const id of ['ro', 'cz']) db.run("INSERT INTO epg_sources (id, name, kind, config, state, priority, enabled, refresh_hours, created_at) VALUES (?, ?, 'xmltv', '{}', '{}', 50, 1, 12, ?)", `ct-${id}`, id, created);
  const chans: [string, string, [string, string][]][] = [
    ['ct-1', 'PRO TV HD', [['ct-ro', 'PRO.TV.HD.ro']]],
    ['ct-2', 'Antena 1 HD', [['ct-ro', 'Antena.1.HD.ro']]],
    ['ct-3', 'Kanal D HD', [['ct-ro', 'Kanal.D.HD.ro']]],
    // Tied: the Czech guide lists it first and with the same confidence.
    ['ct-4', 'Prima TV HD', [['ct-cz', 'Prima.cz'], ['ct-ro', 'Prima.TV.HD.ro']]],
  ];
  for (const [id, name, cs] of chans) {
    db.run("INSERT INTO channels (id, source_id, remote_id, name, stream_url) VALUES (?, 'ct-src', ?, ?, 'http://x')", id, id, name);
    for (const [src, g] of cs) {
      db.run("INSERT INTO epg_channels (epg_source_id, id, name, programmes) VALUES (?, ?, ?, 3)", src, g, g);
      db.run("INSERT INTO epg_match_candidates (channel_id, epg_source_id, guide_channel_id, confidence, method, offset_minutes) VALUES (?, ?, ?, 0.95, 'name', 0)", id, src, g);
      db.run("INSERT INTO programs (id, source_id, epg_channel_id, title, start, end) VALUES (?, ?, ?, 'Show', ?, ?)", `ct-p-${id}-${src}`, src, `${src}:${g}`, iso(-1), iso(1));
    }
  }
  resolveMatches(chans.map((c) => c[0]));
  assert.equal(db.get<{ guide_channel_id: string }>("SELECT guide_channel_id FROM channels WHERE id = 'ct-4'")!.guide_channel_id, 'Prima.TV.HD.ro');
});
