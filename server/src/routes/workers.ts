import crypto from 'node:crypto';
import fs from 'node:fs';
import type { Socket } from 'node:net';
import path from 'node:path';
import type { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import type { CreatedTranscodeWorker, HwDetectReport, TranscodeWorkerInfo, UseIt } from '@mediamax/shared';
import { requireAdmin, requireAdminDevice } from '../http.js';
import { HttpError, badRequest, notFound, unauthorized } from '../util/errors.js';
import { sendFileRange } from './playback.js';
import { logActivity } from '../services/activity.js';
import { cardsAsideInfo, cardsOf, deviceAside, isAside } from '../services/cardsAside.js';
import { knownSpeed } from '../services/deviceSpeed.js';
import { devicesOf, makerOf, methodDeviceKey, methodFor, resolveTarget, untested, type ResolvedTarget } from '../services/gpuSelect.js';
import { mayHelp } from '../services/placing.js';
import { getSettings, serverId } from '../services/settings.js';
import { anotherCardFor, filmWork, workerEncoderWorks } from '../services/transcoder.js';
import { aboutOf } from '../services/workers/about.js';
import { computerWithKey, serverKeys, standing } from '../services/workers/computers.js';
import { offerDevices } from '../services/workers/entries.js';
import { throughSomebody, whoAsks } from '../services/workers/fromHome.js';
import { enter, refusedLine } from '../services/workers/gate.js';
import { isUse, setUse } from '../services/workers/helpers.js';
import { arrives, filmGoesOut, lineTiming, pieceComesIn, serveTest, testBytes } from '../services/workers/line.js';
import {
  attach, createWorker, deleteWorker, detach, isTaken, jobAccess, lineComesFrom, listWorkers, LONGEST_TEXT, normaliseReport, onWorkerMessage, pauseWorker, renameWorker, requestDetection, saveReport, uploadAccess, workerForKey, workerName, workerOnline, workerPaired, workerReport, type RemoteProcess, type Upload,
} from '../services/workers/registry.js';
import { JOIN_PROTOCOL, addressOf, isKey, proves, serverSays, signed, workerSays, type Talk } from '../services/workers/proof.js';
import { OUTPUT_FILE, uploadLimit, type Hello, type ServerToWorker, type WorkerToServer } from '../services/workers/protocol.js';
import { takeTicket } from '../services/workers/tickets.js';
import { lookAtUpdate, pressUpdate } from '../services/workers/updates.js';
import { nameOfProcessor, plainName } from '../util/deviceName.js';
import { noRoom } from '../util/freeSpace.js';
import { logger } from '../util/log.js';
import { trimTrailingSlashes } from '../util/misc.js';
import { confinedPath } from '../util/servablePaths.js';

const log = logger('workers');

/**
 * Worker sockets: how often we ping, and how long one may stay without a word. `identifyMs`: how long without a hello, which every version says at once.
 * `keeps`: the first two for a worker that keeps its runs while its line is gone. It loses nothing when it is given up, so that is done soon. (Tests lower them.)
 */
export const workerSocketTiming = { pingMs: 20000, quietMs: 60000, identifyMs: 10_000, keeps: { pingMs: 5000, quietMs: 10_000 } };
/** Looks at a socket from one ping to the next. */
const LOOKS_PER_PING = 5;
/** From one look to the next at a socket that hasn't said hello. */
const HELLO_LOOK_MS = 1000;

const MIME: Record<string, string> = { '.mkv': 'video/x-matroska', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.ts': 'video/mp2t', '.m2ts': 'video/mp2t', '.avi': 'video/x-msvideo', '.webm': 'video/webm', '.mov': 'video/quicktime' };

/** The films by which the pages say how fast a device is. Nothing else is known of them, and their picture keeps its size. */
const FULL_HD = { sourceWidth: 1920, sourceHeight: 1080, hdr: false };
const FOUR_K_HDR = { sourceWidth: 3840, sourceHeight: 2160, hdr: true };

/**
 * What a computer converts with, by its hardware report: its processor, then its cards, each once however many methods it has, and first those that passed
 * their test. Not those that are set aside: `cardsAside` names them. The figures are those by which films are given to it (placing.ts), so that the
 * pages say what will happen.
 */
const convertsWith = (workerId: string, report: HwDetectReport | null): Pick<TranscodeWorkerInfo, 'processor' | 'cards'> => {
  if (!report) return {};
  const { transcoding } = getSettings();
  const devices = devicesOf(report, workerId).map((x) => resolveTarget(x, report, transcoding, report.platform));
  const speed = (e: Omit<ResolvedTarget, 'codec'>, film: typeof FULL_HD) => knownSpeed(e, filmWork(film, { ...e, codec: 'h264' }), report);
  const cards = devices.filter((e) => e.hw !== 'none' && !deviceAside(e)).map((e) => ({ name: plainName(e.label), works: true, fullHd: speed(e, FULL_HD), fourKHdr: speed(e, FOUR_K_HDR) }));
  /** By key: the others that have been tried, and why they don't work. (A method for which there is no card has no name.) */
  const failed = new Map<string, { name: string; tested: boolean; error: string | null }>();
  for (const m of report.methods) {
    const key = cardsOf(workerId) + methodDeviceKey(m, report.platform);
    // (What has failed over Remote Desktop is tested again when that has ended: until then nobody knows whether the card is broken.)
    if (!m.deviceName || untested(m) || m.failedOverRemote || isAside(key) || devices.some((e) => e.physicalKey === key)) continue;
    // (Most likely that is no card at all, and a PC without one has no fault.)
    if (report.platform === 'win32' && makerOf(m) === 'unknown') continue;
    // The first of its methods that was tested says why, if one was: that the FFmpeg there lacks another one's encoder says nothing about the card.
    const known = failed.get(key);
    if (!known || (m.available && !known.tested)) failed.set(key, { name: plainName(m.deviceName), tested: m.available, error: m.error });
  }
  const its = report.methods.find((m) => m.hwAccel === 'none');
  const processor = devices.find((e) => e.hw === 'none');
  return {
    ...(its && processor ? { processor: {
      name: nameOfProcessor(its), cores: its.cores ?? null, fullHd: its.works ? speed(processor, FULL_HD) : null,
      ...(untested(its) ? {} : its.works ? { works: true } : { works: false, error: its.error }),
    } } : {}),
    cards: [...cards, ...[...failed.values()].map(({ name, error }) => ({ name, works: false, fullHd: null, fourKHdr: null, error }))],
  };
};

/**
 * What a worker converts with goes with it, and its cards that are set aside. Whether its processor can go on in their place is asked
 * as for a film: the worker has to be online and to be one that helps, and the processor to make H.264 there.
 */
export const withCards = (w: TranscodeWorkerInfo): TranscodeWorkerInfo => {
  const report = workerReport(w.id);
  const { transcoding } = getSettings();
  const canConvert = w.online && mayHelp(transcoding, w.id) && workerEncoderWorks('none', 'h264', methodFor({ hwAccel: 'none' }, report, transcoding), report);
  return { ...w, ...convertsWith(w.id, report), cardsAside: cardsAsideInfo(w.id, report, canConvert, anotherCardFor) };
};

/**
 * Remote transcoding workers: the worker program's socket, report upload, media download and stream upload (all by the
 * worker's pairing key, its proof, a ticket or a per-job token, never a user session), and the admin API to pair and manage workers.
 */
export default async function workerRoutes(app: FastifyInstance) {
  // Uploaded segments arrive as raw bodies (ffmpeg's HTTP PUT): hand the stream to the route instead of buffering it.
  app.addContentTypeParser('*', (_req, payload, done) => done(null, payload));

  /* --------------------------- worker side --------------------------- */

  /** By request, what frees the place of a line that hasn't said yet who it is. */
  const places = new WeakMap<FastifyRequest, () => void>();
  /**
   * A worker's socket, whichever way it gets in: `whose` answers the id of the computer that says this hello, or closes the line and answers null. `before` hears
   * all that comes before the hello (null: it couldn't be read). `tells`: what the computer is told after the welcome, and again when that has changed. Such a
   * computer is asked for its update after that.
   * Only so many may be open without a hello (gate.ts), each for 10 s. A worker that sends nothing (not even the pong to our ping) for 60 s is dropped, which
   * hands its running jobs to the next entry. One that keeps its runs is dropped after 10 s, and its films are away then (registry.ts).
   * After a goodbye the line has that time left to close, whatever still comes on it.
   */
  const serve = (socket: WebSocket, req: FastifyRequest, whose: (hello: Hello) => string | null, before: (m: WorkerToServer | null) => void = () => {}, tells?: (id: string) => ServerToWorker) => {
    // (Asked at once: a line that is closed before anybody has asked has no address any more. Later the socket still knows it.)
    const { ip, socket: { localAddress, remotePort } } = req;
    /** The computer, once it has been let in. */
    let id: string | null = null;
    /** It has said goodbye: it is told and asked nothing more, and what it still says doesn't keep the line open. */
    let leaving = false;
    const send = (m: ServerToWorker) => {
      if (!leaving && socket.readyState === 1) socket.send(JSON.stringify(m));
    };
    let told = '';
    const tell = (computer: string) => {
      if (!tells) return;
      const news = tells(computer);
      if (JSON.stringify(news) !== told) {
        told = JSON.stringify(news);
        send(news);
      }
      lookAtUpdate(computer);
    };
    /** How long it has said nothing; before its hello, how long it has been open, whatever else it sent. */
    let silentMs = 0;
    let countedTo = performance.now();
    const heard = () => {
      silentMs = 0;
      countedTo = performance.now();
    };
    let looks: ReturnType<typeof setInterval> | undefined;
    const watch = (quietMs: number, lookMs: number) => {
      clearInterval(looks);
      let n = 0;
      looks = setInterval(() => {
        const now = performance.now();
        // When this server has stood still for a while, what the worker said meanwhile is here, but not read yet.
        silentMs += Math.min(now - countedTo, 2 * lookMs);
        countedTo = now;
        // No hello in all that time, or not a word: not a worker, or a dead or half-open connection.
        if (silentMs > quietMs) return socket.terminate();
        // Asked anew each time: somebody can have changed which proxies are believed (Admin → Network).
        if (id) {
          lineComesFrom(id, send, req.ip);
          tell(id);
        }
        // (Before its hello it is asked nothing.)
        if (id && ++n % LOOKS_PER_PING === 0) send({ type: 'ping' });
      }, lookMs);
    };
    watch(workerSocketTiming.identifyMs, HELLO_LOOK_MS);
    socket.on('close', () => {
      clearInterval(looks);
      if (id) detach(id, send);
    });
    socket.on('message', (raw: Buffer) => {
      // (It has been refused, and what it said after that still comes.)
      if (!id && socket.readyState !== 1) return;
      if (id && !leaving) heard();
      let m: WorkerToServer | null = null;
      try {
        m = JSON.parse(String(raw));
      } catch {}
      if (m?.type === 'hello') {
        const computer = whose(m);
        if (!computer) return;
        if (typeof m.serverUrl !== 'string' || !/^https?:\/\/\S+$/i.test(m.serverUrl)) {
          socket.close(4002, 'hello needs the server URL');
          return;
        }
        const { key: _key, proof: _proof, ...hello } = m;
        // Some proxies are told to name whom they stand for with each request, but not for WebSockets. Such a line has the proxy's address, and the port isn't
        // the worker's. (One that says no port counts as connected without a proxy, and so does a worker on the proxy's own computer that is.)
        const silentProxy = req.headers['x-forwarded-for'] === undefined && typeof m.port === 'number' && m.port !== remotePort;
        const keepsRuns = attach(computer, { ...hello, host: typeof m.host === 'string' ? m.host.slice(0, 120) : '', serverUrl: trimTrailingSlashes(m.serverUrl) }, send, (now) => (now ? socket.terminate() : socket.close(4003, 'replaced')), ip, localAddress, silentProxy);
        id = computer;
        tell(id);
        places.get(req)?.();
        heard();
        const { pingMs, quietMs } = keepsRuns ? workerSocketTiming.keeps : workerSocketTiming;
        watch(quietMs, pingMs / LOOKS_PER_PING);
        return;
      }
      if (!id) before(m);
      else if (m && typeof m.type === 'string') {
        if (m.type === 'goodbye') leaving = true;
        onWorkerMessage(id, m, send);
      }
    });
  };

  /**
   * The line of a worker by command. It authenticates with its pairing key in its first message (hello), not in the URL, so the key
   * never lands in proxy access logs; `?key=` is still accepted from 0.9.0/0.9.1 workers.
   */
  app.get<{ Querystring: { key?: string } }>('/workers/connect', { websocket: true, preValidation: async (req) => void places.set(req, enter(req, req.ip, 'command')) }, (socket, req) => {
    let w = req.query.key ? workerForKey(req.query.key) : null;
    const unknown = () => {
      socket.close(4001, 'unknown worker key');
      return null;
    };
    serve(socket, req, ({ key }) => {
      w ??= workerForKey(typeof key === 'string' ? key : null);
      return w && workerPaired(w.id) ? w.id : unknown();
    });
    // (Only now: it has a place until it has closed, and need not answer. So it is looked at like the others.)
    if (req.query.key && !w) unknown();
  });

  /** An approved computer knocks: from the home network, and by itself. Answers its address. */
  const approvedKnocks = (req: FastifyRequest): string => {
    try {
      return whoAsks(req).address;
    } catch (e) {
      refusedLine(req.ip, (e as Error).message);
      throw e;
    }
  };
  /**
   * The line of a computer that an administrator has approved. No key goes over it: it says who it is (`link`), the server proves itself first and says what that
   * computer is to it, and the computer's hello has its own proof (proof.ts). Close codes: 4000 not understood, or not proven; 4001 not known, or removed; 4009
   * another start of it is there; 4010 somebody has passed the line on; 4011 it speaks another version. From the hello on it is the same line as the other one.
   */
  app.get('/workers/link', { websocket: true, preValidation: async (req) => void places.set(req, enter(req, approvedKnocks(req), 'asks')) }, (socket, req) => {
    // (Asked at once, as in `serve`.)
    const { ip, socket: { localAddress, localPort } } = req;
    const keys = serverKeys();
    /** What the two have said to each other, with the computer's key as it was sent. */
    let said: { talk: Talk; key: string } | null = null;
    const refuse = (code: number, reason: string, why: string): null => {
      refusedLine(ip, why);
      socket.close(code, reason);
      return null;
    };
    const notUnderstood = (why: string) => refuse(4000, 'not understood', why);
    const notKnown = (state: string) => refuse(4001, state, state === 'removed' ? 'it has been removed' : 'this server doesn\'t know it');

    serve(socket, req, (hello) => {
      if (!said) return notUnderstood('it said hello before it said who it is');
      const { talk, key } = said;
      const computer = computerWithKey(key);
      if (!computer) return notKnown(standing(key));
      const startId = typeof hello.startId === 'string' ? hello.startId : '';
      if (!proves(workerSays(talk, startId), talk.worker, hello.proof)) return notUnderstood('it could not prove who it is');
      if (!startId || hello.oneAddress !== true) return notUnderstood('its hello lacks something');
      // (A longer one would be kept only in part, and the same start would count as another one when it comes again.)
      if (startId.length > LONGEST_TEXT) return notUnderstood('the name of its start is too long');
      if (isTaken(computer.id, startId)) return refuse(4009, 'taken', `${computer.name} is connected already, by another start of its program or from a copy of it`);
      if (throughSomebody(req, hello.port)) return refuse(4010, 'proxied', 'its line comes through another computer or a proxy that doesn\'t say so');
      return computer.id;
    }, (m) => {
      if (said || m?.type !== 'link' || typeof m.v !== 'number') return notUnderstood('it said something else than who it is');
      if (m.v !== JOIN_PROTOCOL) return refuse(4011, 'another version', 'it speaks another version of this');
      const address = addressOf(localAddress, localPort);
      // (A line that is closed already has no address. An unknown one proves nothing.)
      if (!isKey(m.key) || !isKey(m.nonce) || !address) return notUnderstood('it said something else than who it is');
      const bytes = (text: string) => Buffer.from(text, 'base64url');
      const talk: Talk = { serverId: serverId(), server: bytes(keys.publicKey), worker: bytes(m.key), workerNonce: bytes(m.nonce), serverNonce: crypto.randomBytes(32), address };
      said = { talk, key: m.key };
      const state = standing(m.key);
      const answer: ServerToWorker = {
        type: 'server', v: JOIN_PROTOCOL, id: talk.serverId, key: keys.publicKey, nonce: talk.serverNonce.toString('base64url'), address, state, proof: signed(serverSays(talk, state), keys.privateKey),
      };
      socket.send(JSON.stringify(answer));
      if (state !== 'known') notKnown(state);
    }, aboutOf);
  });

  /** The worker's Detect hardware report (too large for the socket). An approved computer sends it with a ticket, one by command with its key. */
  app.post<{ Body: { report?: HwDetectReport } }>('/workers/report', async (req) => {
    const { 'x-worker-ticket': ticket, 'x-worker-key': key } = req.headers;
    const id = takeTicket(ticket, 'report', req.ip, req.socket.remoteAddress) ?? workerForKey(typeof key === 'string' ? key : null)?.id;
    if (!id) throw unauthorized();
    const report = normaliseReport(req.body?.report);
    if (!report) throw badRequest('report expected');
    saveReport(id, report);
    offerDevices(id);
    return { ok: true };
  });

  /**
   * The test of a worker's line (services/workers/line.ts), each way with a ticket: random bytes, for as long as the worker takes them, and how fast its own
   * have come. That is answered while it is still sending. It ends the request when it has heard it: a line that is closed here first could take the
   * answer along.
   */
  app.get('/workers/line', async (req, reply) => {
    serveTest(req.headers['x-worker-ticket'], req.ip, reply.raw);
    return reply.header('Content-Type', 'application/octet-stream').header('Content-Length', lineTiming.maxBytes).header('Cache-Control', 'no-store').send(testBytes(lineTiming.maxBytes));
  });
  app.put('/workers/line', async (req, reply) => {
    serveTest(req.headers['x-worker-ticket'], req.ip, reply.raw);
    return { mbps: await arrives(req.raw) };
  });

  /** The job whose run is at work. Throws when there is none, and when the request doesn't come from where its worker is (jobAccess). */
  const jobOf = (req: FastifyRequest<{ Params: { token: string } }>) => {
    const job = jobAccess(req.params.token, req.ip, req.socket.remoteAddress);
    if (!job) throw notFound('No such job');
    return job;
  };
  /**
   * A job's input file, with range requests (ffmpeg seeks in it). The converter there often doesn't say that an answer
   * failed or broke off, so its run is told here. (416: it looked past the end of the file.)
   */
  const watchSource = async (req: FastifyRequest<{ Params: { token: string } }>, reply: FastifyReply, payload: unknown) => {
    let job: ReturnType<typeof jobOf>;
    try {
      job = jobOf(req);
    } catch (e) {
      if (!(payload instanceof fs.ReadStream)) return payload;
      // Its run has ended while the file was being opened, or its worker is somewhere else by now.
      payload.destroy();
      throw e;
    }
    const lost = () => void (job.run.sourceLost = true);
    // (A file outside the folders this server serves from is there all the same.)
    if (reply.statusCode >= 400 && reply.statusCode !== 416 && confinedPath(job.input)) lost();
    if (payload instanceof fs.ReadStream) {
      // The worker reads on where it was broken off, and this time it gets the film. (An older one's converter takes the place where
      // it was broken off for the end of the film, whatever it is sent after that.)
      if (job.run.outlivesLine) job.run.sourceLost = false;
      payload.once('error', lost);
      job.run.sends(payload);
      filmGoesOut(job.run, job.input, payload, Number(/^bytes (\d+)-/.exec(String(reply.getHeader('content-range')))?.[1] ?? 0));
    }
    return payload;
  };
  app.get<{ Params: { token: string } }>('/workers/media/:token', { onSend: watchSource }, async (req, reply) => {
    const job = jobOf(req);
    return sendFileRange(req, reply, job.input, MIME[path.extname(job.input).toLowerCase()] ?? 'application/octet-stream');
  });

  /** HLS output from the worker (playlist, segments, init): written atomically into the job folder, or thrown away. */
  const upload = async (req: { params: { token: string; file: string }; body: unknown; raw: Readable; ip: string; socket: Socket }) => {
    const job = uploadAccess(req.params.token, req.ip, req.socket.remoteAddress);
    if (!job) throw notFound('No such job');
    if (!OUTPUT_FILE.test(req.params.file)) throw badRequest('Not an HLS output file');
    const body = req.body && typeof (req.body as Readable).pipe === 'function' ? (req.body as Readable) : req.raw;
    await job.run.receive(req.params.file, body, (u) => store(u, job.outDir, job.run));
    return { ok: true };
  };
  let uploads = 0;
  const store = async (upload: Upload, dir: string, run: RemoteProcess) => {
    const { file, body } = upload;
    const dest = path.join(dir, run.film?.nameFor(file) ?? file);
    // A name of its own for each: the last run and the present one can send the same part at the same time.
    const part = `${dest}.${++uploads}.part`;
    run.unwanted(upload);
    // Read the whole upload at once, then write it. ffmpeg closes its connection right after the last chunk without
    // waiting for the answer; with a file stream applying backpressure the rest of the body was still unread then, and
    // Node dropped it as "aborted" (verified with ffmpeg 6.1's HLS PUT). A segment is a few MB. One that nobody wants is
    // read to its end like the others, but not kept.
    let size = 0;
    try {
      await new Promise<void>((resolve, reject) => {
        body.on('data', (d: Buffer) => {
          run.heard(upload);
          pieceComesIn(run, d.length);
          size += d.length;
          if (size > uploadLimit(file)) {
            reject(Object.assign(new Error('Upload too large'), { statusCode: 413 }));
            body.destroy();
          } else if (!upload.unwanted) upload.chunks.push(d);
        });
        body.on('end', () => resolve());
        body.on('error', reject);
      });
    } catch (e) {
      if ((e as { statusCode?: number }).statusCode) throw e;
      throw badRequest(`Upload of ${file} did not finish`);
    }
    // Asked again before each step: its run can end meanwhile, and another one can have made the part.
    if (!run.unwanted(upload)) {
      const content = Buffer.concat(upload.chunks, size);
      try {
        await fs.promises.writeFile(part, content);
        // (The name at once after the question, or two uploads of one part could both get "it isn't there".)
        if (!run.unwanted(upload)) {
          fs.renameSync(part, dest);
          run.arrived(upload);
        }
      } catch (e) {
        // On a full disk the half that got there would only take up room.
        await fs.promises.rm(part, { force: true }).catch(() => {});
        throw noRoom(e) ? Object.assign(e as Error, { statusCode: 507 }) : e;
      }
      if (!upload.unwanted && file === 'ff.m3u8') run.list = content.toString();
    }
    if (upload.unwanted) {
      await fs.promises.rm(part, { force: true }).catch(() => {});
      log.debug(`${file} of run ${run.jobId} thrown away: ${upload.unwanted}`);
    } else if (run.exited) log.debug(`${file} of run ${run.jobId} kept, although it came after the run's end`);
  };
  app.put<{ Params: { token: string; file: string } }>('/workers/out/:token/:file', { bodyLimit: 1024 * 1024 * 1024 }, async (req) => upload(req as any));
  app.post<{ Params: { token: string; file: string } }>('/workers/out/:token/:file', { bodyLimit: 1024 * 1024 * 1024 }, async (req) => upload(req as any));
  app.delete<{ Params: { token: string; file: string } }>('/workers/out/:token/:file', async (req) => {
    const job = jobOf(req);
    if (!OUTPUT_FILE.test(req.params.file)) throw badRequest('Not an HLS output file');
    await fs.promises.rm(path.join(job.outDir, job.run.film?.nameFor(req.params.file) ?? req.params.file), { force: true });
    return { ok: true };
  });

  /* ---------------------------- admin side ---------------------------- */

  app.get('/admin/workers', async (req): Promise<TranscodeWorkerInfo[]> => {
    requireAdmin(req);
    return listWorkers().map(withCards);
  });

  /**
   * Pair a new worker. Its key lets a computer read the films it converts, so an administrator signed in on a device makes
   * it, and Activity says who and for which worker. The key is only ever shown in this answer.
   */
  app.post<{ Body: { name?: string } }>('/admin/workers', async (req): Promise<CreatedTranscodeWorker> => {
    const { user } = requireAdminDevice(req);
    const created = createWorker(String(req.body?.name ?? ''));
    logActivity('worker.pair', `${user.displayName} paired the worker ${created.worker.name}`, { userId: user.id, userName: user.displayName, severity: 'warning' });
    return { ...created, worker: withCards(created.worker) };
  });

  /** Removed meanwhile, in another window or in the app. (With a code of its own, by which the pages say it in the viewer's language.) */
  const notPaired = () => new HttpError(404, 'No such worker', 'worker_unknown');

  /**
   * Rename a worker, choose whether it is to help, pause it or let it go on: what isn't given stays as it is, and so does all of it when
   * it can't be paused.
   */
  app.patch<{ Params: { id: string }; Body: { name?: string; use?: UseIt; paused?: boolean } }>('/admin/workers/:id', async (req): Promise<TranscodeWorkerInfo> => {
    requireAdmin(req);
    const { id } = req.params;
    const { name, use, paused } = req.body ?? {};
    if (!workerPaired(id)) throw notPaired();
    if (use !== undefined && !isUse(use)) throw badRequest('use: auto, busy or never expected');
    if (paused !== undefined) {
      if (typeof paused !== 'boolean') throw badRequest('paused: true or false expected');
      if (!workerOnline(id)) throw new HttpError(409, 'The worker is offline', 'worker_offline');
      if (!pauseWorker(id, paused)) throw new HttpError(409, 'This worker is too old to be paused: update Vibe on that computer', 'worker_too_old');
    }
    if (typeof name === 'string') renameWorker(id, name);
    if (use !== undefined) setUse(id, use);
    return withCards(listWorkers().find((w) => w.id === id)!);
  });

  /** Remove a worker. Activity says who and which one. */
  app.delete<{ Params: { id: string } }>('/admin/workers/:id', async (req) => {
    const { user } = requireAdmin(req);
    const { id } = req.params;
    const name = workerName(id);
    if (!deleteWorker(id)) throw notPaired();
    logActivity('worker.remove', `${user.displayName} removed the computer ${name}`, { userId: user.id, userName: user.displayName });
    return { ok: true };
  });

  /** Ask the worker to run Detect hardware; its report arrives a minute or so later. */
  app.post<{ Params: { id: string } }>('/admin/workers/:id/detect', async (req) => {
    requireAdmin(req);
    if (!workerPaired(req.params.id)) throw notPaired();
    if (!requestDetection(req.params.id)) throw new HttpError(400, 'The worker is offline', 'worker_offline');
    return { ok: true };
  });

  /** Ask a computer to come to this server's version, also when nothing is updated by itself. How far it is stands in `update` of its TranscodeWorkerInfo. */
  app.post<{ Params: { id: string } }>('/admin/workers/:id/update', async (req) => {
    requireAdmin(req);
    const { id } = req.params;
    if (!workerPaired(id)) throw notPaired();
    if (!workerOnline(id)) throw new HttpError(409, 'The worker is offline', 'worker_offline');
    if (!pressUpdate(id)) throw new HttpError(409, 'This worker has this version already, or can\'t update itself', 'worker_cant_update');
    return { ok: true };
  });
}
