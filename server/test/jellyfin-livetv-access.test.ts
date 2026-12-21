/** Jellyfin apps: who has Live TV, the Live TV view, and the Live TV GUID kinds. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { getBranding, updateBranding } = await import('../src/services/branding.ts');
const { toGuid, toGuids, fromGuid, pruneJellyfinIds } = await import('../src/services/jellyfin/ids.ts');
const { liveFixture } = await import('./fixtures/jellyfin/live.ts');

const app = await buildApp();
after(() => app.close());
const fx = await liveFixture(app, 'lta');

test('policy flags and the Live TV view follow Vibe’s permissions', async () => {
  for (const [who, live, manage] of [['admin', true, true], ['viewer', true, true], ['liveOnly', true, false], ['noLive', false, false], ['kids', false, false]] as const) {
    const me = (await fx.get('/Users/Me', fx.tok[who])).json();
    assert.equal(me.Policy.EnableLiveTvAccess, live, who);
    assert.equal(me.Policy.EnableLiveTvManagement, manage, who);
    const v = (await fx.get('/UserViews', fx.tok[who])).json().Items.find((i: any) => i.CollectionType === 'livetv');
    assert.equal(!!v, live, who);
    if (v) {
      assert.equal(v.Id, toGuid('view', 'livetv'));
      assert.equal(v.Type, 'UserView');
    }
  }
});
test('the server switch: Live TV off removes the view and both flags for everyone', async () => {
  const before = getBranding().features;
  updateBranding({ features: { ...before, liveTv: false } } as any);
  try {
    const me = (await fx.get('/Users/Me', fx.tok.admin)).json();
    assert.equal(me.Policy.EnableLiveTvAccess, false);
    assert.equal(me.Policy.EnableLiveTvManagement, false);
    assert.equal((await fx.get(`/Items/${toGuid('view', 'livetv')}`, fx.tok.admin)).statusCode, 404);
  } finally {
    updateBranding({ features: before } as any);
  }
  updateBranding({ features: { ...before, dvr: false } } as any);
  try {
    assert.equal((await fx.get('/Users/Me')).json().Policy.EnableLiveTvManagement, false);
  } finally {
    updateBranding({ features: before } as any);
  }
});
test('the view resolves, lists nothing, and is 404 without Live TV', async () => {
  const g = toGuid('view', 'livetv');
  assert.equal((await fx.get(`/Items/${g}`)).json().CollectionType, 'livetv');
  assert.equal((await fx.get(`/Items?ParentId=${g}`)).json().TotalRecordCount, 0);
  assert.deepEqual((await fx.get(`/Items/Latest?ParentId=${g}`)).json(), []);
  assert.equal((await fx.get(`/Items/${g}`, fx.tok.noLive)).statusCode, 404);
});
test('toGuids matches toGuid and makes each row once', () => {
  const ids = Array.from({ length: 1200 }, (_, i) => `p${i}`);
  const m = toGuids('program', ids);
  assert.equal(m.size, 1200);
  assert.equal(m.get('p7'), toGuid('program', 'p7'));
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM jellyfin_ids WHERE kind = 'program' AND vibe_id LIKE 'p%'")!.n, 1200);
  assert.deepEqual(toGuids('program', ids), m);
});
test('prune: live kinds go with their rows; the view never does', () => {
  const ch = toGuid('channel', fx.ch.one), gone = toGuid('channel', 'no-such-channel');
  const prog = toGuid('program', fx.prog.ended), t = toGuid('timer', 'no-such-rec'), st = toGuid('seriestimer', 'no-such-rule');
  db.run('DELETE FROM programs WHERE id = ?', fx.prog.ended);
  pruneJellyfinIds();
  assert.ok(fromGuid(ch));
  for (const g of [gone, prog, t, st]) assert.equal(fromGuid(g), null);
  assert.deepEqual(fromGuid(toGuid('view', 'livetv')), { kind: 'view', vibeId: 'livetv' });
});
