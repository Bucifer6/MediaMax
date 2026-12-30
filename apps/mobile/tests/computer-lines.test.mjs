// Admin → Transcoding → Other computers in the phone app (src/admin/playback.ts, shown by TranscodeParts.tsx): what it says of each computer that converts
// films, what can be chosen there and what is sent for it, and how its requests end (src/api/admin.ts). The lines are those of the web
// (src/admin/computerLines.ts, a copy), whose test has every case of them: web/test/computerLines.test.ts. What keeps a card to one request at a time is a
// copy too (src/admin/oneAtATime.ts), tested in web/test/computerCards.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { aboutComputer, computerErrorText } from '../src/admin/playback.ts';
import { ApiError, MediaMaxClient, isNetworkError } from '../src/api/client.ts';
import { syncLocale, t as tr } from '../src/i18n/index.ts';
import { formatDate, formatTime } from '../src/utils/format.ts';

// api/admin.ts reaches the session, which needs React Native. Nothing here asks it for one, so an empty module stands in for it.
const HOOK = `export const resolve = (s, c, next) =>
  s === '@/state/session' ? { url: 'data:text/javascript,export const useApi = () => null;', shortCircuit: true } : next(s, c);`;
register(`data:text/javascript,${encodeURIComponent(HOOK)}`);
const { adminApi } = await import('../src/api/admin.ts');
const admin = adminApi(new MediaMaxClient({ baseUrl: 'http://server.test', token: 't', device: { deviceId: 'd', deviceName: 'Test', platform: 'android', appVersion: '1' } }));

syncLocale('en');

/** What every server says of a computer: all that one of 1.0.64 answers. */
const OLDER = {
  id: 'garage', name: 'Garage', online: true, createdAt: '2026-12-20T18:00:00.000Z', lastSeenAt: '2026-12-29T21:10:00.000Z', host: 'GARAGE-PC', platform: 'win32', arch: 'x64', version: '1.0.64',
  ffmpegVersion: 'ffmpeg version 8.1.3', serverUrl: 'http://192.168.1.10:8096', report: { ranAt: '2026-12-20T18:01:00.000Z', methods: [] }, cardsAside: [], detecting: false, activeJobs: 2,
};
/** The same computer as this server describes it. */
const GARAGE = { ...OLDER, state: 'ready', films: 0, use: 'auto', paused: false, last: null, networkMbps: null };
const BASIC = { mode: 'basic' };
const about = (c, transcoding = BASIC) => aboutComputer({ ...GARAGE, ...c }, transcoding);
const said = (c, transcoding) => about(c, transcoding).lines.map(({ text }) => text);
/** Everything that can be sent for a computer with what is chosen there. */
const sends = ({ uses, pause }) => [...uses, ...(pause ? [pause] : [])].map((choice) => choice.sends);

test('what a computer is doing comes first: every state', () => {
  const since = '2026-01-05T21:10:00.000Z';
  const then = `${formatDate(since)} ${formatTime(since)}`;
  for (const [c, text, tone] of [
    [{ online: false, state: 'new' }, 'Not connected yet. Run the command on that computer. If you no longer have it, remove this computer and pair it again.'],
    [{ state: 'ready' }, 'Ready', 'ok'],
    [{ state: 'converting', films: 2 }, 'Converting 2 films', 'ok'],
    [{ state: 'paused', paused: true }, 'Paused'],
    [{ state: 'paused', paused: true, films: 1 }, 'Paused · Converting 1 film'],
    [{ state: 'battery' }, 'On battery'],
    [{ state: 'inUse' }, 'Waiting because somebody uses that computer'],
    [{ state: 'testing' }, 'It is testing its hardware for the first time.'],
    [{ online: false, state: 'asleep', since }, `Asleep since ${then}`],
    [{ online: false, state: 'away', since }, `Not reachable since ${then}`, 'warn'],
  ]) assert.deepEqual(about(c).lines, [{ text, tone }], c.state);
});

test('then what it converts with, its network and what holds it back, in the language of the app', () => {
  const garage = {
    state: 'converting', films: 1, networkMbps: 94.3, last: 'lostOften', processor: { name: 'Intel Core i5-8500', cores: 6, fullHd: 3 },
    cards: [{ name: 'NVIDIA GeForce RTX 4070', works: true, fullHd: 9.5, fourKHdr: 3 }, { name: 'Intel UHD Graphics 630', works: false, fullHd: null, fourKHdr: null, error: 'Timed out after 30s' }],
  };
  assert.deepEqual(said(garage), [
    'Converting 1 film',
    'Processor: Intel Core i5-8500, 6 cores · about 2 Full HD films at a time',
    'NVIDIA GeForce RTX 4070 · about 6 Full HD films at a time · good for 4K films',
    'Intel UHD Graphics 630 can\'t convert films. Timed out after 30s',
    'Network to this server: 94 Mbit/s',
    'Helps only when the others are busy: it was lost three times within an hour.',
  ]);
  syncLocale('fr');
  assert.deepEqual([0, 3].map((i) => said(garage)[i]), ['Convertit 1 film', 'Intel UHD Graphics 630 ne peut pas convertir de films. Délai dépassé après 30 s']);
  syncLocale('en');
});

test('what is missing before a computer gets films, or that the list decides, goes by the mode, the list and its balancing as they are set on the page', () => {
  const advanced = (...targets) => ({ mode: 'advanced', targets });
  const here = { workerId: 'garage', enabled: true };
  const [choose, list] = ['This computer gets films once you choose Automatically.', 'This computer gets films once one of its devices is in the list above.'];
  assert.deepEqual([about({ use: null }), about({}), about({}, advanced()), about({}, advanced(here)), about({ use: 'never' }, advanced())].map(({ hint }) => hint), [choose, null, list, null, null]);
  // While it gets none it isn't said to come last.
  assert.deepEqual([said({ last: 'fullScreen' }).length, said({ last: 'fullScreen', use: null }).length], [2, 1]);
  const busy = (transcoding) => about({ use: 'busy', last: 'lostOften' }, transcoding);
  const decides = 'Your list decides which films it gets. This choice counts only when Load balancing is set to Automatic.';
  assert.deepEqual([busy(advanced(here)), busy({ ...advanced(here), balancing: 'automatic' }), busy(advanced()), busy(BASIC)].map(({ hint }) => hint), [decides, null, list, null]);
  assert.equal(busy(advanced(here)).lines.length, 2, 'it gets films, so it is still said that it was lost often');
});

test('what can be chosen for a computer, and what each choice sends', () => {
  const { uses, pause } = about({ use: null });
  assert.deepEqual(uses, [
    { value: 'auto', label: 'Automatically', sends: { use: 'auto' } },
    { value: 'busy', label: 'Only when the server is busy', sends: { use: 'busy' } },
    { value: 'never', label: 'Never', sends: { use: 'never' } },
  ]);
  assert.deepEqual(pause, { label: 'Pause', sends: { paused: true } });
  assert.deepEqual(about({ state: 'paused', paused: true }).pause, { label: 'Go on', sends: { paused: false } });
  // Its Vibe is too old to be paused: this server says so by leaving it out.
  assert.deepEqual(sends(about({ paused: undefined })), uses.map((use) => use.sends));
});

test('a server of 1.0.64 says only whether a computer is connected, and nothing can be sent that it would take for a new name', () => {
  const newer = 'This server uses other computers only in Advanced mode. Update it to use them here.';
  for (const [transcoding, hint] of [[BASIC, newer], [{ mode: 'advanced', targets: [{ workerId: 'garage', enabled: true }] }, null]]) {
    for (const [online, line] of [[true, { text: 'Connected', tone: 'ok' }], [false, { text: 'offline', tone: undefined }]]) {
      const older = aboutComputer({ ...OLDER, online }, transcoding);
      assert.deepEqual([older.lines, older.hint, sends(older)], [[line], hint, []]);
    }
  }
  assert.equal(aboutComputer(OLDER, { mode: 'advanced', targets: [] }).hint, 'This computer gets films once one of its devices is in the list above.');
});

test('why another computer can\'t be changed, paused or tested is said in every language, as on the web', () => {
  const says = {
    en: ['That computer isn\'t connected right now. Try again when it is back.', 'Vibe on that computer is too old to be paused. Update it there.', 'That computer isn\'t paired any more: it has been removed.'],
    es: ['Ese equipo no está conectado en este momento. Inténtalo de nuevo cuando vuelva a estarlo.', 'El Vibe de ese equipo es demasiado antiguo para ponerlo en pausa. Actualízalo allí.', 'Ese equipo ya no está vinculado: se ha quitado.'],
    fr: ['Cet ordinateur n’est pas connecté pour le moment. Réessayez quand il le sera de nouveau.', 'Le Vibe de cet ordinateur est trop ancien pour être mis en pause. Mettez-le à jour sur cet ordinateur.', 'Cet ordinateur n’est plus associé : il a été supprimé.'],
    it: ['Quel computer non è connesso in questo momento. Riprova quando lo sarà di nuovo.', 'Il Vibe di quel computer è troppo vecchio per essere messo in pausa. Aggiornalo lì.', 'Quel computer non è più abbinato: è stato rimosso.'],
    ro: ['Acel calculator nu este conectat acum. Încearcă din nou când revine.', 'Vibe de pe acel calculator este prea vechi ca să poată fi pus în pauză. Actualizează-l acolo.', 'Acel calculator nu mai este asociat: a fost eliminat.'],
  };
  const errors = [
    new ApiError(409, 'worker_offline', 'The worker is offline'),
    new ApiError(409, 'worker_too_old', 'This worker is too old to be paused: update Vibe on that computer'),
    new ApiError(404, 'worker_unknown', 'No such worker'),
  ];
  for (const [locale, texts] of Object.entries(says)) {
    syncLocale(locale);
    assert.deepEqual(errors.map(computerErrorText), texts, locale);
  }
  syncLocale('en');
  for (const other of [new ApiError(404, 'not_found', 'No such worker'), new ApiError(500, 'constructor', 'x'), new Error('x'), 'x']) assert.equal(computerErrorText(other), null, 'another error keeps its own words');
});

/** A server that takes every request and never says a word, or only the beginning of its answer. `open`: the requests that nobody has given up yet. */
function silent(t, answersWith) {
  const open = [];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'fetch', (url, { method, signal }) => {
    const request = `${method} ${new URL(url).pathname}`;
    open.push(request);
    const never = (end) => signal.addEventListener('abort', () => {
      open.splice(open.indexOf(request), 1);
      end(signal.reason);
    });
    if (!answersWith) return new Promise((_ok, fails) => never(fails));
    return Promise.resolve(new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(answersWith)); never((e) => c.error(e)); } })));
  });
  return { open, heard: () => new Promise((resolve) => setImmediate(resolve)) };
}

for (const [what, answersWith] of [['nobody answers', undefined], ['the answer breaks off half-way', '[{"id":']]) {
  test(`a request about another computer is given up after 20 s when ${what}: its card isn't locked for good, and nothing of it goes on`, async (t) => {
    const { open, heard } = silent(t, answersWith);
    const ended = [];
    const requests = {
      list: admin.workers(), pair: admin.pairWorker('Garage'), change: admin.updateWorker('w', { paused: true }), test: admin.detectWorker('w'), remove: admin.removeWorker('w'),
    };
    for (const [name, request] of Object.entries(requests)) request.then(() => ended.push(`${name}: answered`), (e) => ended.push(`${name}: ${isNetworkError(e) ? e.message : e}`));
    await heard();
    t.mock.timers.tick(19_999);
    await heard();
    assert.deepEqual([ended, open], [[], ['GET /api/v1/admin/workers', 'POST /api/v1/admin/workers', 'PATCH /api/v1/admin/workers/w', 'POST /api/v1/admin/workers/w/detect', 'DELETE /api/v1/admin/workers/w']]);
    t.mock.timers.tick(1);
    await heard();
    assert.deepEqual([ended.sort(), open], [Object.keys(requests).sort().map((name) => `${name}: ${tr('app.api.networkError')}`), []]);
  });
}

test('what the server answers about a computer, and what it refuses, comes as it is', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'garage' }));
  assert.deepEqual(await admin.updateWorker('garage', { use: 'auto' }), { id: 'garage' });
  assert.equal(fetch.mock.calls[0].arguments[1].body, '{"use":"auto"}');
  fetch.mock.mockImplementation(async () => Response.json({ error: 'worker_unknown', message: 'No such worker' }, { status: 404 }));
  await assert.rejects(admin.removeWorker('garage'), (e) => e instanceof ApiError && e.status === 404 && e.code === 'worker_unknown');
});

/* The page itself needs React Native, so its rules are read from the code. */
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const parts = read('../src/admin/TranscodeParts.tsx');
const between = (text, from, to) => {
  const at = text.indexOf(from);
  assert.ok(at >= 0, from);
  return text.slice(at, text.indexOf(to, at));
};

test('wiring: while a new name is being saved its field takes no more text, and nothing closes the sheet', () => {
  const sheet = between(parts, '<Sheet visible={renaming}', '</Sheet>');
  assert.match(sheet, /onClose=\{closeRename\}/);
  assert.match(sheet, /<Input [^\n]*editable=\{asked\?\.what !== 'rename'\}/);
  assert.match(sheet, /label=\{tr\('player\.cancel'\)\}[^\n]*onPress=\{closeRename\} disabled=\{!!asked\}/);
  assert.match(parts, /const closeRename = \(\) => \{\s*if \(!asked\) setRenaming\(false\);\s*\};/);
});

test('wiring: a screen reader hears whose button it is, and whose "Use it"', () => {
  assert.match(between(parts, 'const button = (what: Asked', ';\n'), /accessibilityHint: c\.name/);
  assert.match(between(parts, '<SelectField<UseIt', '/>'), /belongsTo=\{c\.name\}/);
  assert.match(between(read('../src/admin/ui.tsx'), 'export function SelectField', '<View'), /accessibilityHint=\{\[belongsTo, hint\]\.filter\(Boolean\)\.join\('\. '\) \|\| undefined\}/);
});

test('wiring: with another server the page has no list, and what an older request still says of a computer doesn\'t make one', () => {
  const page = read('../app/admin/transcoding.tsx');
  assert.match(page, /const latest = useRef<TranscodeWorkerInfo\[\] \| null>\(null\);/);
  assert.match(page, /latest\.current = now;/);
  assert.match(page, /onComputers=\{\(change\) => latest\.current && others\.current\?\.newest\(change\(latest\.current\)\)\}/);
});
