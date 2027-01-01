// The settings screens of Admin in the phone app (src/admin/useSettingsForm.ts): what a screen shows when the server's settings change under it, edited or not.
// What a save sends is settingsPatch.ts's: admin-form.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// There is no screen here to draw on. So a few lines stand in for React, which run the hook again until nothing changes any more, and as little for the modules
// that need React Native. What the server says is in `server`.
const STAND_INS = {
  react: `let cells = [], at = 0, todo = [], again = false;
    const cell = (first) => (cells[at++] ??= first());
    export const useState = (first) => {
      const its = cell(() => ({ is: first, set: (to) => { if (!Object.is(its.is, to)) { its.is = to; again = true; } } }));
      return [its.is, its.set];
    };
    export const useCallback = (f) => f;
    export const useEffect = (run, by) => {
      const its = cell(() => ({}));
      if (!its.by || by.some((x, i) => !Object.is(x, its.by[i]))) todo.push(run);
      its.by = by;
    };
    export const begin = () => { cells = []; };
    export const draw = (hook) => {
      for (let n = 0; n < 20; n++) {
        [at, todo, again] = [0, [], false];
        const shown = hook();
        todo.forEach((run) => run());
        if (!again) return shown;
      }
      throw new Error('it never comes to rest');
    };`,
  '@/api/admin': 'export const useAdminApi = () => ({ saveSettings: async (changed) => globalThis.server.saves(changed) });',
  '@/api/useQuery': 'export const invalidate = () => {}; export const useQuery = () => ({ data: globalThis.server.says, setData: (f) => { globalThis.server.says = f(); } });',
  './ui': 'export const notify = () => {}; export const showError = (e) => { throw e; };',
};
const HOOK = `const its = ${JSON.stringify(STAND_INS)};
  export const resolve = (s, c, next) => (its[s] ? { url: 'data:text/javascript,' + encodeURIComponent(its[s]), shortCircuit: true } : next(s, c));`;
register(`data:text/javascript,${encodeURIComponent(HOOK)}`);
const { begin, draw } = await import('react');
const { useSettingsForm } = await import('../src/admin/useSettingsForm.ts');

const entry = (id, added) => ({ id, name: id, enabled: true, ...(added && { added }) });
const settings = (targetsRev, ...targets) => ({ serverName: 'Home', transcoding: { mode: 'advanced', maxConcurrent: 2, targets, targetsRev } });
const BEFORE = settings(1, entry('first'));
/** The server has put a new computer's card on the list. */
const SINCE = settings(2, entry('first'), entry('card', 2));
const idsOf = ({ transcoding }) => transcoding.targets.map(({ id }) => id).join();
const begins = () => {
  begin();
  globalThis.server = { says: BEFORE };
  return () => draw(useSettingsForm);
};
const withMore = (draft, maxConcurrent) => ({ ...draft, transcoding: { ...draft.transcoding, maxConcurrent } });

test('a screen on which nothing is edited takes the server\'s newer settings, and that is no change of its own', () => {
  const form = begins();
  assert.equal(idsOf(form().draft), 'first');
  globalThis.server.says = SINCE;
  assert.deepEqual([idsOf(form().draft), form().dirty], ['first,card', false]);
});

test('what is edited stays when the server\'s settings are newer, and after Discard the screen shows those, not what it had loaded before', () => {
  const form = begins();
  form().setDraft(withMore(form().draft, 5));
  globalThis.server.says = SINCE;
  assert.deepEqual([form().draft.transcoding.maxConcurrent, form().dirty], [5, true], 'edited');
  form().discard();
  assert.deepEqual([form().draft, form().orig, form().dirty], [SINCE, SINCE, false], 'discarded');
});

test('the same when somebody takes the change back by hand', () => {
  const form = begins();
  form().setDraft(withMore(form().draft, 5));
  globalThis.server.says = SINCE;
  form().setDraft(withMore(form().draft, 2));
  assert.deepEqual([form().draft, form().dirty], [SINCE, false]);
});

test('after a save the screen shows what the server has answered', async () => {
  const form = begins();
  const answer = withMore(SINCE, 5);
  globalThis.server.saves = (changed) => (assert.deepEqual(changed, { transcoding: { maxConcurrent: 5 } }), answer);
  form().setDraft(withMore(form().draft, 5));
  assert.equal(await form().save(), true);
  assert.deepEqual([form().draft, form().dirty], [answer, false]);
});
