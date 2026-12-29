// Admin → Transcoding → Other computers in the phone app (src/admin/playback.ts, shown by TranscodeParts.tsx): what it says of each computer that converts
// films, what can be chosen there and what is sent for it, and how its requests end. The lines are those of the web (src/admin/computerLines.ts, a copy),
// whose test has every case of them: web/test/computerLines.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aboutComputer, computerErrorText, inTime, oneAtATime } from '../src/admin/playback.ts';
import { ApiError, MediaMaxClient, isNetworkError } from '../src/api/client.ts';
import { syncLocale } from '../src/i18n/index.ts';
import { formatDate, formatTime } from '../src/utils/format.ts';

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
    [{ online: false, state: 'new' }, 'Not connected yet. Run the command on that computer.'],
    [{ state: 'ready' }, 'Ready', 'ok'],
    [{ state: 'converting', films: 2 }, 'Converting 2 films', 'ok'],
    [{ state: 'paused', paused: true }, 'Paused'],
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
    'Helps only when nobody else can: it was lost three times within an hour.',
  ]);
  syncLocale('fr');
  assert.deepEqual([0, 3].map((i) => said(garage)[i]), ['Convertit 1 film', 'Intel UHD Graphics 630 ne peut pas convertir de films. Délai dépassé après 30 s']);
  syncLocale('en');
});

test('what is missing before a computer gets films goes by the mode and the list as they are set on the page', () => {
  const advanced = (...targets) => ({ mode: 'advanced', targets });
  const here = { workerId: 'garage', enabled: true };
  const [choose, list] = ['This computer gets films once you choose Automatically.', 'This computer gets films once one of its devices is in the list above.'];
  assert.deepEqual([about({ use: null }), about({}), about({}, advanced()), about({}, advanced(here)), about({ use: 'never' }, advanced())].map(({ waits }) => waits), [choose, null, list, null, null]);
  // While it gets none it isn't said to come last.
  assert.deepEqual([said({ last: 'fullScreen' }).length, said({ last: 'fullScreen', use: null }).length], [2, 1]);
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
  for (const transcoding of [BASIC, { mode: 'advanced', targets: [{ workerId: 'garage', enabled: true }] }]) {
    for (const [online, line] of [[true, { text: 'Connected', tone: 'ok' }], [false, { text: 'offline', tone: undefined }]]) {
      const older = aboutComputer({ ...OLDER, online }, transcoding);
      assert.deepEqual([older.lines, older.waits, sends(older)], [[line], null, []]);
    }
  }
  assert.equal(aboutComputer(OLDER, { mode: 'advanced', targets: [] }).waits, 'This computer gets films once one of its devices is in the list above.');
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

test('one request at a time for a computer: what is pressed meanwhile isn\'t sent, also not later; and it goes on when one has failed', async () => {
  const [sent, shown, ends] = [[], [], []];
  const one = oneAtATime((now) => void shown.push(now));
  const press = (what) => one(what, () => {
    sent.push(what);
    return new Promise((ok, fails) => void ends.push((e) => (e ? fails(e) : ok())));
  });
  const first = press('pause');
  await Promise.all([press('go on'), press('remove')]);
  assert.deepEqual([sent, shown], [['pause'], ['pause']]);
  ends[0]();
  await first;
  const second = press('go on');
  ends[1](new Error('no network'));
  await assert.rejects(second, /no network/);
  assert.deepEqual([sent, shown], [['pause', 'go on'], ['pause', null, 'go on', null]]);
  const third = press('remove');
  ends[2]();
  await third;
  assert.deepEqual(sent, ['pause', 'go on', 'remove']);
});

test('a request about a computer ends after 20 s, also when its answer breaks off half-way: its card isn\'t locked for good', async (t) => {
  const client = new MediaMaxClient({ baseUrl: 'http://server.test', token: 't', device: { deviceId: 'd', deviceName: 'Test', platform: 'android', appVersion: '1' } });
  const answer = (parts) => new Response(new ReadableStream({ start(c) { for (const part of parts) c.enqueue(new TextEncoder().encode(part)); if (parts.length > 1) c.close(); } }));
  const heard = () => new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fetch = t.mock.method(globalThis, 'fetch', async () => answer(['{"id":']));
  let error;
  const paused = inTime(client.patch('/admin/workers/garage', { paused: true })).catch((e) => void (error = e));
  await heard();
  t.mock.timers.tick(19_999);
  await heard();
  assert.equal(error, undefined);
  t.mock.timers.tick(1);
  await paused;
  assert.ok(isNetworkError(error), String(error));

  fetch.mock.mockImplementation(async () => answer(['{"id":', '"garage"}']));
  assert.deepEqual(await inTime(client.patch('/admin/workers/garage', { paused: true })), { id: 'garage' });
});
