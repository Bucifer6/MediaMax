/**
 * DVR series rules record as their owner, with the owner's permissions as they are when the rule is applied:
 * only channels the owner may watch, nothing once the owner may no longer record. Title matches are literal.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const auth = await import('../src/services/auth.ts');
const dvr = await import('../src/services/dvr.ts');
const profiles = await import('../src/services/profiles.ts');
const { events } = await import('../src/services/events.ts');

const now = new Date().toISOString();
const at = (h: number) => new Date(Date.now() + h * 3600000).toISOString();
db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, created_at) VALUES ('dp-src', 'M3U', 'm3u', 'http://127.0.0.1:9', 1, 1, ?)", now);
db.run("INSERT INTO channel_categories (id, source_id, remote_id, name, hidden) VALUES ('dp-cat-ok', 'dp-src', '1', 'General', 0)");
db.run("INSERT INTO channel_categories (id, source_id, remote_id, name, hidden) VALUES ('dp-cat-hidden', 'dp-src', '2', 'Adult', 1)");
db.run("INSERT INTO channels (id, source_id, remote_id, name, stream_url, number, epg_channel_id, category_id) VALUES ('dp-ch1', 'dp-src', '1', 'One', 'http://x', 1, 'one.tv', 'dp-cat-ok')");
db.run("INSERT INTO channels (id, source_id, remote_id, name, stream_url, number, epg_channel_id, category_id) VALUES ('dp-ch2', 'dp-src', '2', 'Two', 'http://x', 2, 'two.tv', 'dp-cat-hidden')");
const prog = (id: string, epg: string, title: string, h: number) =>
  db.run("INSERT INTO programs (id, source_id, epg_channel_id, title, start, end) VALUES (?, 'dp-src', ?, ?, ?, ?)", id, epg, title, at(h), at(h + 1));
prog('dp-p1', 'one.tv', 'Evening Show', 20);
prog('dp-p2', 'two.tv', 'Evening Show', 21);
prog('dp-p3', 'one.tv', 'Other', 22);
prog('dp-p4', 'one.tv', '100% Science', 23);
prog('dp-p5', 'one.tv', '1000 Facts', 24);
prog('dp-p6', 'one.tv', 'Late Show', 25);

const admin = await auth.createUser({ username: 'dp-admin', password: 'pw-123456', isAdmin: true });
const U = (id: string) => auth.getUser(id)!;
const scheduledFor = (ruleId: string) =>
  db.all<{ program_id: string }>("SELECT program_id FROM recordings WHERE rule_id = ? AND status = 'scheduled' ORDER BY start", ruleId).map((r) => r.program_id);

test('a rule for any channel records only channels its owner may watch (not hidden categories)', async () => {
  const u = await auth.createUser({ username: 'dp-u1', password: 'pw-123456', allowDvr: true, allowLiveTv: true });
  const rule = dvr.createRule(U(u.id), { titleMatch: 'Evening Show' } as any);
  assert.deepEqual(scheduledFor(rule.id), ['dp-p1'], 'the hidden-category channel is not recorded');
  assert.throws(() => dvr.createRule(U(u.id), { titleMatch: 'Evening Show', channelId: 'dp-ch2' } as any), /Channel not found/);
  dvr.deleteRule(U(u.id), rule.id);
});

test('a user without Live TV cannot create a rule, and an existing one stops scheduling', async () => {
  const u = await auth.createUser({ username: 'dp-u2', password: 'pw-123456', allowDvr: true, allowLiveTv: false });
  assert.throws(() => dvr.createRule(U(u.id), { titleMatch: 'Late Show' } as any), /Live TV/);
  // A rule made while Live TV was allowed: it no longer records after Live TV is taken away.
  db.run('UPDATE users SET allow_live_tv = 1 WHERE id = ?', u.id);
  const rule = dvr.createRule(U(u.id), { titleMatch: 'Late Show' } as any);
  assert.deepEqual(scheduledFor(rule.id), ['dp-p6']);
  db.run('UPDATE users SET allow_live_tv = 0 WHERE id = ?', u.id);
  dvr.applyRules();
  assert.deepEqual(scheduledFor(rule.id), [], 'its upcoming airing is dropped');
  // Given back: scheduled again.
  db.run('UPDATE users SET allow_live_tv = 1 WHERE id = ?', u.id);
  dvr.applyRules();
  assert.deepEqual(scheduledFor(rule.id), ['dp-p6']);
  dvr.deleteRule(U(u.id), rule.id);
});

test('a rule stops recording when the owner loses DVR or is disabled', async () => {
  const u = await auth.createUser({ username: 'dp-u3', password: 'pw-123456', allowDvr: true, allowLiveTv: true });
  const rule = dvr.createRule(U(u.id), { titleMatch: 'Evening Show', channelId: 'dp-ch1' } as any);
  const mine = () => db.all("SELECT 1 FROM recordings WHERE rule_id = ? AND status = 'scheduled'", rule.id).length;
  assert.equal(mine(), 1);
  db.run('UPDATE users SET allow_dvr = 0 WHERE id = ?', u.id);
  dvr.applyRules();
  assert.equal(mine(), 0, 'DVR revoked: nothing scheduled');
  db.run('UPDATE users SET allow_dvr = 1, disabled = 1 WHERE id = ?', u.id);
  dvr.applyRules();
  assert.equal(mine(), 0, 'account disabled: nothing scheduled');
  db.run('UPDATE users SET disabled = 0 WHERE id = ?', u.id);
  dvr.applyRules();
  assert.equal(mine(), 1, 'allowed again: scheduled again');
  dvr.deleteRule(U(u.id), rule.id);
});

test("a profile's rule stops recording once it is a Kids profile", async () => {
  const owner = await auth.createUser({ username: 'dp-owner', password: 'pw-123456', allowDvr: true, allowLiveTv: true });
  const p = await profiles.createProfile(U(owner.id), owner.id, { displayName: 'Teen' } as any);
  db.run('UPDATE users SET allow_dvr = 1, allow_live_tv = 1 WHERE id = ?', p.id);
  db.run("DELETE FROM recordings WHERE program_id = 'dp-p6'");
  const rule = dvr.createRule(U(p.id), { titleMatch: 'Late Show' } as any);
  assert.deepEqual(scheduledFor(rule.id), ['dp-p6']);
  db.run('UPDATE users SET profile_kids = 1 WHERE id = ?', p.id);
  dvr.applyRules();
  assert.deepEqual(scheduledFor(rule.id), []);
});

test('a recording whose scheduler may no longer record is not started', async () => {
  const u = await auth.createUser({ username: 'dp-u4', password: 'pw-123456', allowDvr: true, allowLiveTv: true });
  db.run(`INSERT INTO recordings (id, channel_id, channel_name, title, start, end, status, created_by, created_at)
    VALUES ('dp-rec', 'dp-ch1', 'One', 'Now', ?, ?, 'scheduled', ?, ?)`, at(-0.1), at(1), u.id, now);
  db.run('UPDATE users SET allow_dvr = 0 WHERE id = ?', u.id);
  await dvr.tick();
  assert.equal(db.get<{ status: string }>("SELECT status FROM recordings WHERE id = 'dp-rec'")!.status, 'cancelled');
});

test('title matches: empty ones are refused, wildcards are literal', async () => {
  const u = await auth.createUser({ username: 'dp-u5', password: 'pw-123456', allowDvr: true, allowLiveTv: true });
  const rule = dvr.createRule(U(u.id), { titleMatch: '100%' } as any);
  assert.deepEqual(scheduledFor(rule.id), ['dp-p4'], '"100%" does not match "1000 Facts"');
  assert.throws(() => dvr.updateRule(U(u.id), rule.id, { titleMatch: '' }), /Title match/);
  assert.throws(() => dvr.updateRule(U(u.id), rule.id, { titleMatch: '   ' }), /Title match/);
  assert.throws(() => dvr.updateRule(U(u.id), rule.id, { titleMatch: 42 as any }), /Title match/);
  assert.equal(scheduledFor(rule.id).includes('dp-p3'), false);
  const wild = dvr.createRule(U(u.id), { titleMatch: '%%' } as any);
  assert.deepEqual(scheduledFor(wild.id), [], '"%%" matches only titles containing "%%"');
});

test('rules and recording events are only for those allowed to see them', async () => {
  const a = await auth.createUser({ username: 'dp-u6', password: 'pw-123456', allowDvr: true, allowLiveTv: true });
  const b = await auth.createUser({ username: 'dp-u7', password: 'pw-123456', allowDvr: true, allowLiveTv: true });
  const noDvr = await auth.createUser({ username: 'dp-u8', password: 'pw-123456', allowDvr: false, allowLiveTv: true });
  const rule = dvr.createRule(U(a.id), { titleMatch: 'Sci' } as any);
  assert.ok(dvr.listRules(U(a.id)).some((r) => r.id === rule.id));
  assert.ok(!dvr.listRules(U(b.id)).some((r) => r.id === rule.id), "another user's rules are not listed");
  assert.ok(dvr.listRules(U(admin.id)).some((r) => r.id === rule.id), 'admins see every rule');

  const got = new Map<string, number>();
  const client = (userId: string, isAdmin = false) => ({
    id: userId, userId, isAdmin, deviceRowId: userId, deviceName: 'x', platform: 'web', remoteState: null,
    send: () => got.set(userId, (got.get(userId) ?? 0) + 1),
  }) as any;
  const clients = [client(a.id), client(b.id), client(noDvr.id), client(admin.id, true)];
  for (const c of clients) events.add(c);
  try {
    // An admin recording on the hidden-category channel: only admins hear of it.
    dvr.scheduleRecording(U(admin.id), { channelId: 'dp-ch2', programId: 'dp-p2' });
    assert.equal(got.get(admin.id), 1);
    assert.equal(got.get(a.id) ?? 0, 0);
    assert.equal(got.get(noDvr.id) ?? 0, 0);
    assert.ok(!dvr.listRecordings(U(a.id)).some((r) => r.channelId === 'dp-ch2'), 'not listed for users who may not watch the channel');
    got.clear();
    db.run("DELETE FROM recordings WHERE program_id = 'dp-p3'");
    dvr.scheduleRecording(U(a.id), { channelId: 'dp-ch1', programId: 'dp-p3' });
    assert.equal(got.get(a.id), 1);
    assert.equal(got.get(b.id), 1, 'other DVR users who may watch the channel');
    assert.equal(got.get(noDvr.id) ?? 0, 0, 'not users without DVR');
  } finally {
    for (const c of clients) events.remove(c);
  }
});

test("a programme is recorded only on its own channel, and a duplicate never hands back a recording on another one", async () => {
  const u = await auth.createUser({ username: 'dp-u9', password: 'pw-123456', allowDvr: true, allowLiveTv: true });
  prog('dp-p7', 'two.tv', 'Hidden Show', 26);
  const theirs = dvr.scheduleRecording(U(admin.id), { channelId: 'dp-ch2', programId: 'dp-p7' });
  // dp-p7 is on the hidden-category channel: naming a channel the user may watch doesn't reach it.
  assert.throws(() => dvr.scheduleRecording(U(u.id), { channelId: 'dp-ch1', programId: 'dp-p7' }), /Programme not found/);
  assert.ok(!dvr.listRecordings(U(u.id)).some((r) => r.id === theirs.id));
  // An airing scheduled on a hidden channel with the same guide is not handed back: the user gets their own.
  db.run("INSERT INTO channels (id, source_id, remote_id, name, stream_url, number, epg_channel_id, category_id) VALUES ('dp-ch3', 'dp-src', '3', 'One (hidden copy)', 'http://x', 3, 'one.tv', 'dp-cat-hidden')");
  prog('dp-p8', 'one.tv', 'Twice', 27);
  const hidden = dvr.scheduleRecording(U(admin.id), { channelId: 'dp-ch3', programId: 'dp-p8' });
  const first = dvr.scheduleRecording(U(u.id), { channelId: 'dp-ch1', programId: 'dp-p8' });
  assert.notEqual(first.id, hidden.id);
  assert.equal(first.channelId, 'dp-ch1');
  assert.equal(first.createdBy, u.id);
  // The same programme asked twice is one recording.
  assert.equal(dvr.scheduleRecording(U(u.id), { channelId: 'dp-ch1', programId: 'dp-p8' }).id, first.id);
});
