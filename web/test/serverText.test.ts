// Server-written English texts (session breakdown, import phases, download statuses) shown in the viewer's language.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const i18n = await import('../src/i18n/index.ts');
const { sessionText, importPhaseText, downloadStatusText, arrErrorText } = await import('../src/utils/serverText.ts');
const { ApiRequestError, errorMessage } = await import('../src/api/client.ts');

const SESSION = [
  'Direct Play', 'HLS (remux)', 'HLS (adaptive)', 'Direct from provider', 'MPEG-TS (proxied)',
  'Restreamed through Vibe', 'Remuxed to HLS, shared with other viewers of this channel',
  'Dolby Vision layers removed (HDR10 base layer)', 'Hardware: QSV', 'Software (CPU)', 'Transcoding entry: Intel Arc A380 (quality)',
  'Subtitles burned in on the GPU', 'Subtitles burned in on the CPU',
  'HDR → SDR tone-mapping (opencl)', 'HDR → SDR tone-mapping (libplacebo, bt2390)',
  'qsv: h264_qsv failed the hardware test, used software', 'nvenc: hevc_nvenc is not in this ffmpeg build, used software',
  'nvenc is set aside until it passes its test again, used software',
  'opencl tone-mapping curve bt2446a failed, used the default curve: Invalid argument',
  'qsv subtitle overlay failed, burned in on the CPU: Error reinitializing filters!',
  'vaapi vaapi tone-mapping failed, used CPU tone-mapping: Failed to inject frame into filter network',
  'nvenc HEVC encoding failed, used nvenc H.264: No capable devices found',
  'vaapi hardware decoding failed, decoded on the CPU and encoded with vaapi: Failed setup for format vaapi',
  'Office PC (nvenc): worker disconnected; continued on Intel Arc A380',
  "Office PC (nvenc): worker disconnected; continued on this server's CPU",
  'qsv failed, used software: Conversion failed!',
  'NVIDIA RTX 3060 (nvenc) failed, used Intel UHD 770 (qsv): Conversion failed!',
  'E-AC-3 5.1 (TrueHD Atmos 7.1 → E-AC-3 5.1: device can\'t play TrueHD)',
  'AAC stereo (DTS-HD MA 5.1 → AAC stereo: transcoding requested)',
  'English E-AC-3 5.1 (Default)', 'Unknown AAC stereo (Default)',
  'English SRT (Embedded)', 'Romanian SRT (Forced, External)', 'Unknown PGS (Embedded)', 'English AAC stereo',
  'Vibe Web', 'Vibe for iOS', 'Vibe for Android TV', 'Vibe for Apple TV',
  '1080p copy not used: 14 s shorter', '4K copy not used: 3 s longer', '1080p copy not used: another edition', '1080p copy not used: another version by its name',
  '1080p copy not used: no matching sound track', '1080p copy not used: no matching subtitle', '1080p copy not used: fewer sound channels',
  '720p copy not used: smaller picture', '1080p copy not used: it would need converting too', '1080p copy not used: not enough space in the segment folder',
  '1080p copy not used: could not be read', '1080p copy not used: its length is not known', '1080p copy not used: its file is missing',
  '360p copy not used: it is not on this server',
  'The segment disk is full', 'Faster setting used: this server could not keep up',
  ...[['720p', '1080p'], ['1080p', '4K'], ['960p', '1440p'], ['480p', '720p'], ['384p', '576p'], ['2160p', '4320p']]
    .map(([after, before]) => `Picture lowered to ${after}: this server could not convert ${before} as fast as it plays`),
  'Reading the file is slower than playback: check the disk or network share',
  '4K HDR is too much for this server\'s processor: turn on hardware conversion',
  'Converted by Office: upstairs/2', 'Faster setting used: Office: upstairs/2 could not keep up',
  'Picture lowered to 720p: Office: upstairs/2 could not convert 1080p as fast as it plays',
];

const IMPORT = [
  'Connecting to Emby', 'Reading Jellyfin', 'Reading Plex library Movies (1 of 3)', 'Importing users (0 of 4)',
  'Importing users (2 of 4, last: alice)', 'Importing collections', 'Importing metadata', 'Reading metadata',
  'Reading movie metadata from Emby', 'Reading series metadata from Emby', 'Reading season metadata from Jellyfin',
  'Reading episode metadata from Jellyfin', 'Reading Plex metadata: TV Shows (2 of 3)', 'Applying metadata (500 of 1200)',
  'Downloading artwork (50 of 300)', 'Finished', 'Failed',
];

const DOWNLOADS = ['queued', 'paused', 'downloading', 'completed', 'failed', 'warning', 'delay', 'downloadClientUnavailable', 'fallback', 'unknown', 'Downloading', '3 downloads'];

test('every server form of the session breakdown is translated', async () => {
  i18n.syncLocale('es');
  await i18n.ensureLocale('es');
  for (const s of SESSION) assert.notEqual(sessionText(s), s, s);
  assert.equal(sessionText('Hardware: QSV'), i18n.t('admin.sessionText.hardware' as never, { name: 'QSV' }));
  // (People choose that name: whatever is in it, no other rule may take the line.)
  assert.equal(sessionText('Converted by Office: upstairs/2'), i18n.t('admin.sessionText.convertedBy' as never, { computer: 'Office: upstairs/2' }));
  assert.match(sessionText('Romanian SRT (Forced, External)'), /^Rumano SRT \(/);
  assert.match(sessionText('English E-AC-3 5.1 (Default)'), /^Inglés E-AC-3 5\.1/);
  // A copy's reason is translated too, not only the line around it.
  for (const s of SESSION.filter((x) => / copy not used: /.test(x))) {
    const [, why] = s.split(' copy not used: ');
    assert.ok(!sessionText(s).includes(why), s);
  }
  assert.match(sessionText('1080p copy not used: 14 s shorter'), /1080p.*14 s/);
  assert.match(sessionText('Picture lowered to 720p: this server could not convert 1080p as fast as it plays'), /720p.*1080p/);
  // The ffmpeg message stays as it is.
  assert.match(sessionText('qsv failed, used software: Conversion failed!'), /Conversion failed!$/);
});

test('a film in Basic mode whose card is set aside: the dashboard says so in every language', async () => {
  const says = {
    es: 'nvenc queda apartado hasta que vuelva a superar su prueba, se usó software',
    fr: 'nvenc est mis de côté jusqu’à ce que son test réussisse à nouveau, transcodage logiciel utilisé',
    it: 'nvenc è messo da parte finché non supera di nuovo il test, usato il software',
    ro: 'nvenc este pus deoparte până trece din nou testul, s-a folosit transcodarea software',
  } as const;
  for (const [locale, text] of Object.entries(says)) {
    i18n.syncLocale(locale);
    await i18n.ensureLocale(locale as keyof typeof says);
    assert.equal(sessionText('nvenc is set aside until it passes its test again, used software'), text);
  }
});

test('every import phase is translated', async () => {
  i18n.syncLocale('es');
  await i18n.ensureLocale('es');
  for (const s of IMPORT) assert.notEqual(importPhaseText(s), s, s);
  assert.match(importPhaseText('Importing users (2 of 4, last: alice)'), /alice/);
});

test('every download status is translated', async () => {
  i18n.syncLocale('es');
  await i18n.ensureLocale('es');
  for (const s of DOWNLOADS) assert.notEqual(downloadStatusText(s), s, s);
});

test('an *arr address that redirects elsewhere is explained in every language, with the app and the host', async () => {
  const text = 'The Radarr address redirects elsewhere, to login.example.com. The API key was not sent there. Enter the address Radarr itself answers on.';
  for (const code of ['es', 'fr', 'it', 'ro']) {
    i18n.syncLocale(code);
    await i18n.ensureLocale(code as never);
    const out = arrErrorText(text);
    assert.equal(out, i18n.t('admin.arrText.redirected' as never, { app: 'Radarr', host: 'login.example.com' }), code);
    assert.ok(!/redirects|API key|Enter/.test(out), `${code}: ${out}`);
    // As the error of a request, and inside the reasons a request to several apps failed for.
    assert.equal(errorMessage(new ApiRequestError(502, 'arr_redirected', text)), out);
    const two = arrErrorText(`Radarr 4K: Can't reach Radarr: timed out; Films: ${text.replace('login.example.com', 'http://nas:8080')}`);
    assert.equal(two, `Radarr 4K: Can't reach Radarr: timed out; Films: ${out.replace('login.example.com', 'http://nas:8080')}`);
  }
  i18n.syncLocale('en');
  assert.equal(arrErrorText(text), text);
  assert.equal(arrErrorText('Radarr rejected the API key'), 'Radarr rejected the API key');
});

test('why another computer can\'t be changed, paused or tested is said in every language', async () => {
  const says = {
    en: ['That computer isn\'t connected right now. Try again when it is back.', 'Vibe on that computer is too old to be paused. Update it there.', 'That computer isn\'t paired any more: it has been removed.'],
    es: ['Ese equipo no está conectado en este momento. Inténtalo de nuevo cuando vuelva a estarlo.', 'El Vibe de ese equipo es demasiado antiguo para ponerlo en pausa. Actualízalo allí.', 'Ese equipo ya no está vinculado: se ha quitado.'],
    fr: ['Cet ordinateur n’est pas connecté pour le moment. Réessayez quand il le sera de nouveau.', 'Le Vibe de cet ordinateur est trop ancien pour être mis en pause. Mettez-le à jour sur cet ordinateur.', 'Cet ordinateur n’est plus associé : il a été supprimé.'],
    it: ['Quel computer non è connesso in questo momento. Riprova quando lo sarà di nuovo.', 'Il Vibe di quel computer è troppo vecchio per essere messo in pausa. Aggiornalo lì.', 'Quel computer non è più abbinato: è stato rimosso.'],
    ro: ['Acel calculator nu este conectat acum. Încearcă din nou când revine.', 'Vibe de pe acel calculator este prea vechi ca să poată fi pus în pauză. Actualizează-l acolo.', 'Acel calculator nu mai este asociat: a fost eliminat.'],
  } as const;
  for (const [locale, texts] of Object.entries(says)) {
    i18n.syncLocale(locale);
    await i18n.ensureLocale(locale as keyof typeof says);
    assert.deepEqual([
      errorMessage(new ApiRequestError(409, 'worker_offline', 'The worker is offline')),
      errorMessage(new ApiRequestError(409, 'worker_too_old', 'This worker is too old to be paused: update Vibe on that computer')),
      errorMessage(new ApiRequestError(404, 'worker_unknown', 'No such worker')),
    ], texts, locale);
  }
  assert.equal(errorMessage(new ApiRequestError(404, 'not_found', 'No such job')), 'No such job', 'another error keeps the server\'s words');
});

test('unknown text and technical labels pass through', () => {
  i18n.syncLocale('es');
  for (const s of ['Something new from the server', 'HLS', 'Vibe', 'H264 1080p · 8.0 Mbps', '4K HEVC']) assert.equal(sessionText(s), s);
  assert.equal(importPhaseText('Something new'), 'Something new');
  assert.equal(downloadStatusText('importPending'), 'importPending');
  i18n.syncLocale('en');
  for (const s of [...SESSION.filter((x) => !/Romanian|English| → /.test(x)), ...IMPORT]) {
    const out = IMPORT.includes(s) ? importPhaseText(s) : sessionText(s);
    assert.equal(out, s, s);
  }
});
