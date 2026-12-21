/**
 * Jellyfin apps: a small Live TV setup shared by the Live TV tests (call after the app is built). Every id and guide
 * key carries the prefix, so two fixtures in one database are never copies of each other's channels.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import type { User } from '@mediamax/shared';
import { config } from '../../../src/config.ts';
import { db } from '../../../src/db.ts';
import { createUser, getUser, issueToken } from '../../../src/services/auth.ts';
import { createProfile } from '../../../src/services/profiles.ts';
import { updateSettings } from '../../../src/services/settings.ts';
import { setJellyfinEnabled } from '../../../src/services/jellyfin/settings.ts';

type ChannelKey = 'one' | 'two' | 'twin' | 'radio' | 'nonum' | 'hidden';
type ProgramKey =
  | 'newsNow' | 'movieNext' | 'sportsLater' | 'kidsLater' | 'seriesLater' | 'seriesTomorrow'
  | 'ended' | 'twoNow' | 'hiddenNow' | 'hiddenLate';
type UserKey = 'admin' | 'viewer' | 'viewer2' | 'liveOnly' | 'noLive' | 'kids';
type Reply = Awaited<ReturnType<FastifyInstance['inject']>>;

export interface LiveFx {
  ch: Record<ChannelKey, string>;
  prog: Record<ProgramKey, string>;
  /** The live_sources.id. */
  src: string;
  user: Record<UserKey, User>;
  tok: Record<UserKey, string>;
  get(url: string, tok?: string): Promise<Reply>;
  post(url: string, body?: unknown, tok?: string): Promise<Reply>;
  del(url: string, tok?: string): Promise<Reply>;
}

/** The ISO time `h` hours from now. */
export const at = (h: number): string => new Date(Date.now() + h * 3_600_000).toISOString();

export async function liveFixture(app: FastifyInstance, prefix: string, opts: { maxConnections?: number; separate?: boolean } = {}): Promise<LiveFx> {
  if (opts.separate) updateSettings({ liveTvSourceMode: 'separate' } as any);
  const created = new Date().toISOString();
  const src = `${prefix}-src`;
  db.run(
    "INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, max_connections, created_at) VALUES (?, ?, 'm3u', 'http://127.0.0.1:9', 1, 1, ?, ?)",
    src, src, opts.maxConnections ?? null, created,
  );
  const cat = { ok: `${prefix}-ok`, adult: `${prefix}-adult` };
  db.run("INSERT INTO channel_categories (id, source_id, remote_id, kind, name, hidden) VALUES (?, ?, ?, 'live', ?, 0)", cat.ok, src, cat.ok, cat.ok);
  db.run("INSERT INTO channel_categories (id, source_id, remote_id, kind, name, hidden) VALUES (?, ?, ?, 'live', ?, 1)", cat.adult, src, cat.adult, cat.adult);

  const key = (k: string) => `${prefix}.${k}`;
  const channels: [ChannelKey, string, number | null, string, string, Record<string, unknown>][] = [
    ['one', 'One', 1, 'one.tv', cat.ok, {}],
    ['two', 'Two', 2, 'two.tv', cat.ok, {}],
    ['twin', 'Two HD', 12, 'two.tv', cat.ok, {}],
    ['radio', 'Radio One', 3, 'radio.fm', cat.ok, { radio: 1 }],
    ['nonum', 'No Number', null, 'nonum.tv', cat.ok, {}],
    ['hidden', 'Secret', 9, 'hidden.tv', cat.adult, { logo: 'http://127.0.0.1:9/secret.png' }],
  ];
  const ch = {} as Record<ChannelKey, string>;
  for (const [k, name, number, guide, category, extra] of channels) {
    const id = `${prefix}-${k}`;
    ch[k] = id;
    db.insert('channels', {
      id, source_id: src, remote_id: id, name, number, epg_channel_id: key(guide), category_id: category,
      stream_url: `http://127.0.0.1:9/${k}.ts`, ...extra,
    });
  }

  const programs: [ProgramKey, string, string | null, string, number, number, Record<string, unknown>][] = [
    ['newsNow', 'Evening News', 'News', 'one.tv', -0.5, 0.5, {}],
    ['movieNext', 'Big Film', 'Movie', 'one.tv', 0.5, 2.5, {}],
    ['sportsLater', 'Match Day', 'Sports', 'one.tv', 3, 4, {}],
    ['kidsLater', 'Cartoon Time', 'Children', 'one.tv', 4, 4.5, {}],
    ['seriesLater', 'Detective', 'Drama', 'one.tv', 5, 6, { subtitle: 'The Case', episode_num: '2.4.', is_new: 1 }],
    ['seriesTomorrow', 'Detective', 'Drama', 'one.tv', 29, 30, { subtitle: 'Another Case', episode_num: '2.5.' }],
    ['ended', 'Old Show', null, 'one.tv', -3, -2, {}],
    ['twoNow', 'Two Now', 'Documentary', 'two.tv', -0.25, 0.75, {}],
    ['hiddenNow', 'Secret Show', null, 'hidden.tv', -0.5, 0.5, {}],
    ['hiddenLate', 'Far Future', null, 'hidden.tv', 100, 101, {}],
  ];
  const prog = {} as Record<ProgramKey, string>;
  for (const [k, title, category, guide, start, end, extra] of programs) {
    const id = `${prefix}-${k}`;
    prog[k] = id;
    db.insert('programs', { id, source_id: src, epg_channel_id: key(guide), title, category, start: at(start), end: at(end), ...extra });
  }

  const pw = 'pass1234';
  const admin = await createUser({ username: `${prefix}-admin`, password: pw, isAdmin: true });
  setJellyfinEnabled(true, admin);
  const viewer = await createUser({ username: `${prefix}-viewer`, password: pw, allowLiveTv: true, allowDvr: true } as any);
  const viewer2 = await createUser({ username: `${prefix}-viewer2`, password: pw, allowLiveTv: true, allowDvr: true } as any);
  const liveOnly = await createUser({ username: `${prefix}-liveonly`, password: pw, allowLiveTv: true, allowDvr: false } as any);
  const noLive = await createUser({ username: `${prefix}-nolive`, password: pw, allowLiveTv: false } as any);
  const kid = await createProfile(viewer, viewer.id, { displayName: `${prefix} Kid`, isKids: true });
  db.run('UPDATE users SET profile_kids = 1 WHERE id = ?', kid.id);

  const ids: Record<UserKey, string> = { admin: admin.id, viewer: viewer.id, viewer2: viewer2.id, liveOnly: liveOnly.id, noLive: noLive.id, kids: kid.id };
  const user = {} as Record<UserKey, User>;
  const tok = {} as Record<UserKey, string>;
  for (const [k, id] of Object.entries(ids) as [UserKey, string][]) {
    user[k] = getUser(id)!;
    tok[k] = issueToken(id, { deviceId: `${prefix}-${k}`, deviceName: 'TV', platform: 'androidtv' }).token;
  }

  const headers = (t: string, body: boolean) => ({ 'x-emby-token': t, ...(body ? { 'content-type': 'application/json' } : {}) });
  return {
    ch, prog, src, user, tok,
    get: (url, t = tok.viewer) => app.inject({ method: 'GET', url: `/jellyfin${url}`, headers: headers(t, false) }),
    post: (url, body, t = tok.viewer) =>
      app.inject({ method: 'POST', url: `/jellyfin${url}`, headers: headers(t, body !== undefined), ...(body !== undefined ? { payload: JSON.stringify(body) } : {}) }),
    del: (url, t = tok.viewer) => app.inject({ method: 'DELETE', url: `/jellyfin${url}`, headers: headers(t, false) }),
  };
}

const ff = (...args: string[]) => {
  const r = spawnSync(config.ffmpeg, ['-v', 'error', '-y', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
};

/**
 * A stand-in provider on 127.0.0.1 (only when ffmpeg runs): a 6-second test picture and tone as H.264/AAC MPEG-TS at
 * `/<key>.ts`, and an HLS copy of it at `/<key>/index.m3u8`. Every key serves the same files.
 */
export async function streamServer(): Promise<{ ts(key: string): string; hls(key: string): string; close(): void }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-live-stream-'));
  const ts = path.join(dir, 'stream.ts');
  const hlsDir = path.join(dir, 'hls');
  fs.mkdirSync(hlsDir);
  ff('-f', 'lavfi', '-i', 'testsrc=duration=6:size=320x240:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-f', 'mpegts', ts);
  ff('-i', ts, '-c', 'copy', '-f', 'hls', '-hls_time', '1', '-hls_list_size', '0', '-hls_segment_filename', path.join(hlsDir, 'seg%d.ts'), path.join(hlsDir, 'index.m3u8'));
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const parts = url.pathname.split('/').filter(Boolean);
    let file: string | null = null;
    if (parts.length === 1 && parts[0]!.endsWith('.ts')) file = ts;
    else if (parts.length === 2 && /^[\w.-]+$/.test(parts[1]!)) file = path.join(hlsDir, parts[1]!);
    if (!file || !fs.existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    ts: (key) => `${base}/${key}.ts`,
    hls: (key) => `${base}/${key}/index.m3u8`,
    close: () => {
      server.closeAllConnections();
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
