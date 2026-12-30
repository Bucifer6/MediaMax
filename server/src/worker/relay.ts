/**
 * The relay of a worker: it stands between the converters there and the server, on 127.0.0.1 only. FFmpeg takes a line that breaks
 * for the end of the film, and doesn't send a part twice. So it reads its film here and leaves its uploads here
 * (services/workers/protocol.ts throughRelay), and the relay deals with the line to the server:
 *  - Reading: an answer that breaks off is read on at the byte where it broke, and the converter sees nothing of it;
 *  - Sending: each upload is taken whole and sent until the server has it, one after the other.
 * It answers only for runs that are open, passes on nothing but their film and their uploads, and follows no redirect. The tokens in
 * the addresses are secrets, so none of its lines in the log names an address.
 */
import { once } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import net, { type AddressInfo } from 'node:net';
import { performance } from 'node:perf_hooks';
import { WORKER_API, trimBase, uploadLimit } from '../services/workers/protocol.js';
import { logger } from '../util/log.js';

const log = logger('relay');

/**
 * openMs: how long opening a line to the server may take. stillMs: how long one may stand still. againMs: the pause before the next
 * try. settleMs: how long after its converter's end a run's last uploads can still come in. bytesPerMs: the slowest line on which an
 * upload that the system has taken is still waited for. refusals: how many answers in a row may refuse the same thing. maxBytes: how
 * much may wait in memory. windowMs: the time that `waitsFor` looks back on. aliveMs: how often a run at work says so. withoutMs: how
 * long the system chooses the address that requests go out from, after one couldn't go out from that of the control line. (Tests change them.)
 */
export const relayTiming = { openMs: 3000, stillMs: 10_000, againMs: 500, settleMs: 100, bytesPerMs: 64, refusals: 5, maxBytes: 256 * 1024 * 1024, windowMs: 8000, aliveMs: 5000, withoutMs: 5000 };
/** How often the relay looks what each run waits for. */
const LOOK_MS = 250;
/** More than any refusal of the server has to say. */
const LONGEST_REFUSAL = 4096;

export type WaitsFor = 'network' | 'converter';

export interface RunListener {
  /** The converter has begun its first upload, which shows that its film is open. */
  begun(): void;
  /** A sign of life, with what the run waits for (RelayRun.waitsFor): when that changes, and while the converter takes or sends anything. */
  alive(waitsFor: WaitsFor | null): void;
  /** The run is over, for this reason. */
  over(why: string): void;
}

/* ----------------------------- to the server ---------------------------- */

/** What becomes of a request. After `broken`, and after close(), nothing more is heard of it. */
interface LineListener {
  open?(): void;
  answer(answer: http.IncomingMessage): void;
  broken(why: string): void;
}

/** One request to the server, on a line of its own. It breaks as well when it can't be opened in time, or stands still for too long. */
class Line {
  private clock: ReturnType<typeof setTimeout> | undefined;
  private over = false;

  constructor(readonly request: http.ClientRequest, opened: 'connect' | 'secureConnect', private readonly on: LineListener) {
    const failed = (e: Error) => this.giveUp((e as NodeJS.ErrnoException).code ?? e.message);
    request.on('error', failed);
    request.on('socket', (socket) => {
      socket.once(opened, () => {
        this.allow(relayTiming.stillMs);
        on.open?.();
      });
    });
    request.on('response', (answer) => {
      answer.on('error', failed);
      on.answer(answer);
    });
    this.allow(relayTiming.openMs);
  }

  /** From now on it may stand still for so long. null: for as long as it likes. */
  allow(ms: number | null): void {
    clearTimeout(this.clock);
    if (ms !== null && !this.over) this.clock = setTimeout(() => this.giveUp(`nothing for ${Math.round(ms)} ms`), ms);
  }

  giveUp(why: string): void {
    if (this.over) return;
    this.close();
    this.on.broken(why);
  }

  /** It has done its work, or nobody wants it any more. */
  close(): void {
    this.over = true;
    clearTimeout(this.clock);
    this.request.destroy();
  }
}

/** What the runs of a relay have in common: the way to the server, and the memory in which their uploads wait. */
class Shared {
  /** Of the control connection, the last one there was. null: the system looks up the server's name. */
  address: string | null = null;
  /** The address that this computer has on it: the server can hold a worker to one. null: the system chooses. */
  from: string | null = null;
  /** When a request last couldn't go out from it. */
  missedAt = -Infinity;
  /** Nobody is asked for anything: the server isn't there, and whoever has its address by now may be somebody else. */
  silent = false;
  private bytes = 0;

  /** @param runs those that are open. */
  constructor(public server: string, private readonly runs: ReadonlySet<RelayRun>) {}

  /** A request to the server that isn't sent yet, on a line of its own. */
  request(method: string, path: string, headers: http.OutgoingHttpHeaders): http.ClientRequest {
    const url = new URL(this.server + path);
    const secure = url.protocol === 'https:';
    const from = performance.now() - this.missedAt < relayTiming.withoutMs ? null : this.from;
    // Only the address is put in: the name that the server is asked under, and that its certificate must have, stays its own.
    const request = (secure ? https : http).request(url, { method, headers, agent: false, ...(this.address !== null && { lookup: always(this.address) }), ...(from !== null && { localAddress: from }) });
    // This computer doesn't have that address any more, or can't use it for such a line (each system has its own code for that). The next
    // tries go without it, but not for good: it can come back while the control connection lives.
    request.on('error', (e: NodeJS.ErrnoException) => {
      if (e.syscall === 'bind') this.missedAt = performance.now();
    });
    return request;
  }

  ask(method: string, path: string, headers: http.OutgoingHttpHeaders, on: LineListener): Line {
    const request = this.request(method, path, headers);
    return new Line(request, request.protocol === 'https:' ? 'secureConnect' : 'connect', on);
  }

  hold(bytes: number): void {
    this.bytes += bytes;
  }

  /** An upload that took up so much is gone. */
  release(bytes: number): void {
    this.bytes -= bytes;
    if (!this.full) for (const run of this.runs) run.goOn();
  }

  /**
   * Too much waits in memory. The converters pay no attention to the answers to their uploads: they only wait when they get no more
   * film. (While nothing can be sent that would help nobody: the uploads that are coming in need more of the film to get whole.)
   */
  get full(): boolean {
    return this.bytes >= relayTiming.maxBytes && [...this.runs].some((run) => run.sends);
  }
}

/** Every name has this address. (Said a moment later, as the system does: over https Node can't take a line that fails while it is being made.) */
const always = (address: string): net.LookupFunction => (_name, options, found) => {
  const family = net.isIP(address);
  process.nextTick(() => (options.all ? found(null, [{ address, family }]) : found(null, address, family)));
};

/** What the server says to a request. `code` and `message` are the words of its own refusals; a proxy before it has others. */
interface Answer { status: number; code?: string; message?: string }

export function hear(answer: http.IncomingMessage, heard: (said: Answer) => void): void {
  let text = '';
  answer.setEncoding('utf8').on('data', (d: string) => {
    if (text.length < LONGEST_REFUSAL) text += d;
  });
  answer.on('end', () => {
    let own: { error?: unknown; message?: unknown } | null = null;
    try {
      own = JSON.parse(text);
    } catch { /* not the server's */ }
    const word = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
    heard({ status: answer.statusCode!, code: word(own?.error), message: word(own?.message) });
  });
}

/** The same for the film and for uploads. later: again, however often. no: again, but not for ever. over: the server no longer has the run. */
function meaning({ status, code }: Answer): 'yes' | 'later' | 'no' | 'over' {
  if ((status >= 200 && status < 300) || status === 416) return 'yes';
  // (A proxy says 404 too, while the server behind it starts again.)
  if (status === 404) return code === 'not_found' ? 'over' : 'later';
  return status >= 502 && status <= 504 ? 'later' : 'no';
}

/** The server's words for why a run is over. */
const reason = ({ status, message }: Answer) => message ?? `HTTP ${status}`;

/* -------------------------------- reading ------------------------------- */

/** What the converter hears of an answer that brings the film. */
const PASSED_ON = ['content-length', 'content-range', 'content-type', 'accept-ranges'];

/** One answer to the converter: the film from the byte it has asked for, on as many lines as that takes. */
class Reading {
  /** The converter has asked for a range. */
  private readonly ranged: boolean;
  /** The next byte that the converter gets, the last one it wants if it has said so, and how many it still has to get. */
  private from = 0;
  private readonly to: string = '';
  private left = Infinity;
  /** When the film was last changed, as the first answer said. */
  private changed: string | undefined;
  /** Refusals since something last came. */
  private refusals = 0;
  private line: Line | null = null;
  /** The answer on that line, when it brings the film. */
  private film: http.IncomingMessage | null = null;
  private pause: ReturnType<typeof setTimeout> | null = null;
  /** The converter gets nothing more: it has everything, or one of the two has gone. */
  private done = false;

  constructor(private readonly shared: Shared, private readonly req: http.IncomingMessage, private readonly res: http.ServerResponse, private readonly on: { takes(): void; over(why: string): void }) {
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    this.ranged = !!range;
    if (range) [this.from, this.to] = [Number(range[1]), range[2]];
    res.on('drain', () => this.goOn());
    res.on('close', () => this.close());
    this.goOn();
  }

  /** The converter has taken all the film it was given, and waits for more. */
  get waits(): boolean {
    return !this.done && !this.res.writableNeedDrain;
  }

  /** It may have more: it waits for it, and there is room for what it makes of it. */
  private get mayHaveMore(): boolean {
    return this.waits && !this.shared.full;
  }

  /** Read on, if it may have more. */
  goOn(): void {
    if (!this.mayHaveMore) return;
    if (this.film?.isPaused()) {
      this.film.resume();
      this.line!.allow(relayTiming.stillMs);
    } else if (!this.line && !this.pause && !this.shared.silent) this.ask();
  }

  /** The line it has is as good as gone. Without one it may have waited for this. */
  newLine(): void {
    if (this.line) this.line.giveUp('the control connection has changed');
    else this.goOn();
  }

  close(): void {
    this.done = true;
    this.film = null;
    if (this.pause) clearTimeout(this.pause);
    this.line?.close();
    // (Broken off, unless everything is out: a quiet end would be that of the film.)
    this.res.destroy();
  }

  private ask(): void {
    const midFilm = this.res.headersSent;
    const line = this.shared.ask(this.req.method!, this.req.url!, {
      ...((this.ranged || midFilm) && { range: `bytes=${this.from}-${this.to}` }),
      ...(midFilm && this.changed && { 'if-range': this.changed }),
    }, {
      answer: (answer) => {
        if (meaning({ status: answer.statusCode! }) === 'yes') this.passOn(line, answer);
        else hear(answer, (said) => this.refused(line, said));
      },
      broken: (why) => this.again(why),
    });
    this.line = line;
    line.request.end();
  }

  private passOn(line: Line, film: http.IncomingMessage): void {
    const { req, res } = this;
    if (!res.headersSent) {
      const { 'content-length': length, 'last-modified': changed } = film.headers;
      res.writeHead(film.statusCode!, Object.fromEntries(Object.entries(film.headers).filter(([name]) => PASSED_ON.includes(name))));
      this.left = req.method === 'HEAD' ? 0 : Number(length ?? Infinity);
      this.changed = changed;
    } else if (film.statusCode !== 206) return this.on.over('the film has changed');
    this.film = film;
    film.on('data', (piece: Buffer) => {
      // What had already come on a line that was given up comes again on the next one.
      if (this.film !== film) return;
      this.from += piece.length;
      this.left -= piece.length;
      this.refusals = 0;
      this.on.takes();
      res.write(piece);
      // (Not only at the end of the answer: that isn't heard while the film stands still, and a new line would have nothing to ask for.)
      if (this.left <= 0) return this.finish(line);
      if (this.mayHaveMore) return line.allow(relayTiming.stillMs);
      // Until goOn(). Meanwhile the server can't send anything, so the line may stand still.
      film.pause();
      line.allow(null);
    });
    film.on('end', () => {
      if (this.film !== film) return;
      if (this.left > 0 && this.left !== Infinity) return line.giveUp('it ended too soon');
      this.finish(line);
    });
  }

  /** The converter has been given everything it asked for. */
  private finish(line: Line): void {
    this.done = true;
    this.film = null;
    line.close();
    this.res.end();
  }

  private refused(line: Line, said: Answer): void {
    const { res } = this;
    const means = meaning(said);
    if (means === 'over' && !res.headersSent) {
      // The converter fails as it would without the relay.
      this.done = true;
      line.close();
      res.writeHead(said.status).end();
    } else if (means === 'over' || (means === 'no' && ++this.refusals >= relayTiming.refusals)) this.on.over(reason(said));
    else line.giveUp(`HTTP ${said.status}`);
  }

  private again(why: string): void {
    this.line = this.film = null;
    log.debug(`The film broke off at byte ${this.from}: ${why}`);
    this.pause = setTimeout(() => {
      this.pause = null;
      this.goOn();
    }, relayTiming.againMs);
  }
}

/* -------------------------------- sending ------------------------------- */

/** An upload of the converter. `whole`: all of it is here. */
interface Upload { req: http.IncomingMessage; name: string; pieces: Buffer[]; size: number; whole: boolean; refusals: number }

/** The uploads of a run: taken at once, and sent in the order in which the converter has begun them, so that a list never overtakes its part. */
class Sending {
  /** Those that the server doesn't have yet. The first one is the one that is sent. */
  private readonly uploads: Upload[] = [];
  private line: Line | null = null;
  private pause: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(private readonly shared: Shared, private readonly on: { sends(): void; over(why: string): void; empty(): void }) {}

  get empty(): boolean {
    return !this.uploads.length;
  }

  /** The upload whose turn it is is whole, and the server doesn't have it yet. */
  get waits(): boolean {
    return !!this.uploads[0]?.whole;
  }

  take(req: http.IncomingMessage, res: http.ServerResponse, name: string): void {
    const upload: Upload = { req, name, pieces: [], size: 0, whole: false, refusals: 0 };
    this.uploads.push(upload);
    const wanted = () => this.uploads.includes(upload);
    req.on('data', (piece: Buffer) => {
      this.on.sends();
      if (!wanted()) return;
      upload.pieces.push(piece);
      upload.size += piece.length;
      this.shared.hold(piece.length);
      if (upload.size <= uploadLimit(name)) return;
      // The server would break it off without a word, each time anew.
      log.warn(`${name} is left out: it is larger than the server takes`);
      this.leave(upload);
    });
    req.on('end', () => {
      if (!req.complete) return;
      res.writeHead(wanted() ? 200 : 413).end();
      if (!wanted()) return;
      upload.whole = true;
      this.send();
    });
    // What the converter hasn't finished is no part of the film.
    req.on('close', () => {
      if (!upload.whole) this.leave(upload);
    });
  }

  newLine(): void {
    if (this.line) this.line.giveUp('the control connection has changed');
    else this.send();
  }

  close(): void {
    this.closed = true;
    if (this.pause) clearTimeout(this.pause);
    this.line?.close();
    for (const upload of [...this.uploads]) {
      if (!upload.whole) upload.req.destroy();
      this.leave(upload);
    }
  }

  /** The server has it, or it isn't wanted: on to the next. */
  private leave(upload: Upload): void {
    const i = this.uploads.indexOf(upload);
    if (i < 0) return;
    this.uploads.splice(i, 1);
    // (The converter can still be at it for a long time, and its request keeps the upload.)
    if (!upload.whole) upload.pieces.length = 0;
    this.shared.release(upload.size);
    if (this.empty) this.on.empty();
    else this.send();
  }

  private send(): void {
    const upload = this.uploads[0];
    if (this.closed || this.line || this.pause || this.shared.silent || !upload?.whole) return;
    const { req, pieces, size } = upload;
    const line = this.shared.ask(req.method!, req.url!, { 'content-length': size, 'content-type': 'application/octet-stream' }, {
      open: () => write(0),
      answer: (answer) => hear(answer, (said) => this.answered(upload, line, said)),
      broken: (why) => this.again(upload, why),
    });
    this.line = line;
    /** From this piece on, one after the other as they have come: put together they would take up twice the memory. */
    const write = (next: number): void => {
      while (next < pieces.length) {
        if (line.request.write(pieces[next++])) continue;
        line.request.once('drain', () => {
          line.allow(relayTiming.stillMs);
          write(next);
        });
        return;
      }
      // All of it is with the system, which can still have megabytes to send.
      line.allow(relayTiming.stillMs + size / relayTiming.bytesPerMs);
      line.request.end();
    };
  }

  private answered(upload: Upload, line: Line, said: Answer): void {
    const means = meaning(said);
    if (means === 'over') return this.on.over(reason(said));
    // (A full disk, or a file that is too large, is no better a moment later.)
    const final = said.status === 507 || said.status === 413 || (means === 'no' && ++upload.refusals >= relayTiming.refusals);
    if (means !== 'yes' && !final) return line.giveUp(`HTTP ${said.status}`);
    if (final) log.warn(`${upload.name} is left out: the server doesn't take it (HTTP ${said.status}${said.message ? `, ${said.message}` : ''})`);
    line.close();
    this.line = null;
    this.leave(upload);
  }

  private again(upload: Upload, why: string): void {
    this.line = null;
    log.debug(`${upload.name} isn't at the server yet: ${why}`);
    this.pause = setTimeout(() => {
      this.pause = null;
      this.send();
    }, relayTiming.againMs);
  }
}

/* ------------------------------- the relay ------------------------------ */

/** What a converter reads and sends, from Relay.open() to close(). */
export class RelayRun {
  private readonly readings = new Set<Reading>();
  private readonly sending: Sending;
  private closed = false;
  private begun = false;
  /** Who waits for everything to be sent. */
  private readonly waiting: (() => void)[] = [];
  /** At each of the last looks: whether the run waited for the network. */
  private readonly looks: boolean[] = [];
  private last: WaitsFor | null = null;
  /** Since the last sign of life, which was then, the converter has taken or sent something. */
  private moved = false;
  private aliveAt = performance.now();

  constructor(private readonly shared: Shared, private readonly media: string, private readonly out: string, private readonly on: RunListener, private readonly forget: (run: RelayRun) => void) {
    this.sending = new Sending(shared, { sends: () => (this.moved = true), over: (why) => this.over(why), empty: () => this.settle() });
  }

  /**
   * What the run has waited for, for more than half of the last time (relayTiming.windowMs): the network when the converter had taken all
   * the film it was given, or a finished part was waiting. null: it isn't that old yet.
   */
  get waitsFor(): WaitsFor | null {
    return this.last;
  }

  /** After the converter's exit: when the server has everything of it, or nothing is wanted any more. */
  async sent(): Promise<void> {
    // Its last uploads can come in after the word of its end. Twice half of the time: when this program was held up meanwhile,
    // a time that is over is noticed before what has come in.
    for (let i = 0; i < 2; i++) await new Promise((resolve) => setTimeout(resolve, relayTiming.settleMs / 2));
    if (!this.closed && !this.sending.empty) await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  /** Nothing is wanted of it any more. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.forget(this);
    this.sending.close();
    for (const reading of this.readings) reading.close();
    this.settle();
  }

  private over(why: string): void {
    if (this.closed) return;
    this.close();
    this.on.over(why);
  }

  private settle(): void {
    for (const resolve of this.waiting.splice(0)) resolve();
  }

  /** (For the relay, like all below.) A finished part waits for the network. */
  get sends(): boolean {
    return this.sending.waits;
  }

  /** Answer a request, if it is one of this run's. */
  answers(req: http.IncomingMessage, res: http.ServerResponse): boolean {
    const uploads = `${WORKER_API.out(this.out)}/`;
    const name = req.url!.startsWith(uploads) ? req.url!.slice(uploads.length) : null;
    const film = req.url === WORKER_API.media(this.media);
    // (A name as every server takes it for one, whatever it says otherwise.)
    if (!film && (name === null || !/^\w[\w.-]*$/.test(name))) return false;
    if (!(film ? ['GET', 'HEAD'] : ['PUT', 'POST']).includes(req.method!)) refuse(req, res, 405);
    else if (film) this.read(req, res);
    else {
      if (!this.begun) this.on.begun();
      this.begun = true;
      this.sending.take(req, res, name!);
    }
    return true;
  }

  private read(req: http.IncomingMessage, res: http.ServerResponse): void {
    const reading = new Reading(this.shared, req, res, { takes: () => (this.moved = true), over: (why) => this.over(why) });
    this.readings.add(reading);
    res.on('close', () => this.readings.delete(reading));
  }

  goOn(): void {
    for (const reading of this.readings) reading.goOn();
  }

  newLine(): void {
    this.sending.newLine();
    for (const reading of this.readings) reading.newLine();
  }

  look(): void {
    this.looks.push(this.sends || [...this.readings].some((reading) => reading.waits));
    const all = relayTiming.windowMs / LOOK_MS;
    if (this.looks.length > all) this.looks.shift();
    const before = this.last;
    if (this.looks.length >= all) this.last = this.looks.filter(Boolean).length > all / 2 ? 'network' : 'converter';
    const now = performance.now();
    if (this.last === before && !(this.moved && now - this.aliveAt >= relayTiming.aliveMs)) return;
    this.moved = false;
    this.aliveAt = now;
    this.on.alive(this.last);
  }
}

/** Nothing for a request, which is read to its end all the same. */
const refuse = (req: http.IncomingMessage, res: http.ServerResponse, status: number) => {
  req.resume();
  res.writeHead(status).end();
};

export class Relay {
  /** http://127.0.0.1:<port> */
  readonly url: string;
  private readonly runs = new Set<RelayRun>();
  private readonly shared: Shared;
  private readonly looks: ReturnType<typeof setInterval>;

  private constructor(server: string, private readonly listener: http.Server) {
    this.url = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
    this.shared = new Shared(trimBase(server), this.runs);
    this.looks = setInterval(() => this.runs.forEach((run) => run.look()), LOOK_MS).unref();
    listener.on('request', (req, res) => {
      if (![...this.runs].some((run) => run.answers(req, res))) refuse(req, res, 404);
    });
  }

  /** @param server the address that the worker reaches its server at. */
  static async start(server: string): Promise<Relay> {
    // An upload takes as long as the converter needs for the part, and that can be paused in the middle of it. (Node breaks off
    // a request that isn't whole after 5 minutes.)
    const listener = http.createServer({ requestTimeout: 0 }).listen(0, '127.0.0.1');
    await once(listener, 'listening');
    // A connection that it couldn't take is no reason to end the program with all its runs. (Nor does it keep the program going.)
    listener.on('error', (e) => log.warn(`A converter couldn't be let in: ${e.message}`)).unref();
    return new Relay(server, listener);
  }

  /** @param media, out the tokens of the run, in the address of its film and in those of its uploads (throughRelay). */
  open(media: string, out: string, on: RunListener): RelayRun {
    const run = new RelayRun(this.shared, media, out, on, (closed) => this.runs.delete(closed));
    this.runs.add(run);
    return run;
  }

  /** A request to the server that is no run's, on the same way as theirs. Whoever asks looks after it. */
  request(method: string, path: string, headers: http.OutgoingHttpHeaders): http.ClientRequest {
    return this.shared.request(method, path, headers);
  }

  /**
   * The control connection is new (the server's address), or lost (null: what was known of it stays), and requests under way begin again.
   * @param from this computer's address on the new one: requests go out from it, as long as they can. Without it the system chooses.
   * @param server where the server is from now on, as for start(). Without it, where it was.
   */
  newLine(address: string | null, from: string | null = null, server?: string): void {
    if (address !== null) [this.shared.address, this.shared.from, this.shared.missedAt] = [address, from, -Infinity];
    if (server !== undefined) this.shared.server = trimBase(server);
    this.shared.silent = false;
    for (const run of this.runs) run.newLine();
  }

  /** The control connection is lost, and until the next one (newLine) nobody is asked for anything. What is under way waits, and goes on at its byte. */
  askNobody(): void {
    this.shared.silent = true;
    for (const run of this.runs) run.newLine();
  }

  close(): void {
    clearInterval(this.looks);
    for (const run of this.runs) run.close();
    this.listener.close();
    this.listener.closeAllConnections();
  }
}
