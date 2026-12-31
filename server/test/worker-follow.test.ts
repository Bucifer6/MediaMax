// A paired worker that can't reach its server any more looks for it, and goes to its new address once it is let in there (worker/follow.ts). The search, the clock
// and the program are made up here. Only the last test has the real worker program and a real search (worker-program.ts).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';

const { followServer, followTiming } = await import('../src/worker/follow.ts');
const { goesOn, hello, letIn, named, partsAt, partsOf, program, convert, ends, endAll, upToDate, WORKS } = await import('./worker-program.ts');
type FoundServer = import('../src/worker/search.ts').FoundServer;
type SearchOptions = Parameters<typeof import('../src/worker/search.ts').searchServers>[0];
type ServerAddress = import('../src/worker/main.ts').ServerAddress;

const OLD: ServerAddress = { url: 'http://192.168.1.20:8484', found: true };
const NEW: ServerAddress = { url: 'http://192.168.1.99:8484', found: true };
const TYPED: ServerAddress = { url: 'http://nas:8484', found: false };

const server = ({ url }: ServerAddress, more: Partial<FoundServer> = {}): FoundServer =>
  ({ id: 'home', name: 'Vibe at home', version: '1.0.69', protocol: 1, address: new URL(url).hostname, port: 8484, url, state: 'ready', ...more });

/** A worker that has lost its server. `at`: where that was. */
function lost(t: TestContext, at: ServerAddress = OLD) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const now = {
    paired: { id: 'home', at } as { id: string; at: ServerAddress } | null,
    kept: [] as ServerAddress[],
    lostMs: 0 as number | null,
    /** The addresses that it was told to try now. */
    atOnce: [] as string[],
    searches: [] as { how: string; serverId?: string; name?: string; stopped: boolean }[],
    found: [] as FoundServer[],
    /** The search has something new. */
    finds: (..._found: FoundServer[]) => {},
  };
  const search = ({ how, serverId, name, onChange }: SearchOptions) => {
    const one = { how, serverId, name, stopped: false };
    now.searches.push(one);
    now.finds = (...found) => {
      now.found = found;
      onChange?.();
    };
    return { found: () => (one.stopped ? [] : now.found), since: () => 0, ask: () => {}, stop: () => void (one.stopped = true) };
  };
  const follower = followServer({
    paired: () => now.paired,
    keep: (to) => {
      now.kept.push(to);
      now.paired!.at = to;
    },
    program: () => ({
      get lostMs() {
        return now.lostMs;
      },
      tryNow: () => void now.atOnce.push(follower.server().url),
    }),
    search,
  });
  t.after(() => follower.close());
  const pass = (ms: number) => {
    if (now.lostMs !== null) now.lostMs += ms;
    t.mock.timers.tick(ms);
  };
  /** The next try goes there, and ends so. */
  const tries = (how: 'in' | 'refused' | 'unreachable') => {
    const to = follower.server();
    if (how === 'in') now.lostMs = null;
    follower.tried(to, how);
    return to.url;
  };
  return Object.assign(now, { follower, pass, tries });
}

test('it doesn\'t search before it has been 30 s without its server', (t) => {
  const w = lost(t);
  assert.equal(w.tries('unreachable'), OLD.url);
  w.pass(20_000);
  assert.equal(w.tries('unreachable'), OLD.url);
  w.pass(9999);
  assert.equal(w.searches.length, 0);
  w.pass(1);
  assert.deepEqual(w.searches, [{ how: 'paired', serverId: 'home', name: undefined, stopped: false }]);
  w.pass(60_000);
  w.tries('unreachable');
  w.pass(60_000);
  assert.equal(w.searches.length, 1, 'one search, however often it tries');
});

test('back within 30 s, it never searches, and a later loss counts anew', (t) => {
  const w = lost(t);
  w.tries('unreachable');
  w.pass(29_000);
  w.tries('in');
  w.pass(60_000);
  assert.deepEqual([w.searches, w.kept], [[], []]);
  w.lostMs = 0;
  w.tries('unreachable');
  w.pass(29_999);
  assert.equal(w.searches.length, 0);
  w.pass(1);
  assert.equal(w.searches.length, 1);
});

test('found at a new address, it goes there at once, and by turns with the old one; the address is stored when it is let in, and the search ends', (t) => {
  const w = lost(t);
  w.tries('unreachable');
  w.pass(30_000);
  // (What is only being looked at, or can't be reached, isn't an address to go to.)
  for (const state of ['checking', 'unreachable', 'not-set-up'] as const) w.finds(server(NEW, { state }));
  assert.deepEqual([w.atOnce, w.tries('unreachable')], [[], OLD.url]);
  w.finds(server(NEW));
  assert.deepEqual(w.atOnce, [NEW.url]);
  w.follower.tried(NEW, 'unreachable');
  w.finds(server(NEW, { name: 'Another name' }));
  assert.equal(w.atOnce.length, 1, 'that is no news');
  assert.deepEqual([w.tries('unreachable'), w.tries('unreachable'), w.tries('unreachable')], [OLD.url, NEW.url, OLD.url]);
  assert.deepEqual(w.kept, []);
  assert.equal(w.tries('in'), NEW.url);
  assert.deepEqual([w.kept, w.searches[0].stopped], [[NEW], true]);
  assert.deepEqual([w.follower.server(), w.follower.server()], [NEW, NEW], 'nothing is left of the old one');
});

test('one that is found again after a silence is tried again at once', (t) => {
  const w = lost(t);
  w.tries('unreachable');
  w.pass(30_000);
  w.finds(server(NEW));
  w.follower.tried(NEW, 'unreachable');
  w.finds();
  assert.deepEqual([w.tries('unreachable'), w.tries('unreachable')], [OLD.url, OLD.url]);
  w.finds(server(NEW));
  assert.deepEqual(w.atOnce, [NEW.url, NEW.url]);
});

test('refused at an address, that one is left alone for 5 minutes: nothing is stored, and the search goes on', (t) => {
  const w = lost(t);
  w.tries('unreachable');
  w.pass(30_000);
  w.finds(server(NEW));
  w.follower.tried(NEW, 'refused');
  assert.deepEqual([w.tries('unreachable'), w.tries('unreachable')], [OLD.url, OLD.url]);
  w.finds();
  w.finds(server(NEW));
  w.pass(299_999);
  assert.deepEqual([w.atOnce, w.follower.server().url], [[NEW.url], OLD.url]);
  w.pass(1);
  assert.equal(w.follower.server().url, NEW.url);
  assert.deepEqual([w.kept, w.searches.length, w.searches[0].stopped], [[], 1, false]);

  // Another one that is found meanwhile is tried.
  const third = { url: 'http://10.0.0.20:8484', found: true };
  w.follower.tried(NEW, 'refused');
  w.finds(server(NEW), server(third));
  assert.equal(w.atOnce.at(-1), third.url);
});

test('refused at the old address too, it goes on asking somewhere', (t) => {
  const w = lost(t);
  assert.deepEqual([w.tries('refused'), w.tries('refused')], [OLD.url, OLD.url]);
  w.pass(30_000);
  w.finds(server(NEW));
  w.follower.tried(NEW, 'unreachable');
  assert.deepEqual([w.tries('unreachable'), w.tries('refused'), w.tries('unreachable')], [NEW.url, NEW.url, OLD.url]);
});

test('the old address is back: the search ends, and nothing is stored', (t) => {
  const w = lost(t);
  w.tries('unreachable');
  w.pass(30_000);
  w.finds(server(OLD), server(NEW));
  w.follower.tried(NEW, 'unreachable');
  assert.equal(w.tries('in'), OLD.url);
  assert.deepEqual([w.kept, w.searches[0].stopped, w.follower.server()], [[], true, OLD]);
});

test('its old address that answers the search again is no new one', (t) => {
  const w = lost(t);
  w.tries('refused');
  w.pass(30_000);
  w.finds(server(OLD));
  w.pass(300_000);
  w.finds();
  w.finds(server(OLD));
  assert.deepEqual(w.atOnce, []);
});

test('an address that is typed is tried at once, also one that was refused, and stored only when it is let in', (t) => {
  const w = lost(t);
  w.tries('unreachable');
  w.follower.typed(TYPED);
  assert.deepEqual([w.atOnce, w.searches], [[TYPED.url], []]);
  w.follower.tried(TYPED, 'refused');
  assert.deepEqual([w.tries('unreachable'), w.tries('unreachable')], [OLD.url, OLD.url]);
  // Somebody has agreed that the server there names another address.
  const agreed: ServerAddress = { ...TYPED, agreed: true };
  w.follower.typed(agreed);
  assert.deepEqual([w.atOnce.length, w.kept], [2, []]);
  assert.deepEqual([w.tries('unreachable'), w.follower.server()], [OLD.url, agreed]);
  w.lostMs = null;
  w.follower.tried(agreed, 'in');
  assert.deepEqual([w.kept, w.follower.server()], [[agreed], agreed]);
});

test('typed twice, it is tried at once twice; when the old address is back, what was typed is forgotten', (t) => {
  const w = lost(t);
  w.tries('unreachable');
  for (const times of [1, 2]) {
    w.follower.typed(TYPED);
    assert.deepEqual(w.atOnce, Array(times).fill(TYPED.url));
    w.follower.tried(TYPED, 'unreachable');
  }
  assert.equal(w.tries('in'), OLD.url);
  assert.deepEqual([w.kept, w.follower.server(), w.follower.server()], [[], OLD, OLD]);
});

test('what was typed counts no more once somebody says so: nothing is tried for that, and the line goes where it went before', (t) => {
  const w = lost(t);
  w.tries('unreachable');
  w.follower.typed(TYPED);
  w.follower.tried(TYPED, 'refused');
  w.follower.typed(null);
  assert.equal(w.atOnce.length, 1);
  w.pass(followTiming.aloneMs);
  assert.deepEqual([w.tries('unreachable'), w.tries('unreachable')], [OLD.url, OLD.url]);
});

test('the stored address typed once more goes as it was typed now', (t) => {
  const w = lost(t, TYPED);
  w.tries('refused');
  const agreed: ServerAddress = { ...TYPED, agreed: true };
  w.follower.typed(agreed);
  assert.deepEqual(w.follower.server(), agreed);
  w.follower.tried(agreed, 'in');
  assert.deepEqual(w.kept, [agreed]);
});

test('a worker whose stored address is https doesn\'t follow the search to a plain one', (t) => {
  const at = { url: 'https://vibe.example.com', found: false };
  const w = lost(t, at);
  w.tries('unreachable');
  w.pass(600_000);
  w.tries('unreachable');
  w.pass(600_000);
  assert.deepEqual([w.searches, w.follower.server()], [[], at]);
  w.follower.typed(TYPED);
  assert.deepEqual(w.atOnce, [TYPED.url]);
});

test('closed, it searches no more; a server that was forgotten meanwhile is asked until the program has stopped', (t) => {
  const w = lost(t);
  w.tries('unreachable');
  w.paired = null;
  assert.deepEqual(w.follower.server(), OLD);
  w.paired = { id: 'home', at: OLD };
  w.pass(30_000);
  w.follower.close();
  assert.equal(w.searches[0].stopped, true);
  w.tries('unreachable');
  w.pass(60_000);
  assert.equal(w.searches.length, 1);
});

test('the server comes back at another port in mid-film: the worker finds it there, and the same run goes on', async () => {
  assert.deepEqual(followTiming, { lostMs: 30_000, aloneMs: 300_000 });
  const w = await program({ ...upToDate(), timing: { silenceMs: 60_000 }, fake: WORKS, follows: { lostMs: 1500 } });
  const link = await hello(w, 0);
  letIn(link);
  convert(w, link, 0, ...partsOf(w, 0));
  await goesOn(w);
  const old = w.base;
  const base = await w.moves();
  assert.notEqual(base, old);
  const second = await hello(w, 1);
  assert.deepEqual([named(second), w.own.kept], [['job-0'], []], 'nothing is stored before it is let in');
  const had = partsAt(w, 0).length;
  letIn(second, { 0: 'keep' });
  await w.until('two more parts of the run at the new port', () => partsAt(w, 0).length >= had + 2, 10_000);
  assert.deepEqual([w.started.length, ends(second), w.own.kept], [1, [], [{ url: base, found: true }]]);
  const parts = partsAt(w, 0);
  assert.deepEqual([...new Set(parts)], Array.from({ length: Math.max(...parts) + 1 }, (_, n) => n), 'none is missing');
  await endAll(w, second, 0);
});
