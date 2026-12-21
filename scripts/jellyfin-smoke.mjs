#!/usr/bin/env node
// Walks the Jellyfin for Android TV start-up sequence against a running Vibe server (Jellyfin apps switched on).
// Usage: node scripts/jellyfin-smoke.mjs <baseUrl> <user> <password>
//   baseUrl is the server address, e.g. http://192.168.1.20:8484 (with or without a trailing /jellyfin).
// Prints PASS or FAIL for each step; exits 1 when any step fails.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [, , rawBase, user, password] = process.argv;
if (!rawBase || !user || password === undefined) {
  console.error('Usage: node scripts/jellyfin-smoke.mjs <baseUrl> <user> <password>');
  process.exit(2);
}
const base = rawBase.replace(/\/+$/, '').replace(/\/jellyfin$/i, '') + '/jellyfin';
const here = path.dirname(fileURLToPath(import.meta.url));
const profile = JSON.parse(fs.readFileSync(path.join(here, '..', 'server', 'test', 'fixtures', 'jellyfin', 'androidtv-sdr-profile.json'), 'utf8'));

const DEVICE = 'vibe-smoke-' + Math.random().toString(16).slice(2, 10);
const header = (token) =>
  `MediaBrowser Client="Jellyfin Android TV", Device="Smoke test", DeviceId="${DEVICE}", Version="0.20.2"` + (token ? `, Token="${token}"` : '');

let token = '';
let failed = 0;

async function call(method, p, body, opts = {}) {
  const res = await fetch(base + p, {
    method,
    headers: { Authorization: header(opts.noAuth ? '' : token), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  if (opts.raw) return res;
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: res.status, json, text };
}

async function step(name, fn) {
  try {
    const detail = await fn();
    console.log(`PASS ${name}${detail ? ` (${detail})` : ''}`);
    return true;
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}: ${e instanceof Error ? e.message : e}`);
    return false;
  }
}
const need = (cond, msg) => { if (!cond) throw new Error(msg); };
const ok = (r, what = 'request') => need(r.status >= 200 && r.status < 300, `${what} answered ${r.status} ${r.text.slice(0, 120)}`);

let userId = '';
let views = [];
let movie = null;

await step('1a GET /System/Info/Public', async () => {
  const r = await call('GET', '/System/Info/Public', undefined, { noAuth: true });
  ok(r);
  need(/^\d+\.\d+\.\d+$/.test(r.json.Version), `Version is "${r.json.Version}", not three parts`);
  need(r.json.ProductName === 'Jellyfin Server', `ProductName is "${r.json.ProductName}"`);
  need(r.json.StartupWizardCompleted === true, 'StartupWizardCompleted is not true');
  need(/^[0-9a-f]{32}$/.test(r.json.Id), 'Id is not 32 lowercase hex characters');
  return `${r.json.ServerName} ${r.json.Version}`;
});
await step('1b GET /Branding/Configuration', async () => ok(await call('GET', '/Branding/Configuration', undefined, { noAuth: true })));
await step('1c GET /Users/Public', async () => {
  const r = await call('GET', '/Users/Public', undefined, { noAuth: true });
  ok(r);
  need(Array.isArray(r.json), 'not a list');
});

await step('2a POST /Users/AuthenticateByName', async () => {
  const r = await call('POST', '/Users/AuthenticateByName', { Username: user, Pw: password }, { noAuth: true });
  ok(r);
  token = r.json.AccessToken;
  userId = r.json.User?.Id;
  need(token && userId, 'no AccessToken or User.Id');
  need(/^[0-9a-f]{32}$/.test(userId), 'User.Id is not 32 lowercase hex characters');
});
if (!token) {
  console.log('Cannot go on without signing in.');
  process.exit(1);
}
await step('2b GET /Users/Me', async () => {
  const r = await call('GET', '/Users/Me');
  ok(r);
  need(r.json.Id === userId, 'a different user came back');
});
await step('2c POST /Sessions/Capabilities', async () => {
  const r = await call('POST', '/Sessions/Capabilities?PlayableMediaTypes=Video&SupportsMediaControl=true', {});
  need(r.status === 204 || r.status === 200, `answered ${r.status}`);
});

await step('3a GET /DisplayPreferences/usersettings', async () => {
  const r = await call('GET', `/DisplayPreferences/usersettings?userId=${userId}&client=emby`);
  ok(r);
});
await step('3b GET /UserViews', async () => {
  const r = await call('GET', `/UserViews?userId=${userId}`);
  ok(r);
  views = r.json.Items ?? [];
  need(Array.isArray(views), 'no Items');
  return `${views.length} views`;
});

await step('4a Resume', async () => ok(await call('GET', `/UserItems/Resume?userId=${userId}&MediaTypes=Video&Limit=12`)));
await step('4b NextUp', async () => ok(await call('GET', `/Shows/NextUp?userId=${userId}&Limit=24`)));
await step('4c Latest for each view', async () => {
  for (const v of views) ok(await call('GET', `/Items/Latest?userId=${userId}&ParentId=${v.Id}&Limit=16`), `Latest in ${v.Name}`);
  return `${views.length} views`;
});

await step('5a find a movie', async () => {
  const r = await call('GET', `/Items?userId=${userId}&Recursive=true&IncludeItemTypes=Movie&Limit=1&Fields=MediaSources`);
  ok(r);
  movie = r.json.Items?.[0];
  need(movie, 'the library has no movie to play');
  return movie.Name;
});
if (movie) {
  const id = movie.Id;
  await step('5b GET /Items/{id}', async () => {
    const r = await call('GET', `/Items/${id}?userId=${userId}`);
    ok(r);
    need(r.json.Id === id, 'a different item came back');
  });
  let info = null;
  await step('5c POST PlaybackInfo (Android TV profile)', async () => {
    const r = await call('POST', `/Items/${id}/PlaybackInfo?UserId=${userId}&StartTimeTicks=0&IsPlayback=true&AutoOpenLiveStream=true&MaxStreamingBitrate=100000000`, { DeviceProfile: profile });
    ok(r);
    info = r.json;
    need(info.MediaSources?.length === 1, `ErrorCode ${info.ErrorCode ?? 'none'}, ${info.MediaSources?.length ?? 0} sources`);
    need(info.PlaySessionId, 'no PlaySessionId');
    const s = info.MediaSources[0];
    need(!s.TranscodingUrl || !s.TranscodingUrl.toLowerCase().startsWith('/jellyfin'), 'TranscodingUrl starts with /jellyfin');
    return s.TranscodingUrl ? 'transcode/remux' : s.SupportsDirectPlay ? 'direct play' : 'direct stream';
  });
  if (info?.MediaSources?.[0]) {
    const s = info.MediaSources[0];
    await step('5d fetch the stream or playlist', async () => {
      const p = s.TranscodingUrl ? '/' + s.TranscodingUrl.replace(/^\/+/, '') : `/Videos/${id}/stream?static=true&mediaSourceId=${s.Id}&tag=${encodeURIComponent(s.ETag ?? '')}`;
      const res = await call('GET', p, undefined, { raw: true });
      need(res.status >= 200 && res.status < 300, `answered ${res.status}`);
      if (s.TranscodingUrl) {
        const text = await res.text();
        need(text.startsWith('#EXTM3U'), 'not an HLS playlist');
      } else {
        const reader = res.body.getReader();
        const chunk = await reader.read();
        await reader.cancel();
        need(chunk.value?.length > 0, 'no bytes');
      }
    });
    const rep = { ItemId: id, MediaSourceId: s.Id, PlaySessionId: info.PlaySessionId, PositionTicks: 0, CanSeek: true, IsPaused: false };
    await step('5e POST Sessions/Playing', async () => { const r = await call('POST', '/Sessions/Playing', rep); need(r.status === 204 || r.status === 200, `answered ${r.status}`); });
    await step('5f POST Sessions/Playing/Progress', async () => { const r = await call('POST', '/Sessions/Playing/Progress', { ...rep, PositionTicks: 50_000_000 }); need(r.status === 204 || r.status === 200, `answered ${r.status}`); });
    await step('5g POST Sessions/Playing/Stopped', async () => { const r = await call('POST', '/Sessions/Playing/Stopped', { ...rep, PositionTicks: 100_000_000 }); need(r.status === 204 || r.status === 200, `answered ${r.status}`); });
  }
}

// ---- Stage 2: Jellyfin's website and the official apps ----
await step('6a GET /jellyfin/ redirects to web/', async () => {
  const r = await call('GET', '/', undefined, { raw: true, noAuth: true });
  need(r.status === 302, `answered ${r.status}`);
  need(r.headers.get('location') === 'web/', `Location is "${r.headers.get('location')}"`);
});
await step('6b GET /jellyfin/web/ serves the website', async () => {
  const r = await call('GET', '/web/', undefined, { raw: true, noAuth: true });
  const text = await r.text();
  need(r.status === 200, `answered ${r.status}`);
  need(text.includes('main.jellyfin.bundle.js'), 'website not ready (the page is not Jellyfin\'s website: download or give it in Admin > Jellyfin apps)');
  need(r.headers.get('content-security-policy'), 'no content-security-policy header');
});
await step('6c GET /jellyfin/web/config.json has no servers', async () => {
  const r = await call('GET', '/web/config.json', undefined, { noAuth: true });
  ok(r);
  need(Array.isArray(r.json?.servers) && r.json.servers.length === 0, `servers is ${JSON.stringify(r.json?.servers)}`);
});
await step('6d GET /System/Endpoint', async () => {
  const r = await call('GET', '/System/Endpoint');
  ok(r);
  need('IsInNetwork' in r.json, 'no IsInNetwork');
});
await step('6e GET /Localization/Cultures', async () => {
  const r = await call('GET', '/Localization/Cultures');
  ok(r);
  need(Array.isArray(r.json) && r.json.length > 0, 'empty list');
  return `${r.json.length} cultures`;
});
await step('6f display preferences keep CustomPrefs', async () => {
  const w = await call('POST', '/DisplayPreferences/smoke?client=emby', { CustomPrefs: { smoke: 'yes' } });
  need(w.status === 204 || w.status === 200, `POST answered ${w.status}`);
  const r = await call('GET', '/DisplayPreferences/smoke?client=emby');
  ok(r);
  need(r.json.CustomPrefs?.smoke === 'yes', `CustomPrefs is ${JSON.stringify(r.json.CustomPrefs)}`);
});
await step('6g WebSocket /jellyfin/socket sends ForceKeepAlive', async () => {
  need(typeof WebSocket === 'function', 'this Node has no global WebSocket');
  const url = base.replace(/^http/, 'ws') + '/socket?ApiKey=' + encodeURIComponent(token);
  const msg = await new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => { ws.close(); reject(new Error('no message in 5 s')); }, 5000);
    ws.onmessage = (e) => { clearTimeout(timer); ws.close(); resolve(String(e.data)); };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('socket error')); };
  });
  need(JSON.parse(msg).MessageType === 'ForceKeepAlive', `first message was ${msg.slice(0, 80)}`);
});
if (movie) {
  await step('6h reports with an empty PlaySessionId', async () => {
    const pi = await call('POST', `/Items/${movie.Id}/PlaybackInfo?UserId=${userId}&StartTimeTicks=0&IsPlayback=true`, { DeviceProfile: profile });
    ok(pi);
    const src = pi.json.MediaSources?.[0];
    need(src, 'no media source');
    const rep = { ItemId: movie.Id, MediaSourceId: src.Id, PlaySessionId: '', PositionTicks: 0, CanSeek: true, IsPaused: false };
    for (const [p2, body] of [['/Sessions/Playing', rep], ['/Sessions/Playing/Stopped', { ...rep, PositionTicks: 10_000_000 }]]) {
      const r = await call('POST', p2, body);
      need(r.status === 204, `${p2} answered ${r.status}`);
    }
  });
}

// ---- Stage 3: music ----
const musicView = views.find((v) => v.CollectionType === 'music');
if (!musicView) {
  console.log('SKIP 7a-7h (no music library)');
} else {
  let song = null;
  const sessionId = String(Date.now());
  const universal = () =>
    `/Audio/${song.Id}/universal?UserId=${userId}&DeviceId=${DEVICE}&MaxStreamingBitrate=140000000&Container=${encodeURIComponent('opus,webm|opus,mp3,aac,m4a|aac,m4b|aac,flac,webma,webm|webma,wav,ogg')}&TranscodingContainer=mp4&TranscodingProtocol=hls&AudioCodec=aac&ApiKey=${encodeURIComponent(token)}&PlaySessionId=${sessionId}&StartTimeTicks=0&EnableRedirection=true&EnableRemoteMedia=false`;
  await step('7a GET /Artists/AlbumArtists', async () => {
    const r = await call('GET', `/Artists/AlbumArtists?userId=${userId}&ParentId=${musicView.Id}&Limit=5`);
    ok(r);
    need(r.json.Items?.length > 0 && r.json.Items.every((a) => a.Type === 'MusicArtist'), 'no MusicArtist items');
    return `${r.json.Items.length} artists`;
  });
  await step('7b album songs in disc/track order', async () => {
    const a = await call('GET', `/Items?userId=${userId}&ParentId=${musicView.Id}&IncludeItemTypes=MusicAlbum&Recursive=true&Limit=1`);
    ok(a);
    const album = a.json.Items?.[0];
    need(album, 'the music library has no album');
    const r = await call('GET', `/Items?userId=${userId}&ParentId=${album.Id}&IncludeItemTypes=Audio&Recursive=true&SortBy=SortName`);
    ok(r);
    const songs = r.json.Items ?? [];
    need(songs.length > 0, 'the album has no songs');
    song = songs[0];
    let prev = [-1, -1];
    for (const s of songs) {
      const cur = [s.ParentIndexNumber ?? 0, s.IndexNumber ?? 0];
      need(cur[0] > prev[0] || (cur[0] === prev[0] && cur[1] >= prev[1]), `"${s.Name}" is out of order`);
      prev = cur;
    }
    return `${songs.length} songs`;
  });
  if (song) {
    await step('7c GET InstantMix', async () => {
      const r = await call('GET', `/Items/${song.Id}/InstantMix?userId=${userId}&Limit=20`);
      ok(r);
      need(r.json.Items?.[0]?.Id === song.Id, 'the mix does not start with the song');
      return `${r.json.Items.length} songs`;
    });
    await step('7d GET /Audio/{id}/Lyrics', async () => {
      const r = await call('GET', `/Audio/${song.Id}/Lyrics`);
      ok(r);
      need(Array.isArray(r.json?.Lyrics), 'no Lyrics array');
    });
    await step('7e HEAD then GET /Audio/{id}/universal', async () => {
      const h = await call('HEAD', universal(), undefined, { raw: true });
      need(h.status === 200, `HEAD answered ${h.status}`);
      const type = h.headers.get('content-type') ?? '';
      need(/^audio\//i.test(type) || /mpegurl/i.test(type), `HEAD content-type is "${type}"`);
      const g = await call('GET', universal(), undefined, { raw: true });
      need(g.status === 200 || g.status === 302, `GET answered ${g.status}`);
      await g.body?.cancel();
      return `${type}, GET ${g.status}`;
    });
    const rep = { ItemId: song.Id, PlaySessionId: sessionId, PositionTicks: 0, CanSeek: true, IsPaused: false };
    await step('7f report playing and stopped', async () => {
      for (const p2 of ['/Sessions/Playing', '/Sessions/Playing/Stopped']) {
        const r = await call('POST', p2, rep);
        need(r.status === 204, `${p2} answered ${r.status}`);
      }
    });
    let playlistId = '';
    await step('7g create a playlist', async () => {
      const c = await call('POST', '/Playlists', { Name: 'Vibe smoke', Ids: [song.Id], MediaType: 'Audio' });
      ok(c);
      playlistId = c.json.Id;
      need(playlistId, 'no Id');
      const items = await call('GET', `/Playlists/${playlistId}/Items?userId=${userId}`);
      ok(items);
      need(items.json.Items?.[0]?.Id === song.Id && items.json.Items[0].PlaylistItemId, 'the song or its PlaylistItemId is missing');
      const u = await call('GET', `/Playlists/${playlistId}/Users/${userId}`);
      ok(u);
      need(u.json.CanEdit === true, 'CanEdit is not true');
    });
    if (playlistId) {
      await step('7h DELETE /Items/{playlist}', async () => {
        const r = await call('DELETE', `/Items/${playlistId}`);
        need(r.status === 204, `answered ${r.status}`);
      });
    }
  }
}

console.log(failed ? `\n${failed} step(s) FAILED` : '\nAll steps PASSED');
process.exit(failed ? 1 : 0);
