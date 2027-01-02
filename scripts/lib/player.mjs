/**
 * Films played as Vibe's web app does, for conversion-rig.mjs, sharing-evening.mjs and worker-whole-way.mjs, and what its server says of them in its log.
 */
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from '../screenshots/lib/server.mjs';
import { halt, round, say, until, VibeServer } from './programs.mjs';

/** The length of a part with the server's own settings. */
export const PART_S = 4;

/* -------------------------------- the server -------------------------------- */

/**
 * A server whose films are played. `log`: the lines it has written, with their times (of a server that runs already there are none). `items`: its films'
 * ids by their titles, `version`: its own (both when it has been met).
 */
export class FilmServer extends VibeServer {
  log = [];
  items = {};

  /** Learns its version and its films. `word`: it stands in the titles of those that are meant, on a server that can have many others as well. */
  async meet(word = null) {
    this.version = (await this.call('GET', '/system/info')).version;
    const films = async (which = '') => (await this.call('GET', `/items?type=movie${which}&limit=100`)).items;
    const meant = word ? await films(`&search=${word}`) : [];
    for (const { title, id } of meant.length ? meant : await films()) this.items[title] = id;
  }

  /** A line that it has written. */
  note(line) {
    this.log.push({ at: Date.parse(line.slice(0, 24)) || Date.now(), text: line.slice(25) });
  }

  /** At least this version, whatever comes after its number. */
  isFrom(version) {
    const parts = (v) => v.split('-')[0].split('.').map(Number);
    const [a, b] = [parts(this.version), parts(version)];
    const i = a.findIndex((n, k) => n !== b[k]);
    return i < 0 || a[i] > b[i];
  }

  /** Lines of the log since then that hold this. */
  lines(test, since = 0) {
    return this.log.filter((l) => l.at >= since && test.test(l.text));
  }

  folders() {
    try {
      return fs.readdirSync(this.transcodes);
    } catch {
      return [];
    }
  }

  /**
   * A film that was begun at `since` and is made in one go, for its player asks for no part, or for one after the other as soon as each is there: on which
   * device, by what figure it was given to that (`figure`), and how fast it was made (`shown`), both in times its playing speed. `film`: what it is called when
   * that takes more than `seconds`.
   */
  async madeInOneGo(since, { durationMs }, film, seconds) {
    // (Its answer can be here before its log is.)
    const choice = await until(() => this.lines(/: goes to .* to spare/, since)[0], 10, `${film}: who gets it`);
    const [, id, device, figure] = choice.text.match(/Conversion (\S+): goes to (.*), ([\d.]+) to spare/);
    const its = (what) => this.lines(what, since).find(({ text }) => text.includes(`Conversion ${id}: `));
    // (The server ends a converter that is still there a moment after the last part.)
    const end = await until(() => its(/: (the run from part \d+ (ended|failed)|ended the run from part) /), seconds, `${film}: all of it`);
    // (The sound can be a hair longer than the picture, and then a part of its own.)
    const last = Number(end.text.match(/after part (\d+) \((0|it has made the last part)\)$/)?.[1]);
    if (!(last >= Math.floor(durationMs / 1000 / PART_S) - 1)) throw new Error(`${film}: not made in one go (${end.text})`);
    const shown = ((last + 1) * PART_S) / ((end.at - its(/: run from part 0 /).at) / 1000);
    return { device, figure: Number(figure), shown: round(shown, 2), times: round(shown / figure, 2) };
  }
}

/* -------------------------------- the player -------------------------------- */

/** What the web app in Chrome says it can play. (Recorded there; Chrome on Linux has no HEVC.) `height`: of its screen. */
const profile = (maxBitrate, height) => ({
  videoCodecs: ['h264', 'vp9', 'vp8', 'av1'], tenBitCodecs: ['av1', 'vp9'], audioCodecs: ['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm'], multichannelAudioCodecs: ['aac', 'opus', 'flac'],
  containers: ['mp4', 'm4v', 'mov', 'webm', 'mp3', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'wav'], videoRange: { hdr10: false, hdr10Plus: false, hlg: false, dolbyVision: false, hdrDisplay: false },
  supportsHls: true, maxWidth: (height * 16) / 9, maxOutputHeight: height, player: 'html5', maxAudioChannels: 2, maxBitrate,
});
/**
 * What a player in Auto says of its connection, in kbps: too little for the films as they are, so that their picture is converted,
 * and enough for 1080p.
 */
const AUTO_KBPS = 14_000;
/** hls.js, as web/src/player/engine.ts sets it up: it fills this much, and keeps that much of what was shown. */
const HAND_S = 30;
/** So long Auto waits for a converter that is being helped (abr.ts). */
const HELP_MS = 20_000;
const BEHIND_S = 90;
/** Its fragLoadPolicy: this long to a part's first byte. */
const FIRST_BYTE_MS = 10_000;
/** A film is over when its picture is this near to the length that its file says: a file can be a little longer than its picture, and so than what is made of it. */
const END_S = 0.5;

/**
 * Plays a film as Vibe's web app does with hls.js, without a picture: one part at a time, 30 s in hand, its time-outs and
 * repeats (then the app's own: hlsRecovery.ts), and a report every 10 s. What is loaded passes at the film's own speed.
 */
export class Player {
  /** { why: 'start' | 'skip' | 'stop' | 'resume', at: where in the film, ms, since: when it began (Date.now) }. */
  waits = [];
  errors = [];
  /** Requests that got nothing within 10 s while there was still film in hand: hls.js asks again and nobody notices. */
  askedAgain = [];
  watched = 0;

  /**
   * `kbps`: the quality picked by hand, null: Original. `auto`: Auto. `parts`: it loads no more than this. `hand`: so many seconds it fills. `height`: of its
   * screen. `headers`: of a device that has signed in already (VibeServer.signIn); else it does that itself.
   */
  constructor(server, name, { kbps = null, auto = false, parts = Infinity, hand = HAND_S, height = 1080, headers } = {}) {
    Object.assign(this, { server, name, kbps, auto, limit: parts, most: hand, height, headers });
  }

  /** Presses Play. Doesn't wait for the picture: see `goingOn`. */
  async play(title, from = 0) {
    this.headers ??= await this.server.signIn(`rig-${this.name}`);
    Object.assign(this, { title, position: from, playing: true, closed: false, dead: false, session: null, loaded: new Map(), parts: null, over: null, tries: 0, reloads: 0, openedAt: Date.now() });
    this.had = new Set(this.server.folders());
    this.stands('start');
    this.tickedAt = performance.now();
    this.ticking = setInterval(() => this.tick(), 25);
    this.reporting = setInterval(() => this.playing && this.report(), 10_000);
    const knows = (version) => this.server.isFrom(version);
    const body = {
      startMs: from * 1000, ...(knows('1.0.57') ? { tracksFrom: 'none' } : {}), deviceProfile: profile(this.auto ? null : this.kbps, this.height), subtitleFormats: ['srt', 'vtt', 'ass', 'pgs'],
      ...(this.auto ? { adaptive: true, measuredBandwidth: AUTO_KBPS } : {}), ...(knows('1.0.58') ? { midFilmSize: true } : {}),
    };
    this.info = await this.server.call('POST', `/playback/${this.server.items[title]}`, body, this.headers);
    this.session = this.info.sessionId;
    void this.report();
    await this.open();
    void this.load();
    return this;
  }

  /** Reads what there is to play: the qualities, and the parts of the present one. */
  async open() {
    const { url, isHls } = this.info;
    if (!isHls) return;
    const first = new URL(url, this.server.base).href;
    const text = await this.text(first);
    const lines = text.split('\n');
    const variants = lines.flatMap((line, i) => (line.startsWith('#EXT-X-STREAM-INF')
      ? [{ url: new URL(lines[i + 1], first).href, bitrate: Number(line.match(/[:,]BANDWIDTH=(\d+)/)?.[1]), height: Number(line.match(/RESOLUTION=\d+x(\d+)/)?.[1]) || null }] : []));
    if (!variants.length) this.levels = [{ url: first, bitrate: 0, height: null }];
    else this.levels = [...variants].sort((a, b) => a.bitrate - b.bitrate);
    // The server lists the best one for the connection first, and the app begins with that.
    this.level = variants.length ? this.levels.indexOf(variants[0]) : 0;
    Object.assign(this, { switchedAt: null, lookedAt: performance.now(), wentUpAt: -Infinity, back: 0, low: null, high: null, helpedAt: -Infinity, waitsSince: null, needsWord: false, goesOn: false, said: null });
    /** Auto's own steps, and when. */
    this.changes = [];
    this.read(variants.length ? await this.text(this.levels[this.level].url) : text);
  }

  async text(url) {
    const r = await fetch(url, { headers: this.headers });
    const text = await r.text();
    if (!r.ok) throw this.lost(r.status, text) ?? new Error(`${this.name}: the list of parts: ${r.status} ${text.slice(0, 200)}`);
    return text;
  }

  read(list) {
    const { url } = this.levels[this.level];
    let from = 0;
    let seconds = 0;
    this.parts = [];
    for (const line of list.split('\n')) {
      if (line.startsWith('#EXTINF:')) seconds = parseFloat(line.slice(8));
      else if (line && !line.startsWith('#')) {
        this.parts.push({ n: this.parts.length, from, until: from + seconds, url: new URL(line, url).href });
        from += seconds;
      }
    }
    this.whole = list.includes('#EXT-X-ENDLIST');
    this.readAt = performance.now();
  }

  /** A session that is gone while its player is open: nothing that is measured after that would be true. */
  lost(status, text) {
    if (status !== 404 || this.closed || !text.includes('session_ended')) return null;
    halt.why ??= new Error(`${this.name}: the server ended a session whose player is open`);
    return halt.why;
  }

  /** Seconds of film from this place on that are loaded without a gap. */
  inHand(from = this.position) {
    if (!this.info) return 0;
    if (!this.info.isHls) return this.loaded.size ? Infinity : 0;
    const at = this.parts?.findIndex((p) => from >= p.from - 0.001 && from < p.until) ?? -1;
    let n = at;
    while (n >= 0 && this.loaded.has(n)) n++;
    return n <= at ? 0 : this.parts[n - 1].until - from;
  }

  /** The picture stands still from now on. (A wait that isn't over when the viewer skips again counts as well.) */
  stands(why) {
    this.settle(true);
    this.standing = { why, since: Date.now(), from: performance.now() };
  }

  /** The wait is over, or was given up (`open`). */
  settle(open = false) {
    if (!this.standing || !this.playing) return;
    const { why, since, from } = this.standing;
    this.waits.push({ why, at: round(this.position), ms: Math.round(performance.now() - from), since, ...(open ? { open } : {}) });
    this.standing = null;
  }

  /** The picture goes on for as long as there is film in hand. */
  tick() {
    const now = performance.now();
    const passed = (now - this.tickedAt) / 1000;
    this.tickedAt = now;
    if (this.closed || !this.playing) return;
    const hand = this.inHand();
    if (this.standing) {
      if (hand > 0.02) this.settle();
      else if (this.standing.why === 'stop') this.chooseLevel(now, hand);
      return;
    }
    // The app counts from the first picture: until hls.js shows one, it takes the lowest quality for the present one.
    this.switchedAt ??= now;
    this.position += Math.min(hand, passed);
    this.watched += Math.min(hand, passed);
    if (hand <= passed && this.position < this.info.durationMs / 1000 - END_S) this.stands('stop');
    for (const n of this.loaded.keys()) if (this.parts?.[n]?.until < this.position - BEHIND_S) this.loaded.delete(n);
    this.chooseLevel(now, hand);
  }

  /**
   * Auto, after the web app's abr.ts on a connection that carries every quality: then what is in hand decides, and what the server says
   * about its converter (servers from 1.0.60 on). Down when next to nothing is left for 2 s: at once, but not for 20 s while the converter is
   * being helped, and gently when nothing makes it faster. Up when there is plenty for a while, and each time later once that has
   * gone wrong; after a gentle step only when the server has plenty to spare.
   * It looks once a second, also while the picture stands still. (Compared with Chromium: the first way down comes at the same
   * moment and part, and after a gentle one both stand still equally long. After one at once Chromium stands still about 3 s longer,
   * and it goes back up about 15 s sooner.)
   */
  chooseLevel(now, hand) {
    if (!this.auto || !(this.levels?.length > 1) || now - this.lookedAt < 1000) return;
    this.lookedAt = now;
    const since = now - this.switchedAt;
    const word = this.said?.level === this.level ? this.said.word : null;
    if (word === 'helping') this.helpedAt = now;
    else if (word === 'slow') this.helpedAt = -Infinity;
    if (hand >= 8) this.waitsSince = null;
    if (hand < 2.5 && this.level > 0) {
      this.low ??= now;
      if (now - this.low < 2000 || since < 10_000) return;
      if (now - this.helpedAt < HELP_MS && now - (this.waitsSince ??= now) < HELP_MS) return;
      if (now - this.wentUpAt < 120_000) this.back++;
      this.needsWord ||= word === 'slow';
      return this.changeLevel(-1, word === 'slow');
    }
    this.low = null;
    if (hand < 12 || this.level === this.levels.length - 1 || (this.needsWord && word !== 'free')) {
      this.high = null;
      return;
    }
    this.high ??= now;
    const longer = 2 ** Math.min(this.back, 3);
    if (now - this.high < 8000 * longer || since < 15_000 * longer) return;
    this.wentUpAt = now;
    this.changeLevel(1);
  }

  changeLevel(by, gently = false) {
    this.level += by;
    Object.assign(this, { switchedAt: performance.now(), low: null, high: null, helpedAt: -Infinity, waitsSince: null });
    this.changes.push({ at: round((Date.now() - this.openedAt) / 1000), to: this.levels[this.level].height, ...(gently ? { gently } : {}) });
    // Nothing goes, and the part on its way comes first (load). One that hasn't come by the next step never will.
    const waited = this.goesOn;
    this.goesOn = gently && !waited;
    if (this.goesOn) return;
    // Down at once: what is loaded goes. Up: hls.js keeps the part that is shown in a good second, and the one after it.
    const keep = by > 0 ? Math.floor((this.position + 1.2) / PART_S) + 1 : -1;
    for (const n of this.loaded.keys()) if (n > keep) this.loaded.delete(n);
    // A picture that stands still is on the last frame of its part, and hls.js loads that part again as well.
    if (by < 0 && this.standing) this.position -= 0.01;
    this.restart();
  }

  report(state = this.playing ? 'playing' : 'paused', skipped = false) {
    const body = { positionMs: Math.round(this.position * 1000), durationMs: this.info.durationMs, state, sessionId: this.session, itemId: this.info.itemId, subtitleIndex: null, ...(skipped ? { seeked: true } : {}) };
    return this.server.call('POST', `/playback/sessions/${this.session}/progress`, body, this.headers).catch((e) => {
      if (!this.closed && !this.lost(e.status, e.text ?? '')) this.error(`report: ${e.message}`);
    });
  }

  error(what) {
    this.errors.push({ at: round((Date.now() - this.openedAt) / 1000), what });
    say(`${this.name}: ${what}`);
  }

  restart() {
    this.request?.abort();
    this.goesOn = false;
    this.tries = 0;
    void this.load();
  }

  async load() {
    const mine = (this.turn = {});
    const stale = () => this.closed || this.turn !== mine;
    try {
      if (!this.info.isHls) return await this.direct();
      const level = this.levels[this.level];
      if (this.levels.length > 1) {
        const list = await this.text(level.url);
        if (stale()) return;
        this.read(list);
      }
      while (!stale()) {
        if (this.goesOn) return this.restart();
        // A list that still grows (copied video) is read again.
        if (!this.whole && performance.now() - this.readAt > PART_S * 1000) {
          const list = await this.text(level.url);
          if (stale()) return;
          this.read(list);
        }
        const hand = this.inHand();
        const next = this.parts.find((p) => p.until > this.position + hand + 0.001 && !this.loaded.has(p.n) && p.n !== this.over);
        if (hand >= this.most || !next || this.loaded.size >= this.limit) {
          await sleep(50);
          continue;
        }
        const answer = await this.loadPart(next, stale);
        if (stale()) return;
        if (answer === 'loaded') {
          this.loaded.set(next.n, true);
          this.tries = 0;
          this.tick();
        } else if (answer === 'over') {
          this.over = next.n;
        } else if (answer === 'dead') {
          this.dead = true;
          return this.error('ERROR SCREEN');
        }
      }
    } catch (e) {
      if (!stale() && !halt.why) this.error(e.message);
    }
  }

  async loadPart(part, stale) {
    const request = (this.request = new AbortController());
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      request.abort();
    }, FIRST_BYTE_MS);
    let status = 0;
    let said = '';
    const { level } = this;
    try {
      const r = await fetch(part.url, { headers: this.headers, signal: request.signal });
      clearTimeout(timer);
      status = r.status;
      const bytes = Buffer.from(await r.arrayBuffer());
      if (r.ok && bytes.length) {
        if (!stale()) this.said = { level, word: r.headers.get('x-kinora-converter') };
        return 'loaded';
      }
      said = r.ok ? 'an empty part' : bytes.toString().slice(0, 160);
    } catch (e) {
      clearTimeout(timer);
      said = e.message;
    }
    if (stale() || this.lost(status, said)) return 'stale';
    // The film ends before this part: the app plays what it has to its end, and that is the film's (streamFailure.ts). Any earlier the viewer would lose
    // some of it: the app ends it there all the same, but the server is wrong then. After a skip into the last part the app ends it, too; here that stays an error on
    // purpose, for no script skips there and nothing shows that the film was made to there.
    if (status === 416 && part.from >= this.info.durationMs / 1000 - END_S && this.loaded.has(part.n - 1)) return 'over';
    if (late && !this.standing) this.askedAgain.push({ at: round((Date.now() - this.openedAt) / 1000), part: part.n, inHandS: round(this.inHand()) });
    else this.error(late ? `part ${part.n}: nothing within 10 s` : `part ${part.n}: ${status} ${said}`);
    const tries = this.tries++;
    if (late && tries < 4) return 'again';
    if (!late && tries < 6 && (status === 0 || status >= 500)) {
      await sleep(Math.min(8000, 1000 * 2 ** tries));
      return 'again';
    }
    // hls.js has given up. The app loads the film again three times, but not for a part that will never be there.
    if (status === 410 || status === 416 || this.reloads >= 3) return 'dead';
    this.tries = 0;
    await sleep(1000 * ++this.reloads);
    return 'again';
  }

  /** The browser plays the file itself: when it gives its first megabyte there is nothing more to measure here. */
  async direct() {
    const r = await fetch(new URL(this.info.url, this.server.base), { headers: { ...this.headers, Range: 'bytes=0-1048575' } });
    if (!r.ok || !(await r.arrayBuffer()).byteLength) return this.error(`the file: ${r.status}`);
    this.loaded.set(0, true);
    this.tick();
  }

  /** How long the present wait takes, in ms. A viewer who gives up after `limit` seconds is told at least that. */
  async goingOn(limit = 120) {
    await until(() => !this.standing || this.dead, limit, 'the picture').catch((e) => {
      if (halt.why) throw e;
    });
    return this.standing ? Math.round(performance.now() - this.standing.from) : this.waits.at(-1).ms;
  }

  async skip(to, limit) {
    this.stands('skip');
    this.position = to;
    if (this.info.method === 'transcode' && this.server.isFrom('1.0.57')) void this.report(undefined, true);
    if (!this.inHand()) this.restart();
    return this.goingOn(limit);
  }

  /** How long the first picture took, in seconds. null: there never was one. */
  firstS() {
    const [first] = this.waits;
    return first && !first.open ? round(first.ms / 1000, 2) : null;
  }

  /** Until this much more was shown. */
  async watch(seconds) {
    const end = this.watched + seconds;
    await until(() => this.watched >= end || this.dead, seconds + 300, `${this.name}: ${seconds} s of film`);
  }

  pause() {
    this.playing = false;
    return this.report();
  }

  resume() {
    this.playing = true;
    this.stands('resume');
    return this.report();
  }

  async close() {
    if (this.closed) return;
    this.settle(true);
    this.closed = true;
    clearInterval(this.ticking);
    clearInterval(this.reporting);
    this.request?.abort();
    if (!this.session) return;
    await this.report('stopped');
    await this.server.call('DELETE', `/playback/sessions/${this.session}`, undefined, this.headers).catch(() => {});
  }

  /** The finished parts in this film's folder: those that came with it. (So players that look here are started one by one.) */
  made() {
    if (!this.server.transcodes) throw new Error('this check looks into the transcode folder: say with --transcodes where it is');
    this.folder ??= this.server.folders().find((f) => f === this.session) ?? this.server.folders().find((f) => !this.had.has(f));
    if (!this.folder) return new Set();
    return new Set(fs.readdirSync(path.join(this.server.transcodes, this.folder)).map((f) => f.match(/^seg(\d+)\.(ts|m4s)$/)?.[1]).filter(Boolean).map(Number));
  }

  /**
   * The first part that nobody can have begun yet: the second one after all that are there, for the next one can be under way. Only when that is shown
   * (`watchPart`) it is sure that the film goes on being made. What comes before it can have been made long ago: the server has up to 3 minutes ready.
   */
  sureToBeNew() {
    const made = this.made();
    if (!made.size) throw new Error(`${this.name}: no part of it is there`);
    const n = Math.max(...made) + 2;
    if (!this.parts[n]) throw new Error(`${this.name}: it is all but made, to part ${n - 2} of ${this.parts.length}`);
    return n;
  }

  /** Until this part was shown to its end, or the player has given up (its `errors` say so). However slow the computer is: for what is missing until then there are 5 minutes more. */
  async watchPart(n) {
    const end = this.parts[n].until - 0.05;
    await until(() => this.position >= end || this.dead, Math.max(0, end - this.position) + 300, `${this.name}: part ${n} is shown`);
  }

  /** How many finished parts there are from this one on without a gap. */
  madeFrom(n) {
    const made = this.made();
    let end = n;
    while (made.has(end)) end++;
    return end - n;
  }

  /** The stops since a time (Date.now), and the seconds they took. A start or a skip isn't one. */
  stops(since = 0) {
    const all = [...this.waits, ...(this.standing && this.playing && !this.closed ? [{ ...this.standing, ms: performance.now() - this.standing.from }] : [])];
    const stops = all.filter((w) => w.why === 'stop' && w.since >= since);
    return { stops: stops.length, seconds: round(stops.reduce((ms, w) => ms + w.ms, 0) / 1000) };
  }
}

/** What went wrong at these players, each in a line of its own. */
export const errorsOf = (players) => players.flatMap((p) => p.errors.map((e) => `${p.name}, ${e.at} s: ${e.what}`));
