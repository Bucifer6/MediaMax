// Where a tap on a notification leads in the app (src/utils/notificationTarget.ts, used by app/notifications.tsx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notificationTarget } from '../src/utils/notificationTarget.ts';

const leads = (isTV, n) => notificationTarget({ kind: 'request', itemId: null, link: null, ...n }, isTV);

test('a computer that asks to help is answered on Overview of Admin, which a TV doesn\'t have', () => {
  for (const link of ['/admin', '/admin/', '/admin/overview', '/admin?from=bell']) {
    assert.equal(leads(false, { kind: 'computer', link }), '/admin/overview', link);
    assert.equal(leads(true, { kind: 'computer', link }), null, link);
  }
  assert.equal(leads(false, { link: '/administrators' }), null, 'another page that only begins like it');
});

test('requests, issues and titles lead where they did, on a phone and on a TV', () => {
  for (const isTV of [false, true]) {
    for (const [n, to] of [
      [{ link: '/requests' }, '/requests'],
      [{ link: '/requests?id=r1' }, '/requests/r1'],
      [{ kind: 'issue', itemId: 'film', link: '/issues?id=i1' }, '/issues?id=i1'],
      [{ kind: 'new-movie', itemId: 'film', link: '/item/film' }, '/item/film'],
      [{ kind: 'new-episode' }, '/calendar'],
      [{}, null],
    ]) assert.equal(leads(isTV, n), to, JSON.stringify(n));
  }
});
