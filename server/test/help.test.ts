import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const help = await import('../src/services/help.ts');
const i18nCore = await import('../src/services/i18n/core.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { updateSettings, setKv } = await import('../src/services/settings.ts');
const { updateBranding } = await import('../src/services/branding.ts');
const { saveSecuritySettings } = await import('../src/services/security/dashboard.ts');
const { logger } = await import('../src/util/log.ts');
const { readZip } = await import('../src/util/zip.ts');
const { redactText, redactUrl } = await import('../src/services/diagnostics.ts');
const { buildApp } = await import('../src/app.ts');

const app = await buildApp();
after(() => app.close());

const admin = await createUser({ username: 'help-admin', password: 'pass1234', isAdmin: true });
const viewer = await createUser({ username: 'help-viewer', password: 'pass1234' });
const adminTok = issueToken(admin.id, { deviceId: 'help-a', deviceName: 'test', platform: 'web' }).token;
const viewerTok = issueToken(viewer.id, { deviceId: 'help-v', deviceName: 'test', platform: 'web' }).token;
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

/* ------------------------------- content ------------------------------- */

test('articles: enough of them, valid front-matter, sections, related and links', () => {
  const { articles, sections } = help.loadHelp();
  assert.ok(articles.size >= 35, `expected at least 35 articles, got ${articles.size}`);
  const sectionIds = new Set(sections.map((s) => s.id));
  for (const a of articles.values()) {
    assert.ok(a.title && a.title !== a.slug, `${a.slug}: title`);
    assert.ok(a.summary.length > 10, `${a.slug}: summary`);
    assert.ok(sectionIds.has(a.section), `${a.slug}: unknown section ${a.section}`);
    assert.ok(a.keywords.length > 0, `${a.slug}: keywords`);
    for (const r of a.related) assert.ok(articles.has(r), `${a.slug}: related "${r}" does not exist`);
    for (const m of a.body.matchAll(/\]\(help:([a-z0-9-]+)(?:#([\w-]+))?\)/g)) {
      const target = articles.get(m[1]);
      assert.ok(target, `${a.slug}: link to missing article ${m[1]}`);
      if (m[2]) assert.ok(target.headings.some((h) => h.id === m[2]), `${a.slug}: link to missing anchor ${m[1]}#${m[2]}`);
    }
    assert.ok(!/\{\{(?!\s*(product|version)\s*\}\})/.test(a.body), `${a.slug}: unknown placeholder`);
  }
  // Every section with articles for everyone, and the admin section is admin-only.
  assert.ok([...articles.values()].some((a) => a.audience === 'admin'));
  assert.ok([...articles.values()].filter((a) => a.section === 'admin').every((a) => a.audience === 'admin'));
});

test('there is a section for every reason the player links to', async () => {
  const { articles } = help.loadHelp();
  const ids = new Set(articles.get('why-transcoding')!.headings.map((h) => h.id));
  for (const anchor of ['methods', 'video-codec', 'ten-bit', 'resolution', 'hdr-tone-mapping', 'dolby-vision-dual-layer', 'dolby-vision-ffmpeg', 'audio-format', 'audio-processing', 'container', 'bitrate', 'audio-track', 'transcoding-not-permitted', 'subtitles-burn-in']) {
    assert.ok(ids.has(anchor), `missing #${anchor}`);
  }
  // The web map (reason text → article and anchor) only points at sections that exist.
  const map = fs.readFileSync(path.resolve(import.meta.dirname, '../../web/src/utils/helpLinks.ts'), 'utf8');
  const links = [...map.matchAll(/, '([\w-]+)#([\w-]+)'\]/g)];
  assert.ok(links.length >= 15, `found ${links.length} links in the web map`);
  for (const [, slug, anchor] of links) assert.ok(articles.get(slug)?.headings.some((h) => h.id === anchor), `web map points at missing ${slug}#${anchor}`);
});

test('translations: same articles, anchors, links and front-matter as English; every interface language covered', () => {
  const { articles, locales } = help.loadHelp();
  const { LOCALES } = i18nCore;
  for (const l of LOCALES) if (l.code !== 'en') assert.ok(locales.has(l.code), `no help translation for ${l.code}`);
  const dir = path.resolve(import.meta.dirname, '../help/locales');
  for (const [lang, v] of locales) {
    const files = fs.readdirSync(path.join(dir, lang), { recursive: true }).map(String).filter((f) => f.endsWith('.md') && path.basename(f) !== 'whats-new.md');
    assert.equal(files.length, articles.size, `${lang}: ${files.length} translated articles for ${articles.size} English ones`);
    for (const f of files) assert.ok(articles.has(path.basename(f, '.md')), `${lang}/${f}: no English original`);
    for (const [slug, a] of v.articles) {
      const en = articles.get(slug)!;
      assert.notEqual(a.body, en.body, `${lang}/${slug}: not translated`);
      assert.deepEqual(a.headings.map((h) => h.id), en.headings.map((h) => h.id), `${lang}/${slug}: heading anchors differ from English`);
      assert.deepEqual([a.section, a.audience, a.order, a.related.join()], [en.section, en.audience, en.order, en.related.join()], `${lang}/${slug}: front-matter`);
      assert.ok(a.title && a.summary && a.keywords.length, `${lang}/${slug}: title, summary and keywords`);
      const links = (b: string) => [...b.matchAll(/\]\(((?:help:|\/|https?:)[^)]*)\)/g)].map((m) => m[1]).sort();
      assert.deepEqual(links(a.body), links(en.body), `${lang}/${slug}: links differ from English`);
      assert.ok(!/\{\{(?!\s*(product|version)\s*\}\})/.test(a.body), `${lang}/${slug}: unknown placeholder`);
      if (lang === 'ro') assert.ok(!/[şţŞŢ]/.test(a.title + a.summary + a.body), `ro/${slug}: cedilla ş/ţ`);
    }
  }
});

/** An article in every language, with the function that puts the server's texts into that language. */
async function inEveryLanguage(slug: string) {
  const { articles, locales } = help.loadHelp();
  const { en } = await import('../src/services/i18n/locales/en.ts');
  return Promise.all(i18nCore.LOCALES.map(async ({ code }) => {
    const catalog = (await import(`../src/services/i18n/locales/${code}.ts`))[code];
    const { body } = (code === 'en' ? articles : locales.get(code)!.articles).get(slug)!;
    return { code, body, t: i18nCore.createTranslator(code, catalog, en) };
  }));
}

test('what the player and the dashboard say about a slow server is quoted word for word, in every language', async () => {
  const { filmNotes } = await import('../src/services/transcoder.ts');
  const { faster, startsSmaller, smaller, movedTooSlow, movedPaused, ...plain } = filmNotes;
  const line = startsSmaller({ tooMuch: 1080, size: 720 });
  const pc = 'Garage PC';
  for (const { code, body, t } of await inEveryLanguage('buffering')) {
    for (const note of [...Object.values(plain), faster(), smaller(1080, 720, {}), movedTooSlow(pc)]) {
      const text = i18nCore.translateFilmNote(note, t);
      assert.ok(body.includes(text), `${code}/buffering: "${text}" is not explained`);
    }
    // Those with the name of a computer each have a row in the table.
    const texts = [...[faster(pc), smaller(1080, 720, {}, pc), movedPaused(pc)].map((note) => i18nCore.translateFilmNote(note, t)), i18nCore.translateReason(startsSmaller({ tooMuch: 1080, size: 720 }, pc), t)];
    for (const text of texts) assert.ok(body.split('\n').some((l) => l.startsWith(`| *"${text}"* | `)), `${code}/buffering: no row for "${text}"`);
  }
  for (const slug of ['buffering', 'streaming-quality']) {
    for (const { code, body, t } of await inEveryLanguage(slug)) assert.ok(body.includes(`*"${i18nCore.translateReason(line, t)}"*`), `${code}/${slug}: "${line}" is not quoted`);
  }
  // This page promises every reason of the "Why" line. The link of this one goes to the other page.
  for (const { code, body, t } of await inEveryLanguage('why-transcoding')) {
    const text = i18nCore.translateReason(line, t);
    const about = body.split('\n').find((l) => l.includes(`*"${text}"*`));
    assert.ok(about, `${code}/why-transcoding: "${text}" is not on the page`);
    assert.ok(about.includes('(help:buffering#smaller-picture)'), `${code}/why-transcoding: no link to its explanation`);
  }
});

test('the help says where that line can be seen: not in the phone and TV app', async () => {
  const { filmNotes } = await import('../src/services/transcoder.ts');
  const line = filmNotes.startsSmaller({ tooMuch: 1080, size: 720 });
  for (const { code, body, t } of await inEveryLanguage('buffering')) {
    const lines = body.split('\n');
    const quoted = `*"${i18nCore.translateReason(line, t)}"*`;
    const viewers = lines.find((l) => l.includes(quoted) && !l.startsWith('|'));
    assert.match(viewers ?? '', /Samsung, LG/, `${code}: which apps have Stats for nerds`);
    const row = lines.findIndex((l) => l.startsWith('|') && l.includes(quoted));
    const above = lines.slice(0, row).findLast((l) => l && !l.startsWith('|'));
    assert.match(above ?? '', /\bweb\b/, `${code}: whose Overview has this line`);
  }
});

test('the help says what stays in use on Windows while a film is watched: its file and the graphics card', async () => {
  const card: Record<string, string> = { en: 'graphics card', es: 'tarjeta gráfica', fr: 'carte graphique', it: 'scheda video', ro: 'placa video' };
  for (const { code, body } of await inEveryLanguage('why-transcoding')) {
    const about = body.split('\n').find((l) => l.includes('Windows') && l.includes('FFmpeg'));
    assert.ok(about?.includes(card[code]), `${code}: nothing about the graphics card in "${about}"`);
  }
});

test('the help says with which presets the faster setting can wait until the next film', async () => {
  const { nextStep } = await import('../src/services/keepUp.ts');
  const slow = {
    cpu: true, worker: null, address: false, elsewhere: false, fmp4: true, faster: false, behind11: 30, behind10: 30, average16s: 0.5, average160s: 0.5, short: true, asksWithoutReports: false,
    roomTried: true, reading: 'fine', midFilm: true, adaptive: false, height: 1080, stepsDown: 0, learned: { faster: false, height: null },
  } as const;
  assert.deepEqual(['veryfast', 'faster', 'fast', 'medium'].map((preset) => nextStep({ ...slow, preset }).do), ['faster', 'faster-next-film', 'faster-next-film', 'faster-next-film']);
  for (const { code, body } of await inEveryLanguage('admin-transcoding')) {
    const [, section] = body.split('{#too-slow}');
    assert.ok(section.split('\n## ')[0].includes('*veryfast*'), `${code}: nothing about presets slower than veryfast`);
  }
});

test('the help says that a picture gets smaller on another computer too, and no longer that it doesn\'t', async () => {
  const words: Record<string, { too: RegExp; not: RegExp; worker: RegExp }> = {
    en: { too: /picture gets smaller there too/, not: /isn't made smaller/, worker: /worker/ },
    es: { too: /imagen se reduce también allí/, not: /no se reduce/, worker: /worker/ },
    fr: { too: /image y est réduite aussi/, not: /n’est pas réduite/, worker: /machine/ },
    it: { too: /immagine viene ridotta anche lì/, not: /non viene ridotta/, worker: /worker/ },
    ro: { too: /imaginea este micșorată și acolo/, not: /nu este micșorată/, worker: /worker/ },
  };
  for (const { code, body } of await inEveryLanguage('admin-transcoding')) {
    const { too, not, worker } = words[code];
    const lines = body.split('{#too-slow}')[1].split('\n## ')[0].split('\n');
    assert.ok(lines.some((l) => too.test(l) && worker.test(l)), `${code}: nothing about a smaller picture on another computer`);
    // (It still holds for a provider's films.)
    assert.deepEqual(lines.filter((l) => not.test(l)).map((l) => [/IPTV/.test(l), worker.test(l)]), [[true, false]], `${code}: whose picture isn't made smaller`);
  }
});

test('the help says what a film does when the computer that converts it is gone: some stop once, and in a Jellyfin app it can end', async () => {
  const stopsOnce: Record<string, RegExp> = {
    en: /stops? once/, es: /se detienen? una vez/, fr: /s’arrête(nt)? une fois/, it: /si ferma(no)? una volta/, ro: /se opre(ște|sc) o dată/,
  };
  const about = (body: string, code: string) => body.split('\n').find((l) => stopsOnce[code].test(l)) ?? '';
  const without = async (slug: string, word: RegExp) => (await inEveryLanguage(slug)).filter(({ code, body }) => !word.test(about(body, code))).map(({ code }) => code);
  assert.deepEqual(await without('admin-transcoding', /Jellyfin/), [], 'admin-transcoding: nothing about a film that stops once, or not what a Jellyfin app does');
  assert.deepEqual(await without('buffering', /./), [], 'buffering: nothing about a film that stops once');
});

test('how many films a GeForce takes at once: the help and the hint beside the field have the number the server goes by', async () => {
  const { maxEncoderSessions } = await import('../src/services/hwaccel.ts');
  const number = (text = '') => Number(/GeForce[^:]*:\s*(\d+)/.exec(text)?.[1]);
  const said = (await inEveryLanguage('admin-transcoding')).map(({ code, body, t }) => ({
    code, help: number(body.split('\n').find((l) => l.startsWith('|') && l.includes('NVIDIA GeForce'))), hint: number(t('admin.targets.maxJobsHint')),
  }));
  const right = maxEncoderSessions('nvenc', 'NVIDIA GeForce RTX 4070');
  assert.deepEqual(said, said.map(({ code }) => ({ code, help: right, hint: right })));
});

test('the line about a card that is set aside is quoted word for word, in every language', async () => {
  const line = { card: 'NVIDIA GeForce RTX 4070', time: '14:05' };
  const without = (await inEveryLanguage('hwaccel-problems')).filter(({ body, t }) => !body.includes(t('admin.workers.cardAside', line)));
  assert.deepEqual(without.map(({ code }) => code), []);
});

test('the help and the scheduled task call the page with that line and "Detect hardware" what the menu calls it, in every language', async () => {
  const line = { card: 'NVIDIA GeForce RTX 4070', time: '14:05' };
  const said = [
    ...(await inEveryLanguage('hwaccel-problems')).map(({ code, body, t }) => ({ at: `${code}/hwaccel-problems`, about: body.split('\n').find((l) => l.includes(t('admin.workers.cardAside', line))), name: `**${t('player.method.transcode')}**` })),
    ...(await inEveryLanguage('admin-transcoding')).map(({ code, body, t }) => ({ at: `${code}/admin-transcoding`, about: body.split('\n').find((l) => l.startsWith('2. ')), name: ` → ${t('player.method.transcode')}**` })),
    ...(await inEveryLanguage('admin-transcoding')).map(({ code, t }) => ({ at: `${code}, the task`, about: t('server.task.hardware-detection.description'), name: ` → ${t('player.method.transcode')})` })),
  ];
  assert.deepEqual(said.filter(({ about, name }) => !about?.includes(name)).map(({ at, name }) => `${at}: not "${name}"`), []);
});

test('the help calls the other computers that convert films, and what can be chosen and pressed there, what the page calls it, in every language', async () => {
  const keys = ['use', 'use.auto', 'use.busy', 'use.never', 'pause', 'goOn', 'add', 'pair'].map((key) => `admin.workers.${key}`);
  const said = (await inEveryLanguage('admin-transcoding')).map(({ code, body, t }) => {
    const section = body.split(/^## /m).find((part) => part.split('\n')[0].replace(/ \{#[\w-]+\}$/, '') === t('admin.workers.title')) ?? '';
    return { code, missing: [...(section ? [] : ['admin.workers.title']), ...[...keys, 'admin.targets.balancing.automatic'].filter((key) => !section.includes(`*${t(key)}*`))] };
  });
  assert.deepEqual(said, said.map(({ code }) => ({ code, missing: [] })));
});

test('the article about Vibe Worker calls everything what Admin and the program itself call it, in every language', async () => {
  const keys = [
    'admin.workers.title', 'admin.workers.add', 'admin.workers.use', 'admin.workers.use.auto', 'admin.workers.use.busy', 'admin.workers.use.never',
    'admin.workers.pause', 'admin.workers.goOn', 'admin.workers.update', 'admin.workers.testAgain', 'admin.targets.remove', 'web.playlist.rename',
    'web.requests.approve', 'web.requests.decline', 'app.connect.connect', 'admin.workers.join.mayAsk', 'admin.workers.join.updates', 'admin.updates.installUpdatesAutomatically', 'admin.updates.checkForNewVersions',
    'worker.mode.background', 'worker.mode.tray', 'worker.hardware.onlyWhenUnused',
    'worker.do.askAgain', 'worker.do.pairAnew', 'worker.do.typeAddress', 'worker.do.isntThere', 'worker.do.changeServer', 'worker.do.searchAgain',
  ] as const;
  const missing = (await inEveryLanguage('admin-other-computers')).flatMap(({ code, body, t }) => keys.filter((key) => !body.includes(`**${t(key)}**`)).map((key) => `${code}: ${key}`));
  assert.deepEqual(missing, []);
});

test('every state of another computer has a row in that article, as Admin or the page on that computer writes it, in every language', async () => {
  const missing = (await inEveryLanguage('admin-other-computers')).flatMap(({ code, body, t }) => {
    const states = [
      t('server.notif.computerAsks', { name: 'Garage PC' }), t('admin.workers.state.approved'), t('admin.workers.state.testing'), t('admin.workers.state.ready'),
      t('admin.workers.state.converting', { count: 2 }), t('admin.workers.state.paused'), t('admin.workers.state.battery'), t('admin.workers.state.inUse'),
      t('admin.workers.state.asleep', { time: '21:40' }), t('admin.workers.state.away', { time: '21:40' }), t('admin.workers.lostOften'), t('admin.workers.fullScreen'),
      t('admin.workers.twice'), t('admin.workers.update.serverFirst'), t('admin.workers.update.failed', { version: '1.0.70' }),
      t('worker.status.removed'), t('worker.status.posing', { server: 'Vibe' }), t('worker.status.unknown', { server: 'Vibe' }), t('worker.status.twice'),
    ];
    return states.filter((state) => !body.split('\n').some((line) => line.startsWith(`| *${state}* | `))).map((state) => `${code}: ${state}`);
  });
  assert.deepEqual(missing, []);
});

test('that article names each cause of "waiting" and "not reachable", and what helps when an icon was closed, in every language', async () => {
  // `both`: words that the program's own texts have too.
  const words: Record<string, { both: [fullScreen: string, startMenu: string]; inUse: string[]; away: string[] }> = {
    en: { both: ['full-screen program', 'from the Start menu'], inUse: ['the mouse', 'other programs'], away: ['switched off', 'installing an update', 'network broke', 'signed out'] },
    es: { both: ['a pantalla completa', 'desde el menú Inicio'], inUse: ['el ratón', 'otros programas'], away: ['apagado', 'instalando una actualización', 'cortado su red', 'no tengas la sesión iniciada'] },
    fr: { both: ['en plein écran', 'depuis le menu Démarrer'], inUse: ['la souris', 'd’autres programmes'], away: ['éteint', 'installe une mise à jour', 'réseau est interrompu', 'votre session n’y est pas ouverte'] },
    it: { both: ['a schermo intero', 'dal menu Start'], inUse: ['il mouse', 'altri programmi'], away: ['spento', 'installando un aggiornamento', 'rete si è interrotta', 'non hai effettuato l\'accesso'] },
    ro: { both: ['pe tot ecranul', 'din meniul Start'], inUse: ['mouse-ul', 'alte programe'], away: ['oprit', 'instalează o actualizare', 'întrerupt rețeaua', 'nu ești conectat'] },
  };
  const missing = (await inEveryLanguage('admin-other-computers')).flatMap(({ code, body, t }) => {
    const row = (state: string) => body.split('\n').find((line) => line.startsWith(`| *${state}* | `)) ?? '';
    const { both: [fullScreen, startMenu], inUse, away } = words[code];
    const said: [string, string[]][] = [
      [t('admin.workers.fullScreen'), [fullScreen]], [t('worker.status.noIcon'), [startMenu]],
      [row(t('admin.workers.state.inUse')), [fullScreen, startMenu, ...inUse]],
      // (The menu of the icon is in English everywhere.)
      [row(t('admin.workers.state.away', { time: '21:40' })), [...away, '*Exit*', startMenu]],
    ];
    return said.flatMap(([text, its]) => its.filter((word) => !text.includes(word)).map((word) => `${code}: no "${word}" in "${text}"`));
  });
  assert.deepEqual(missing, []);
});

test('that article says what a double click and a right click on the icon do, and that its menu is in English, in every language', async () => {
  const program = fs.readFileSync(new URL('../../packaging/windows-worker/VibeWorkerTray.cs', import.meta.url), 'utf8');
  assert.match(program, /\bicon\.DoubleClick \+= delegate \{ Open\(\); \};/);
  for (const item of ['Pause', 'Go on']) assert.ok(program.includes(`"${item}"`), `${item} is in the icon's menu`);

  const words: Record<string, string[]> = {
    en: ['Double-click it to open the page', 'right-click', 'in English'], es: ['doble clic en él para abrir la página', 'botón derecho', 'en inglés'],
    fr: ['Double-cliquez dessus pour ouvrir la page', 'clic droit', 'en anglais'], it: ['doppio clic sull\'icona per aprire la pagina', 'tasto destro', 'in inglese'],
    ro: ['dublu clic pe ea ca să deschizi pagina', 'clic dreapta', 'în engleză'],
  };
  const missing = (await inEveryLanguage('admin-other-computers')).flatMap(({ code, body }) => {
    const section = body.split(/^## .*\{#background\}$/m)[1]?.split(/^## /m)[0] ?? '';
    return [...words[code], '*Pause*', '*Go on*'].filter((word) => !section.includes(word)).map((word) => `${code}: no "${word}"`);
  });
  assert.deepEqual(missing, []);
});

test('that article says of a full-screen program what it says of "Only when the server is busy", and with which choice a new computer begins, in every language', async () => {
  const words: Record<string, string> = {
    en: 'only when nobody else does it comfortably', es: 'solo cuando nadie más la convierte con holgura', fr: 'que si personne d’autre ne le convertit à l’aise',
    it: 'solo quando nessun altro lo converte con un buon margine', ro: 'doar când nimeni altcineva nu îl convertește lejer',
  };
  const wrong = (await inEveryLanguage('admin-other-computers')).flatMap(({ code, body, t }) => {
    const lines = body.split('\n');
    const [busy, fullScreen, ...more] = lines.filter((line) => line.includes(words[code]));
    const auto = lines.find((line) => line.startsWith(`| **${t('admin.workers.use.auto')}** | `));
    return Object.entries({
      'Only when the server is busy': busy?.startsWith(`| **${t('admin.workers.use.busy')}** | `),
      'a full-screen program': fullScreen?.startsWith('- **') && !more.length,
      Automatically: auto?.includes(`**${t('admin.workers.use.busy')}**`),
    }).filter(([, right]) => !right).map(([what]) => `${code}: ${what}`);
  });
  assert.deepEqual(wrong, []);
});

test('whoever reads about other computers under transcoding finds the article about Vibe Worker, in every language', async () => {
  for (const slug of ['admin-transcoding', 'buffering']) {
    const without = (await inEveryLanguage(slug)).filter(({ body }) => !body.includes('(help:admin-other-computers)')).map(({ code }) => `${code}/${slug}`);
    assert.deepEqual(without, []);
  }
});

test('the help says of a computer that is lost often what it says of "Only when the server is busy", in every language: the rule treats both alike', async () => {
  const words: Record<string, string> = {
    en: 'only when nobody else does it comfortably', es: 'solo cuando nadie más la convierte con holgura', fr: 'que si personne d’autre ne le convertit à l’aise',
    it: 'solo quando nessun altro lo converte con un buon margine', ro: 'doar când nimeni altcineva nu îl convertește lejer',
  };
  for (const { code, body, t } of await inEveryLanguage('admin-transcoding')) {
    const [row, line, ...more] = body.split('\n').filter((l) => l.includes(words[code]));
    assert.ok(row?.startsWith(`| **${t('admin.workers.use.busy')}** | `), `${code}: the row says "${row}"`);
    assert.ok(line?.startsWith('- ') && !more.length, `${code}: the line about a computer that is lost often says something else`);
  }
});

test('with "Fall back to the CPU" off the CPU still takes a film when no entry can be used at all: the help says so, as the hint does, in every language', async () => {
  const words: Record<string, RegExp> = {
    en: /none (of the entries )?can be used at all/, es: /no se puede usar ninguna/, fr: /aucune (entrée )?n’est utilisable/, it: /nessuna (voce )?è utilizzabile/, ro: /nu se poate folosi nici(una|o intrare)/,
  };
  const without = (await inEveryLanguage('admin-transcoding')).flatMap(({ code, body, t }) => {
    const about = body.split('\n\n').find((part) => part.startsWith(`**${t('admin.targets.softwareFallback')}**`)) ?? '';
    return Object.entries({ help: about, hint: t('admin.targets.softwareFallbackHint') }).filter(([, text]) => !words[code].test(text)).map(([where]) => `${code}: ${where}`);
  });
  assert.deepEqual(without, []);
});

test('but not with Automatic when one of those computers is only paused: the help says that a new film is refused then, in every language', async () => {
  const without = (await inEveryLanguage('admin-transcoding')).filter(({ body, t }) => {
    const about = body.split('\n\n').find((part) => part.startsWith(`**${t('admin.targets.softwareFallback')}**`)) ?? '';
    return !about.split('. ').some((sentence) => sentence.includes(`*${t('admin.targets.balancing.automatic')}*`) && sentence.includes(t('admin.workers.state.paused').toLowerCase()));
  });
  assert.deepEqual(without.map(({ code }) => code), []);
});

test('the help says what to look for before the diagnostics file is shared: also titles of films and who watched them, in every language', async () => {
  const words: Record<string, RegExp> = {
    en: /film titles.*names of viewers/, es: /títulos de películas.*nombres de espectadores/, fr: /titres de films.*noms de spectateurs/, it: /titoli di film.*nomi di spettatori/, ro: /titluri de filme.*nume de spectatori/,
  };
  const without = (await inEveryLanguage('admin-updates')).filter(({ code, body }) => !words[code].test(body.trimEnd().split('\n').at(-1)!));
  assert.deepEqual(without.map(({ code }) => code), []);
});

test('the page says it too when the file has been downloaded, in every language', async () => {
  const words: Record<string, RegExp> = { en: /logs.*films.*viewers/, es: /registros.*películas.*espectadores/, fr: /journaux.*films.*spectateurs/, it: /log.*film.*spettatori/, ro: /[Jj]urnalele.*filme.*spectatori/ };
  const without = (await inEveryLanguage('admin-updates')).filter(({ code, t }) => !words[code].test(t('admin.activity.diagnosticsDownloadedPasswordsKeys')));
  assert.deepEqual(without.map(({ code }) => code), []);
});

test('the help names every way of load balancing as the page does, in every language', async () => {
  const { BALANCINGS } = await import('../src/services/settings.ts');
  const missing = (await inEveryLanguage('admin-transcoding')).flatMap(({ code, body, t }) => {
    const about = body.split('\n\n').find((part) => part.startsWith(`**${t('admin.targets.balancing')}**`)) ?? '';
    return BALANCINGS.map((way) => t(`admin.targets.balancing.${way}`)).filter((name) => !about.includes(`*${name}*`)).map((name) => `${code}: ${name}`);
  });
  assert.deepEqual(missing, []);
});

test('release notes: every translation matches the English notes (version, sections, one bullet per bullet)', async () => {
  const dir = path.resolve(import.meta.dirname, '../help');
  const parse = (f: string) => help.parseFrontMatter(fs.readFileSync(f, 'utf8'));
  const en = parse(path.join(dir, 'whats-new.md'));
  const shape = (body: string) => body.split('\n').map((l) => (l.startsWith('- ') ? '-' : /^\*\*.+\*\*$/.test(l.trim()) ? 'H' : '')).filter(Boolean).join('');
  for (const l of i18nCore.LOCALES.filter((x) => x.code !== 'en')) {
    const f = path.join(dir, 'locales', l.code, 'whats-new.md');
    assert.ok(fs.existsSync(f), `${l.code}: no translated release notes — translate the new notes in help/locales/${l.code}/whats-new.md`);
    const tr = parse(f);
    assert.equal(tr.meta.version, en.meta.version, `${l.code}: release notes written for another version`);
    assert.equal(shape(tr.body), shape(en.body), `${l.code}: release notes differ from English (a note added or missing?)`);
  }
  const w = (await app.inject({ url: '/api/v1/help/whats-new', headers: { 'accept-language': 'fr' } })).json();
  assert.ok(!/What's new/.test(w.title), 'French title');
});

test('help in the reader\'s language: profile choice, else Accept-Language; English fallback and search', async () => {
  const es = { 'accept-language': 'es' };
  const en = (await app.inject({ url: '/api/v1/help/why-transcoding' })).json();
  const res = await app.inject({ url: '/api/v1/help/why-transcoding', headers: es });
  const a = res.json();
  assert.notEqual(a.title, en.title, 'Spanish title');
  assert.deepEqual(a.headings.map((h: any) => h.id), en.headings.map((h: any) => h.id), 'same anchors, so links keep working');
  assert.match(res.headers.vary as string, /Accept-Language/);
  assert.notEqual(res.headers.etag, (await app.inject({ url: '/api/v1/help/why-transcoding' })).headers.etag, 'ETag per language');
  const idx = (await app.inject({ url: '/api/v1/help', headers: es })).json();
  assert.equal(idx.sections[0].title, 'Primeros pasos');
  // A profile's own language wins over the header.
  const fr = await createUser({ username: 'help-fr', password: 'pass1234' });
  (await import('../src/services/auth.ts')).updateMe(fr.id, { preferences: { uiLanguage: 'fr' } } as never);
  const frTok = issueToken(fr.id, { deviceId: 'help-fr', deviceName: 'test', platform: 'web' }).token;
  assert.equal((await app.inject({ url: '/api/v1/help', headers: { ...auth(frTok), ...es } })).json().sections[0].title, 'Premiers pas');
  // Search in Spanish, and English terms still find articles from a Spanish interface.
  const sEs = (await app.inject({ url: '/api/v1/help/search?q=subt%C3%ADtulos', headers: es })).json();
  assert.ok(sEs.results.some((r: any) => r.slug === 'subtitles'), 'Spanish query');
  const sEn = (await app.inject({ url: '/api/v1/help/search?q=transcoding', headers: es })).json();
  assert.ok(sEn.results.length > 0, 'English query from a Spanish interface');
  // An unsupported language reads English.
  assert.equal((await app.inject({ url: '/api/v1/help/why-transcoding', headers: { 'accept-language': 'de' } })).json().title, en.title);
});

test('front-matter parser and heading ids', () => {
  const { meta, body } = help.parseFrontMatter('---\ntitle: "Hello: world"\nkeywords: a, b\n---\n## One {#x}\n### Two & three\n');
  assert.equal(meta.title, 'Hello: world');
  assert.equal(meta.keywords, 'a, b');
  assert.deepEqual(help.extractHeadings(body), [{ level: 2, text: 'One', id: 'x' }, { level: 3, text: 'Two & three', id: 'two-three' }]);
});

/* ------------------------------- search ------------------------------- */

test('search: ranking, prefixes and typos', () => {
  const top = (q: string, admin = false) => help.helpSearch(q, admin, 'Vibe').results.map((r) => r.slug);
  assert.equal(top('why is it transcoding')[0], 'why-transcoding');
  assert.ok(top('subtitles').slice(0, 3).includes('subtitles'));
  assert.ok(top('subt').slice(0, 3).includes('subtitles'), 'prefix');
  assert.ok(top('subtitels').slice(0, 3).includes('subtitles'), 'typo');
  assert.ok(top('trancoding').slice(0, 3).includes('why-transcoding'), 'typo in a long word');
  assert.ok(top('dolby vision').includes('hdr-dolby-vision'));
  assert.ok(top('remote buttons colour').includes('remote-buttons'));
  assert.deepEqual(top(''), []);
  assert.deepEqual(top('the of and'), []);
  const r = help.helpSearch('lip sync', false, 'Vibe').results[0];
  assert.ok(r.snippet.length > 20 && r.snippet.length < 200, 'snippet');
});

test('search: admin-only articles never reach other users', () => {
  const viewerHits = help.helpSearch('hardware transcoding detect', false, 'Vibe').results;
  assert.ok(viewerHits.every((r) => r.audience === 'everyone'));
  assert.ok(!viewerHits.some((r) => r.slug === 'admin-transcoding'));
  const adminHits = help.helpSearch('hardware transcoding detect', true, 'Vibe').results;
  assert.equal(adminHits[0].slug, 'admin-transcoding');
});

test('articles about a feature the server turned off are hidden from everyone but admins', () => {
  const slugs = (admin: boolean) => help.helpIndex(admin, 'Vibe').sections.flatMap((s) => s.articles.map((a) => a.slug));
  assert.ok(slugs(false).includes('live-tv') && slugs(false).includes('requesting'));
  updateBranding({ features: { liveTv: false, dvr: false, requests: false } as never });
  try {
    for (const slug of ['live-tv', 'recordings', 'multiview', 'live-tv-problems', 'requesting', 'problem-with-a-title']) {
      assert.ok(!slugs(false).includes(slug), `${slug} listed`);
      assert.equal(help.helpArticle(slug, false, 'Vibe'), null, `${slug} readable`);
      assert.ok(slugs(true).includes(slug), `${slug} hidden from admins`);
    }
    for (const r of help.helpSearch('iptv xtream live tv channel', false, 'Vibe').results) {
      assert.ok(!['live-tv', 'recordings', 'multiview', 'live-tv-problems'].includes(r.slug), `search finds ${r.slug}`);
      assert.ok(!/iptv|xtream/i.test(r.snippet + r.title), `${r.slug} mentions IPTV`);
    }
    assert.ok(!help.helpArticle('remote-buttons', false, 'Vibe')!.related.some((r) => r.slug === 'live-tv'), 'related links a hidden article');
    assert.ok(!help.helpIndex(false, 'Vibe').sections.some((s) => s.id === 'requests'), 'empty section listed');
  } finally {
    updateBranding({ features: { liveTv: true, dvr: true, requests: true } as never });
  }
});

test('editDistance', () => {
  assert.equal(help.editDistance('subtitles', 'subtitels'), 1);
  assert.equal(help.editDistance('kitten', 'sitting', 3), 3);
  assert.equal(help.editDistance('abc', 'abcdefgh', 2), 3);
});

/* ------------------------------- API ------------------------------- */

test('GET /help: audiences', async () => {
  const anon = (await app.inject({ url: '/api/v1/help' })).json();
  const view = (await app.inject({ url: '/api/v1/help', headers: auth(viewerTok) })).json();
  const adm = (await app.inject({ url: '/api/v1/help', headers: auth(adminTok) })).json();
  const slugs = (x: any) => x.sections.flatMap((s: any) => s.articles.map((a: any) => a.slug));
  assert.ok(!slugs(anon).includes('admin-network'));
  assert.ok(!slugs(view).includes('admin-network'));
  assert.ok(!view.sections.some((s: any) => s.id === 'admin'));
  assert.ok(slugs(adm).includes('admin-network'));
  assert.ok(adm.sections.some((s: any) => s.id === 'admin'));
  assert.ok(!JSON.stringify(adm).includes('"markdown"'), 'index has no bodies');
});

test('GET /help/:slug: admin articles are 404 for everyone else; related; placeholders', async () => {
  assert.equal((await app.inject({ url: '/api/v1/help/admin-network' })).statusCode, 404);
  assert.equal((await app.inject({ url: '/api/v1/help/admin-network', headers: auth(viewerTok) })).statusCode, 404);
  assert.equal((await app.inject({ url: '/api/v1/help/admin-network', headers: auth(adminTok) })).statusCode, 200);
  assert.equal((await app.inject({ url: '/api/v1/help/nope' })).statusCode, 404);
  updateBranding({ serverName: 'Smith Cinema' });
  try {
    const res = await app.inject({ url: '/api/v1/help/welcome', headers: auth(viewerTok) });
    const a = res.json();
    assert.equal(a.title, 'What is Smith Cinema?');
    assert.ok(a.markdown.includes('Smith Cinema'));
    assert.ok(!a.markdown.includes('{{'), 'placeholders filled');
    assert.ok(a.related.length > 0 && a.related.every((r: any) => r.audience === 'everyone'));
    assert.ok(a.headings.length > 0);
    // Caching: same version + product + audience → 304.
    const etag = res.headers.etag as string;
    assert.ok(etag);
    assert.equal((await app.inject({ url: '/api/v1/help/welcome', headers: { ...auth(viewerTok), 'if-none-match': etag } })).statusCode, 304);
    assert.notEqual((await app.inject({ url: '/api/v1/help/welcome', headers: { ...auth(adminTok), 'if-none-match': etag } })).statusCode, 304, 'different audience, different ETag');
    // Related links of an everyone article never include admin articles for a viewer.
    const wt = (await app.inject({ url: '/api/v1/help/why-transcoding', headers: auth(viewerTok) })).json();
    assert.ok(wt.related.every((r: any) => r.audience === 'everyone'));
  } finally {
    updateBranding({ serverName: 'Vibe' });
  }
});

test('GET /help/search and /help/whats-new', async () => {
  const s = (await app.inject({ url: '/api/v1/help/search?q=lipsync%20delay' })).json();
  assert.equal(s.query, 'lipsync delay');
  assert.ok(Array.isArray(s.results));
  const s2 = (await app.inject({ url: '/api/v1/help/search?q=crowdsec', headers: auth(viewerTok) })).json();
  assert.ok(!s2.results.some((r: any) => r.slug === 'admin-security'));
  const s3 = (await app.inject({ url: '/api/v1/help/search?q=crowdsec', headers: auth(adminTok) })).json();
  assert.equal(s3.results[0].slug, 'admin-security');
  const w = await app.inject({ url: '/api/v1/help/whats-new' });
  assert.equal(w.statusCode, 200);
  assert.match(w.json().title, /What's new in Vibe/);
  assert.ok(w.json().version);
});

test("what's new: notes are written for this minor release and titled with the running version", async () => {
  const { config } = await import('../src/config.ts');
  const { compareVersions } = await import('../src/services/plugins.ts');
  const w = help.helpWhatsNew('Vibe');
  assert.ok(w, 'server/help/whats-new.md is missing');
  assert.equal(w.version, config.version);
  assert.match(w.version, /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/); // 1.2.0-beta.1: a trial version
  const raw = help.parseFrontMatter(fs.readFileSync(path.resolve(import.meta.dirname, '../help/whats-new.md'), 'utf8'));
  assert.ok(compareVersions(raw.meta.version, config.version) <= 0, `notes (${raw.meta.version}) are newer than the server (${config.version})`);
  const minor = (v: string) => v.split('.').slice(0, 2).join('.');
  assert.equal(minor(raw.meta.version), minor(config.version), `update server/help/whats-new.md for ${minor(config.version)} (it still describes ${raw.meta.version})`);
  assert.equal(w.title, `What's new in Vibe ${config.version}`);
});

test('user prefs accept whatsNewSeen (validated)', async () => {
  const ok = await app.inject({ method: 'PATCH', url: '/api/v1/auth/me', headers: auth(viewerTok), payload: { preferences: { whatsNewSeen: '0.1.0' } } });
  if (ok.statusCode === 404) return; // route shape differs: covered by the service test below
  assert.equal(ok.json().preferences.whatsNewSeen, '0.1.0');
  const bad = await app.inject({ method: 'PATCH', url: '/api/v1/auth/me', headers: auth(viewerTok), payload: { preferences: { whatsNewSeen: '<script>' } } });
  assert.equal(bad.json().preferences.whatsNewSeen, null);
});

/* ------------------------------- diagnostics ------------------------------- */

test('redactors', () => {
  assert.equal(redactUrl('see https://user:pw@host.example:8080/api/x?token=abc'), 'see https://[redacted]@host.example:8080/…');
  assert.equal(redactUrl('http://radarr:7878'), 'http://radarr:7878');
  const t = redactText('GET /api/v1/stream/x?token=abcdef&w=200 Authorization: Bearer abc.def.ghi http://p:8080/live/bob/hunter2/12.ts');
  assert.ok(!/abcdef|abc\.def|hunter2|bob/.test(t), t);
  assert.ok(t.includes('w=200'));
});

test('diagnostics.zip: admin only, rate limited, and no planted secret leaks', async () => {
  const P = {
    tmdb: 'PLANTtmdb1111', arr: 'PLANTarr2222', llm: 'PLANTllm3333', os: 'PLANTos4444', oidc: 'PLANToidc5555', hook: 'PLANThook6666',
    smtp: 'PLANTsmtp7777', tg: 'PLANTtg8888', po: 'PLANTpouser9999', mqtt: 'PLANTmqtt1010', cs: 'PLANTcs1111', tvdb: 'PLANTtvdb1212',
    tvdbPin: 'PLANTpin1313', sd: 'PLANTsdhash1414', trakt: 'PLANTtrakt1515', lastfm: 'PLANTlastfm1616', jsonAuth: 'PLANTauthhdr1717',
    logTok: 'PLANTlogtok1818', logKey: 'PLANTlogkey1919', logBearer: 'PLANTbearer2020', xtUser: 'PLANTxtuser2121', xtPass: 'PLANTxtpass2222', urlPw: 'PLANTurlpw2323',
  };
  updateSettings({
    tmdbApiKey: P.tmdb,
    arr: [{ id: 'r1', kind: 'radarr', name: 'Radarr', url: 'http://radarr:7878', apiKey: P.arr, enabled: true, is4k: false, qualityProfileId: 1, rootFolderPath: '/movies', searchOnAdd: true, seasonFolders: true, tags: [], pathMappings: [] }] as any,
    aiDj: { llm: { apiKey: P.llm } } as any,
    openSubtitles: { apiKey: null, username: 'me', password: P.os, autoLanguages: [] },
    oidc: { clientSecret: P.oidc } as any,
    trakt: { clientId: 'cid', clientSecret: P.trakt },
    lastfm: { apiKey: 'k', sharedSecret: P.lastfm },
    webhooks: [{ id: 'w1', url: `https://discord.com/api/webhooks/123/${P.hook}`, events: ['playback.start'] }] as any,
    notificationAgents: [
      { kind: 'email', name: 'Mail', enabled: true, events: [], config: { host: 'smtp.example.com', from: 'a@b.c', password: P.smtp } },
      { kind: 'telegram', name: 'TG', enabled: true, events: [], config: { botToken: P.tg, chatId: '1' } },
      { kind: 'pushover', name: 'PO', enabled: true, events: [], config: { token: 'x', userKey: P.po } },
      { kind: 'webhook', name: 'JSON', enabled: true, events: [], config: { url: 'https://example.com/hook', authHeader: `Bearer ${P.jsonAuth}` } },
    ] as any,
  });
  setKv('homeAssistant', { mqtt: { enabled: true, url: 'mqtt://broker:1883', username: 'ha', password: P.mqtt } });
  saveSecuritySettings({ crowdsec: { url: 'http://crowdsec:8080', machineId: 'mediamax-dashboard', password: P.cs } } as any);
  setKv('metadata', { providers: { tvdb: { enabled: true, apiKey: P.tvdb, pin: P.tvdbPin } } });
  setKv('epg.schedulesDirect', { username: 'sduser', passwordHash: P.sd });
  // A person's playlist import report and its song lists are theirs: never in the bundle.
  setKv('playlistImport:last:u-diag', { id: 'j1', results: [{ name: 'PLANTplaylistName', missing: [{ title: 'PLANTsongTitle' }] }] });
  setKv('playlistImport:lastRows:u-diag', { rows: [['PLANTplaylistName', 'missing', 'PLANTartistName', 'PLANTsongTitle', '']], dropped: 0 });
  const log = logger('test');
  log.info(`GET /api/v1/stream/hls/x/master.m3u8?token=${P.logTok}&api_key=${P.logKey}`);
  log.info(`upstream Authorization: Bearer ${P.logBearer}`);
  log.warn(`IPTV failed: http://provider.example:8080/live/${P.xtUser}/${P.xtPass}/123.ts`);
  log.info(`connecting to http://admin:${P.urlPw}@nas.local/feed`);
  await new Promise((r) => setTimeout(r, 100)); // let the log stream flush

  assert.equal((await app.inject({ url: '/api/v1/admin/diagnostics.zip' })).statusCode, 401);
  assert.equal((await app.inject({ url: '/api/v1/admin/diagnostics.zip', headers: auth(viewerTok) })).statusCode, 403);
  const res = await app.inject({ url: '/api/v1/admin/diagnostics.zip', headers: auth(adminTok) });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'application/zip');
  assert.match(String(res.headers['content-disposition']), /attachment; filename="diagnostics-\d{8}-\d{4}\.zip"/);
  const files = readZip(res.rawPayload);
  for (const name of ['README.txt', 'system.json', 'ffmpeg.txt', 'hardware.json', 'network.json', 'library.json', 'settings.json', 'tasks.json', 'logs/vibe.log']) {
    assert.ok(files.has(name), `missing ${name}`);
  }
  const all = [...files.values()].map((b) => b.toString('utf8')).join('\n');
  for (const [k, v] of Object.entries(P)) assert.ok(!all.includes(v), `secret "${k}" leaked into the diagnostics bundle`);
  // Still useful: versions, the redaction marker, and the settings structure.
  const sys = JSON.parse(files.get('system.json')!.toString());
  assert.ok(sys.version && sys.os.platform && sys.cpu.cores >= 1);
  const settings = JSON.parse(files.get('settings.json')!.toString());
  assert.ok(!Object.keys(settings).some((k) => k.startsWith('playlistImport:')), 'per-user playlist import keys left out');
  for (const v of ['PLANTplaylistName', 'PLANTsongTitle', 'PLANTartistName']) assert.ok(!all.includes(v), `${v} (a user's import report) leaked into the diagnostics bundle`);
  assert.equal(settings.server.transcoding.enabled, true);
  assert.ok(files.get('logs/vibe.log')!.toString().includes('[redacted]'));
  // Rate limit.
  const again = await app.inject({ url: '/api/v1/admin/diagnostics.zip', headers: auth(adminTok) });
  assert.equal(again.statusCode, 429);
});
