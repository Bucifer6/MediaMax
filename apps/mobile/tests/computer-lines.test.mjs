// Admin → Transcoding → Other computers in the phone app (src/admin/playback.ts, shown by TranscodeParts.tsx): what it says of each computer that converts
// films, what can be chosen there and what is sent for it, and how its requests end (src/api/admin.ts). And the computers that ask to help, with what a press on
// their cards does (src/admin/answerRequests.ts, shown by ComputerRequests.tsx). The lines are those of the web
// (src/admin/computerLines.ts, a copy), whose test has every case of them: web/test/computerLines.test.ts. What keeps a card to one request at a time is a
// copy too (src/admin/oneAtATime.ts), tested in web/test/computerCards.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { aboutComputer, aboutRequest, addingComputer, computerErrorText, reportsOf, waysToAdd } from '../src/admin/playback.ts';
import { ApiError, MediaMaxClient, isNetworkError } from '../src/api/client.ts';
import { syncLocale, t as tr } from '../src/i18n/index.ts';
import { formatDate, formatTime } from '../src/utils/format.ts';

// api/admin.ts reaches the session, which needs React Native. Nothing here asks it for one, so an empty module stands in for it.
const HOOK = `export const resolve = (s, c, next) =>
  s === '@/state/session' ? { url: 'data:text/javascript,export const useApi = () => null;', shortCircuit: true } : next(s, c);`;
register(`data:text/javascript,${encodeURIComponent(HOOK)}`);
const { adminApi } = await import('../src/api/admin.ts');
const { answerRequests } = await import('../src/admin/answerRequests.ts');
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

/* ---------------- Computers that ask to help, adding one, and updating one ---------------- */

const JOIN = {
  id: 'r1', name: 'Garage PC', host: 'GARAGE', platform: 'win32', arch: 'x64', version: '1.0.69', address: '192.168.1.31', via: null, place: 'home', code: '482913',
  askedAt: '2026-01-05T21:10:00.000Z', expiresAt: '2026-01-05T21:20:00.000Z', before: null, helpsAlready: null, namesake: false,
};
const LAPTOP = { ...JOIN, id: 'r2', name: 'Laptop', code: '105577' };
const ASKING = { out: true, mayAsk: true, requests: [], seen: [], limited: [], download: null };

test('a computer that asks: who it is, where it comes from, what is known of it, and its code', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(JOIN.askedAt) + 2 * 60_000 });
  const same = 'Approve only if that computer shows the same code. It can then read the films it converts.';
  assert.deepEqual(aboutRequest(JOIN), { title: 'Garage PC wants to help convert films', from: 'Windows · 192.168.1.31 · asked from your home network · 2 minutes ago', lines: [same], code: '482\u00a0913' });
  const known = aboutRequest({ ...JOIN, place: 'unknown', before: 'Garage', helpsAlready: 'Workshop', namesake: true });
  assert.equal(known.from, 'Windows · 192.168.1.31 · 2 minutes ago', 'a server in a container hasn\'t seen that it is at home');
  assert.deepEqual(known.lines, [
    'It was approved before as Garage.',
    'Workshop already helps, started by command. After Approve only this one gets films.',
    'Another computer with this name helps already. If it is this same PC, set the other entry to Never after Approve.',
    same,
  ]);
  assert.match(aboutRequest({ ...JOIN, via: '172.17.0.1' }).from, /192\.168\.1\.31, passed on by 172\.17\.0\.1/);
  assert.match(aboutRequest({ ...JOIN, askedAt: '2026-01-05T21:30:00.000Z' }).from, /just now$/, 'this phone\'s clock is behind the server\'s');
});

test('an older version is said on the card, with Update where somebody can press it', () => {
  const card = (c, all) => aboutComputer({ ...GARAGE, paired: 'approved', ...c }, BASIC, { version: '1.0.69', all });
  for (const [c, text, tone, canPress] of [
    [{ update: 'wanted' }, 'Vibe 1.0.69 is ready for it.', undefined, true],
    [{ update: 'running' }, 'It is updating to Vibe 1.0.69. It installs it once no film is being converted there.', undefined, false],
    [{ update: 'notYet', updateReason: 'No answer' }, 'It can\'t get Vibe 1.0.69 yet. It tries again by itself. No answer', undefined, false],
    [{ update: 'serverFirst' }, 'Update this server first.', 'warn', false],
    [{ update: 'failed' }, 'The update to Vibe 1.0.69 didn\'t work. Press Update to try it again.', 'warn', true],
  ]) {
    const { notes, update } = card(c);
    assert.deepEqual([notes, update], [[{ text, tone }], canPress], c.update);
  }
  const both = [{ ...GARAGE, paired: 'approved' }, { ...GARAGE, id: 'old', paired: 'command' }];
  assert.deepEqual(card({}, both).notes, [{ text: 'This computer is in the list twice.', tone: undefined }]);
  assert.deepEqual(card({}, both.slice(0, 1)).notes, []);
});

test('an approved computer isn\'t told to run the command, and is approved again after it was removed', () => {
  assert.deepEqual(said({ paired: 'approved', online: false, state: 'testing' }), ['Approved, but not connected yet.']);
  assert.equal(about({ paired: 'approved' }).removeQuestion, 'It stops helping at once. To use it again, approve it again.');
  assert.equal(about({ paired: 'command' }).removeQuestion, 'Its key stops working at once, and it gets no more films. Pair it again to use it later.');
  const both = [{ ...GARAGE, paired: 'approved' }, { ...GARAGE, id: 'old', name: 'Garage', paired: 'command', use: 'never' }];
  assert.match(aboutComputer(both[0], BASIC, { all: both }).removeQuestion, /approve it again\. Garage is in the list as the same computer, started by command and set to Never\./);
});

test('a server of 1.0.67 says nothing of an update or of how a computer came: nothing of it is shown, and there is no Update', () => {
  const { lines, notes, update, removeQuestion } = aboutComputer(GARAGE, BASIC, { version: '1.0.67', all: [GARAGE, { ...GARAGE, id: 'twin' }] });
  assert.deepEqual([lines.length, notes, update], [1, [], false]);
  assert.match(removeQuestion, /^Its key stops working at once/);
});

test('how another computer is added: an address to share, who hasn\'t pressed Connect yet, and who met a limit', () => {
  const url = 'https://example.test/vibe-worker-1.0.69-setup.exe';
  assert.deepEqual(addingComputer({ ...ASKING, download: { version: '1.0.69', url }, seen: [{ name: 'DESKTOP-9Q4T7VK', address: '192.168.1.40', at: JOIN.askedAt }], limited: [{ address: '192.168.1.77', count: 6, at: JOIN.askedAt }] }), {
    download: { label: 'Download Vibe Worker 1.0.69', url },
    lines: [
      { text: 'DESKTOP-9Q4T7VK has Vibe Worker, but nobody has pressed Connect there yet.', tone: undefined },
      { text: 'A computer at 192.168.1.77 couldn\'t ask, because there were too many requests. It can try again in 10 minutes at the latest.', tone: 'warn' },
    ],
  });
  assert.deepEqual(addingComputer(ASKING), { download: { label: 'Download Vibe Worker', url: 'https://github.com/Bucifer6/MediaMax/releases' }, lines: [] }, 'the server knows no download');
});

test('"Update the other computers automatically" is only there once Vibe Worker is out, and where the server doesn\'t update itself: such a one has it on its Updates page', () => {
  const ways = (out, server) => waysToAdd({ ...ASKING, out }, false, server);
  for (const autoInstall of [true, false]) {
    assert.deepEqual(ways(true, { canSelfUpdate: false, autoInstall }), { program: { asking: ASKING, updatesAlone: autoInstall }, command: false });
    assert.equal(ways(true, { canSelfUpdate: true, autoInstall }).program.updatesAlone, null);
    for (const canSelfUpdate of [true, false]) assert.deepEqual(ways(false, { canSelfUpdate, autoInstall }), { program: null, command: true }, 'not out yet: only the command');
  }
  assert.equal(ways(true, undefined).program.updatesAlone, null, 'the server hasn\'t said how it updates');
});

test('until something is heard of new computers there is nothing for adding one, and the command once a question has failed', () => {
  const server = { canSelfUpdate: false, autoInstall: true };
  assert.deepEqual(waysToAdd(null, false, server), { program: null, command: false });
  assert.deepEqual(waysToAdd(null, true, server), { program: null, command: true });
  assert.deepEqual(waysToAdd(ASKING, true, server).command, false, 'an answer that is there counts, whatever failed before');
});

test('the page asks for its settings again when a computer or its report is new, not when it only does something else', () => {
  const before = reportsOf([GARAGE]);
  assert.equal(reportsOf([{ ...GARAGE, state: 'converting', films: 2, lastSeenAt: 'later' }]), before);
  assert.notEqual(reportsOf([GARAGE, { ...GARAGE, id: 'attic' }]), before);
  assert.notEqual(reportsOf([{ ...GARAGE, report: { ...GARAGE.report, ranAt: 'later' } }]), before);
});

test('a server without requests (1.0.67) is no error: Vibe Worker isn\'t out there, and nobody asks', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'not_found', message: 'Not found' }, { status: 404 }));
  assert.deepEqual(await admin.computersAsking(), { out: false, mayAsk: false, requests: [], seen: [], limited: [], download: null });
  fetch.mock.mockImplementation(async () => Response.json({ error: 'error', message: 'x' }, { status: 500 }));
  await assert.rejects(admin.computersAsking(), (e) => e instanceof ApiError && e.status === 500, 'any other failure is one');
});

test('what each press sends', async (t) => {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, { method, body }) => {
    sent.push(`${method} ${new URL(url).pathname.replace('/api/v1', '')} ${body}`);
    return Response.json({});
  });
  await admin.approveComputer('r/1');
  await admin.declineComputer('r1');
  await admin.letComputersAsk(false);
  await admin.bringUpToDate('garage');
  await admin.updateComputersAlone(true);
  assert.deepEqual(sent, [
    'POST /admin/workers/asking/r%2F1/approve {}',
    'POST /admin/workers/asking/r1/decline {}',
    'PUT /admin/workers/asking {"mayAsk":false}',
    'POST /admin/workers/garage/update {}',
    'PUT /settings {"updates":{"autoInstall":true}}',
  ]);
});

test('why an update or an answer didn\'t work is said in the language of the app', () => {
  assert.equal(computerErrorText(new ApiError(409, 'worker_cant_update', 'x')), 'That computer has this version already, or can\'t update itself.');
  assert.equal(computerErrorText(new ApiError(409, 'request_approved', 'x')), 'That computer has been approved already.');
});

/** The cards of the computers that ask, on a page with a made-up server: `requests` is what it has, `press` answers like a finger on that card. */
function asking(t, ...requests) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const server = { requests, sent: [], hold: null, refuses: null, silent: false };
  const answer = (what) => async (id) => {
    server.sent.push(`${what} ${id}`);
    await server.hold;
    if (server.refuses) throw server.refuses;
    server.requests = server.requests.filter((r) => r.id !== id);
    return { name: 'Garage PC (2)' };
  };
  const page = { cards: null, heard: [], focus: 0 };
  const cards = answerRequests(
    { computersAsking: async () => { if (server.silent) throw new Error('x'); return { ...ASKING, requests: server.requests }; }, approveComputer: answer('approve'), declineComputer: answer('decline') },
    5000,
    {
      show: (now) => { page.cards = now; }, onAnswer: (now) => page.heard.push(`answer: ${now.requests.length}`), onNoAnswer: () => page.heard.push('no answer'), onApproved: () => page.heard.push('approved'),
      onLeft: () => page.heard.push('focus'), say: (text) => page.heard.push(text), fail: (e) => page.heard.push(`failed: ${e.message ?? e}`),
    },
  );
  t.after(cards.stop);
  const settle = async () => { for (let i = 0; i < 3; i++) await new Promise((ok) => setImmediate(ok)); };
  return {
    server, page, cards, settle, press: cards.press,
    after: async (ms) => { t.mock.timers.tick(ms); await settle(); },
    heard: () => page.heard.splice(0).filter((x) => !x.startsWith('answer')),
    names: () => page.cards.requests.map(({ name }) => name),
  };
}

test('one press answers one computer: the next card that moves up into its place can\'t be pressed for a second', async (t) => {
  const { server, page, press, settle, after, heard, names } = asking(t, JOIN, LAPTOP);
  await settle();
  assert.deepEqual([names(), page.cards.locked], [['Garage PC', 'Laptop'], true], 'the cards have just come');
  press('r1', 'approve');
  await after(999);
  press('r1', 'approve');
  assert.deepEqual(server.sent, []);
  await after(1);
  assert.equal(page.cards.locked, false);
  let answered;
  server.hold = new Promise((ok) => { answered = ok; });
  press('r1', 'approve');
  assert.deepEqual([page.cards.asked, page.cards.locked], [{ id: 'r1', answer: 'approve' }, true], 'no card can be pressed while an answer is on its way');
  press('r1', 'approve');
  press('r2', 'approve');
  answered();
  await settle();
  // (The name that it got here. The focus is moved before anything is said, or a screen reader would be cut off.)
  assert.deepEqual(heard(), ['approved', 'focus', 'Garage PC (2) is approved. It is now listed under Admin → Transcoding → Other computers.']);
  assert.deepEqual([names(), page.cards.asked, page.cards.locked], [['Laptop'], null, true]);
  press('r2', 'approve');
  await after(999);
  press('r2', 'approve');
  assert.deepEqual(server.sent, ['approve r1']);
  await after(1);
  press('r2', 'decline');
  await settle();
  assert.deepEqual([server.sent, heard(), names()], [['approve r1', 'decline r2'], ['focus', 'Laptop is declined.'], []]);
});

test('a card that goes by itself is said, without taking the focus, and the others are locked for a second', async (t) => {
  const { server, page, cards, press, settle, after, heard, names } = asking(t, JOIN, LAPTOP);
  await settle();
  await after(1000);
  server.requests = [LAPTOP];
  await after(4000);
  assert.deepEqual([names(), heard()], [['Laptop'], ['Garage PC no longer asks to help. If it has been approved, it is listed under Admin → Transcoding → Other computers.']]);
  press('r2', 'approve');
  press('r1', 'approve');
  assert.deepEqual([server.sent, page.cards.locked], [[], true]);
  // A change within that second begins it anew.
  await after(600);
  server.requests = [LAPTOP, JOIN];
  cards.again();
  await settle();
  await after(999);
  press('r2', 'approve');
  assert.deepEqual([names(), server.sent], [['Laptop', 'Garage PC'], []]);
  await after(1);
  press('r1', 'approve');
  assert.deepEqual(server.sent, ['approve r1'], 'the card that was pressed, not the first');
});

test('an answer that comes too late says what became of the computer; one that got lost leaves its card', async (t) => {
  const { server, press, settle, after, heard, names } = asking(t, JOIN, LAPTOP);
  await settle();
  await after(1000);
  server.refuses = new ApiError(0, 'network', 'No network');
  press('r1', 'approve');
  await settle();
  assert.deepEqual([names(), heard()], [['Garage PC', 'Laptop'], ['failed: No network']]);
  // (It was approved all the same, or has gone: nobody here knows, so that is said.)
  server.requests = [LAPTOP];
  await after(4000);
  assert.deepEqual([names(), heard()], [['Laptop'], ['Garage PC no longer asks to help. If it has been approved, it is listed under Admin → Transcoding → Other computers.']]);
  server.requests = [JOIN, LAPTOP];
  await after(5000);
  await after(1000);
  server.refuses = new ApiError(409, 'request_approved', 'x');
  server.requests = [LAPTOP];
  press('r1', 'approve');
  await settle();
  assert.deepEqual([names(), heard()], [['Laptop'], ['focus', 'failed: That computer has been approved already.']]);
  await after(1000);
  server.refuses = new ApiError(404, 'request_gone', 'x');
  press('r2', 'decline');
  await settle();
  assert.deepEqual([names(), heard()], [[], ['focus', 'failed: Laptop no longer asks to help. If it has been approved, it is listed under Admin → Transcoding → Other computers.']]);
});

test('a question that fails is told and changes nothing; a closed page shows nothing more', async (t) => {
  const { server, page, cards, press, settle, after, heard, names } = asking(t, JOIN);
  await settle();
  server.silent = true;
  await after(5000);
  assert.deepEqual([names(), heard()], [['Garage PC'], ['no answer']]);
  server.silent = false;
  let answered;
  server.hold = new Promise((ok) => { answered = ok; });
  press('r1', 'decline');
  const last = page.cards;
  cards.stop();
  answered();
  await after(20_000);
  assert.deepEqual([page.cards === last, heard()], [true, ['Garage PC is declined.']], 'what became of it is said all the same');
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

test('wiring: a press on a card says whose it is and goes by the id of its request; only the page in front asks, and a screen reader goes on at its heading', () => {
  const cards = read('../src/admin/ComputerRequests.tsx');
  assert.match(cards, /accessibilityHint: `\$\{r\.name\}\. \$\{tr\('admin\.workers\.asks\.code'\)\} \$\{code\}`/);
  assert.match(cards, /disabled: locked && asked !== answer/);
  assert.match(cards, /onPress=\{\(answer\) => own\.current\?\.press\(r\.id, answer\)\}/);
  assert.match(between(cards, 'useFocusEffect(', '\n  );'), /onLeft: \(\) => readFrom\(heading\)[^]*now\.stop\(\)/);
  assert.match(read('../app/admin/overview.tsx'), /titleRef=\{title\}[^]*<ComputerRequests everyMs=\{ASK_MS\} heading=\{title\}/);
  assert.match(parts, /<Heading ref=\{heading\}>[^]*<ComputerRequests everyMs=\{everyMs\} heading=\{heading\}/);
});

test('wiring: how a computer is added is what waysToAdd says', () => {
  const panel = parts.slice(parts.indexOf('export function OtherComputersPanel'));
  assert.match(panel, /asking\?\.out \? 'admin\.workers\.introApp' : 'admin\.workers\.intro'/);
  assert.match(panel, /const \{ program, command \} = waysToAdd\(asking, askingFailed, server\);/);
  assert.match(panel, /\{program \? \(\s*<AddComputer\s+asking=\{program\.asking\}[^]*updatesAlone=\{program\.updatesAlone\}[^]*\) : command \? \(\s*byCommand\(tr\('admin\.workers\.add'\)\)/);
  assert.match(between(parts, 'function AddComputer(', '\n}\n'), /\{updatesAlone === null \? null : \(\s*<SavedSwitch\s+on=\{updatesAlone\}/);
});

test('wiring: in Advanced mode the settings are asked for again when a computer or its report is new', () => {
  assert.match(read('../app/admin/transcoding.tsx'), /useEffect\(\(\) => \{\s*if \(advanced && reports !== null\) invalidate\('admin:settings'\);\s*\}, \[advanced, reports\]\);/);
});
