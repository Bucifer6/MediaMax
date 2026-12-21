#!/usr/bin/env node
// Walks the Jellyfin for Android TV start-up sequence against a running Vibe server (Jellyfin apps switched on).
// Usage: node scripts/jellyfin-smoke.mjs <baseUrl> <user> <password> [--token <token>] [--hidden <title>]
//   baseUrl is the server address, e.g. http://192.168.1.20:8484 (with or without a trailing /jellyfin).
//   --token <token>  use this Jellyfin token instead of signing in with the password (for a profile, which can
//                    only sign in by Quick Connect); steps that need the password print SKIP.
//   --hidden <title> a title this user must not see: the search steps (9c, 9e) fail if it appears.
// Prints PASS, FAIL or SKIP for each step; exits 1 when any step fails.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = 'Usage: node scripts/jellyfin-smoke.mjs <baseUrl> <user> <password> [--token <token>] [--hidden <title>]';
const positional = [];
const flags = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === '--token' || a === '--hidden') {
    const v = process.argv[++i];
    if (v === undefined) { console.error(`${a} needs a value\n${USAGE}`); process.exit(2); }
    flags[a.slice(2)] = v;
  } else if (a.startsWith('--')) {
    console.error(`Unknown option ${a}\n${USAGE}`);
    process.exit(2);
  } else positional.push(a);
}
const [rawBase, user, password] = positional;
if (!rawBase || !user || password === undefined) {
  console.error(USAGE);
  process.exit(2);
}
const givenToken = flags.token ?? '';
const hidden = flags.hidden ?? '';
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
/** A step that cannot run here: printed, not counted as a failure. */
const skip = (name, why) => console.log(`SKIP ${name} (${why})`);
const need = (cond, msg) => { if (!cond) throw new Error(msg); };
const ok = (r, what = 'request') => need(r.status >= 200 && r.status < 300, `${what} answered ${r.status} ${r.text.slice(0, 120)}`);

let userId = '';
let isAdmin = false;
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

if (givenToken) {
  skip('2a POST /Users/AuthenticateByName', 'signed in with --token');
  token = givenToken;
} else {
  await step('2a POST /Users/AuthenticateByName', async () => {
    const r = await call('POST', '/Users/AuthenticateByName', { Username: user, Pw: password }, { noAuth: true });
    ok(r);
    token = r.json.AccessToken;
    userId = r.json.User?.Id;
    need(token && userId, 'no AccessToken or User.Id');
    need(/^[0-9a-f]{32}$/.test(userId), 'User.Id is not 32 lowercase hex characters');
  });
}
if (!token) {
  console.log('Cannot go on without signing in.');
  process.exit(1);
}
await step('2b GET /Users/Me', async () => {
  const r = await call('GET', '/Users/Me');
  ok(r);
  if (givenToken) {
    userId = r.json.Id;
    need(/^[0-9a-f]{32}$/.test(userId ?? ''), 'Id is not 32 lowercase hex characters');
  } else need(r.json.Id === userId, 'a different user came back');
  isAdmin = r.json.Policy?.IsAdministrator === true;
  return `${r.json.Name}${isAdmin ? ', administrator' : ''}`;
});
if (!userId) {
  console.log('Cannot go on without the user id.');
  process.exit(1);
}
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
  skip('7a-7h', 'no music library');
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

// ---- Stage 4: Live TV ----
const liveView = views.find((v) => v.CollectionType === 'livetv');
if (!liveView) {
  skip('8a-8j', 'Live TV not enabled for this user');
} else {
  const isoNow = () => new Date().toISOString();
  let manage = false;
  let channel = null;
  let program = null;
  await step('8a the Live TV view', async () => {
    need(liveView.Type === 'UserView', `Type is "${liveView.Type}"`);
    need(/^[0-9a-f]{32}$/.test(liveView.Id), 'Id is not 32 lowercase hex characters');
    const me = await call('GET', '/Users/Me');
    ok(me);
    need(me.json.Policy?.EnableLiveTvAccess === true, 'Policy.EnableLiveTvAccess is not true');
    manage = me.json.Policy?.EnableLiveTvManagement === true;
    return manage ? 'may record' : 'watch only';
  });
  await step('8b GET /LiveTv/Info', async () => {
    const r = await call('GET', '/LiveTv/Info');
    ok(r);
    need(r.json.IsEnabled === true, 'IsEnabled is not true (no enabled Live TV source)');
  });
  await step('8c GET /LiveTv/Channels', async () => {
    const r = await call('GET', `/LiveTv/Channels?userId=${userId}&addCurrentProgram=true&StartIndex=0&Limit=100`);
    ok(r);
    channel = r.json.Items?.[0] ?? null;
    need(channel, 'no channels');
    need(channel.Type === 'TvChannel' && /^[0-9a-f]{32}$/.test(channel.Id), `first channel is ${channel.Type} ${channel.Id}`);
    return `${r.json.TotalRecordCount} channels, first "${channel.Name}"`;
  });
  await step('8d GET /LiveTv/GuideInfo', async () => {
    const r = await call('GET', '/LiveTv/GuideInfo');
    ok(r);
    need(r.json.StartDate && r.json.EndDate, 'no StartDate or EndDate');
    need(Date.parse(r.json.EndDate) >= Date.parse(r.json.StartDate), `EndDate ${r.json.EndDate} is before StartDate ${r.json.StartDate}`);
  });
  if (channel) {
    await step('8e GET /LiveTv/Programs for the first channel', async () => {
      const max = new Date(Date.now() + 6 * 3600_000).toISOString();
      const r = await call('GET', `/LiveTv/Programs?userId=${userId}&channelIds=${channel.Id}&MinEndDate=${isoNow()}&MaxStartDate=${max}&SortBy=StartDate&Fields=Overview`);
      ok(r);
      const items = r.json.Items ?? [];
      need(Array.isArray(items), 'no Items');
      program = items.find((p) => Date.parse(p.StartDate) > Date.now() + 10 * 60_000) ?? null;
      return `${items.length} programmes${program ? `, will record "${program.Name}"` : ', none starting in more than 10 minutes'}`;
    });
    await step('8f PlaybackInfo with AutoOpenLiveStream false starts nothing', async () => {
      const r = await call('POST', `/Items/${channel.Id}/PlaybackInfo?UserId=${userId}&AutoOpenLiveStream=false&IsPlayback=false`, { DeviceProfile: profile, AutoOpenLiveStream: false });
      ok(r);
      const s = r.json.MediaSources?.[0];
      need(s, `ErrorCode ${r.json.ErrorCode ?? 'none'}, no media source`);
      need(!s.LiveStreamId, `LiveStreamId is "${s.LiveStreamId}"`);
      need(!r.json.PlaySessionId, `PlaySessionId is "${r.json.PlaySessionId}"`);
    });
    await step('8g watch the channel, then stop', async () => {
      const r = await call('POST', `/Items/${channel.Id}/PlaybackInfo?UserId=${userId}&StartTimeTicks=0&IsPlayback=true&AutoOpenLiveStream=true&MaxStreamingBitrate=100000000`, { DeviceProfile: profile, AutoOpenLiveStream: true });
      ok(r);
      const s = r.json.MediaSources?.[0];
      need(s, `ErrorCode ${r.json.ErrorCode ?? 'none'}, no media source`);
      const sid = r.json.PlaySessionId;
      need(sid && s.LiveStreamId === sid, `LiveStreamId "${s.LiveStreamId}" is not PlaySessionId "${sid}"`);
      need(s.TranscodingUrl && !s.TranscodingUrl.toLowerCase().startsWith('/jellyfin'), `TranscodingUrl is "${s.TranscodingUrl}"`);
      const p = '/' + s.TranscodingUrl.replace(/^\/+/, '');
      const until = Date.now() + 20_000;
      let res;
      for (;;) {
        res = await call('GET', p);
        if (res.status !== 503 || Date.now() > until) break;
        await new Promise((done) => setTimeout(done, 1000));
      }
      ok(res, 'the live playlist');
      need(res.text.startsWith('#EXTM3U'), 'not an HLS playlist');
      const rep = { ItemId: channel.Id, MediaSourceId: s.Id, PlaySessionId: sid, LiveStreamId: sid, PositionTicks: 0, CanSeek: false, IsPaused: false };
      for (const p2 of ['/Sessions/Playing', '/Sessions/Playing/Stopped']) {
        const x = await call('POST', p2, rep);
        need(x.status === 204, `${p2} answered ${x.status}`);
      }
    });
  }
  if (!manage || !program) {
    skip('8h-8i', !manage ? 'this user may not record' : 'no programme starting in more than 10 minutes');
  } else {
    let defaults = null;
    await step('8h record the programme, then cancel', async () => {
      const d = await call('GET', `/LiveTv/Timers/Defaults?programId=${program.Id}`);
      ok(d, 'Timers/Defaults');
      defaults = d.json;
      need(defaults.ChannelId && defaults.ProgramId === program.Id, 'the defaults are for another programme');
      const c = await call('POST', '/LiveTv/Timers', defaults);
      ok(c, 'POST /LiveTv/Timers');
      const list = await call('GET', '/LiveTv/Timers');
      ok(list, 'GET /LiveTv/Timers');
      const t = (list.json.Items ?? []).find((x) => x.ProgramId === program.Id);
      need(t, 'the new timer is not listed');
      const del = await call('DELETE', `/LiveTv/Timers/${t.Id}`);
      need(del.status === 204, `DELETE answered ${del.status}`);
      const after = await call('GET', '/LiveTv/Timers');
      ok(after);
      need(!(after.json.Items ?? []).some((x) => x.Id === t.Id), 'the timer is still listed');
    });
    if (defaults) {
      await step('8i record the series, then delete the series timer', async () => {
        const before = await call('GET', '/LiveTv/SeriesTimers');
        ok(before, 'GET /LiveTv/SeriesTimers');
        const known = new Set((before.json.Items ?? []).map((x) => x.Id));
        const c = await call('POST', '/LiveTv/SeriesTimers', defaults);
        ok(c, 'POST /LiveTv/SeriesTimers');
        const list = await call('GET', '/LiveTv/SeriesTimers');
        ok(list);
        const st = (list.json.Items ?? []).find((x) => !known.has(x.Id) && x.Name === defaults.Name);
        need(st, 'the new series timer is not listed');
        const del = await call('DELETE', `/LiveTv/SeriesTimers/${st.Id}`);
        need(del.status === 204, `DELETE answered ${del.status}`);
        const after = await call('GET', '/LiveTv/SeriesTimers');
        ok(after);
        need(!(after.json.Items ?? []).some((x) => x.Id === st.Id), 'the series timer is still listed');
      });
    }
  }
  await step('8j GET /LiveTv/Recordings and /LiveTv/Recordings/Folders', async () => {
    const r = await call('GET', `/LiveTv/Recordings?userId=${userId}&Limit=20`);
    ok(r, 'Recordings');
    need(Array.isArray(r.json.Items), 'Recordings has no Items');
    const f = await call('GET', `/LiveTv/Recordings/Folders?userId=${userId}`);
    ok(f, 'Recordings/Folders');
    need(Array.isArray(f.json.Items), 'Recordings/Folders has no Items');
    return `${r.json.Items.length} recordings, ${f.json.Items.length} folders`;
  });
}

// ---- Stage 5: skip intro, scrub previews, search and filters, Resume paging, audio passthrough ----
const hasName = (list, name) => (list ?? []).some((x) => String(x.Name ?? '').toLowerCase() === name.toLowerCase());
const hiddenWord = hidden.trim().split(/\s+/)[0] ?? '';
const moviesView = views.find((v) => v.CollectionType === 'movies');
let detail = null;
if (movie) {
  const r = await call('GET', `/Items/${movie.Id}?userId=${userId}`);
  if (r.status === 200) detail = r.json;
}
const term = movie ? movie.Name.slice(0, 3) : '';
/** Stops a Jellyfin play session the step started (PlaybackInfo always opens one). */
const stopPlay = async (itemId, src, sid) => {
  if (sid) await call('POST', '/Sessions/Playing/Stopped', { ItemId: itemId, MediaSourceId: src?.Id, PlaySessionId: sid, PositionTicks: 0 });
};
if (!movie) {
  skip('9a-9g', 'no movie found by 5a');
} else {
  await step('9a media segments (skip intro and credits)', async () => {
    const pi = await call('POST', `/Items/${movie.Id}/PlaybackInfo?UserId=${userId}&StartTimeTicks=0&IsPlayback=true&MaxStreamingBitrate=100000000`, { DeviceProfile: profile });
    ok(pi, 'PlaybackInfo');
    const src = pi.json.MediaSources?.[0];
    await stopPlay(movie.Id, src, pi.json.PlaySessionId);
    need(src, `ErrorCode ${pi.json.ErrorCode ?? 'none'}, no media source`);
    need(typeof src.HasSegments === 'boolean', `HasSegments is ${JSON.stringify(src.HasSegments)}`);
    if (src.HasSegments) {
      const r = await call('GET', `/MediaSegments/${src.Id}?includeSegmentTypes=Intro,Outro`);
      ok(r);
      need(Array.isArray(r.json.Items) && r.json.Items.length > 0, 'HasSegments is true but no Intro or Outro segment came back');
      return r.json.Items.map((x) => x.Type).join(', ');
    }
    const r = await call('GET', `/MediaSegments/${movie.Id}`);
    ok(r);
    need(Array.isArray(r.json.Items), 'no Items');
    return 'no segments';
  });
  const tp = detail?.Trickplay ? Object.entries(detail.Trickplay)[0] : null;
  if (!tp) {
    skip('9b', 'no scrub previews for this film');
  } else {
    await step('9b scrub preview sheet', async () => {
      const [sourceId, widths] = tp;
      const width = Object.keys(widths)[0];
      need(width, 'Trickplay lists no width');
      const res = await call('GET', `/Videos/${movie.Id}/Trickplay/${width}/0.jpg?MediaSourceId=${sourceId}`, undefined, { raw: true });
      const body = Buffer.from(await res.arrayBuffer());
      need(res.status === 200, `answered ${res.status}`);
      need((res.headers.get('content-type') ?? '').startsWith('image/jpeg'), `Content-Type is "${res.headers.get('content-type')}"`);
      need(body.length > 0, 'no bytes');
      return `width ${width}, ${body.length} bytes`;
    });
  }
  await step('9c search finds the film (and not the hidden title)', async () => {
    const r = await call('GET', `/Items?userId=${userId}&searchTerm=${encodeURIComponent(term)}&IncludeItemTypes=Movie&Recursive=true&Limit=25`);
    ok(r);
    need((r.json.Items ?? []).some((x) => x.Id === movie.Id), `"${term}" did not find "${movie.Name}"`);
    if (hiddenWord) {
      const h = await call('GET', `/Items?userId=${userId}&searchTerm=${encodeURIComponent(hiddenWord)}&Recursive=true&Limit=50`);
      ok(h, 'the hidden search');
      need(!hasName(h.json.Items, hidden), `"${hidden}" appeared in the search for "${hiddenWord}"`);
    }
    return `"${term}"${hiddenWord ? `, "${hiddenWord}" hides "${hidden}"` : ''}`;
  });
  await step('9d search people', async () => {
    const person = detail?.People?.[0]?.Name ?? 'a';
    const r = await call('GET', `/Items?userId=${userId}&searchTerm=${encodeURIComponent(person)}&IncludeItemTypes=Person&Limit=25`);
    ok(r);
    need(Array.isArray(r.json.Items), 'no Items');
    need(r.json.Items.every((x) => x.Type === 'Person'), 'not every item is a Person');
    return `"${person}": ${r.json.Items.length} people`;
  });
  await step('9e GET /Search/Hints', async () => {
    const r = await call('GET', `/Search/Hints?userId=${userId}&searchTerm=${encodeURIComponent(term)}`);
    ok(r);
    need(Array.isArray(r.json.SearchHints), 'no SearchHints');
    need(r.json.SearchHints.some((x) => x.Id === movie.Id), `"${term}" did not hint "${movie.Name}"`);
    if (hiddenWord) {
      const h = await call('GET', `/Search/Hints?userId=${userId}&searchTerm=${encodeURIComponent(hiddenWord)}`);
      ok(h, 'the hidden search');
      need(!hasName(h.json.SearchHints, hidden), `"${hidden}" appeared in the hints for "${hiddenWord}"`);
    }
    return `${r.json.TotalRecordCount} hints`;
  });
  if (!moviesView) {
    skip('9f-9g', 'no movies view');
  } else {
    await step('9f GET /Items/Filters and /Items/Filters2', async () => {
      const r = await call('GET', `/Items/Filters?userId=${userId}&ParentId=${moviesView.Id}&IncludeItemTypes=Movie`);
      ok(r);
      need(Array.isArray(r.json.Years), 'no Years');
      const year = detail?.ProductionYear ?? movie.ProductionYear;
      if (year) need(r.json.Years.includes(year), `${year} is not in Years ${JSON.stringify(r.json.Years)}`);
      ok(await call('GET', `/Items/Filters2?userId=${userId}&ParentId=${moviesView.Id}`), 'Filters2');
      return `${r.json.Years.length} years, ${r.json.Genres?.length ?? 0} genres`;
    });
    await step('9g GET /Studios', async () => {
      const r = await call('GET', `/Studios?userId=${userId}&ParentId=${moviesView.Id}`);
      ok(r);
      need(Array.isArray(r.json.Items), 'no Items');
      return `${r.json.Items.length} studios`;
    });
  }
}
await step('9h Resume paging', async () => {
  const r = await call('GET', `/UserItems/Resume?userId=${userId}&StartIndex=0&Limit=1`);
  ok(r);
  need(Array.isArray(r.json.Items), 'no Items');
  need(r.json.TotalRecordCount >= r.json.Items.length, `TotalRecordCount ${r.json.TotalRecordCount} is less than ${r.json.Items.length} items`);
  return `${r.json.Items.length} of ${r.json.TotalRecordCount}`;
});
if (!isAdmin) {
  skip('9i', 'audio passthrough: needs an administrator');
} else if (givenToken) {
  skip('9i', 'audio passthrough: needs the password to read Vibe\'s sessions');
} else {
  // The list has no MediaStreams, so each film is opened until one has an E-AC-3 track.
  let eac3 = null;
  let eac3Index;
  const list = await call('GET', `/Items?userId=${userId}&IncludeItemTypes=Movie&Recursive=true&Fields=MediaStreams&Limit=200`);
  for (const it of list.status === 200 ? list.json.Items ?? [] : []) {
    const d = await call('GET', `/Items/${it.Id}?userId=${userId}`);
    const s = d.status === 200 ? (d.json.MediaStreams ?? []).find((x) => x.Type === 'Audio' && String(x.Codec).toLowerCase() === 'eac3') : null;
    if (s) { eac3 = d.json; eac3Index = s.Index; break; }
  }
  if (!eac3) {
    skip('9i', 'audio passthrough: no film with an E-AC-3 track');
  } else {
    await step('9i E-AC-3 stays a copy when the video is transcoded', async () => {
      const mp4Only = { ...profile, DirectPlayProfiles: profile.DirectPlayProfiles.map((p) => (p.Type === 'Video' ? { ...p, Container: 'mp4' } : p)) };
      const src0 = eac3.MediaSources?.[0];
      const pi = await call('POST', `/Items/${eac3.Id}/PlaybackInfo?UserId=${userId}&StartTimeTicks=0&IsPlayback=true&MaxStreamingBitrate=100000000`,
        { DeviceProfile: mp4Only, MediaSourceId: src0?.Id, AudioStreamIndex: eac3Index });
      ok(pi, 'PlaybackInfo');
      const sid = pi.json.PlaySessionId;
      need(sid, `ErrorCode ${pi.json.ErrorCode ?? 'none'}, no PlaySessionId`);
      const login = await fetch(base.replace(/\/jellyfin$/, '') + '/api/v1/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: user, password, deviceId: DEVICE, deviceName: 'Smoke test', platform: 'other' }),
      });
      if (!login.ok) {
        await stopPlay(eac3.Id, src0, sid);
        throw new Error(`Vibe sign-in answered ${login.status}`);
      }
      const H = { Authorization: `Bearer ${(await login.json()).token}` };
      try {
        const list2 = await fetch(base.replace(/\/jellyfin$/, '') + '/api/v1/sessions', { headers: H });
        need(list2.ok, `/api/v1/sessions answered ${list2.status}`);
        const s = (await list2.json()).find((x) => x.id === sid);
        need(s, `no Vibe session ${sid}`);
        need(s.details?.video?.action === 'transcode', `video is "${s.details?.video?.action}", not transcode`);
        need(s.details?.audio?.action === 'copy', `audio is "${s.details?.audio?.action}" (${s.details?.audio?.output ?? ''}), not copy`);
        return `${eac3.Name}: video transcode, audio copy`;
      } finally {
        await fetch(base.replace(/\/jellyfin$/, '') + `/api/v1/sessions/${encodeURIComponent(sid)}`, { method: 'DELETE', headers: H });
      }
    });
  }
}

console.log(failed ? `\n${failed} step(s) FAILED` : '\nAll steps PASSED');
process.exit(failed ? 1 : 0);
