/**
 * Debrid sources for Vibe: turns torrent streams from other source plugins (info hash / magnet) into direct links
 * through the admin's own debrid account.
 *
 * Services (pick one in the plugin settings; the key is write-only):
 *  - Real-Debrid  https://api.real-debrid.com/rest/1.0  (Bearer key): addMagnet → selectFiles → info → unrestrict/link
 *  - TorBox       https://api.torbox.app/v1/api         (Bearer key): torrents/createtorrent → torrents/requestdl
 *  - Premiumize   https://www.premiumize.me/api          (apikey):     transfer/directdl
 * (Browsing the debrid cloud as a catalog is not part of this version.)
 * Nothing is sent anywhere until the admin enters a key.
 */

const BASES = {
  realdebrid: 'https://api.real-debrid.com/rest/1.0',
  torbox: 'https://api.torbox.app/v1/api',
  premiumize: 'https://www.premiumize.me/api',
};
const VIDEO = /\.(mkv|mp4|m4v|avi|mov|ts|m2ts|webm)$/i;

export const magnetOf = (kind, value) => (kind === 'magnet' ? value : `magnet:?xt=urn:btih:${value}`);

async function call(base, path, { method = 'GET', token, form, query, apikey } = {}) {
  const u = new URL(base + path);
  for (const [k, v] of Object.entries(query ?? {})) u.searchParams.set(k, String(v));
  if (apikey) u.searchParams.set('apikey', apikey);
  const res = await fetch(u, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), 'User-Agent': 'Vibe-Debrid/1.0' },
    body: form ? new URLSearchParams(form).toString() : undefined,
    signal: AbortSignal.timeout(20000),
  });
  if (res.status === 401 || res.status === 403) throw new Error('The debrid service refused the API key');
  if (!res.ok && res.status !== 204) throw new Error(`Debrid service: HTTP ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The biggest video file, or the one at fileIdx when the stream said which. */
export function pickFile(files, fileIdx) {
  const vids = files.filter((f) => VIDEO.test(f.path ?? f.name ?? ''));
  if (Number.isInteger(fileIdx) && files[fileIdx] && VIDEO.test(files[fileIdx].path ?? files[fileIdx].name ?? '')) return files[fileIdx];
  return vids.sort((a, b) => (b.bytes ?? b.size ?? 0) - (a.bytes ?? a.size ?? 0))[0] ?? null;
}

async function realDebrid(key, input) {
  const b = BASES.realdebrid;
  const added = await call(b, '/torrents/addMagnet', { method: 'POST', token: key, form: { magnet: magnetOf(input.kind, input.value) } });
  let info = await call(b, `/torrents/info/${added.id}`, { token: key });
  const file = pickFile((info.files ?? []).map((f) => ({ ...f, name: f.path })), input.fileIdx);
  if (!file) throw new Error('No video file in this torrent');
  await call(b, `/torrents/selectFiles/${added.id}`, { method: 'POST', token: key, form: { files: String(file.id) } });
  // Cached torrents are "downloaded" at once; others would take a while — don't wait minutes in a player.
  for (let i = 0; i < 6; i++) {
    info = await call(b, `/torrents/info/${added.id}`, { token: key });
    if (info.status === 'downloaded' && info.links?.length) break;
    if (['error', 'magnet_error', 'virus', 'dead'].includes(info.status)) throw new Error(`Real-Debrid: ${info.status}`);
    await sleep(1500);
  }
  if (info.status !== 'downloaded' || !info.links?.length) throw new Error('Not cached on Real-Debrid yet (it is downloading there: try again later)');
  const u = await call(b, '/unrestrict/link', { method: 'POST', token: key, form: { link: info.links[0] } });
  return u?.download ? { url: u.download } : null;
}

async function torBox(key, input) {
  const b = BASES.torbox;
  const created = await call(b, '/torrents/createtorrent', { method: 'POST', token: key, form: { magnet: magnetOf(input.kind, input.value) } });
  const id = created?.data?.torrent_id ?? created?.data?.id;
  if (!id) throw new Error(created?.detail ?? 'TorBox did not accept the torrent');
  let t = null;
  for (let i = 0; i < 6; i++) {
    const list = await call(b, '/torrents/mylist', { token: key, query: { id, bypass_cache: 'true' } });
    t = list?.data;
    if (t?.download_finished || t?.download_present) break;
    await sleep(1500);
  }
  if (!t?.download_present && !t?.download_finished) throw new Error('Not cached on TorBox yet (try again later)');
  const file = pickFile((t.files ?? []).map((f) => ({ ...f, path: f.name })), input.fileIdx);
  if (!file) throw new Error('No video file in this torrent');
  const dl = await call(b, '/torrents/requestdl', { token: key, query: { token: key, torrent_id: id, file_id: file.id } });
  return dl?.data ? { url: dl.data } : null;
}

async function premiumize(key, input) {
  const j = await call(BASES.premiumize, '/transfer/directdl', { method: 'POST', apikey: key, form: { src: magnetOf(input.kind, input.value) } });
  if (j?.status !== 'success') throw new Error(j?.message ?? 'Not cached on Premiumize');
  const file = pickFile((j.content ?? []).map((f) => ({ ...f, name: f.path })), input.fileIdx);
  const url = file?.stream_link || file?.link;
  return url ? { url } : null;
}

export async function activate(ctx) {
  const service = () => String(ctx.settings.get('service') ?? '');
  const key = () => String(ctx.settings.get('apiKey') ?? '').trim();

  ctx.sources.registerResolver({
    id: 'resolver',
    name: 'Debrid',
    kinds: ['infohash', 'magnet'],
    async resolve(input) {
      if (!key()) throw new Error('Set up the debrid plugin first (service and API key)');
      if (input.kind === 'infohash' && !/^[a-f0-9]{40}$/i.test(input.value)) throw new Error('Bad info hash');
      if (input.kind === 'magnet' && !/^magnet:\?/i.test(input.value)) throw new Error('Bad magnet link');
      switch (service()) {
        case 'realdebrid': return realDebrid(key(), input);
        case 'torbox': return torBox(key(), input);
        case 'premiumize': return premiumize(key(), input);
        default: throw new Error('Choose a debrid service in the plugin settings');
      }
    },
  });

}
