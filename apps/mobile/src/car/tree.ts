/**
 * The browse tree shown in CarPlay and Android Auto, built from the Vibe REST API.
 *
 *   root
 *   ├── tab:home       Playlists · Songs · Downloads · Continue listening · Recently played
 *   ├── tab:music      Shuffle all · Liked Songs › tracks · Playlists › tracks · Artists › albums › tracks ·
 *   │                  Albums › tracks · Songs · Song radio › songs (each starts a radio) · Mood & genre radio · Downloads (no signal needed)
 *   │                  · Radio stations
 *   ├── tab:books      In progress · All books (each plays and resumes the book)
 *   └── tab:podcasts   Shows › newest episodes
 *
 * Tabs only appear when the user can see a library of that kind (and, for music, when the server's
 * `features.music` flag is on). Lists are capped (driving-safe, and CarPlay may cut lists to 12 rows
 * anyway). Ids are opaque strings for the native side:
 *
 *   browsable  tab:*, music:playlists, music:artists, music:albums, music:songs, music:songradio, music:moodradio, music:downloads,
 *              artist:<id>, album:<id>, playlist:<id>, podcast:<id>, queue
 *   playable   music:shuffle, book:<id> (resume), episode:<id>, q:<index> (jump in the queue),
 *              play:<context>:<index>:<itemId> (a track within a list held in `contexts`), radio:<trackId>,
 *              moodradio:<moodKey>, familyradio:<family> (a radio by mood / big genre)
 *
 * Downloads (and the songs of a list already shown) play with no connection: those ids need no request.
 */
import type { MediaMaxClient } from '@/api/client';
import type { Channel, GenreFamily, Item, Library } from '@/api/types';
import type { SessionStatus } from '@/state/session';
import { formatDate, formatDuration, progressFraction } from '@/utils/format';
import { isAudioItem } from '@/utils/library';
import type { CarNode } from '../../modules/mediamax-car';
import { pickBestMatch, voiceQuery, type VoiceSearchHints } from './policy';
import { t as tr, itemTitle } from '@/i18n';
import { isExplicit } from '@/utils/explicit';
import { RADIO_MOODS } from '@/player/radioOptions';
import { STATION_PREFIX, stationItem } from '@/player/station';

const ART = 300;

const LIMIT = {
  continue: 8,
  recent: 10,
  playlists: 50,
  artists: 200,
  albums: 50,
  allAlbums: 200,
  tracks: 200,
  books: 100,
  booksInProgress: 5,
  podcasts: 50,
  episodes: 20,
  shuffle: 200,
  search: 30,
  queue: 50,
  contexts: 40,
  stations: 100,
} as const;

/** What the tree needs from the phone app. */
export interface CarTreeEnv {
  api: MediaMaxClient | null;
  status: SessionStatus;
  /** True while the account is waiting on the profile picker / PIN gate. */
  needsProfilePick?: boolean;
  /** Server `features.music`. */
  musicEnabled: boolean;
  /** Live TV is on and this profile may watch it (radio stations come from Live TV). */
  liveTvEnabled?: boolean;
  player: () => { currentId: string | null; queue: Item[]; index: number };
  /** Songs downloaded on this phone, newest first (they play with no connection). */
  downloadedSongs?: () => Item[];
  downloadedLists?: () => { list: { id: string; title: string; type: 'playlist' | 'album' }; tracks: Item[] }[];
  cover?: (id: string) => string | null;
}

/** What to do when something is picked in the car. */
export type PlayRequest =
  | { kind: 'queue'; items: Item[]; index: number; shuffle?: boolean }
  | { kind: 'jump'; index: number }
  /** A radio from a song (`seed`), or by mood / big genres (`mood`, `families`; the phone's Home tiles). */
  | { kind: 'radio'; seed?: { id: string; title: string }; mood?: string; families?: string[] }
  | { kind: 'none' };

const message = (id: string, title: string, subtitle?: string): CarNode => ({ id: `msg:${id}`, title, subtitle: subtitle ?? null, browsable: false, playable: false });

function split(id: string): [string, string] {
  const i = id.indexOf(':');
  return i < 0 ? [id, ''] : [id.slice(0, i), id.slice(i + 1)];
}

export class CarTree {
  private contexts = new Map<string, Item[]>();
  private seq = 0;
  private libraries: Promise<Library[]> | null = null;
  private hasRadio: Promise<boolean> | null = null;
  private stationCache = new Map<string, Channel>();

  private env: CarTreeEnv;

  constructor(env: CarTreeEnv) {
    this.env = env;
  }

  // --------------------------------------------------------------- browse

  async children(parentId: string): Promise<CarNode[]> {
    if (parentId === 'root') return this.root();
    if (parentId === 'music:downloads' || parentId.startsWith('saved:')) {
      if (this.env.needsProfilePick || !['signed-in', 'offline'].includes(this.env.status)) return [];
      const lists = this.env.downloadedLists?.() ?? [];
      if (parentId.startsWith('saved:')) {
        return this.trackNodes(lists.find(({ list }) => parentId === `saved:${list.id}`)?.tracks ?? []);
      }
      const folders = lists.map(({ list, tracks }): CarNode => ({
        id: `saved:${list.id}`, title: list.title, subtitle: tr('app.musicDetail.songs', { count: tracks.length }),
        group: list.type === 'playlist' ? GROUP.playlists : GROUP.albums, mediaType: list.type,
        artworkUrl: tracks.length ? this.art(tracks[0]) : null, browsable: true, playable: false,
      }));
      return [...folders, ...this.trackNodes(this.downloaded()).map((node) => ({ ...node, group: GROUP.songs }))];
    }
    const api = this.requireApi();
    switch (parentId) {
      case 'tab:home':
        return this.home(api);
      case 'tab:music':
        return [
          { id: 'music:shuffle', title: tr('app.tree.shuffleAll'), subtitle: tr('web.playRules.yourWholeMusicLibrary'), icon: 'shuffle', browsable: false, playable: true, mediaType: 'playlist' },
          { id: 'music:liked', title: tr('music.liked.title'), browsable: true, playable: false, mediaType: 'playlist' },
          { id: 'music:playlists', title: tr('nav.playlists'), browsable: true, playable: false, mediaType: 'folder' },
          { id: 'music:artists', title: tr('web.playRules.artists'), browsable: true, playable: false, mediaType: 'folder' },
          { id: 'music:albums', title: tr('web.library.albums'), browsable: true, playable: false, mediaType: 'folder' },
          { id: 'music:songs', title: tr('web.search.songs'), browsable: true, playable: false, mediaType: 'folder' },
          { id: 'music:moodradio', title: tr('app.car.moodRadio'), browsable: true, playable: false, mediaType: 'folder' },
          { id: 'music:songradio', title: tr('app.car.songRadio'), subtitle: tr('app.car.songRadioHint'), browsable: true, playable: false, mediaType: 'folder' },
          ...this.downloadsTab(),
          // Without a connection the list still opens (downloads play); the stations need the server.
          ...((await this.sections().catch(() => null))?.radio ? [{ id: 'music:radio', title: tr('web.sourceForm.radio'), browsable: true, playable: false, mediaType: 'folder' } as CarNode] : []),
        ];
      case 'music:radio':
      case 'tab:radio':
        return this.stations(api);
      case 'tab:books':
        return this.books(api);
      case 'tab:podcasts':
        return this.podcasts(api);
      case 'music:liked': {
        // The server keeps Liked Songs as a generated playlist, newest like first; it is also the first of /playlists.
        const liked = (await api.playlists()).find((p) => p.generated === 'liked');
        if (!liked) return [message('liked-empty', tr('music.liked.title'))];
        const res = await api.children(liked.id, { limit: LIMIT.tracks });
        return this.trackNodes(res.items.filter((t) => isAudioItem(t.type)));
      }
      case 'music:playlists': {
        return this.playlistNodes(api);
      }
      case 'music:artists': {
        const res = await api.items({ type: 'artist', sort: 'title', order: 'asc', limit: LIMIT.artists });
        return res.items.map((a) => ({ id: `artist:${a.id}`, title: a.title, artworkUrl: this.art(a), browsable: true, playable: false, mediaType: 'artist' }));
      }
      case 'music:albums': {
        const res = await api.items({ type: 'album', sort: 'title', order: 'asc', limit: LIMIT.allAlbums });
        return res.items.map((a) => this.albumNode(a, a.parentTitle ?? null));
      }
      case 'music:songs': {
        const res = await api.items({ type: 'track', sort: 'title', order: 'asc', limit: LIMIT.tracks });
        return this.trackNodes(res.items);
      }
      case 'music:moodradio': {
        // The phone Home's one-tap radios: a mood each, then each big genre of the library (when the list loads).
        const moods = RADIO_MOODS.map((m): CarNode => ({ id: `moodradio:${m.key}`, title: m.label, browsable: false, playable: true, mediaType: 'playlist' }));
        const families = await api.genreFamilies().catch(() => [] as GenreFamily[]);
        return [...moods, ...families.map((f): CarNode => ({ id: `familyradio:${f.family}`, title: f.family, subtitle: tr('app.musicDetail.songs', { count: f.songs }), browsable: false, playable: true, mediaType: 'playlist' }))];
      }
      case 'music:songradio': {
        // Recently played songs: each starts a radio from itself (like Start radio on the phone).
        const recent = await this.recentTracks(api, LIMIT.tracks);
        if (!recent.length) return [message('songradio-empty', tr('app.car.nothingToPlay'))];
        return recent.map((t) => ({ id: `radio:${t.id}`, title: t.title, subtitle: t.grandparentTitle ?? t.parentTitle ?? null, artworkUrl: this.art(t), browsable: false, playable: true, mediaType: 'track', explicit: isExplicit(t) }));
      }
      case 'queue':
        return this.queue();
    }
    const [kind, id] = split(parentId);
    switch (kind) {
      case 'artist': {
        const res = await api.children(id, { sort: 'year', order: 'desc', limit: LIMIT.albums });
        const albums = res.items.filter((a) => a.type === 'album');
        if (!albums.length) {
          // Loose tracks without an album: list them directly.
          const tracks = await api.items({ ancestorId: id, type: 'track', sort: 'title', order: 'asc', limit: LIMIT.tracks });
          return this.trackNodes(tracks.items);
        }
        return albums.map((a) => this.albumNode(a, a.year ? String(a.year) : null));
      }
      case 'album': {
        const res = await api.children(id, { sort: 'index', order: 'asc', limit: LIMIT.tracks });
        return this.trackNodes(res.items.filter((t) => isAudioItem(t.type)));
      }
      case 'playlist': {
        const res = await api.children(id, { limit: LIMIT.tracks });
        return this.trackNodes(res.items.filter((t) => isAudioItem(t.type)));
      }
      case 'podcast': {
        const res = await api.children(id, { sort: 'releaseDate', order: 'desc', limit: LIMIT.episodes });
        return res.items.filter((e) => e.type === 'podcastepisode').map((e) => this.episodeNode(e));
      }
    }
    return [];
  }

  private async root(): Promise<CarNode[]> {
    const { status, api, needsProfilePick } = this.env;
    if (status === 'booting') throw new Error(tr('app.car.connecting'));
    const cantReach = () => [message('offline', tr('app.car.cantReach'), tr('app.car.checkConnection')), ...this.downloadsTab()];
    if (status === 'offline' && !needsProfilePick) return cantReach();
    if (status !== 'signed-in' || !api || needsProfilePick) return [message('signin', tr('app.car.signIn'), tr('app.car.chooseServer'))];
    // No connection right now: the songs downloaded on the phone still play.
    const has = await this.sections().catch((e: unknown) => {
      if (this.downloaded().length) return null;
      throw e;
    });
    if (!has) return cantReach();
    const tabs: CarNode[] = [];
    if (has.music || has.books || has.podcasts) tabs.push({ id: 'tab:home', title: tr('nav.home'), icon: 'house.fill', browsable: true, playable: false, mediaType: 'folder' });
    if (has.music) tabs.push({ id: 'tab:music', title: tr('settings.music'), icon: 'music.note', browsable: true, playable: false, mediaType: 'folder' });
    if (has.books) tabs.push({ id: 'tab:books', title: tr('web.search.audiobooks'), icon: 'book.fill', browsable: true, playable: false, mediaType: 'folder' });
    if (has.podcasts) tabs.push({ id: 'tab:podcasts', title: tr('nav.podcasts'), icon: 'mic.fill', browsable: true, playable: false, mediaType: 'folder' });
    // Radio stations sit in the Music tab; without a music library they get a tab of their own.
    if (has.radio && !has.music) tabs.push({ id: 'tab:radio', title: tr('web.sourceForm.radio'), icon: 'antenna.radiowaves.left.and.right', browsable: true, playable: false, mediaType: 'folder' });
    if (!tabs.length) return [message('empty', tr('app.car.nothingToListen'), tr('app.car.noAudioLibraries'))];
    return tabs;
  }

  private async sections() {
    if (!this.libraries) {
      const api = this.requireApi();
      this.libraries = api.libraries().catch((e: unknown) => {
        this.libraries = null;
        throw e;
      });
    }
    if (!this.hasRadio) {
      const api = this.requireApi();
      this.hasRadio = this.env.liveTvEnabled
        ? api.channels({ kind: 'radio', limit: 1, withEpg: false }).then((r) => r.total > 0, () => {
            this.hasRadio = null;
            return false;
          })
        : Promise.resolve(false);
    }
    const [libs, radio] = await Promise.all([this.libraries, this.hasRadio]);
    return {
      music: this.env.musicEnabled && libs.some((l) => l.type === 'music'),
      books: libs.some((l) => l.type === 'audiobooks'),
      podcasts: libs.some((l) => l.type === 'podcasts'),
      radio,
    };
  }

  /** Live TV radio stations, in the profile's own channel order (Arrange channels), with what is on air now. */
  private async stations(api: MediaMaxClient): Promise<CarNode[]> {
    const res = await api.channels({ kind: 'radio', limit: LIMIT.stations, withEpg: true });
    for (const c of res.items) this.stationCache.set(c.id, c);
    if (!res.items.length) return [message('radio-empty', tr('web.sourceForm.radio'))];
    return res.items.map((c) => ({
      id: `station:${c.id}`,
      title: c.name,
      subtitle: c.nowPlaying?.title ?? c.categoryName ?? null,
      artworkUrl: c.logoUrl ? api.image(c.logoUrl, ART) : null,
      browsable: false,
      playable: true,
      playing: this.env.player().currentId === `${STATION_PREFIX}${c.id}`,
      mediaType: 'station',
    }));
  }

  private async playlistNodes(api: MediaMaxClient): Promise<CarNode[]> {
    const lists = await api.playlists('mine', 'music');
    return lists.filter((p) => !p.playlistKind || p.playlistKind === 'music').slice(0, LIMIT.playlists).map((p) => ({
      id: `playlist:${p.id}`, title: itemTitle(p),
      subtitle: p.childCount ? tr('app.tree.items', { childCount: p.childCount }) : null,
      artworkUrl: this.art(p), browsable: true, playable: false, mediaType: 'playlist',
    }));
  }

  private async home(api: MediaMaxClient): Promise<CarNode[]> {
    const has = await this.sections();
    const [spoken, recent, lists, songs] = await Promise.all([
      has.books || has.podcasts ? this.inProgress(api) : [],
      has.music ? this.recentTracks(api) : [],
      has.music ? this.playlistNodes(api).catch(() => []) : [],
      has.music ? api.items({ type: 'track', sort: 'random', limit: 8 }).then((r) => r.items, () => []) : [],
    ]);
    const nodes: CarNode[] = [];
    if (has.music) {
      nodes.push(
        { id: 'music:playlists', title: GROUP.playlists, icon: 'music.note.list', browsable: true, playable: false, mediaType: 'folder' },
        { id: 'music:songs', title: GROUP.songs, icon: 'music.note', browsable: true, playable: false, mediaType: 'folder' },
        ...this.downloadsTab(),
      );
      for (const list of lists.slice(0, 4)) nodes.push({ ...list, group: GROUP.playlists });
      const picks = songs.filter((s) => !recent.some((r) => r.id === s.id)).slice(0, 5);
      if (picks.length) nodes.push(...this.trackNodes(picks).map((n) => ({ ...n, group: GROUP.songs })));
    }
    for (const it of spoken.slice(0, LIMIT.continue)) {
      const node = it.type === 'bookpart' && it.parentId ? this.bookPartNode(it) : this.episodeNode(it);
      nodes.push({ ...node, group: GROUP.continueListening });
    }
    if (recent.length) {
      const ctx = this.context(recent);
      recent.forEach((_, i) => nodes.push({ ...this.trackNode(ctx, recent, i), group: GROUP.recentlyPlayed }));
    }
    if (!nodes.length) nodes.push(message('home-empty', tr('app.car.nothingInProgress'), tr('app.car.pickFromTabs')));
    return nodes;
  }

  /** In-progress audiobook parts and podcast episodes (one row per book), most recent first. */
  private async inProgress(api: MediaMaxClient): Promise<Item[]> {
    const [home, items] = await Promise.all([
      api.home().catch(() => null),
      api.items({ type: 'bookpart,podcastepisode', sort: 'lastPlayed', order: 'desc', limit: 40 }).catch(() => null),
    ]);
    const fromHome = (home?.rows ?? []).filter((r) => r.type === 'continue').flatMap((r) => r.items);
    const all = [...fromHome, ...(items?.items ?? [])].filter((it) => (it.type === 'bookpart' || it.type === 'podcastepisode') && !it.userData.played && it.userData.positionMs > 0);
    const seen = new Set<string>();
    const out: Item[] = [];
    for (const it of all) {
      const key = it.type === 'bookpart' && it.parentId ? `book:${it.parentId}` : it.id;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(it);
    }
    return out;
  }

  private async recentTracks(api: MediaMaxClient, limit: number = LIMIT.recent): Promise<Item[]> {
    const res = await api.items({ type: 'track', sort: 'lastPlayed', order: 'desc', limit: limit * 2 }).catch(() => null);
    return (res?.items ?? []).filter((t) => t.userData.lastPlayedAt).slice(0, limit);
  }

  private downloaded(): Item[] {
    return this.env.downloadedSongs?.() ?? [];
  }

  private downloadsTab(): CarNode[] {
    return this.downloaded().length ? [{ id: 'music:downloads', title: tr('settings.downloads'), icon: 'arrow.down.circle.fill', browsable: true, playable: false, mediaType: 'folder' }] : [];
  }

  private async books(api: MediaMaxClient): Promise<CarNode[]> {
    const [progress, all] = await Promise.all([this.inProgress(api), api.items({ type: 'audiobook', sort: 'title', order: 'asc', limit: LIMIT.books })]);
    const nodes: CarNode[] = progress
      .filter((p) => p.type === 'bookpart' && p.parentId)
      .slice(0, LIMIT.booksInProgress)
      .map((p) => ({ ...this.bookPartNode(p), group: GROUP.inProgress }));
    for (const b of all.items) {
      nodes.push({ id: `book:${b.id}`, title: b.title, subtitle: b.parentTitle ?? null, artworkUrl: this.art(b), browsable: false, playable: true, group: GROUP.allBooks, mediaType: 'audiobook' });
    }
    if (!nodes.length) nodes.push(message('books-empty', tr('app.car.noAudiobooks')));
    return nodes;
  }

  private async podcasts(api: MediaMaxClient): Promise<CarNode[]> {
    const subs = await api.podcasts();
    if (!subs.length) return [message('podcasts-empty', tr('app.car.noPodcasts'), tr('app.car.subscribeInVibe'))];
    return subs.slice(0, LIMIT.podcasts).map((s) => ({
      id: `podcast:${s.itemId}`,
      title: s.title,
      subtitle: s.episodeCount ? tr('app.tree.episodes', { episodeCount: s.episodeCount }) : null,
      artworkUrl: s.imageUrl ? this.env.api?.image(s.imageUrl, ART) ?? null : null,
      browsable: true,
      playable: false,
      mediaType: 'podcast',
    }));
  }

  private queue(): CarNode[] {
    const { queue, index } = this.env.player();
    return queue.slice(index, index + LIMIT.queue).map((t, i) => ({
      id: `q:${index + i}:${t.id}`,
      title: t.title,
      subtitle: t.grandparentTitle ?? t.parentTitle ?? null,
      artworkUrl: this.art(t),
      browsable: false,
      playable: true,
      playing: i === 0,
      mediaType: t.type === 'track' ? 'track' : t.type === 'bookpart' ? 'chapter' : 'episode',
      explicit: isExplicit(t),
    }));
  }

  // --------------------------------------------------------------- search

  async search(query: string): Promise<CarNode[]> {
    const api = this.requireApi();
    const q = query.trim();
    if (!q) return [];
    const res = await api.search(q, LIMIT.search);
    const audio = res.items.filter((it) => SEARCH_ORDER.includes(it.type));
    const tracks = audio.filter((t) => t.type === 'track');
    const ctx = tracks.length ? this.context(tracks) : '';
    const nodes: CarNode[] = [];
    for (const it of audio) {
      switch (it.type) {
        case 'track':
          nodes.push({ ...this.trackNode(ctx, tracks, tracks.indexOf(it)), group: GROUP.songs });
          break;
        case 'album':
          nodes.push({ id: `album:${it.id}`, title: it.title, subtitle: it.parentTitle ?? null, artworkUrl: this.art(it), browsable: true, playable: false, group: GROUP.albums, mediaType: 'album', explicit: isExplicit(it) });
          break;
        case 'artist':
          nodes.push({ id: `artist:${it.id}`, title: it.title, artworkUrl: this.art(it), browsable: true, playable: false, group: GROUP.artists, mediaType: 'artist' });
          break;
        case 'playlist':
          nodes.push({ id: `playlist:${it.id}`, title: it.title, artworkUrl: this.art(it), browsable: true, playable: false, group: GROUP.playlists, mediaType: 'playlist' });
          break;
        case 'audiobook':
          nodes.push({ id: `book:${it.id}`, title: it.title, subtitle: it.parentTitle ?? null, artworkUrl: this.art(it), browsable: false, playable: true, group: GROUP.audiobooks, mediaType: 'audiobook' });
          break;
        case 'bookpart':
          if (it.parentId) nodes.push({ ...this.bookPartNode(it), group: GROUP.audiobooks });
          break;
        case 'podcast':
          nodes.push({ id: `podcast:${it.id}`, title: it.title, artworkUrl: this.art(it), browsable: true, playable: false, group: GROUP.podcasts, mediaType: 'podcast' });
          break;
        case 'podcastepisode':
          nodes.push({ ...this.episodeNode(it), group: GROUP.episodes });
          break;
      }
    }
    // Group rows by kind (CarPlay / Android Auto show one header per run of the same group).
    const order = groupOrder();
    return nodes.sort((a, b) => order.indexOf(a.group ?? '') - order.indexOf(b.group ?? ''));
  }

  // ----------------------------------------------------------------- play

  /** Resolves a playable node id to a queue. */
  async resolvePlay(mediaId: string): Promise<PlayRequest> {
    const [kind, rest] = split(mediaId);
    if (kind === 'q') {
      const [idxStr, itemId] = split(rest);
      const { queue, index } = this.env.player();
      const idx = Number(idxStr);
      // The row itself while it is still there. The queue may have changed since the car drew its list, and can hold
      // a song twice: then the copy still to come, else the one there is.
      if (itemId && queue[idx]?.id !== itemId) {
        const ahead = queue.findIndex((t, i) => i >= index && t.id === itemId);
        const byId = ahead >= 0 ? ahead : queue.findIndex((t) => t.id === itemId);
        if (byId >= 0) return { kind: 'jump', index: byId };
      }
      if (!Number.isInteger(idx) || idx < 0 || idx >= queue.length) return { kind: 'none' };
      return { kind: 'jump', index: idx };
    }
    if (kind === 'play') {
      // play:<context>:<index>:<itemId>, from the list it was shown in (no request: works without a connection).
      const [ctx, indexAndId] = split(rest);
      const [index, itemId] = split(indexAndId);
      const list = this.contexts.get(ctx);
      const i = Number(index);
      if (list && list[i]?.id === itemId) return { kind: 'queue', items: list, index: i };
      return { kind: 'queue', items: [await this.requireApi().item(itemId)], index: 0 };
    }
    const api = this.requireApi();
    switch (kind) {
      case 'radio': {
        const t = await api.item(rest);
        return t.type === 'track' ? { kind: 'radio', seed: { id: t.id, title: t.title } } : { kind: 'none' };
      }
      case 'moodradio':
        return RADIO_MOODS.some((m) => m.key === rest) ? { kind: 'radio', mood: rest } : { kind: 'none' };
      case 'familyradio':
        return rest ? { kind: 'radio', families: [rest] } : { kind: 'none' };
      case 'music': {
        if (rest !== 'shuffle') return { kind: 'none' };
        return this.shuffleAll(api);
      }
      case 'book':
        return this.resumeBook(api, rest);
      case 'episode':
        return { kind: 'queue', items: [await api.item(rest)], index: 0 };
      case 'station': {
        const c = this.stationCache.get(rest) ?? (await api.channel(rest));
        return { kind: 'queue', items: [stationItem(c)], index: 0 };
      }
    }
    return { kind: 'none' };
  }

  /**
   * Voice / "play from search" (Android Auto and Google Assistant, Siri "Play … in Vibe"). An
   * empty query means "play something": the caller resumes the current queue; otherwise continue
   * listening, else shuffle the music. `hints` (media type, artist, album) come from the assistant's
   * structured request when it sends one and steer which search result is played.
   */
  async resolveSearchPlay(query: string, hints?: VoiceSearchHints | null): Promise<PlayRequest> {
    const api = this.requireApi();
    const q = voiceQuery(query, hints);
    if (!q) {
      const has = await this.sections();
      if (has.books || has.podcasts) {
        const [first] = await this.inProgress(api);
        if (first) return first.type === 'bookpart' && first.parentId ? this.resumeBook(api, first.parentId) : { kind: 'queue', items: [first], index: 0 };
      }
      return has.music ? this.shuffleAll(api) : { kind: 'none' };
    }
    const res = await api.search(q, LIMIT.search);
    const best = pickBestMatch(res.items, SEARCH_ORDER, hints);
    if (!best) return { kind: 'none' };
    switch (best.type) {
      case 'track': {
        const tracks = res.items.filter((t) => t.type === 'track');
        return { kind: 'queue', items: tracks, index: Math.max(0, tracks.indexOf(best)) };
      }
      case 'album':
      case 'playlist': {
        const kids = await api.children(best.id, best.type === 'album' ? { sort: 'index', order: 'asc', limit: LIMIT.tracks } : { limit: LIMIT.tracks });
        return { kind: 'queue', items: kids.items.filter((t) => isAudioItem(t.type)), index: 0 };
      }
      case 'artist': {
        const all = await api.items({ ancestorId: best.id, type: 'track', sort: 'index', limit: 500 });
        return { kind: 'queue', items: all.items, index: 0, shuffle: true };
      }
      case 'audiobook':
        return this.resumeBook(api, best.id);
      case 'bookpart':
        return best.parentId ? this.resumeBook(api, best.parentId) : { kind: 'queue', items: [best], index: 0 };
      case 'podcast': {
        const next = await api.next(best.id).catch(() => null);
        if (next) return { kind: 'queue', items: [next], index: 0 };
        const newest = await api.children(best.id, { sort: 'releaseDate', order: 'desc', limit: 1 });
        return newest.items[0] ? { kind: 'queue', items: [newest.items[0]], index: 0 } : { kind: 'none' };
      }
      case 'podcastepisode':
        return { kind: 'queue', items: [best], index: 0 };
    }
    return { kind: 'none' };
  }

  private async shuffleAll(api: MediaMaxClient): Promise<PlayRequest> {
    const res = await api.items({ type: 'track', sort: 'random', limit: LIMIT.shuffle });
    return { kind: 'queue', items: res.items, index: 0, shuffle: true };
  }

  /** Same as the book page: GET /items/:id/next picks the part, the player resumes its position. */
  private async resumeBook(api: MediaMaxClient, bookId: string): Promise<PlayRequest> {
    const [next, parts] = await Promise.all([api.next(bookId).catch(() => null), api.children(bookId, { sort: 'index', order: 'asc', limit: 1000 })]);
    const audio = parts.items.filter((p) => isAudioItem(p.type));
    const i = next ? audio.findIndex((p) => p.id === next.id) : -1;
    if (i >= 0) return { kind: 'queue', items: audio, index: i };
    if (next) return { kind: 'queue', items: [next], index: 0 };
    return audio.length ? { kind: 'queue', items: audio, index: 0 } : { kind: 'none' };
  }

  // ---------------------------------------------------------------- nodes

  private albumNode(a: Item, subtitle: string | null): CarNode {
    return { id: `album:${a.id}`, title: a.title, subtitle, artworkUrl: this.art(a), browsable: true, playable: false, mediaType: 'album', explicit: isExplicit(a) };
  }

  private trackNodes(tracks: Item[]): CarNode[] {
    if (!tracks.length) return [message('no-tracks', tr('app.car.nothingToPlay'))];
    const ctx = this.context(tracks);
    return tracks.map((_, i) => this.trackNode(ctx, tracks, i));
  }

  private trackNode(ctx: string, list: Item[], i: number): CarNode {
    const t = list[i];
    return {
      id: `play:${ctx}:${i}:${t.id}`,
      title: t.title,
      subtitle: t.grandparentTitle ?? t.parentTitle ?? null,
      artworkUrl: this.art(t),
      browsable: false,
      playable: true,
      playing: t.id === this.env.player().currentId,
      mediaType: t.type === 'track' ? 'track' : t.type === 'bookpart' ? 'chapter' : 'episode',
      explicit: isExplicit(t),
    };
  }

  /** An audiobook part in progress, shown as its book (playing resumes the book). */
  private bookPartNode(part: Item): CarNode {
    return {
      id: `book:${part.parentId}`,
      title: part.parentTitle ?? part.title,
      subtitle: [part.grandparentTitle, part.parentTitle ? part.title : null].filter(Boolean).join(' · ') || null,
      artworkUrl: this.art(part),
      browsable: false,
      playable: true,
      progress: progressFraction(part) || null,
      playing: part.id === this.env.player().currentId,
      mediaType: 'audiobook',
    };
  }

  private episodeNode(ep: Item): CarNode {
    return {
      id: `episode:${ep.id}`,
      title: ep.title,
      subtitle: [ep.parentTitle, formatDate(ep.releaseDate), formatDuration(ep.durationMs)].filter(Boolean).join(' · ') || null,
      artworkUrl: this.art(ep),
      browsable: false,
      playable: true,
      progress: ep.userData.played ? 1 : progressFraction(ep) || null,
      playing: ep.id === this.env.player().currentId,
      mediaType: 'episode',
    };
  }

  private art(it: Item): string | null {
    return this.env.cover?.(it.id) ?? this.env.api?.image(it.posterUrl ?? it.thumbUrl ?? it.backdropUrl, ART) ?? null;
  }

  private context(items: Item[]): string {
    const key = `c${++this.seq}`;
    this.contexts.set(key, items);
    while (this.contexts.size > LIMIT.contexts) {
      const oldest = this.contexts.keys().next().value;
      if (oldest === undefined) break;
      this.contexts.delete(oldest);
    }
    return key;
  }

  private requireApi(): MediaMaxClient {
    const { api, status, needsProfilePick } = this.env;
    if (!api || status !== 'signed-in' || needsProfilePick) throw new Error(status === 'offline' ? tr('app.car.cantReach') : tr('app.car.signInToBrowse'));
    return api;
  }
}

/** Item types the car can play or browse. Voice requests play the server's best-ranked match among them. */
const SEARCH_ORDER: Item['type'][] = ['track', 'album', 'artist', 'playlist', 'audiobook', 'bookpart', 'podcast', 'podcastepisode'];
/** Section headers (shown by Android Auto / CarPlay), in the viewer's language. */
const GROUP = {
  get continueListening() { return tr('app.car.continueListening'); },
  get recentlyPlayed() { return tr('app.car.recentlyPlayed'); },
  get inProgress() { return tr('web.smartListModal.inProgress'); },
  get allBooks() { return tr('app.car.allBooks'); },
  get songs() { return tr('web.search.songs'); },
  get albums() { return tr('web.library.albums'); },
  get artists() { return tr('web.playRules.artists'); },
  get playlists() { return tr('nav.playlists'); },
  get audiobooks() { return tr('web.search.audiobooks'); },
  get podcasts() { return tr('nav.podcasts'); },
  get episodes() { return tr('item.episodes'); },
};
const groupOrder = () => [GROUP.songs, GROUP.albums, GROUP.artists, GROUP.playlists, GROUP.audiobooks, GROUP.podcasts, GROUP.episodes, ''];
