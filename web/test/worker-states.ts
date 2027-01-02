// A made-up page of Vibe Worker for everything that it can say, by the step at which it says it. (What it says: workerLines.test.ts.)
import type { PageStatus, SeenServer, ServerProblem, WorkerPage } from '../worker/workerPage.ts';

type Full = NonNullable<WorkerPage['full']>;
type Hardware = NonNullable<Full['hardware']>;
type Pairing = NonNullable<Full['pairing']>;

const HOME: SeenServer = {
  key: 'srv1@192.168.1.20:8484', id: 'srv1', name: 'Vibe at home', address: '192.168.1.20', url: 'http://192.168.1.20:8484', version: '1.0.70', checking: false, problem: null,
};
const HOME_BY_WIFI: SeenServer = { ...HOME, key: 'srv1@192.168.1.21:8484', address: '192.168.1.21', url: 'http://192.168.1.21:8484' };
const HOLIDAY: SeenServer = { ...HOME, key: 'srv2@192.168.1.30:8484', id: 'srv2', name: 'Holiday house', address: '192.168.1.30', url: 'http://192.168.1.30:8484' };
export const PROCESSOR = { name: 'Intel Core i5-8500', fullHd: 3 };
export const CARD = { name: 'NVIDIA GeForce RTX 4070', works: true, error: null, fullHd: 9.5, fourKHdr: 3 };
export const BROKEN_CARD = { name: 'Intel UHD Graphics 630', works: false, error: 'No capable devices found', fullHd: null, fourKHdr: null };
/** One that works only while somebody is signed in. "stays": somebody has chosen to stay in the background. */
const DESKTOP_CARD = { cards: [BROKEN_CARD], cardNeedsDesktop: BROKEN_CARD.name };
const STAYS = { cards: [{ ...BROKEN_CARD, stays: true as const }], cardNeedsDesktop: BROKEN_CARD.name };

const FULL: Full = {
  mode: 'background', server: null, onlyWhenUnused: false, sleepsAfterMin: 0, search: null, typed: null, confirm: null, pairing: null, hardware: null,
};
const PAGE: WorkerPage = { version: '1.0.71', startId: 'start1', access: 'full', step: 'welcome', name: 'Garage PC', serverName: null, status: null, full: FULL };

/** Looking for the server, for a minute already. */
export const server = (full: Partial<Full>): WorkerPage => ({ ...PAGE, step: 'server', full: { ...FULL, search: { sinceMs: 60_000, found: [] }, ...full } });
const found = (...servers: SeenServer[]) => server({ search: { sinceMs: 60_000, found: servers } });
const foundWith = (problem: ServerProblem) => found({ ...HOME, problem });
const typed = (text: string, problem: ServerProblem | null) => server({ typed: { text, problem } });

export const approval = (pairing: Partial<Pairing> | null, more: Partial<Full> = {}): WorkerPage => ({
  ...PAGE, step: 'approval', full: { ...FULL, server: HOME, pairing: pairing && { code: null, ended: null, againInMs: null, ...pairing }, ...more },
});

const PAIRED: WorkerPage = { ...PAGE, serverName: 'Vibe at home', full: { ...FULL, server: HOME } };
const TESTED: Hardware = {
  test: 'done', error: null, againInMs: null, processor: PROCESSOR, cards: [], fourKHdr: 1.02, cardNeedsDesktop: null, remote: false, battery: false, networkMbps: 640,
};
/** A computer without a card, whose test is done. */
export const hardware = (tested: Partial<Hardware>, more: Partial<Full> = {}): WorkerPage => ({
  ...PAIRED, step: 'hardware', full: { ...FULL, server: HOME, hardware: { ...TESTED, ...tested }, ...more },
});
const withCard = (card: Partial<typeof CARD> | { fullHd: null; fourKHdr: null }, tested: Partial<Hardware> = {}) => {
  const its = { ...CARD, ...card };
  return hardware({ cards: [its], fourKHdr: its.fourKHdr, ...tested });
};

const done = (more: Partial<Full>): WorkerPage => ({ ...PAIRED, step: 'done', full: { ...FULL, server: HOME, hardware: TESTED, ...more } });

const FINE: PageStatus = {
  link: 'ok', why: null, lostMs: null, films: 0, paused: false, battery: false, inUse: false, noIcon: false, testing: false, broken: null, hasCard: true, othersHaveCard: true, update: null,
};
export const status = (now: Partial<PageStatus>, more: Partial<Full> = {}): WorkerPage => ({
  ...PAIRED, step: 'status', status: { ...FINE, ...now }, full: { ...FULL, server: HOME, hardware: TESTED, ...more },
});
const away = (why: ServerProblem | null, lostMs = 5000, more: Partial<Full> = {}) => status({ link: 'away', why, lostMs }, more);

/** The same page for somebody who may only look. */
export const looksOn = (page: WorkerPage): WorkerPage => ({ ...page, access: 'view', full: null });

export const PAGES = {
  'welcome': PAGE,

  'server: searching': server({ search: { sinceMs: 9999, found: [] } }),
  'server: none for 10 s': server({ search: { sinceMs: 10_000, found: [] } }),
  'server: one': found(HOME),
  'server: several': found(HOME, HOLIDAY),
  'server: one from two addresses': found(HOME, HOME_BY_WIFI),
  'server: checking': found({ ...HOME, checking: true }),
  'server: blocked': foundWith('blocked'),
  'server: proxied': foundWith('proxied'),
  'server: elsewhere': foundWith('elsewhere'),
  'server: self': foundWith('self'),
  'server: not set up': foundWith('notSetUp'),
  'server: server too old': foundWith('serverTooOld'),
  'server: worker too old': foundWith('workerTooOld'),
  'server: the one that was left couldn\'t be told': server({ left: 'Holiday house', leaveHeard: false }),
  'server: typed': typed('192.168.1.20', null),
  'server: typed, no address': typed('\\\\NAS', 'badAddress'),
  'server: typed, not at home': typed('vibe.example.com', 'notHome'),
  'server: typed, certificate': typed('https://192.168.1.20', 'certificate'),
  'server: typed, nothing there': typed('192.168.1.99', 'nothing'),
  'server: typed, blocked': typed('192.168.1.20:80', 'blocked'),
  'server: names another address': server({ confirm: { typed: '192.168.1.20', seen: '172.17.0.2' } }),

  'approval: asking': approval({}),
  'approval: waiting': approval({ code: '482913' }),
  'approval: waiting, at another server than before': approval({ code: '482913', insteadOf: 'Vibe at home' }, { server: HOLIDAY }),
  'approval: declined': approval({ ended: 'declined' }),
  'approval: expired': approval({ ended: 'expired' }),
  'approval: full': approval({ ended: 'full', againInMs: 170_000 }),
  'approval: too often': approval({ ended: 'tooOften', againInMs: 30_000 }),
  'approval: off': approval({ ended: 'off' }),
  'approval: broken off': approval({ ended: 'brokenOff' }),
  'approval: a problem of the server': approval(null, { server: { ...HOME, problem: 'notHome' } }),
  'approval: elsewhere': approval(null, { server: { ...HOME, problem: 'elsewhere' } }),
  'approval: certificate': approval(null, { server: { ...HOME, problem: 'certificate' } }),
  'approval: proxied': approval(null, { server: { ...HOME, problem: 'proxied' } }),
  'approval: server too old': approval(null, { server: { ...HOME, problem: 'serverTooOld' } }),
  'approval: elsewhere, asking the typed address': approval(null, { server: { ...HOME, problem: 'elsewhere' }, typed: { text: '192.168.1.99', problem: null } }),
  'approval: elsewhere, nothing at the typed address': approval(null, { server: { ...HOME, problem: 'elsewhere' }, typed: { text: '192.168.1.99', problem: 'nothing' } }),
  'approval: names another address': approval(null, { confirm: { typed: '192.168.1.20', seen: '172.17.0.2' } }),

  'hardware: testing': hardware({ test: 'running', processor: null, fourKHdr: null, networkMbps: null }),
  'hardware: testing goes on behind the figure': hardware({ test: 'running', fourKHdr: null, networkMbps: null }),
  'hardware: processor, 3.0': hardware({}),
  'hardware: processor, 1.5': hardware({ processor: { ...PROCESSOR, fullHd: 1.5 } }),
  'hardware: processor, 1.49': hardware({ processor: { ...PROCESSOR, fullHd: 1.49 } }),
  'hardware: processor, 0.99': hardware({ processor: { ...PROCESSOR, fullHd: 0.99 } }),
  'hardware: processor, no figure': hardware({ processor: { ...PROCESSOR, fullHd: null }, fourKHdr: null }),
  'hardware: card for 4K': withCard({}),
  'hardware: card': withCard({ fourKHdr: 1.49 }),
  'hardware: card, no figures': withCard({ fullHd: null, fourKHdr: null }),
  'hardware: card fails': hardware({ cards: [BROKEN_CARD] }),
  'hardware: card fails, and nobody knows why': hardware({ cards: [{ ...BROKEN_CARD, error: null }] }),
  'hardware: card over Remote Desktop': hardware({ cards: [BROKEN_CARD], remote: true }, { mode: 'tray' }),
  'hardware: card needs somebody signed in': hardware(DESKTOP_CARD),
  'hardware: card needs somebody signed in, and it stays in the background': hardware(STAYS),
  'hardware: the card is to be used, which waits for somebody': hardware(DESKTOP_CARD, { modeWaits: 'person' }),
  'hardware: the card is to be used, and nobody is known for that': hardware(DESKTOP_CARD, { modeWaits: 'setup' }),
  'hardware: slow network': withCard({}, { networkMbps: 149 }),
  'hardware: battery': hardware({ test: 'running', processor: { ...PROCESSOR, fullHd: null }, fourKHdr: null, networkMbps: null, battery: true }),
  'hardware: unfinished': hardware({ test: 'unfinished', againInMs: 600_000, processor: { ...PROCESSOR, fullHd: null }, fourKHdr: null, networkMbps: null }),
  'hardware: unfinished, and it waits': hardware({ test: 'unfinished', processor: { ...PROCESSOR, fullHd: null }, fourKHdr: null, networkMbps: null }),
  'hardware: broken': hardware({ test: 'broken', error: 'No capable devices found', processor: null, fourKHdr: null, networkMbps: null }),

  'done': done({}),
  'done: goes to sleep': done({ sleepsAfterMin: 30 }),
  'done: battery': done({ hardware: { ...TESTED, processor: { ...PROCESSOR, fullHd: null }, fourKHdr: null, networkMbps: null, battery: true } }),
  'done: broken, battery': done({ hardware: { ...TESTED, test: 'broken', processor: null, battery: true } }),
  'done: broken': done({ hardware: { ...TESTED, test: 'broken', processor: null } }),
  'done: card needs somebody signed in': done({ hardware: { ...TESTED, ...DESKTOP_CARD } }),
  'done: card needs somebody signed in, and it stays in the background': done({ hardware: { ...TESTED, ...STAYS } }),
  'done: card fails': done({ hardware: { ...TESTED, cards: [BROKEN_CARD] } }),

  'status: ready': status({}),
  'status: ready without a card': status({ hasCard: false }),
  'status: converting': status({ films: 2 }),
  'status: testing': status({ testing: true }),
  'status: in use': status({ inUse: true }),
  'status: in use, no icon': status({ inUse: true, noIcon: true }),
  'status: battery': status({ battery: true }),
  'status: paused': status({ paused: true }),
  'status: paused with films': status({ paused: true, films: 2 }),
  'status: away': away(null),
  'status: away for 30 s': away(null, 30_000),
  'status: away, not at home': away('notHome'),
  'status: away, not at home for 30 s': away('notHome', 30_000),
  'status: away, blocked': away('blocked', 30_000),
  'status: away, nothing there': away('nothing', 30_000),
  'status: away, typed another server': away(null, 5000, { typed: { text: '192.168.1.30', problem: 'another' } }),
  'status: away, names another address': away(null, 5000, { confirm: { typed: '192.168.1.20', seen: '172.17.0.2' } }),
  'status: no device passes': status({ broken: 'nothing' }),
  'status: no device passes, and why': status({ broken: 'nothing' }, { hardware: { ...TESTED, test: 'broken', error: 'No capable devices found' } }),
  'status: FFmpeg is missing': status({ broken: 'ffmpeg' }),
  'status: server too old': status({ link: 'versions', why: 'serverTooOld' }),
  'status: worker too old': status({ link: 'versions', why: 'workerTooOld' }),
  'status: twice': status({ link: 'twice' }),
  'status: posing': status({ link: 'posing' }),
  'status: unknown': status({ link: 'unknown' }),
  'status: removed': status({ link: 'removed' }),
  'status: update waits for films': status({ films: 1, update: { to: '1.0.72', waits: 'films' } }),
  'status: update waits for an admin': status({ update: { to: '1.0.72', waits: 'admin' } }),
  'status: update ready': status({ update: { to: '1.0.72', waits: null } }),
  'status: update failed': status({ update: { to: '1.0.72', waits: null, failed: true } }),

  'status: card needs somebody signed in': status({ hasCard: false }, { hardware: { ...TESTED, ...DESKTOP_CARD } }),
  'status: the card is to be used, which waits for somebody': status({}, { hardware: { ...TESTED, ...DESKTOP_CARD }, modeWaits: 'person' }),
  'status: card needs somebody signed in, and it stays in the background': status({}, { hardware: { ...TESTED, ...STAYS } }),
  'status: card fails': status({}, { hardware: { ...TESTED, cards: [BROKEN_CARD] } }),
  'status: card fails, and it is tested again': status({ testing: true }, { hardware: { ...TESTED, cards: [BROKEN_CARD] } }),
  'status: card over Remote Desktop': status({}, { mode: 'tray', hardware: { ...TESTED, cards: [BROKEN_CARD], remote: true } }),
  'status: the other way to run waits for somebody': status({}, { modeWaits: 'person' }),
  'status: the other way to run, and nobody is known for that': status({}, { mode: 'tray', modeWaits: 'setup' }),

  'server, only looking': looksOn(server({})),
  'approval, only looking': looksOn(approval({ code: '482913' })),
  'hardware, only looking': looksOn(hardware({})),
  'done, only looking': looksOn(done({})),
  'status, only looking': looksOn(status({ films: 1 })),
  'status: removed, only looking': looksOn(status({ link: 'removed' })),
  'status: posing, only looking': looksOn(status({ link: 'posing' })),
  'status: blocked, only looking': looksOn(away('blocked', 30_000)),
  'status: away, server too old, only looking': looksOn(away('serverTooOld', 30_000)),
  'status: away, not at home, only looking': looksOn(away('notHome', 30_000)),
} satisfies Record<string, WorkerPage>;
