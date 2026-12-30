import { USER_AGENT } from '../util/userAgent.js';
import { clientReport, type ClientReport } from '../services/clientLog.js';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { CONVERTER_HEADER, type DownloadQuality, type PlaybackPrepareRequest, type PlaybackRequest, type ProgressReport } from '@mediamax/shared';
import { db } from '../db.js';
import { clientHints, requireAdmin, requireUser, remoteAddr, requireActingUser } from '../http.js';
import { countEncoders } from '../services/conversionLimit.js';
import { assertRemoteAllowed, preparePlayback, remoteInputArgs, reclaimWarmTranscodes, encoderLoad, getSession, listSessions, partAsked, sessionProgress, sessionSeeked, startPlayback, stopSession, touchSession, type AskedPart, type PlaySession } from '../services/playback.js';
import { revokeSourceSession, sourceHeartbeat } from '../services/sourceSessions.js';
import { assertCanSee } from '../services/items.js';
import { liveChannelStillAllowed, liveJobBySession } from '../services/livetv/livetv.js';
import { assertWatchingAllowed } from '../services/parental.js';
import { badRequest, forbidden, notFound, HttpError } from '../util/errors.js';
import { getSettings } from '../services/settings.js';
import { spawn } from 'node:child_process';
import { config } from '../config.js';
import { assertPublicUrl, safeFetch } from '../util/net.js';
import { REMOTE_PROTOCOLS, parseJson } from '../util/misc.js';
import { logActivity } from '../services/activity.js';
import { events } from '../services/events.js';
import { renditionRequest, segmentName, type SegmentName } from '../services/abr.js';
import { filmWork, pollDelay } from '../services/transcoder.js';
import { otherConversion, softwareTarget } from '../services/gpuSelect.js';
import { confinedPath } from '../util/servablePaths.js';
import { doviMasterForJob } from '../services/dovi.js';
import { serveSubtitle } from './streaming.js';
import { byteRange } from '../util/byteRange.js';
import { userT } from '../services/translate.js';
import { meterResponse, recordSent, segmentRequested, segmentSending } from '../services/throughput.js';
import { ffmpegInput, isUntrustedMedia, verifyRemoteMediaSig } from '../services/untrustedMedia.js';
import { isPlainMedia, PROBE_WINDOW } from '../util/sniff.js';

const MIME: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', ts: 'video/mp2t', m2ts: 'video/mp2t', avi: 'video/x-msvideo',
  mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic',
};

/**
 * Serve a file with Range support. Only files inside a folder the server serves from (servablePaths, plus
 * `extraRoots`); asynchronous stat, so media on a sleeping NAS doesn't hold up other requests.
 */
export async function sendFileRange(req: FastifyRequest, reply: FastifyReply, requested: string, mime: string, download?: string, extraRoots: string[] = []) {
  const file = confinedPath(requested, extraRoots);
  if (!file) throw notFound('File is missing from disk');
  const stat = await fs.promises.stat(file).catch(() => null);
  if (!stat?.isFile()) throw notFound('File is missing from disk');
  const size = stat.size;
  // One whole second for the header and If-Range: stat.mtime is rounded to the millisecond, sometimes into the next second.
  const modifiedMs = Math.floor(stat.mtimeMs / 1000) * 1000;
  reply.header('Accept-Ranges', 'bytes').header('Content-Type', mime).header('Cache-Control', 'private, max-age=3600');
  reply.header('Last-Modified', new Date(modifiedMs).toUTCString());
  if (download) reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(download)}`);
  // Range only applies to GET. No ETag is issued, so an ETag If-Range cannot match.
  const ifRange = req.headers['if-range'];
  const matches = ifRange === undefined || (
    typeof ifRange === 'string' && !ifRange.startsWith('"') && !ifRange.startsWith('W/') &&
    Date.parse(ifRange) === modifiedMs
  );
  const range = req.method === 'GET' && matches ? byteRange(req.headers.range, size) : null;
  if (range === 'unsatisfiable') {
    reply.status(416).header('Content-Range', `bytes */${size}`);
    return reply.send();
  }
  if (range) {
    const { start, end } = range;
    reply.status(206).header('Content-Range', `bytes ${start}-${end}/${size}`).header('Content-Length', end - start + 1);
    return reply.send(fs.createReadStream(file, { start, end }));
  }
  reply.header('Content-Length', size);
  // An empty stream preserves Fastify's explicit Content-Length; send() would replace it with zero.
  if (req.method === 'HEAD') return reply.send(Readable.from([]));
  return reply.send(fs.createReadStream(file));
}

/** One audio or video media type, optionally with parameters (no lists, no other types). */
export const SAFE_MEDIA_TYPE = /^(video|audio)\/[\w.+-]{1,100}(\s*;[^,]{0,200})?$/i;

/**
 * The body of an untrusted remote file for FFmpeg: the probe window is read first and must be plain audio/video (no
 * DASH/HLS manifest that would send FFmpeg to other URLs), then the rest streams through unchanged.
 */
async function plainMediaBody(body: ReadableStream<Uint8Array>): Promise<Readable> {
  const reader = body.getReader();
  const head: Uint8Array[] = [];
  let n = 0;
  let done = false;
  while (n < PROBE_WINDOW) {
    const r = await reader.read();
    if (r.done) {
      done = true;
      break;
    }
    head.push(r.value);
    n += r.value.byteLength;
  }
  if (!isPlainMedia(Buffer.concat(head))) {
    await reader.cancel().catch(() => undefined);
    throw notFound('Not an audio or video file');
  }
  return Readable.from((async function* () {
    yield* head;
    if (done) return;
    for (;;) {
      const r = await reader.read();
      if (r.done) return;
      yield r.value;
    }
  })());
}

/** Proxy a remote (IPTV) file preserving Range semantics, without exposing provider credentials. */
async function proxyRemote(req: FastifyRequest, reply: FastifyReply, url: string, userAgent: string, mime: string, untrusted = false, forFfmpeg = false) {
  const headers: Record<string, string> = { 'User-Agent': userAgent };
  if (req.headers.range) headers.Range = req.headers.range;
  const ctrl = new AbortController();
  req.raw.on('close', () => ctrl.abort());
  const res = untrusted ? await safeFetch(url, { headers, signal: ctrl.signal }) : await fetch(url, { headers, signal: ctrl.signal, redirect: 'follow' });
  if (!res.ok && res.status !== 206) throw notFound(`Provider returned ${res.status}`);
  // FFmpeg probes the start of the file; later ranges (seeks) are only ever read as the container it chose.
  const fromStart = !/^bytes=0*[1-9]/.test(String(req.headers.range ?? '').trim());
  const body = forFfmpeg && fromStart && res.body ? await plainMediaBody(res.body as ReadableStream<Uint8Array>) : null;
  reply.status(res.status);
  for (const h of ['content-length', 'content-range', 'accept-ranges']) {
    const v = res.headers.get(h);
    if (v) reply.header(h, v);
  }
  // The remote's type only when it is one plain media type ("video/mp4, text/html" renders as HTML in browsers), and
  // never anything a browser would run: the body is someone else's content served from this origin.
  const remoteType = res.headers.get('content-type')?.trim() ?? '';
  reply.header('Content-Type', SAFE_MEDIA_TYPE.test(remoteType) ? remoteType : mime);
  reply.header('Content-Security-Policy', "sandbox; default-src 'none'");
  reply.header('X-Content-Type-Options', 'nosniff');
  return reply.send(body ?? (res.body ? Readable.fromWeb(res.body as any) : ''));
}


const QUALITY: Record<string, { height: number; bitrate: number }> = {
  '1080p': { height: 1080, bitrate: 8000 },
  '720p': { height: 720, bitrate: 4000 },
  '480p': { height: 480, bitrate: 1500 },
};

/**
 * Stream a device-friendly H.264/AAC MP4 (fragmented, so it can be written while encoding).
 * Used by mobile apps for offline downloads of files their platform can't play (e.g. MKV on iOS).
 */
/** Active converted downloads, counted against the transcoding limit (global + per user). */
const activeConversions = new Map<string, number>();
const conversionTotal = () => [...activeConversions.values()].reduce((a, b) => a + b, 0);
countEncoders('downloads', conversionTotal);

async function convertedDownload(req: FastifyRequest, reply: FastifyReply, m: Record<string, any>, baseName: string, quality: string, userId: string) {
  const q = QUALITY[quality];
  // Remote input: same rules as streaming it (network protocols only, never file:/concat: from a playlist). Podcast
  // feeds are user-supplied: their media goes through the SSRF guard (services/untrustedMedia.ts).
  if (!m.path && isUntrustedMedia(m.item_id)) await assertPublicUrl(m.remote_url);
  const input: string = ffmpegInput(m)!;
  const inputArgs = m.path ? ['-i', input] : [...remoteInputArgs(m), ...REMOTE_PROTOCOLS, '-i', input];
  const max = getSettings().transcoding.maxConcurrent;
  reclaimWarmTranscodes(encoderLoad() + 1);
  if (encoderLoad() >= max) throw new HttpError(503, 'The server is busy converting other media. Try again shortly or download the original file.', 'transcoder_busy');
  if ((activeConversions.get(userId) ?? 0) >= 2) throw new HttpError(429, 'You already have 2 converted downloads in progress.', 'too_many');
  activeConversions.set(userId, (activeConversions.get(userId) ?? 0) + 1);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const n = (activeConversions.get(userId) ?? 1) - 1;
    if (n <= 0) activeConversions.delete(userId);
    else activeConversions.set(userId, n);
  };
  const isAudio = !m.video_codec;
  // A song's embedded cover is a picture stream (not a video_codec): mapped as video it made ffmpeg fail ("Could not
  // find tag for codec h264"), so every converted song with a cover failed to download. Songs keep only their sound.
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...inputArgs, ...(isAudio ? ['-map', '0:a:0', '-vn'] : ['-map', '0:v:0?', '-map', '0:a:0?']), '-sn', '-map_metadata', '0'];
  if (isAudio) {
    // Fragmented MP4 (empty_moov, duration=0) fails or stalls local file:// AVPlayer playback on iOS when offline.
    // Songs encode quickly and are small, so write a standard faststart M4A with real duration and Content-Length.
    let work: string;
    try {
      work = fs.mkdtempSync(path.join(config.cacheDir, 'download-'));
    } catch (err) {
      release();
      throw err;
    }
    const tmp = path.join(work, 'song.m4a');
    const cleanup = () => fs.rm(work, { recursive: true, force: true }, () => {});
    args.push('-y', '-c:a', 'aac', '-ac', '2', '-b:a', '160k', '-movflags', '+faststart', '-f', 'ipod', tmp);
    try {
      await new Promise<void>((resolve, reject) => {
        const p = spawn(config.ffmpeg, args, { stdio: ['ignore', 'ignore', 'ignore'] });
        const abort = () => {
          p.kill('SIGKILL');
          reject(new HttpError(499, 'The listener went away', 'client_closed'));
        };
        req.raw.once('close', abort);
        p.on('error', (err) => {
          req.raw.off('close', abort);
          reject(err);
        });
        p.on('close', (code, signal) => {
          req.raw.off('close', abort);
          if (code === 0) resolve();
          else reject(new Error(`The conversion stopped (ffmpeg ${code ?? signal})`));
        });
      });
    } catch (err) {
      release();
      cleanup();
      throw err;
    }
    release();
    const stat = fs.statSync(tmp);
    const stream = fs.createReadStream(tmp);
    stream.once('close', cleanup);
    stream.once('error', cleanup);
    reply.header('Content-Type', 'audio/mp4')
      .header('Content-Length', String(stat.size))
      .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${baseName} - ${quality}.m4a`)}`)
      .header('Cache-Control', 'no-store');
    if (m.duration_ms) reply.header('X-Kinora-Duration-Ms', String(m.duration_ms)).header('X-MediaMax-Duration-Ms', String(m.duration_ms));
    return reply.send(stream);
  }
  const copyVideo = m.video_codec === 'h264' && (m.height ?? 0) <= q.height && (m.bitrate ?? Infinity) <= q.bitrate * 1.5;
  if (copyVideo) args.push('-c:v', 'copy');
  else args.push('-vf', `scale=-2:'min(${q.height},ih)',format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', `${q.bitrate}k`, '-maxrate', `${q.bitrate}k`, '-bufsize', `${q.bitrate * 2}k`, '-profile:v', 'high');
  args.push('-c:a', 'aac', '-ac', '2', '-b:a', '160k', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
  const p = spawn(config.ffmpeg, args, { stdio: ['ignore', 'pipe', 'ignore'] });
  // No Content-Length, so the end of the response is the end of the file: it ends only when ffmpeg finished cleanly.
  // A failed run (the source dropped, the process killed) breaks the transfer, or the app keeps a cut-off film.
  const out = new PassThrough();
  p.stdout.pipe(out, { end: false });
  if (!copyVideo) {
    // (HDR isn't tone-mapped here, and that is what makes it more work. Nor is an interlaced film deinterlaced: it keeps as many pictures as it has.)
    const work = filmWork({
      sourceWidth: m.width, sourceHeight: m.height, sourceKbps: m.bitrate, videoRange: parseJson(m.video_range, null), fieldOrder: 'progressive', hdr: false, maxHeight: q.height, preset: 'veryfast',
    }, softwareTarget());
    // (It stands still while the app takes nothing.)
    const over = otherConversion('local:cpu', () => !out.writableNeedDrain, work);
    p.once('exit', over).once('error', over);
  }
  p.on('close', (code, signal) => (code === 0 ? out.end() : out.destroy(new Error(`The conversion stopped (ffmpeg ${code ?? signal})`))));
  p.on('exit', release);
  p.on('error', (err) => {
    release();
    out.destroy(err);
  });
  req.raw.on('close', () => {
    p.kill('SIGKILL');
    release();
  });
  reply.header('Content-Type', 'video/mp4')
    .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${baseName} - ${quality}.mp4`)}`)
    .header('Cache-Control', 'no-store');
  if (m.duration_ms) reply.header('X-Kinora-Duration-Ms', String(m.duration_ms)).header('X-MediaMax-Duration-Ms', String(m.duration_ms));
  return reply.send(out);
}

/** Direct play of one media file (or a provider's remote file), with Range support. */
export async function serveDirect(req: FastifyRequest<{ Params: { mediaId: string }; Querystring: { session?: string } }>, reply: FastifyReply) {
  const { user } = requireUser(req);
  assertRemoteAllowed(user, remoteAddr(req));
  const m = db.get('SELECT * FROM media WHERE id = ?', req.params.mediaId);
  if (!m) throw notFound('Media not found');
  assertCanSee(user, m.item_id);
  // Direct play outside the viewing schedule (downloads for offline use are not playback and stay allowed).
  assertWatchingAllowed(user);
  if (req.query.session) {
    const s = getSession(req.query.session);
    if (s?.ctx.user.id === user.id && s.mediaId === m.id) {
      touchSession(s.id);
      if (req.method === 'GET') meterResponse(s.id, reply.raw);
    }
  }
  const mime = MIME[(m.container ?? path.extname(m.path ?? '').slice(1)).toLowerCase()] ?? 'application/octet-stream';
  if (m.path) {
    return sendFileRange(req, reply, m.path, mime);
  }
  const ua = db.get<{ user_agent: string | null }>('SELECT s.user_agent FROM live_sources s JOIN libraries l ON l.source_id = s.id JOIN items i ON i.library_id = l.id WHERE i.id = ?', m.item_id)?.user_agent;
  return proxyRemote(req, reply, m.remote_url, ua || USER_AGENT, mime, isUntrustedMedia(m.item_id));
}

/** A part of a converted film, and the stretch of the film in it (ms). `header`: only the header that goes with it. */
interface FilmPart extends AskedPart { from: number; until: number; header: boolean }

/**
 * The part of a converted film (PlaySession.hand) that a file of its stream is, or is the header of; null: there is no such
 * part. Its place comes from its number and the part length this conversion was started with.
 */
function filmPart(s: PlaySession, { quality, n: part, kind }: SegmentName): FilmPart | null {
  if (!s.hand || !s.job) return null;
  const header = kind === 'header';
  if (header ? !s.job.headerPerPart : kind !== s.job.segmentExt) return null;
  if (s.abr ? quality === null || !s.abr.rendition(quality) : quality !== null) return null;
  const partMs = s.job.segmentSeconds * 1000;
  const endMs = s.job.opts.durationSec! * 1000;
  const from = part * partMs;
  return from < endMs ? { part, quality, from, until: Math.min(from + partMs, endMs), header } : null;
}

/**
 * Send a segment file, noting when it starts going out and its size (Admin → Overview's rate and connection speed), and,
 * for a part of a converted film, when all of it has gone out: before that the player doesn't have it in hand. `name`: what it
 * was asked for as. The header of one part is no film, and says nothing about the speed: its part is on its way beside it.
 */
function metered(reply: FastifyReply, s: PlaySession, file: string, name: SegmentName | null = null, part: FilmPart | null = null) {
  let bytes = 0;
  try {
    bytes = fs.statSync(file).size;
  } catch {
    /* createReadStream reports it */
  }
  if (name?.kind === 'header') recordSent(s.id, bytes);
  else segmentSending(s.id, bytes);
  // Closed half-way there is no 'finish'. Nor when the file can't be read to its end, or else another status than 200.
  if (part && !part.header) {
    reply.raw.once('finish', () => {
      if (reply.raw.statusCode === 200) s.hand?.sent(part.from, part.until);
    });
  }
  return fs.createReadStream(file);
}

/** HLS playlists and segments of a playback session (Vibe's own players, Live TV, and the Jellyfin apps). */
export async function serveHls(req: FastifyRequest<{ Params: { sessionId: string; file: string } }>, reply: FastifyReply) {
  const a = requireUser(req);
  const s = getSession(req.params.sessionId);
  // A distinct code: players start a new session at the same position rather than give up.
  if (!s) throw new HttpError(404, 'Playback session has ended', 'session_ended');
  if (s.ctx.user.id !== a.user.id) throw forbidden();
  // Permissions can change after playback starts, or the client can move off the home network.
  assertRemoteAllowed(a.user, remoteAddr(req));
  if (s.itemId) assertCanSee(a.user, s.itemId);
  if (s.channelId) liveChannelStillAllowed(a.user, s.channelId);
  // A viewing window ended: no more segments (the reaper stops the session itself within 30 s).
  assertWatchingAllowed(a.user);
  touchSession(s.id);
  const file = req.params.file;
  // The next segment asked for: the previous one has downloaded (its connection-speed sample). Not the header of one: that can
  // also come right after its segment, which has only just begun to go out then.
  const name = segmentName(file);
  if (name && name.kind !== 'header') segmentRequested(s.id);
  // Only GET: HEAD comes through here too, and brings the player nothing.
  const part = name && req.method === 'GET' ? filmPart(s, name) : null;
  if (part) partAsked(s, part);
  // A bearer header produces a newly timed media token on each request. HLS requires the URI
  // of an already-listed segment to stay fixed across playlist reloads (RFC 8216 §6.3.4).
  // Keep the original signed media token only for its own device. A different device on the
  // same account, or a media-only link, must keep its own credentials and expiry.
  const mediaToken = !a.viaUrlToken && a.deviceRowId === s.ctx.deviceRowId ? s.ctx.token : a.token;
  const q = `?token=${encodeURIComponent(mediaToken)}`;
  // A player that skips or stops closes the connection of a part it still waits for: then nobody waits for it any more.
  const gone = new AbortController();
  if (reply.raw.destroyed) gone.abort();
  reply.raw.on('close', () => {
    if (!reply.raw.writableFinished) gone.abort();
  });
  // Adaptive transcode: master playlist of renditions + per-rendition playlists/segments (abr.ts).
  if (s.abr) {
    if (s.state === 'buffering' && file.endsWith('.m3u8')) s.state = 'playing';
    if (file === 'master.m3u8') {
      reply.header('Cache-Control', 'no-cache').type('application/vnd.apple.mpegurl');
      return s.abr.master(q);
    }
    const r = await renditionRequest(s.abr, file, q, gone.signal);
    if (!r) throw notFound();
    if (r.kind === 'playlist') {
      reply.header('Cache-Control', 'no-cache').type('application/vnd.apple.mpegurl');
      return r.body;
    }
    reply.type(r.type).header('Cache-Control', 'private, max-age=600');
    // The player chooses the size. It sees that it runs short, but only from here whether that is because of the converter.
    const word = part && !part.header && s.abr.converterWord(part.quality!);
    if (word) reply.header(CONVERTER_HEADER, word);
    return metered(reply, s, r.path, name, part);
  }
  const job = s.job ?? liveJobBySession.get(s.id);
  if (!job) throw notFound('No stream for this session');
  // A live channel that could not be reconnected: say so, so the player starts the channel afresh instead of
  // reloading a playlist that will never move again.
  if (job.opts.mode === 'live' && job.opts.liveResume && job.ended) throw new HttpError(410, 'The live stream has ended', 'stream_ended');
  reply.header('Cache-Control', 'no-cache');
  // Dolby Vision remux: a real master playlist (DV CODECS / SUPPLEMENTAL-CODECS / VIDEO-RANGE) over ffmpeg's media playlist.
  if (file === 'master.m3u8' && job.opts.mode === 'remux' && job.opts.dolbyVision) {
    reply.type('application/vnd.apple.mpegurl');
    if (s.state === 'buffering') s.state = 'playing';
    return doviMasterForJob(job.opts.dolbyVision, () => job.initSegment(), `stream.m3u8${q}`);
  }
  if (file.endsWith('.m3u8')) {
    // The same header reply.type() sets, spelled so code scanning sees a playlist, not a page, is sent (CodeQL's
    // Fastify model reads reply.header but not reply.type). The body is numbers, fixed text and the signed token.
    reply.header('Content-Type', 'application/vnd.apple.mpegurl');
    if (s.state === 'buffering') s.state = 'playing';
    // Unknown duration (a provider film that could not be probed): ffmpeg's growing playlist, not a one-segment VOD.
    if (job.opts.mode === 'transcode' && !job.opts.durationSec) {
      await job.waitForPlaylist();
      return job.rewrittenPlaylist(q);
    }
    if (job.opts.mode === 'transcode') return job.vodPlaylist(q);
    if (job.opts.mode === 'live') {
      // Two segments in hand before a player gets the first playlist (TranscodeJob.waitForPlaylist).
      await job.waitForPlaylist(30000, 2 * job.segmentSeconds);
      return job.rewrittenPlaylist(q);
    }
    // Remux: serve ffmpeg's event playlist.
    await job.waitForPlaylist();
    return job.rewrittenPlaylist(q);
  }
  if (file === 'init.mp4' && job.segmentType === 'fmp4') {
    const initPath = await job.initSegment(undefined, gone.signal);
    reply.type('video/mp4').header('Cache-Control', 'private, max-age=600');
    return metered(reply, s, initPath);
  }
  if (!name || name.quality !== null) throw notFound();
  const { n, kind } = name;
  if (kind === 'header') {
    const headerPath = await job.partHeader(n, undefined, gone.signal);
    reply.type('video/mp4').header('Cache-Control', 'private, max-age=600');
    return metered(reply, s, headerPath, name, part);
  }
  if (kind !== job.segmentExt) throw notFound();
  let segPath: string;
  if (job.opts.mode === 'transcode') segPath = await job.waitForSegment(n, undefined, gone.signal);
  else {
    // Remux: without this the throttle measured "ahead" from segment 0 and could pause ffmpeg for good.
    if (job.opts.mode === 'remux') job.requested(n);
    segPath = job.segmentPath(n);
    // Live: a segment older than the playlist will not come back; a 404 now lets the player reload and carry on.
    if (job.opts.mode === 'live' && job.liveSegmentGone(n)) throw notFound('Segment not available');
    const t0 = Date.now();
    const deadline = t0 + 20000;
    while (!fs.existsSync(segPath) && Date.now() < deadline && !job.killed) await new Promise((r) => setTimeout(r, pollDelay(Date.now() - t0)));
    if (!fs.existsSync(segPath)) throw notFound('Segment not available');
  }
  reply.type(job.segmentType === 'fmp4' ? 'video/mp4' : 'video/mp2t').header('Cache-Control', 'private, max-age=600');
  return metered(reply, s, segPath, name, part);
}

export default async function playbackRoutes(app: FastifyInstance) {
  // The apps' own problem reports, into the server log (services/clientLog.ts).
  app.post<{ Body: ClientReport }>('/client-log', async (req, reply) => {
    clientReport(requireUser(req), req.body ?? {});
    return reply.code(204).send();
  });
  app.post<{ Params: { itemId: string }; Body: PlaybackRequest }>('/playback/:itemId', async (req) => startPlayback(requireUser(req), req.params.itemId, req.body ?? {}, remoteAddr(req), clientHints(req)));
  // Instant play: decide now and start remux / transcode jobs early (no session, history or stream-limit use).
  app.post<{ Params: { itemId: string }; Body: PlaybackPrepareRequest }>('/playback/:itemId/prepare', async (req) => preparePlayback(requireUser(req), req.params.itemId, req.body ?? {}, remoteAddr(req)));

  app.post<{ Params: { sessionId: string }; Body: ProgressReport }>('/playback/sessions/:sessionId/progress', async (req) => {
    const b = req.body ?? ({} as ProgressReport);
    const ctx = requireUser(req);
    if (b.seeked === true) return sessionSeeked(ctx, req.params.sessionId, b);
    // A source-plugin stream's player (sourceSessions.ts): the token's session, registered again if it ended while the
    // stream plays on; the answer names the session to use from now on. An expired token reports as before.
    if (typeof b.sourceToken === 'string') {
      try {
        const state = b.state === 'paused' || b.state === 'stopped' ? b.state : 'playing';
        const durationMs = typeof b.durationMs === 'number' && Number.isFinite(b.durationMs) ? b.durationMs : undefined;
        return sourceHeartbeat(ctx, b.sourceToken, { positionMs: Number(b.positionMs) || 0, durationMs, state, subtitleIndex: b.subtitleIndex }, remoteAddr(req));
      } catch (e) {
        if (!(e instanceof HttpError && e.statusCode === 404)) throw e;
      }
    }
    const durationMs = typeof b.durationMs === 'number' && Number.isFinite(b.durationMs) && b.durationMs > 0 ? b.durationMs : undefined;
    return sessionProgress(ctx, req.params.sessionId, b.positionMs, b.state ?? 'playing', durationMs, b.subtitleIndex, typeof b.itemId === 'string' ? b.itemId : undefined, { stalls: b.stalls, stallMs: b.stallMs, playbackRate: b.playbackRate });
  });

  app.delete<{ Params: { sessionId: string } }>('/playback/sessions/:sessionId', async (req) => {
    const a = requireActingUser(req);
    const s = getSession(req.params.sessionId);
    if (s && s.ctx.user.id !== a.user.id && !a.user.isAdmin) throw forbidden();
    stopSession(req.params.sessionId);
    return { ok: true };
  });

  app.get('/sessions', async (req) => {
    requireAdmin(req);
    return listSessions();
  });

  app.delete<{ Params: { id: string }; Querystring: { reason?: string } }>('/sessions/:id', async (req) => {
    const a = requireAdmin(req);
    const s = getSession(req.params.id);
    if (!s) throw notFound('Session not found');
    stopSession(req.params.id, req.query.reason || userT(s.ctx.user)('server.playback.stoppedByAdmin'));
    // A source-plugin stream's token stops playing too (else its next byte request would start a new session).
    revokeSourceSession(req.params.id);
    logActivity('session.kill', `Stopped ${s.ctx.user.displayName}'s stream of ${s.title}`, { userId: a.user.id, userName: a.user.displayName, severity: 'warning' });
    return { ok: true };
  });

  /** Admin remote control of a stream, like Emby's dashboard: pause / resume, or show a message on the device. */
  app.post<{ Params: { id: string }; Body: { action?: string; text?: string; header?: string; timeoutMs?: number } }>('/sessions/:id/command', async (req) => {
    const a = requireAdmin(req);
    const s = getSession(req.params.id);
    if (!s) throw notFound('Session not found');
    const b = req.body ?? {};
    const action = String(b.action ?? '');
    if (!['pause', 'play', 'togglePause', 'message'].includes(action)) throw badRequest('Unknown action');
    const targets = events.clients().filter((c) => c.userId === s.ctx.user.id && c.deviceRowId === s.ctx.deviceRowId);
    if (!targets.length) throw new HttpError(409, 'That device is not connected for remote control (it may be a TV app or renderer without a live connection).', 'device_offline');
    if (action === 'message') {
      const text = String(b.text ?? '').trim().slice(0, 500);
      if (!text) throw badRequest('Message is empty');
      const header = b.header ? String(b.header).trim().slice(0, 100) || null : null;
      const timeoutMs = Math.min(60000, Math.max(3000, Number(b.timeoutMs) || 10000));
      for (const t of targets) t.send({ type: 'session.message', from: a.user.displayName, header, text, timeoutMs });
      logActivity('session.message', `Sent a message to ${s.ctx.user.displayName} on ${s.ctx.device.deviceName}: ${text}`, { userId: a.user.id, userName: a.user.displayName });
    } else {
      for (const t of targets) t.send({ type: 'remote.command', fromDeviceName: 'Server administrator', action: action as 'pause' | 'play' | 'togglePause' });
    }
    return { ok: true, delivered: targets.length };
  });

  /* ------------------------------ streams --------------------------- */
  // Untrusted remote media (podcast episodes) for FFmpeg / ffprobe on this machine: signed, loopback-only, and fetched
  // through the SSRF guard (see services/untrustedMedia.ts).
  app.get<{ Params: { mediaId: string }; Querystring: { sig?: string } }>('/internal/remote-media/:mediaId', async (req, reply) => {
    const peer = req.socket.remoteAddress ?? '';
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer) && peer !== config.host) throw notFound();
    if (!verifyRemoteMediaSig(req.params.mediaId, req.query.sig)) throw notFound();
    const m = db.get('SELECT * FROM media WHERE id = ?', req.params.mediaId);
    if (!m?.remote_url || m.path || !isUntrustedMedia(m.item_id)) throw notFound();
    const mime = MIME[(m.container ?? '').toLowerCase()] ?? 'application/octet-stream';
    return proxyRemote(req, reply, m.remote_url, USER_AGENT, mime, true, true);
  });

  // Theme songs and theme videos (backdrops) of a movie or show, played on its page.
  app.get<{ Params: { id: string; kind: string; n: string } }>('/items/:id/theme/:kind/:n', async (req, reply) => {
    const { user } = requireUser(req);
    assertRemoteAllowed(user, remoteAddr(req));
    assertCanSee(user, req.params.id);
    const row = db.get<{ extra: string | null }>('SELECT extra FROM items WHERE id = ?', req.params.id);
    const themes = parseJson<{ themes?: { songs?: unknown; videos?: unknown } }>(row?.extra, {}).themes;
    const list = req.params.kind === 'song' ? themes?.songs : req.params.kind === 'video' ? themes?.videos : undefined;
    const file = Array.isArray(list) && /^\d{1,2}$/.test(req.params.n) ? list[Number(req.params.n)] : undefined;
    if (typeof file !== 'string') throw notFound('No such theme');
    return sendFileRange(req, reply, file, MIME[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream');
  });

  app.get<{ Params: { mediaId: string }; Querystring: { session?: string } }>('/stream/direct/:mediaId', serveDirect);

  app.get<{ Params: { sessionId: string; file: string } }>('/stream/hls/:sessionId/:file', serveHls);
  app.get<{ Params: { sessionId: string; file: string } }>('/livetv/hls/:sessionId/:file', serveHls);

  // WebVTT (default, legacy) or the original format for the clients' own renderers: .srt / .ass / .ssa / .sup (streaming.ts).
  app.get<{ Params: { mediaId: string; index: string }; Querystring: { partial?: string } }>('/stream/subtitles/:mediaId/:index', serveSubtitle);

  app.get<{ Params: { itemId: string }; Querystring: { mediaId?: string; quality?: DownloadQuality } }>('/stream/download/:itemId', async (req, reply) => {
    const { user } = requireUser(req);
    if (!user.allowDownloads && !user.isAdmin) throw forbidden('Downloads are not enabled for your account');
    assertRemoteAllowed(user, remoteAddr(req));
    const item = assertCanSee(user, req.params.itemId);
    const m = req.query.mediaId ? db.get('SELECT * FROM media WHERE id = ? AND item_id = ?', req.query.mediaId, item.id) : db.get('SELECT * FROM media WHERE item_id = ? ORDER BY COALESCE(width,0) DESC LIMIT 1', item.id);
    if (!m) throw notFound('No media to download');
    const ext = (m.container ?? path.extname(m.path ?? '').slice(1) ?? 'mp4').toLowerCase();
    const mime = MIME[ext] ?? 'application/octet-stream';
    const quality = req.query.quality && req.query.quality !== 'original' ? req.query.quality : null;
    if (quality) {
      if (!['1080p', '720p', '480p'].includes(quality)) throw badRequest('quality must be original, 1080p, 720p or 480p');
      if (!user.allowTranscode && !user.isAdmin) throw forbidden('Converted downloads need transcoding permission');
      return convertedDownload(req, reply, m, `${item.title}${item.year ? ` (${item.year})` : ''}`.replace(/[\\/:*?"<>|]/g, ''), quality, user.id);
    }
    const name = `${item.title}${item.year ? ` (${item.year})` : ''}.${ext}`.replace(/[\\/:*?"<>|]/g, '');
    if (m.path) return sendFileRange(req, reply, m.path, mime, name);
    reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    return proxyRemote(req, reply, m.remote_url, USER_AGENT, mime, isUntrustedMedia(item.id));
  });
}
