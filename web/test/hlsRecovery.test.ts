import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerCode, hlsRecovery } from '../src/player/hlsRecovery.ts';

function fixture() {
  const calls: string[] = [];
  const recovery = hlsRecovery({ media: () => calls.push('media'), network: () => calls.push('load'), fatal: (s) => calls.push(s) });
  return { calls, recovery };
}

test('closing the player cancels a queued network retry and ignores later errors', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { calls, recovery } = fixture();
  recovery.error('networkError', 'network');
  recovery.destroy();
  t.mock.timers.tick(10_000);
  recovery.error('mediaError', 'media');
  assert.deepEqual(calls, []);
});

test('network retries back off, coalesce duplicate errors and stop after three attempts', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { calls, recovery } = fixture();
  for (let n = 1; n <= 3; n++) {
    recovery.error('networkError', 'offline');
    recovery.error('networkError', 'duplicate');
    t.mock.timers.tick(n * 1000 - 1);
    assert.equal(calls.length, n - 1);
    t.mock.timers.tick(1);
    assert.equal(calls.length, n);
  }
  recovery.error('networkError', 'offline');
  recovery.error('networkError', 'duplicate');
  t.mock.timers.tick(30_000);
  assert.deepEqual(calls, ['load', 'load', 'load', 'offline']);
});

test('media recovery remains bounded and terminal errors cancel pending loads', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { calls, recovery } = fixture();
  recovery.error('mediaError', 'decode');
  recovery.error('mediaError', 'decode');
  recovery.error('mediaError', 'decode');
  recovery.error('mediaError', 'again');
  assert.deepEqual(calls, ['media', 'media', 'decode']);
  const other = fixture();
  other.recovery.error('networkError', 'offline');
  other.recovery.error('otherError', 'fatal');
  t.mock.timers.tick(10_000);
  assert.deepEqual(other.calls, ['fatal']);
});

test('mixed failures share the existing total retry budget', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { calls, recovery } = fixture();
  recovery.error('mediaError', 'decode');
  recovery.error('networkError', 'offline');
  t.mock.timers.tick(2000);
  recovery.error('mediaError', 'decode');
  assert.deepEqual(calls, ['media', 'load', 'decode']);
});

test('the recovery budget refills after a healthy spell, so hours of playback survive occasional errors', () => {
  let now = 0;
  const calls: string[] = [];
  const recovery = hlsRecovery({ media: () => calls.push('media'), network: () => calls.push('load'), fatal: (s) => calls.push(s) }, { refillMs: 60_000, now: () => now });
  for (let hour = 0; hour < 5; hour++) {
    recovery.error('mediaError', 'decode');
    recovery.error('mediaError', 'decode');
    now += 30_000;
    recovery.healthy(); // too soon after the errors: no refill
    now += 60_000;
    recovery.healthy();
    now += 3_600_000;
  }
  assert.deepEqual(calls, Array(10).fill('media'));
  // Without a healthy spell in between the budget still runs out.
  recovery.error('mediaError', 'a');
  recovery.error('mediaError', 'b');
  recovery.error('mediaError', 'c');
  assert.equal(calls.at(-1), 'c');
});

test('what failed for good goes along: the status of the request, or that it could not be decoded', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const told: [string, object][] = [];
  const make = () => hlsRecovery({ media: () => {}, network: () => {}, fatal: (message, why) => told.push([message, why]) });
  const gone = make();
  for (let n = 1; n <= 4; n++) {
    gone.error('networkError', 'fragLoadError', 404);
    t.mock.timers.tick(n * 1000);
  }
  const broken = make();
  for (let n = 0; n < 3; n++) broken.error('mediaError', 'bufferAppendError');
  make().error('otherError', 'internalException');
  assert.deepEqual(told, [
    ['fragLoadError', { status: 404, decode: false }],
    ['bufferAppendError', { status: undefined, decode: true }],
    ['internalException', { status: undefined, decode: false }],
  ]);
});

test('past the film\'s real end, or once the server has given up, nothing is tried again, also with a retry waiting', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const status of [416, 410]) {
    const calls: unknown[] = [];
    const recovery = hlsRecovery({ media: () => calls.push('media'), network: () => calls.push('load'), fatal: (_message, why) => calls.push(why.status) });
    recovery.error('networkError', 'fragLoadTimeOut');
    recovery.error('networkError', 'fragLoadError', status);
    recovery.error('networkError', 'fragLoadError', status);
    t.mock.timers.tick(30_000);
    assert.deepEqual(calls, [status]);
  }
});

test('told to start again: final at once, and it says so; any other 410 as before', () => {
  const told: [string, object][] = [];
  const make = () => hlsRecovery({ media: () => {}, network: () => {}, fatal: (message, why) => told.push([message, why]) });
  make().error('networkError', 'fragLoadError', 410, true);
  make().error('networkError', 'fragLoadError', 410);
  make().error('networkError', 'fragLoadError', 410, false);
  assert.deepEqual(told, [
    ['fragLoadError', { status: 410, decode: false, again: true }],
    ['fragLoadError', { status: 410, decode: false }],
    ['fragLoadError', { status: 410, decode: false }],
  ]);
});

test('the code in an answer: from bytes or from text; anything else is no code', () => {
  const body = JSON.stringify({ error: 'start_again', message: 'x', statusCode: 410 });
  const asBytes = {
    responseType: 'arraybuffer',
    response: new TextEncoder().encode(body).buffer,
    get responseText(): string { throw new Error('InvalidStateError'); }, // as in the browser
  };
  assert.equal(answerCode(asBytes), 'start_again');
  assert.equal(answerCode({ responseType: 'text', response: body, responseText: body }), 'start_again');
  const rubbish = [undefined, null, {}, { response: null }, { response: '' }, { response: new ArrayBuffer(0) }, { response: '<html>' }, { response: 'null' }, { response: '{"error":5}' }];
  assert.deepEqual(rubbish.map(answerCode), rubbish.map(() => undefined));
});
