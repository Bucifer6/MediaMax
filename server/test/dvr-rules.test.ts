/** Series rules: an airing the user cancelled is not scheduled again (guide refresh / rule edit), repeats of it neither. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const auth = await import('../src/services/auth.ts');
const dvr = await import('../src/services/dvr.ts');

const now = new Date().toISOString();
const at = (h: number) => new Date(Date.now() + h * 3600000).toISOString();
db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, created_at) VALUES ('dr-src', 'M3U', 'm3u', 'http://127.0.0.1:9', 1, 1, ?)", now);
db.run("INSERT INTO channels (id, source_id, remote_id, name, stream_url, number, epg_channel_id) VALUES ('dr-ch', 'dr-src', '1', 'News', 'http://x', 1, 'news.tv')");
const prog = (id: string, h: number, ep: string) =>
  db.run("INSERT INTO programs (id, source_id, epg_channel_id, title, subtitle, start, end, episode_num) VALUES (?, 'dr-src', 'news.tv', 'Quiz Night', NULL, ?, ?, ?)", id, at(h), at(h + 1), ep);
prog('dr-p1', 30, '1.1.');
prog('dr-p2', 54, '1.2.');
prog('dr-p3', 78, '1.1.'); // a repeat of episode 1

const admin = await auth.createUser({ username: 'dr-admin', password: 'pw-123456', isAdmin: true });
const A = () => auth.getUser(admin.id)!;

test('a cancelled rule recording stays cancelled; its repeats are skipped too', () => {
  const rule = dvr.createRule(A(), { titleMatch: 'Quiz Night', skipRepeats: true } as any);
  const scheduled = () => db.all<{ program_id: string }>("SELECT program_id FROM recordings WHERE rule_id = ? AND status = 'scheduled' ORDER BY start", rule.id).map((r) => r.program_id);
  assert.deepEqual(scheduled(), ['dr-p1', 'dr-p2'], 'the repeat of episode 1 is skipped');
  const r1 = db.get<{ id: string }>("SELECT id FROM recordings WHERE program_id = 'dr-p1'")!;
  dvr.cancelRecording(A(), r1.id);
  dvr.applyRules();
  dvr.updateRule(A(), rule.id, { paddingAfterMin: 10 });
  assert.deepEqual(scheduled(), ['dr-p2'], 'not rescheduled, and its repeat not picked up instead');
});
