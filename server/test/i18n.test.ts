// Interface translations: the shared translator and every catalogue (copies synced from shared/src).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const core = await import('../src/services/i18n/core.ts');
const { en } = await import('../src/services/i18n/locales/en.ts');
const { ro } = await import('../src/services/i18n/locales/ro.ts');
const { es } = await import('../src/services/i18n/locales/es.ts');
const { fr } = await import('../src/services/i18n/locales/fr.ts');
const { it: itCat } = await import('../src/services/i18n/locales/it.ts');
const { createUser, updateMe } = await import('../src/services/auth.ts');

const CATALOGS: Record<string, Record<string, unknown>> = { ro, es, fr, it: itCat };

test('every language in LOCALES has a catalogue, and English is complete', () => {
  for (const l of core.LOCALES) if (l.code !== 'en') assert.ok(CATALOGS[l.code], `no catalogue for ${l.code}`);
  const dir = path.resolve(import.meta.dirname, '../../shared/src/locales');
  const files = fs.readdirSync(dir).map((f) => f.replace(/\.ts$/, '')).sort();
  assert.deepEqual(files, core.LOCALES.map((l) => l.code).sort(), 'shared/src/locales and LOCALES disagree');
});

test('catalogues: only known keys, same placeholders, the plural forms each language needs', () => {
  for (const [code, cat] of Object.entries(CATALOGS)) {
    const forms = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
    for (const [key, msg] of Object.entries(cat)) {
      assert.ok(key in en, `${code}: "${key}" is not an English key`);
      const source = (en as Record<string, core.Message>)[key]!;
      assert.deepEqual(core.placeholders(msg as core.Message), core.placeholders(source), `${code}: "${key}" placeholders differ from English`);
      assert.equal(typeof msg === 'object', typeof source === 'object', `${code}: "${key}" plural-ness differs from English`);
      if (typeof msg === 'object') for (const f of forms) assert.ok(f in (msg as object) || f === 'many' || f === 'zero' || f === 'two', `${code}: "${key}" needs the "${f}" form`);
    }
  }
});

test('Spanish, French and Italian: translated, with their own plural forms', () => {
  const tEs = core.createTranslator('es', es as core.Catalog, en);
  const tFr = core.createTranslator('fr', fr as core.Catalog, en);
  const tIt = core.createTranslator('it', itCat as core.Catalog, en);
  assert.equal(tEs('nav.home'), 'Inicio');
  assert.equal(tFr('nav.home'), 'Accueil');
  assert.equal(tEs('nav.open', { count: 3 }), '3 abiertos');
  assert.equal(tFr('nav.open', { count: 0 }), '0 ouvert', 'French: 0 takes the singular');
  assert.equal(tIt('nav.open', { count: 1 }), '1 aperta');
  assert.equal(tIt('nav.open', { count: 2 }), '2 aperte');
});

test('server text (notifications, Wrapped, tasks…) is in every catalogue', () => {
  const serverKeys = Object.keys(en).filter((k) => k.startsWith('server.'));
  for (const [code, cat] of Object.entries(CATALOGS)) {
    const missing = serverKeys.filter((k) => !(k in cat));
    assert.deepEqual(missing, [], `${code}: server keys missing`);
  }
});

/**
 * Texts of the pages that have to be in every catalogue. A gap is shown in English, and for most texts nothing else notices it, so a new
 * text is listed here, and its key itself is looked up. The reasons for a conversion are all listed: their own test below only sees that
 * a line reads differently from the server's words, and some still do when a language lacks the text. (The notes about a film's conversion
 * have a test of their own below that notices a gap.)
 */
const IN_EVERY_CATALOGUE = [
  'admin.sessionText.convertedBy', 'admin.sessionText.fasterSettingOn', 'admin.sessionText.smallerPictureOn', 'admin.sessionText.movedTooSlow', 'admin.sessionText.movedTooSlowHere',
  'admin.sessionText.movedPaused', 'admin.targets.balancing.automatic', 'admin.targets.balancing.automatic.hint', 'admin.targets.intro',
  'admin.workers.online', 'admin.workers.offline', ...['new', 'asleep', 'away', 'paused', 'battery', 'inUse', 'testing', 'converting', 'ready'].map((state) => `admin.workers.state.${state}`),
  'admin.workers.processor', 'admin.workers.processorCores', 'admin.workers.card', 'admin.workers.cardFails', 'admin.workers.films', 'admin.workers.filmWhenBusy', 'admin.workers.smallerFilms',
  'admin.workers.films4k', 'admin.workers.network', 'admin.workers.lostOften', 'admin.workers.fullScreen',
  'admin.workers.title', 'admin.workers.intro', 'admin.workers.none', 'admin.workers.add', 'admin.workers.pair', 'admin.workers.removeMessage', 'admin.targets.modeBasicHint',
  'admin.workers.use', ...['none', 'auto', 'busy', 'never'].map((use) => `admin.workers.use.${use}`), 'admin.workers.chooseFirst', 'admin.workers.listFirst', 'admin.workers.listDecides', 'admin.workers.advancedOnly',
  'admin.workers.pause', 'admin.workers.goOn', 'admin.workers.testAgain', 'admin.workers.notConnected', 'admin.workers.tooOldToPause', 'admin.workers.notPaired', 'admin.workers.noAnswer', 'admin.workers.defaultName',
  'admin.workers.introApp', 'admin.workers.state.approved', 'admin.workers.removeApproved', 'admin.workers.removeCommand', 'admin.workers.twice', 'admin.workers.update', ...['wanted', 'running', 'notYet', 'serverFirst', 'failed', 'started', 'cant'].map((state) => `admin.workers.update.${state}`),
  ...['install', 'connect', 'download', 'downloadPage', 'byCommand', 'mayAsk', 'mayAskHint', 'updates', 'updatesHint', 'seen', 'limited'].map((text) => `admin.workers.join.${text}`),
  ...['home', 'somewhere', 'passedOn', 'before', 'helpsAlready', 'namesake', 'sameCode', 'code', 'approved', 'declined', 'gone', 'approvedAlready'].map((text) => `admin.workers.asks.${text}`),
  'server.notif.computerAsks', 'server.notif.computerAsksWhere',
  ...Object.keys(en).filter((k) => k.startsWith('player.reason.')),
  // The page of Vibe Worker, all of it.
  ...Object.keys(en).filter((k) => k.startsWith('worker.')),
];
test('texts that must be in every catalogue', () => {
  for (const key of ['bitrate', 'startsSmallerOn']) assert.ok(IN_EVERY_CATALOGUE.includes(`player.reason.${key}`), `found the reasons: ${key}`);
  for (const key of ['welcome.text', 'problem.blocked', 'status.away']) assert.ok(IN_EVERY_CATALOGUE.includes(`worker.${key}`), `found the page of Vibe Worker: ${key}`);
  for (const [code, cat] of Object.entries({ en, ...CATALOGS })) {
    const missing = IN_EVERY_CATALOGUE.filter((k) => !(k in cat));
    assert.deepEqual(missing, [], `${code}: texts missing`);
  }
});

test('the hint of the switch for CPU fallback says what it means with Automatic, on and off, by the name that this has in each language', () => {
  for (const [code, cat] of Object.entries<Record<string, unknown>>({ en, ...CATALOGS })) {
    const hint = cat['admin.targets.softwareFallbackHint'] as string;
    const name = cat['admin.targets.balancing.automatic'] as string;
    const inIt = hint.lastIndexOf(name);
    assert.ok(inIt > 0, `${code}: ${hint}`);
    // (On: this server's processor isn't only what is left. That is said before the first word about "off".)
    assert.ok(/^[^()]+\([^()]+\)[^()]+\. /.exec(hint)![0].includes(name), `${code}: ${hint}`);
    // (For what only this server converts it isn't so: that must not read like what comes after the colon.)
    assert.match(hint.slice(inIt), /^[^()]+\([^()]+\)\s?: [^()]+$/, code);
  }
});

test('what a computer waits for in Basic mode names the choice by the name that this has in each language', () => {
  for (const [code, cat] of Object.entries<Record<string, unknown>>({ en, ...CATALOGS })) {
    const hint = cat['admin.workers.chooseFirst'] as string;
    assert.ok(hint.includes(cat['admin.workers.use.auto'] as string), `${code}: ${hint}`);
  }
});

test('the text above the list says that the way of balancing decides, by the name that this has in each language, and not that the first entry gets every film', () => {
  const first = { en: /first/, es: /primera/, fr: /première/, it: /prima/, ro: /prima/ };
  for (const [code, cat] of Object.entries<Record<string, unknown>>({ en, ...CATALOGS })) {
    const intro = cat['admin.targets.intro'] as string;
    assert.ok(intro.includes(cat['admin.targets.balancing'] as string), `${code}: ${intro}`);
    assert.doesNotMatch(intro, first[code as keyof typeof first], code);
  }
});

test('what an older server lacks for other computers in Basic mode names the other mode as each language calls it', () => {
  for (const [code, cat] of Object.entries<Record<string, unknown>>({ en, ...CATALOGS })) {
    const hint = cat['admin.workers.advancedOnly'] as string;
    assert.ok(hint?.includes(cat['admin.targets.modeAdvanced'] as string), `${code}: ${hint}`);
  }
});

test('where the list decides, the hint under a computer\'s choice names the setting and its value by the names that these have in each language', () => {
  for (const [code, cat] of Object.entries<Record<string, unknown>>({ en, ...CATALOGS })) {
    const hint = cat['admin.workers.listDecides'] as string;
    for (const key of ['admin.targets.balancing', 'admin.targets.balancing.automatic']) assert.ok(hint?.includes(cat[key] as string), `${code}: ${hint}`);
  }
});

test('what is said of a computer that asks names the button, the choice and the section by the names that these have in each language', () => {
  const names = { sameCode: ['web.requests.approve'], helpsAlready: ['web.requests.approve'], namesake: ['web.requests.approve', 'admin.workers.use.never'], approved: ['admin.workers.title'], gone: ['admin.workers.title'] };
  for (const [code, cat] of Object.entries<Record<string, unknown>>({ en, ...CATALOGS })) {
    for (const [text, keys] of Object.entries(names)) {
      const said = cat[`admin.workers.asks.${text}`] as string;
      for (const key of keys) assert.ok(said?.includes(cat[key] as string), `${code}: "${cat[key]}" in "${said}"`);
    }
  }
});

test('how another computer is added and updated names the buttons, there and here, by the names that these have in each language', () => {
  const names = { 'join.connect': ['app.connect.connect', 'web.requests.approve'], 'join.seen': ['app.connect.connect'], 'update.failed': ['admin.workers.update'] };
  for (const [code, cat] of Object.entries<Record<string, unknown>>({ en, ...CATALOGS })) {
    for (const [text, keys] of Object.entries(names)) {
      const said = cat[`admin.workers.${text}`] as string;
      for (const key of keys) assert.ok(said?.includes(cat[key] as string), `${code}: "${cat[key]}" in "${said}"`);
    }
  }
});

test('a computer that gets no name is called what the field for it calls it, in every language', () => {
  for (const [code, cat] of Object.entries<Record<string, unknown>>({ en, ...CATALOGS })) {
    const [field, name] = ['admin.workers.pairName', 'admin.workers.defaultName'].map((key) => String(cat[key]));
    assert.ok(field!.toLowerCase().includes(name!.toLowerCase()), `${code}: "${name}" for "${field}"`);
  }
});

test('the line in the bell about a computer that asks to join names the page where it is approved as each language calls it', () => {
  for (const [code, cat] of Object.entries<Record<string, unknown>>({ en, ...CATALOGS })) {
    assert.ok(String(cat['server.notif.computerAsks']).includes('{name}'), code);
    const where = String(cat['server.notif.computerAsksWhere']);
    assert.ok(where.includes(`${cat['nav.admin'] as string} → ${cat['admin.overview.overview'] as string}`), `${code}: ${where}`);
  }
});

test('the page of Vibe Worker names the pages of Admin, and its own button, as each language calls them', () => {
  const named: Record<string, string[]> = {
    'nav.admin': ['worker.approval.how'], 'admin.overview.overview': ['worker.approval.how'], 'worker.do.changeServer': ['worker.problem.another'],
    'worker.do.askAgain': ['worker.status.posingAsk'], 'worker.do.back': ['worker.approval.another'],
  };
  for (const [code, cat] of Object.entries<Record<string, unknown>>({ en, ...CATALOGS })) {
    for (const [name, texts] of Object.entries(named)) for (const key of texts) assert.ok(String(cat[key]).includes(cat[name] as string), `${code}: ${cat[key] as string}`);
  }
});

test('every text that sends somebody to "Other computers" names the whole way there, as each language calls it', () => {
  const texts = ['worker.problem.workerTooOld', 'worker.approval.off', 'worker.done.listed', 'worker.status.updateAdmin', 'worker.server.left', 'admin.workers.asks.approved', 'admin.workers.asks.gone'];
  for (const [code, cat] of Object.entries<Record<string, unknown>>({ en, ...CATALOGS })) {
    const way = ['nav.admin', 'player.method.transcode', 'admin.workers.title'].map((key) => String(cat[key])).join(' → ');
    for (const key of texts) assert.ok(String(cat[key]).includes(way), `${code}: ${cat[key] as string}`);
  }
});

test('a worker by command is for Linux, for a Mac and for Docker', () => {
  for (const [code, cat] of Object.entries<Record<string, unknown>>({ en, ...CATALOGS })) for (const name of ['Linux', 'Mac', 'Docker']) assert.ok(String(cat['admin.workers.join.byCommand']).includes(name), `${code}: ${name}`);
});

test('Romanian uses comma-below ș ț, never cedilla ş ţ', () => {
  const text = JSON.stringify(ro);
  assert.ok(!/[şţŞŢ]/.test(text), 'cedilla diacritics in ro.ts');
});

test('translator: placeholders, plurals and fallbacks', () => {
  const t = core.createTranslator('ro', ro as core.Catalog, en);
  assert.equal(t('nav.home'), 'Acasă');
  assert.equal(t('nav.moveUp', { name: 'Filme' }), 'Mută Filme mai sus');
  assert.equal(t('nav.open', { count: 1 }), '1 deschisă');
  assert.equal(t('nav.open', { count: 3 }), '3 deschise');
  assert.equal(t('nav.open', { count: 1200 }), '1.200 deschise', 'numbers in the language\'s own format');
  assert.equal(t('web.wrapped.in', { year: 2026 }), 'în 2026', 'years are not grouped (not 2.026)');
  assert.equal(core.createTranslator('en', en, en)('web.cards.timeInYear', { year: 2026 }), 'Your 2026 in time');
  const partial = core.createTranslator('ro', { 'nav.home': 'Acasă' }, en);
  assert.equal(partial('nav.search'), 'Search', 'missing → English');
  assert.equal(partial('nav.pending', { count: 1 }), '1 pending', 'English plural rules for an English fallback');
  assert.equal(t('no.such.key'), 'no.such.key');
  assert.equal(t('nav.moveUp'), 'Mută {name} mai sus', 'an unfilled placeholder stays visible');
});

test('resolveLocale: choice, then device languages, then server default, then English', () => {
  assert.equal(core.resolveLocale('ro', ['en-US']), 'ro');
  assert.equal(core.resolveLocale(null, ['pt-PT', 'ro-RO']), 'ro');
  assert.equal(core.resolveLocale(null, ['fr-CA', 'ro-RO']), 'fr');
  assert.equal(core.resolveLocale(null, ['es-MX']), 'es');
  assert.equal(core.resolveLocale('it', ['en-US']), 'it');
  assert.equal(core.resolveLocale('xx', ['de']), 'en');
  assert.equal(core.resolveLocale(null, ['de'], 'ro'), 'ro');
});

test('keys built at run time exist: Home row titles, skip buttons, picture modes, playback methods, moods', () => {
  // Built-in row titles map to keys in the shared core; items.ts also names one directly (per-library rows).
  const src = fs.readFileSync(path.resolve(import.meta.dirname, '../src/services/items.ts'), 'utf8');
  const rowKeys = [...Object.values(core.BUILTIN_ROW_TITLE_KEYS), ...[...src.matchAll(/'(home\.row\.[\w]+)'/g)].map((m) => m[1]!)];
  assert.ok(rowKeys.length >= 15, 'found the Home row keys');
  const families = [
    ...rowKeys,
    ...['intro', 'recap', 'preview', 'commercial', 'credits'].map((k) => `player.skip.${k}`),
    ...['fit', 'auto', 'fill', 'zoom', 'stretch'].map((k) => `player.picture.${k}`),
    ...['direct', 'remux', 'transcode', 'live'].map((k) => `player.method.${k}`),
    ...['feel-good', 'edge', 'mind-bending', 'laugh', 'family', 'short'].map((k) => `roulette.mood.${k}`),
    ...['auto', 'default', 'always', 'forced', 'off'].map((k) => `settings.subtitles.${k}`),
    ...['', '.season', '.show'].flatMap((s) => [`item.markWatched${s}`, `item.markUnwatched${s}`]),
  ];
  for (const k of families) assert.ok(k in en, `missing English key ${k}`);
});

test('Home: built-in rows carry a translation key, an admin\'s own title does not', async () => {
  const { db } = await import('../src/db.ts');
  const { buildHome } = await import('../src/services/items.ts');
  const { updateBranding, getBranding } = await import('../src/services/branding.ts');
  const now = new Date().toISOString();
  db.insert('libraries', { id: 'lib-i18n', name: 'Filme', type: 'movies', paths: '[]', created_at: now });
  db.insert('items', { id: 'm-i18n', library_id: 'lib-i18n', type: 'movie', title: 'Test', sort_title: 'test', added_at: now, updated_at: now });
  const u = await createUser({ username: 'i18n-home', password: 'pass1234' });
  const user = (await import('../src/services/auth.ts')).getUser(u.id);
  const before = getBranding().homeRows;
  try {
    updateBranding({ homeRows: [
      { id: 'recent', type: 'library-recent', enabled: true, title: '', limit: 5 },
      { id: 'mine', type: 'recent', enabled: true, title: 'Fresh in the vault', limit: 5 },
    ] });
    const rows = buildHome(user);
    const lib = rows.find((r) => r.id === 'recent:lib-i18n')!;
    assert.equal(lib.titleKey, 'home.row.libraryRecent');
    assert.deepEqual(lib.titleVars, { name: 'Filme' });
    const ro2 = core.createTranslator('ro', ro as core.Catalog, en);
    assert.equal(ro2(lib.titleKey!, lib.titleVars), 'Adăugate recent în Filme');
    const mine = rows.find((r) => r.id === 'mine')!;
    assert.equal(mine.title, 'Fresh in the vault');
    assert.equal(mine.titleKey, undefined);
  } finally {
    updateBranding({ homeRows: before });
  }
});

test('uiLanguage preference is validated', async () => {
  const u = await createUser({ username: 'i18n-user', password: 'pass1234' });
  assert.equal((await updateMe(u.id, { preferences: { uiLanguage: 'ro' } })).preferences.uiLanguage, 'ro');
  assert.equal((await updateMe(u.id, { preferences: { uiLanguage: 'klingon' } })).preferences.uiLanguage, null);
  assert.equal((await updateMe(u.id, { preferences: { uiLanguage: null } })).preferences.uiLanguage, null);
});

test('server text in the reader\'s language: the saved choice, else the language the app sends, else English', async () => {
  const { requestLocale, acceptLanguages, render, translator, tx } = await import('../src/services/translate.ts');
  assert.deepEqual(acceptLanguages('fr-FR;q=0.5, ro-RO, en;q=0.8'), ['ro-RO', 'en', 'fr-FR']);
  const prefs = (uiLanguage: string | null) => ({ preferences: { uiLanguage } }) as never;
  assert.equal(requestLocale({ headers: { 'accept-language': 'ro' }, auth: null }), 'ro');
  assert.equal(requestLocale({ headers: { 'accept-language': 'ro' }, auth: { user: prefs('en') } }), 'en', 'the saved choice wins');
  assert.equal(requestLocale({ headers: {}, auth: null }), 'en');
  const nested = tx('server.notif.fromEpisode', { episode: tx('server.notif.episodeNumber', { number: 3 }) });
  assert.equal(render(translator('ro'), nested), 'Începând cu Episodul 3');
  assert.equal(render(translator('en'), nested), 'From Episode 3');
});

test('notifications are stored with their key and read in each reader\'s language', async () => {
  const { notify, listNotifications } = await import('../src/services/notifications.ts');
  const { translator, tx } = await import('../src/services/translate.ts');
  const u = await createUser({ username: 'i18n-notif', password: 'pass1234' });
  notify(u.id, { kind: 'request', itemId: null, title: tx('server.notif.requestApproved', { title: 'Dune (2021)' }), body: 'their own words' });
  const enList = listNotifications(u);
  assert.equal(enList.items[0]!.title, 'Request approved: Dune (2021)');
  const roList = listNotifications(u, 50, false, translator('ro'));
  assert.equal(roList.items[0]!.title, 'Cerere aprobată: Dune (2021)');
  assert.equal(roList.items[0]!.body, 'their own words', 'people\'s own words are never translated');
});

test('Wrapped personality and traits follow the reader\'s language', async () => {
  const { filmPersonality } = await import('../src/services/wrapped.ts');
  const { translator } = await import('../src/services/translate.ts');
  const input = { topGenre: 'Comedy', peakHour: 23, bingeEpisodes: 2, movies: 5, episodes: 1, musicShare: 0, streak: 1, totalMinutes: 600 };
  assert.deepEqual(filmPersonality(input), { id: 'comic-relief', title: 'The Comic Relief', description: 'Life is better with a laugh track. You always know what to put on when the room needs cheering up.', traits: ['Night owl', 'Film buff'] });
  const ro2 = filmPersonality(input, translator('ro'));
  assert.equal(ro2.title, 'Sufletul petrecerii');
  assert.deepEqual(ro2.traits, ['Bufniță de noapte', 'Cinefil']);
  for (const id of ['newcomer', 'soundtrack', 'binge-master', 'thrill-seeker', 'comic-relief', 'curious-mind', 'explorer', 'adrenaline', 'forever-young', 'romantic', 'detective', 'drama-devotee', 'showstopper', 'eclectic']) {
    assert.ok(`server.wrapped.${id}.title` in en && `server.wrapped.${id}.description` in en, `missing Wrapped keys for ${id}`);
  }
});

test('scheduled tasks: every built-in task has a translated name and description', async () => {
  const { listTasks } = await import('../src/services/tasks.ts');
  const { translator } = await import('../src/services/translate.ts');
  const builtIn = listTasks().filter((x) => `server.task.${x.id}.name` in en);
  assert.ok(builtIn.length >= 20, 'found the built-in tasks');
  const roTasks = new Map(listTasks(translator('ro')).map((x) => [x.id, x]));
  for (const x of builtIn) {
    assert.equal(x.name, (en as Record<string, string>)[`server.task.${x.id}.name`], `${x.id}: English name unchanged`);
    assert.ok(`server.task.${x.id}.name` in ro && `server.task.${x.id}.description` in ro, `${x.id}: no Romanian`);
    assert.notEqual(roTasks.get(x.id)!.name, x.name, `${x.id}: still English in Romanian`);
  }
  assert.equal(listTasks().length, builtIn.length + listTasks().filter((x) => !(`server.task.${x.id}.name` in en)).length);
});

test('transcode reasons: every form the server writes is translated; unknown text passes through', () => {
  const samples = [
    'video codec hevc not supported', '10-bit h264 not supported', 'resolution exceeds 1080p', 'resolution exceeds 1920',
    'audio codec truehd not supported', 'container avi not supported', 'bitrate 42000k exceeds 8000k',
    'Reducing bitrate: source 42 Mbps is above the 8.0 Mbps limit', 'non-default audio track selected', 'transcoding not permitted',
    'HDR10 needs tone-mapping for this SDR device', 'HLG needs tone-mapping for this device', 'Dolby Vision 5 has no HDR10 fallback layer; tone-mapping',
    'Dolby Vision 7 (dual-layer) remuxed to its HDR10 base layer', "Dolby Vision 8.1 can't be remuxed with its Dolby Vision signalling by this FFmpeg",
    "Dolby Vision can't be remuxed with its Dolby Vision signalling by this FFmpeg",
    "TrueHD Atmos 7.1 → E-AC-3 5.1: device can't play TrueHD", 'DTS-HD MA 7.1 → DTS core: device plays DTS but not DTS-HD',
    'AAC 2.0 → AAC 2.0: audio processing requested', 'FLAC → AAC 2.0: transcoding requested',
    'Playing the 1080p version: the 4K file would need converting', 'Converting the 1080p version: the 4K file takes more work',
    'Starting at 720p: this server could not keep up at 1080p', 'Starting at 480p: this server could not keep up at 2160p',
  ];
  for (const [code, cat] of Object.entries(CATALOGS)) {
    const t = core.createTranslator(code, cat as core.Catalog, en);
    for (const r of samples) {
      const out = core.translateReason(r, t);
      assert.notEqual(out, r, `${code}: "${r}" not translated`);
      assert.ok(!/\{\w+\}/.test(out), `${code}: "${r}" → unfilled placeholder in "${out}"`);
    }
    assert.equal(core.translateReason('something new', t), 'something new');
  }
  // English reads exactly as the server wrote it (apostrophes aside).
  const tEn = core.createTranslator('en', en, en);
  assert.equal(core.translateReason("TrueHD Atmos 7.1 → E-AC-3 5.1: device can't play TrueHD", tEn), 'TrueHD Atmos 7.1 → E-AC-3 5.1: device can’t play TrueHD');
  assert.equal(core.translateReason('bitrate 42000k exceeds 8000k', tEn), 'bitrate 42,000 kbps exceeds 8,000 kbps');
});

test('every note a film\'s conversion can have is translated', async () => {
  const { filmNotes } = await import('../src/services/transcoder.ts');
  const { faster, startsSmaller, smaller, movedTooSlow, movedPaused, ...plain } = filmNotes;
  const uhd = { width: 3840, height: 2160 };
  // (Who converts it is written in sessionDetails.ts. People choose their computers' names.)
  const computers = ['Garage PC', 'Office: upstairs/2'];
  const named = computers.map((name) => ({ name, notes: [`Converted by ${name}`, faster(name), smaller(1080, 720, {}, name), smaller(2160, 1440, uhd, name), movedTooSlow(name), movedPaused(name)], line: startsSmaller({ tooMuch: 1080, size: 720 }, name) }));
  const notes = [...Object.values(plain), faster(), smaller(1080, 720, {}), smaller(2160, 1440, uhd), ...named.flatMap((n) => n.notes)];
  const lines = [startsSmaller({ tooMuch: 1080, size: 720 }), ...named.map((n) => n.line)];
  // (One with sizes in it needs a line of its own above.)
  assert.ok(notes.every((n) => typeof n === 'string'), 'a new note is written with values in it: add it to this test');
  const tEn = core.createTranslator('en', en, en);
  for (const [code, cat] of Object.entries(CATALOGS)) {
    const t = core.createTranslator(code, cat as core.Catalog, en);
    const said = [...notes.map((n) => [n, core.translateFilmNote(n, t)]), ...lines.map((l) => [l, core.translateReason(l, t)])];
    for (const [n, text] of said) {
      assert.notEqual(text, n, `${code}: "${n}" not translated`);
      assert.doesNotMatch(text, /this server/, `${code}: this server taken for the name of a computer`);
    }
    // Every language names the new size first. The other way round it would say the opposite.
    const sizes = [undefined, ...computers].flatMap((name) => [core.translateReason(startsSmaller({ tooMuch: 1080, size: 720 }, name), t), core.translateFilmNote(smaller(1080, 720, {}, name), t)]);
    for (const text of sizes) assert.match(text, /720p.*1080p/, `${code}: a size is missing or in the wrong place`);
    // It is "le 1080p" in French but "la 4K", and "a 1080p" in Italian but "in 4K": one text has to fit both.
    const wrong = ({ fr: /\ble 4K/, it: /\ba 4K/ } as Partial<Record<string, RegExp>>)[code];
    const from4k = [undefined, ...computers].flatMap((name) => [core.translateFilmNote(smaller(2160, 1440, uhd, name), t), core.translateReason(`Starting at 1440p: ${name ?? 'this server'} could not keep up at 4K`, t)]);
    for (const text of from4k) {
      assert.match(text, /1440p.*4K/, `${code}: a size is missing or in the wrong place`);
      if (wrong) assert.doesNotMatch(text, wrong, `${code}: 4K reads wrong`);
    }
    for (const { name, notes: its, line } of named) for (const text of [...its.map((n) => core.translateFilmNote(n, t)), core.translateReason(line, t)]) assert.ok(text.includes(name), `${code}: "${name}" isn't whole in "${text}"`);
    assert.equal(core.translateFilmNote('something new', t), 'something new');
  }
  for (const n of notes) assert.equal(core.translateFilmNote(n, tEn), n, 'English reads exactly as the server wrote it');
  for (const l of lines) assert.equal(core.translateReason(l, tEn), l, 'and so does the viewer\'s line');
});

test('the reasons the server writes are the ones translateReason knows', () => {
  // A new reason in the server code must get a translation rule: every reason literal has to match one.
  const src = ['playback.ts', 'hdr.ts', 'audio.ts'].map((f) => fs.readFileSync(path.resolve(import.meta.dirname, '../src/services', f), 'utf8')).join('\n');
  const literals = [...src.matchAll(/(?:reasons\.push\(|TONEMAP\(|reasons: \[|return )[`']([^`']*(?:not supported|exceeds|tone-mapping|remuxed|requested|permitted|track selected|device plays|device can't)[^`']*)[`']/g)].map((m) => m[1]);
  assert.ok(literals.length >= 10, `found ${literals.length} reason literals`);
  const t = core.createTranslator('es', CATALOGS.es as core.Catalog, en);
  for (const lit of literals) {
    const sample = lit.replace(/\$\{[^}]+\}/g, 'X1').replace(/X1k/g, '1000k').replace(/exceeds X1p/, 'exceeds 1080p').replace(/exceeds X1$/, 'exceeds 1920');
    if (/^(transcoding requested|audio processing requested|device plays|device can't)/.test(sample)) continue; // audio "why", checked inside a conversion above
    assert.notEqual(core.translateReason(sample, t), sample, `no translation rule for the server's reason "${lit}"`);
  }
});
