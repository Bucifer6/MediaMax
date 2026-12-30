// What Save on a settings page sends (src/admin/settingsPatch.ts, for ServerSettings.tsx and the app's settings screens): only
// what was changed there since the page was loaded. Its other functions are tested in apps/mobile/tests/admin-form.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDirty, saveChanges, settingsToSave, withAdded } from '../src/admin/settingsPatch.ts';

/** Some of the settings, as the server sends them to a page: secrets are masked. */
const loaded = () => ({
  serverName: 'Home',
  tmdbApiKey: '••••' as string | null,
  transcoding: {
    mode: 'advanced', hwAccel: 'none', maxConcurrent: 4, preferredCodecs: ['hevc', 'h264'],
    targets: [{ id: 'a', hwAccel: 'nvenc', enabled: true }, { id: 'b', hwAccel: 'none', enabled: true }],
  },
  updates: { autoCheck: true, autoInstall: false },
  webhooks: [{ id: 'w1', url: 'https://one.example' }, { id: 'w2', url: 'https://two.example' }],
  ai: { enabled: true, llm: { url: 'http://one.example/v1', model: 'small', apiKey: '••••' } },
  aiDj: { hostName: 'Max', llm: { url: 'http://one.example/v1', model: 'small', apiKey: '••••' } },
  subtitles: { languages: ['en'], sync: false },
  openSubtitles: { username: null as string | null, password: '••••', autoLanguages: ['en'] },
});
type Settings = ReturnType<typeof loaded>;
/** What is sent after `edit` on a page that has loaded these settings. */
const sentAfter = (edit: (s: Settings) => Settings) => settingsToSave(loaded(), edit(loaded()));
const editTranscoding = (p: Partial<Settings['transcoding']>) => (s: Settings) => ({ ...s, transcoding: { ...s.transcoding, ...p } });

test('one transcoding setting changed: it alone is sent', () => {
  // (Not `transcoding.targets` nor `updates`: the server may have others by now, and the page doesn't know them.)
  assert.deepEqual(sentAfter(editTranscoding({ maxConcurrent: 6 })), { transcoding: { maxConcurrent: 6 } });
});

test('nothing changed: there is nothing to send, also when a change was taken back', () => {
  assert.deepEqual(sentAfter((s) => s), {});
  assert.deepEqual(sentAfter((s) => editTranscoding({ maxConcurrent: 4 })(editTranscoding({ maxConcurrent: 6 })(s))), {});
});

test('a changed list is sent whole, in its new order', () => {
  const [a, b] = loaded().transcoding.targets;
  assert.deepEqual(sentAfter(editTranscoding({ targets: [b, { ...a, enabled: false }] })), {
    transcoding: { targets: [{ id: 'b', hwAccel: 'none', enabled: true }, { id: 'a', hwAccel: 'nvenc', enabled: false }] },
  });
  assert.deepEqual(sentAfter(editTranscoding({ targets: [] })), { transcoding: { targets: [] } });
  assert.deepEqual(sentAfter((s) => ({ ...s, webhooks: s.webhooks.slice(1) })), { webhooks: [{ id: 'w2', url: 'https://two.example' }] });
});

test('other parts are sent whole, and only those that were changed', () => {
  assert.deepEqual(sentAfter((s) => ({ ...s, updates: { ...s.updates, autoCheck: false } })), { updates: { autoCheck: false, autoInstall: false } });
  assert.deepEqual(sentAfter((s) => ({ ...editTranscoding({ hwAccel: 'vaapi' })(s), serverName: 'Attic' })), { serverName: 'Attic', transcoding: { hwAccel: 'vaapi' } });
});

test('the DJ\'s language model and the languages of OpenSubtitles go along only when they were changed themselves', () => {
  // (The server has each of them in another part as well, and would take an old one for a change there.)
  assert.deepEqual(sentAfter((s) => ({ ...s, aiDj: { ...s.aiDj, hostName: 'Zoe' } })), { aiDj: { hostName: 'Zoe' } });
  assert.deepEqual(sentAfter((s) => ({ ...s, openSubtitles: { ...s.openSubtitles, username: 'me' } })), { openSubtitles: { username: 'me', password: '••••' } });
  const llm = { ...loaded().aiDj.llm, model: 'large' };
  assert.deepEqual(sentAfter((s) => ({ ...s, aiDj: { ...s.aiDj, llm } })), { aiDj: { hostName: 'Max', llm } });
  assert.deepEqual(sentAfter((s) => ({ ...s, openSubtitles: { ...s.openSubtitles, autoLanguages: [] } })), { openSubtitles: { username: null, password: '••••', autoLanguages: [] } });
});

test('a masked secret that was left alone isn\'t sent; a new one is, and so is that it was cleared', () => {
  assert.deepEqual(sentAfter((s) => ({ ...s, serverName: 'Attic' })), { serverName: 'Attic' });
  assert.deepEqual(sentAfter((s) => ({ ...s, tmdbApiKey: 'new-key' })), { tmdbApiKey: 'new-key' });
  assert.deepEqual(sentAfter((s) => ({ ...s, tmdbApiKey: null })), { tmdbApiKey: null });
});

/* ---------------------------------- a page and its server ---------------------------------- */

test('nothing changed: the server isn\'t asked, and the answer is what was loaded', async () => {
  const s = loaded();
  const send = async () => assert.fail('the server was asked');
  assert.equal(await saveChanges(s, s, send), s);
  const changedAndBack = editTranscoding({ maxConcurrent: 4 })(editTranscoding({ maxConcurrent: 6 })(s));
  assert.equal(await saveChanges(s, changedAndBack, send), s);
});

/** A server that lays what it is sent over what it has stored and answers with all of it (updateSettings in server/src/services/settings.ts). */
function pretendServer() {
  let stored = loaded();
  const requests: Partial<Settings>[] = [];
  const send = async (p: Partial<Settings>) => {
    requests.push(p);
    stored = { ...stored, ...p, transcoding: { ...stored.transcoding, ...p.transcoding }, aiDj: { ...stored.aiDj, ...p.aiDj }, openSubtitles: { ...stored.openSubtitles, ...p.openSubtitles } };
    // It has the language model and the subtitle languages in two parts each: `ai` and `subtitles` win when both parts are sent.
    if (p.aiDj?.llm && !p.ai) stored.ai = { ...stored.ai, llm: p.aiDj.llm };
    stored.aiDj.llm = stored.ai.llm;
    if (p.openSubtitles?.autoLanguages && !p.subtitles) stored.subtitles = { ...stored.subtitles, languages: p.openSubtitles.autoLanguages };
    stored.openSubtitles.autoLanguages = stored.subtitles.languages;
    return structuredClone(stored);
  };
  /** A settings page that has just loaded: after a save the answer is both what it loaded and what is edited. */
  const open = () => {
    let was = structuredClone(stored);
    let draft = was;
    return {
      shows: () => draft,
      edit: (change: (s: Settings) => Settings) => { draft = change(draft); },
      save: async () => { was = draft = await saveChanges(was, draft, send); },
    };
  };
  return { requests, stored: () => stored, open };
}

test('two pages save one after the other: nothing of the first is lost, and the second goes on from what the server has now', async () => {
  const server = pretendServer();
  const [first, second] = [server.open(), server.open()];
  const large = { url: 'http://two.example/v1', model: 'large', apiKey: '••••' };
  first.edit((s) => ({
    ...editTranscoding({ targets: [] })(s), updates: { ...s.updates, autoInstall: true }, ai: { ...s.ai, llm: large }, subtitles: { ...s.subtitles, languages: ['ro', 'en'] },
  }));
  await first.save();
  second.edit((s) => ({ ...editTranscoding({ maxConcurrent: 6 })(s), aiDj: { ...s.aiDj, hostName: 'Zoe' }, openSubtitles: { ...s.openSubtitles, username: 'me' } }));
  await second.save();

  const was = loaded();
  assert.deepEqual(server.stored(), {
    ...was,
    transcoding: { ...was.transcoding, targets: [], maxConcurrent: 6 },
    updates: { autoCheck: true, autoInstall: true },
    ai: { enabled: true, llm: large },
    aiDj: { hostName: 'Zoe', llm: large },
    subtitles: { languages: ['ro', 'en'], sync: false },
    openSubtitles: { username: 'me', password: '••••', autoLanguages: ['ro', 'en'] },
  });
  assert.deepEqual(second.shows(), server.stored());

  // Its next save sends the next change alone, and the first page's as well: neither puts anything back.
  const before = structuredClone(server.stored());
  second.edit((s) => ({ ...s, serverName: 'Attic' }));
  await second.save();
  first.edit((s) => ({ ...s, tmdbApiKey: null }));
  await first.save();
  assert.deepEqual(server.requests.slice(2), [{ serverName: 'Attic' }, { tmdbApiKey: null }]);
  assert.deepEqual(server.stored(), { ...before, serverName: 'Attic', tmdbApiKey: null });
});

/* ---------------------------- entries that the server adds ---------------------------- */

type Entry = { id: string; hwAccel: string; enabled: boolean; added?: number };
const entry = (id: string, added?: number, enabled = true): Entry => ({ id, hwAccel: 'none', enabled, ...(added === undefined ? {} : { added }) });
/** The settings with this list and its number. */
const withList = (targets: Entry[], targetsRev?: number) => ({ ...loaded(), transcoding: { ...loaded().transcoding, targets, ...(targetsRev === undefined ? {} : { targetsRev }) } });
const ids = (s: { transcoding: { targets: Entry[] } }) => s.transcoding.targets.map((x) => x.id);

test('a changed list goes with the number of the list that was loaded, and nothing else does', () => {
  const was = withList([entry('a'), entry('b', 3)], 3);
  const edited = (p: object) => ({ ...was, transcoding: { ...was.transcoding, ...p } });
  assert.deepEqual(settingsToSave(was, edited({ targets: [entry('b', 3)] })), { transcoding: { targets: [entry('b', 3)], targetsRev: 3 } });
  assert.deepEqual(settingsToSave(was, edited({ maxConcurrent: 6 })), { transcoding: { maxConcurrent: 6 } });
  const first = withList([], 0);
  assert.deepEqual(settingsToSave(first, { ...first, transcoding: { ...first.transcoding, targets: [entry('a')] } }), { transcoding: { targets: [entry('a')], targetsRev: 0 } });
});

test('a new computer\'s entries come into a page that is being edited: its list keeps its order and its changes, one taken out stays out', () => {
  const was = withList([entry('a'), entry('b'), entry('c', 1), entry('d', 1)], 1);
  const draft = { ...was, serverName: 'Attic', transcoding: { ...was.transcoding, maxConcurrent: 6, targets: [entry('c', 1), entry('a', undefined, false), entry('d', 1)] } };
  // (The server has put a card before the processor of its computer, and another page has renamed the server.)
  const now = { ...withList([entry('a'), entry('b'), entry('card', 3), entry('c', 1), entry('d', 1), entry('e', 2)], 4), serverName: 'Shed' };
  const page = withAdded(was, draft, now);
  assert.deepEqual([ids(page.loaded), ids(page.draft)], [['a', 'b', 'c', 'd', 'card', 'e'], ['c', 'a', 'd', 'card', 'e']]);
  assert.equal(page.draft.transcoding.targets[1].enabled, false);
  assert.deepEqual([page.loaded.serverName, page.draft.serverName], ['Home', 'Attic']);
  assert.deepEqual(settingsToSave(page.loaded, page.draft), { serverName: 'Attic', transcoding: { maxConcurrent: 6, targets: page.draft.transcoding.targets, targetsRev: 4 } });
  // What is there already doesn't come once more.
  const again = withAdded(page.loaded, page.draft, now);
  assert.deepEqual([again.loaded, again.draft], [page.loaded, page.draft]);
});

test('"Save changes" doesn\'t wake by itself when the server adds entries, and is awake still when something was changed', () => {
  const now = withList([entry('new', 1), entry('a')], 1);
  for (const was of [withList([entry('a')], 0), withList([entry('a')])]) {
    const page = withAdded(was, was, now);
    assert.deepEqual([ids(page.draft), isDirty(page.loaded, page.draft)], [['a', 'new'], false]);
    const edited = withAdded(was, { ...was, serverName: 'Attic' }, now);
    assert.deepEqual(settingsToSave(edited.loaded, edited.draft), { serverName: 'Attic' });
  }
  const was = withList([entry('a')], 1);
  assert.equal(withAdded(was, was, withList([entry('b')], 1)).draft, was, 'nothing was added');
});
