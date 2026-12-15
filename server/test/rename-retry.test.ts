// Antivirus scanning freshly downloaded runtime files makes Windows refuse to rename their folder for a few seconds
// (EPERM). renameWithRetry waits that out instead of failing the download.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renameWithRetry } from '../src/util/renameRetry.js';

const err = (code: string) => Object.assign(new Error(code), { code });

test('retries while the folder is locked, then succeeds', async () => {
  let n = 0;
  await renameWithRetry('a', 'b', {
    delayMs: 1,
    rename: async () => {
      if (++n < 3) throw err('EPERM');
    },
  });
  assert.equal(n, 3);
});

test('gives up after the last attempt', async () => {
  let n = 0;
  await assert.rejects(
    renameWithRetry('a', 'b', { attempts: 4, delayMs: 1, rename: async () => void (n++, (() => { throw err('EBUSY'); })()) }),
    /EBUSY/,
  );
  assert.equal(n, 4);
});

test('does not retry other errors', async () => {
  let n = 0;
  await assert.rejects(renameWithRetry('a', 'b', { delayMs: 1, rename: async () => { n++; throw err('ENOENT'); } }), /ENOENT/);
  assert.equal(n, 1);
});
