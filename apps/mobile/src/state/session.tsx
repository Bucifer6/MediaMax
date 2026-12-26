/**
 * Session: saved servers, the active server + its branding, the signed-in
 * user, the typed API client and the realtime socket.
 */
import { STORE_BUILD } from '@/storeBuild';
import { setProblemReporter } from '@/utils/problemReports';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { likeStore } from './likes';
import { AppState, Alert, Platform } from 'react-native';
import * as Network from 'expo-network';
import { offlineRetryDelay } from './reconnect';
import { ApiError, MediaMaxClient, probeServer, sameOrigin } from '@/api/client';
import { getDeviceInfo } from '@/api/device';
import { getJSON, secureGet, secureRemove, secureSet, setJSON } from '@/api/storage';
import type { AuthResponse, Branding, DeviceInfo, FeatureFlags, SystemInfo, User, UserPreferences } from '@/api/types';
import { RealtimeSocket } from '@/api/ws';
import { ALL_FEATURES } from '@/theme/defaults';
import { emit } from '@/utils/events';
import { t as tr } from '@/i18n';
import { newAiConsentGate } from '@/ai/consent';
import { useOnline } from '@/utils/connectivity';
import { recentSearchesPrefix, SHARED_RECENT_SEARCHES_KEY } from '@/utils/recentSearches';

export interface SavedServer {
  /** SystemInfo.id */
  id: string;
  name: string;
  url: string;
  addedAt: string;
  lastUsedAt: string;
  /** Last signed-in user, shown on the server list. */
  userName?: string | null;
  logoUrl?: string | null;
}

export type SessionStatus = 'booting' | 'no-server' | 'signed-out' | 'signed-in' | 'offline';

interface SessionValue {
  status: SessionStatus;
  device: DeviceInfo | null;
  servers: SavedServer[];
  server: SavedServer | null;
  info: SystemInfo | null;
  branding: Branding | null;
  user: User | null;
  /** Client for the active server (token may be null when signed out). */
  api: MediaMaxClient | null;
  features: FeatureFlags;
  lockServer: boolean;
  error: string | null;
  addServer: (input: string, opts?: { allowHttp?: boolean; fromLink?: boolean }) => Promise<SavedServer>;
  selectServer: (id: string) => Promise<void>;
  removeServer: (id: string) => Promise<void>;
  completeLogin: (auth: AuthResponse) => Promise<void>;
  signOut: () => Promise<void>;
  /**
   * Accounts with profiles: open "Who's watching?" (keeps the session). Otherwise drop the token but keep the
   * server, returning to the server-wide profile picker on the login screen.
   */
  /** Open "Who's watching?". `manage`: also when the account has no profiles yet (to add one) instead of signing out. */
  switchProfile: (opts?: { manage?: boolean }) => Promise<void>;
  /** True while the "Who's watching?" picker should be shown (after signing in to an account with profiles). */
  needsProfilePick: boolean;
  /** Finish the picker: optionally with the session of the chosen profile. */
  completeProfilePick: (auth?: AuthResponse) => Promise<void>;
  refreshBranding: () => Promise<void>;
  refreshUser: () => Promise<void>;
  updatePreferences: (p: Partial<UserPreferences>) => Promise<void>;
  retry: () => Promise<void>;
  socket: RealtimeSocket | null;
}

const SessionContext = createContext<SessionValue | null>(null);

const SERVERS_KEY = 'mediamax.servers';
const LAST_SERVER_KEY = 'mediamax.lastServer';
const brandingKey = (id: string) => `mediamax.branding.${id}`;
const userKey = (id: string) => `mediamax.user.${id}`;
const tokenKey = (id: string) => `mediamax.token.${id}`;

/** The recent searches of everyone on a server: they go with this device's sign-in there. */
async function forgetRecentSearches(serverId: string): Promise<void> {
  try {
    const prefix = recentSearchesPrefix(serverId);
    await AsyncStorage.multiRemove((await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(prefix)));
  } catch {
    /* best effort */
  }
}

/** `next`, or `prev` when it is the same value (keeps object identity, so nothing re-renders). */
function sameJSON<T>(prev: T, next: T): T {
  if (prev === next) return prev;
  try {
    return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
  } catch {
    return next;
  }
}

const extra = (Constants.expoConfig?.extra ?? {}) as { defaultServerUrl?: string | null; lockServer?: boolean };

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>('booting');
  const [device, setDevice] = useState<DeviceInfo | null>(null);
  const [servers, setServers] = useState<SavedServer[]>([]);
  const [server, setServer] = useState<SavedServer | null>(null);
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [branding, setBranding] = useState<Branding | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [socket, setSocket] = useState<RealtimeSocket | null>(null);
  const [needsProfilePick, setNeedsProfilePick] = useState(false);
  const serversRef = useRef<SavedServer[]>([]);
  serversRef.current = servers;
  const handleUnauthorizedRef = useRef<(token: string | null) => void>(() => undefined);
  const tokenRef = useRef<string | null>(null);

  const api = useMemo(() => {
    if (!server || !device) return null;
    // A fresh permission check for hosted AI services per signed-in session (src/ai/consentGate.ts).
    return new MediaMaxClient({ baseUrl: server.url, token, device, onUnauthorized: (tok) => handleUnauthorizedRef.current(tok), beforeAi: newAiConsentGate() });
  }, [server, device, token]);
  // Playback and download failures go to the server's log (src/utils/problemReports.ts) while signed in.
  useEffect(() => {
    setProblemReporter(api && token ? (r) => api.post('/client-log', r) : null);
    return () => setProblemReporter(null);
  }, [api, token]);

  const persistServers = useCallback(async (list: SavedServer[]) => {
    setServers(list);
    await setJSON(SERVERS_KEY, list);
  }, []);

  const activateGenRef = useRef(0);

  /** Load a server: cached branding first (instant themed splash), then live data. */
  const activate = useCallback(
    async (srv: SavedServer, dev: DeviceInfo, opts: { quiet?: boolean } = {}) => {
      const gen = ++activateGenRef.current;
      // Quiet (offline reconnect attempts): keep the error text and don't swap in equal objects, or every attempt
      // would re-render the whole app (theme, providers) and flicker the error.
      if (!opts.quiet) setError(null);
      const [cachedBranding, cachedUser, storedToken] = await Promise.all([
        getJSON<Branding | null>(brandingKey(srv.id), null),
        getJSON<User | null>(userKey(srv.id), null),
        secureGet(tokenKey(srv.id)),
        setJSON(LAST_SERVER_KEY, srv.id),
      ]);
      if (gen !== activateGenRef.current) return;
      // Server and token change in the same render: the api client must never pair the new server's URL with the
      // previous server's token (or the reverse).
      setServer(srv);
      setToken(storedToken);
      if (cachedBranding) setBranding((prev) => sameJSON(prev, cachedBranding));
      // Airplane mode / no network at cold start: enter offline mode right away instead of stalling on 3 retries.
      const net = await Network.getNetworkStateAsync().catch(() => null);
      if (gen !== activateGenRef.current) return;
      if (net && (net.isConnected === false || net.type === Network.NetworkStateType.NONE) && storedToken && cachedUser) {
        setUser((prev) => sameJSON(prev, cachedUser));
        setStatus('offline');
        return;
      }
      const anon = new MediaMaxClient({ baseUrl: srv.url, token: storedToken, device: dev });
      try {
        // Fire systemInfo, branding and (when a token exists) me() in parallel to save a full RTT on cold start.
        const [sysRes, brandRes, meRes] = await Promise.allSettled([
          anon.systemInfo(),
          anon.branding(),
          storedToken ? anon.me() : Promise.resolve(null),
          storedToken ? anon.refreshUrlToken() : Promise.resolve(),
        ]);
        if (gen !== activateGenRef.current) return;
        if (sysRes.status === 'rejected') throw sysRes.reason;
        if (brandRes.status === 'rejected') throw brandRes.reason;
        setInfo(sysRes.value);
        setBranding((prev) => sameJSON(prev, brandRes.value));
        void setJSON(brandingKey(srv.id), brandRes.value);
        if (!storedToken) {
          setUser(null);
          setStatus('signed-out');
          return;
        }
        if (meRes.status === 'fulfilled' && meRes.value) {
          setUser(meRes.value);
          void setJSON(userKey(srv.id), meRes.value);
          setStatus('signed-in');
        } else if (meRes.status === 'rejected') {
          const e = meRes.reason;
          if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
            await secureRemove(tokenKey(srv.id));
            if (gen !== activateGenRef.current) return;
            setToken(null);
            setUser(null);
            setStatus('signed-out');
          } else throw e;
        }
      } catch (e) {
        if (gen !== activateGenRef.current) return;
        // Server unreachable: offline mode if we were signed in before (downloads still work).
        if (storedToken && cachedUser) {
          setUser((prev) => sameJSON(prev, cachedUser));
          setStatus('offline');
        } else {
          setStatus('signed-out');
        }
        setError(e instanceof Error ? e.message : tr('web.client.serverUnreachable'));
      }
    },
    [],
  );

  // Boot.
  useEffect(() => {
    let alive = true;
    (async () => {
      const [dev, initialList, lastId] = await Promise.all([
        getDeviceInfo(),
        getJSON<SavedServer[]>(SERVERS_KEY, []),
        getJSON<string | null>(LAST_SERVER_KEY, null),
      ]);
      if (!alive) return;
      setDevice(dev);
      void AsyncStorage.removeItem(SHARED_RECENT_SEARCHES_KEY).catch(() => undefined);
      let list = initialList;
      // White-label builds can bake in a server URL.
      if (!list.length && extra.defaultServerUrl) {
        try {
          const { baseUrl, info: sys } = await probeServer(extra.defaultServerUrl);
          const now = new Date().toISOString();
          list = [{ id: sys.id, name: sys.name, url: baseUrl, addedAt: now, lastUsedAt: now }];
          await setJSON(SERVERS_KEY, list);
        } catch {
          /* fall through to connect screen */
        }
      }
      if (!alive) return;
      setServers(list);
      const srv = list.find((s) => s.id === lastId) ?? list[0];
      if (!srv) {
        setStatus('no-server');
        return;
      }
      await activate(srv, dev);
    })();
    return () => {
      alive = false;
    };
  }, [activate]);

  const refreshBranding = useCallback(async () => {
    if (!api || !server) return;
    try {
      const b = await api.branding();
      setBranding((prev) => sameJSON(prev, b));
      void setJSON(brandingKey(server.id), b);
    } catch {
      /* keep the old branding */
    }
  }, [api, server]);

  const refreshUser = useCallback(async () => {
    if (!api?.token || !server) return;
    try {
      const me = await api.me();
      setUser(me);
      void setJSON(userKey(server.id), me);
    } catch {
      /* ignore */
    }
  }, [api, server]);

  const clearToken = useCallback(async () => {
    if (server) await Promise.all([secureRemove(tokenKey(server.id)), forgetRecentSearches(server.id)]);
    setToken(null);
    setUser(null);
    setNeedsProfilePick(false);
    setStatus((s) => (s === 'no-server' ? s : 'signed-out'));
  }, [server]);

  tokenRef.current = token;
  // Only a 401 for the token in use signs out. Switching profile ends the previous session on the server, and a
  // request still in flight with the old token (a background refresh, the realtime socket) came back 401 and signed
  // the new profile out too (seen on a Fire TV after entering a Kids profile's PIN).
  handleUnauthorizedRef.current = (tok) => {
    if (status === 'signed-in' && tok === tokenRef.current) void clearToken();
  };

  // Hearts are per user: another user or profile starts with a clean slate.
  useEffect(() => likeStore.clear(), [user?.id]);

  // Realtime socket while signed in.
  useEffect(() => {
    if (status !== 'signed-in' || !api?.token) return;
    // Rejected for auth (revoked token, signed out elsewhere, role changed): ask the server. A 401 signs out through
    // the client's onUnauthorized (which tears this socket down); a still-valid session reconnects.
    const ws = new RealtimeSocket(() => api.wsUrl(), {
      onUnauthorized: () => {
        api.me().then(
          (me) => {
            setUser(me);
            ws.resume();
          },
          (e) => {
            if (!(e instanceof ApiError && e.status === 401)) ws.resume();
          },
        );
      },
    });
    const unsub = ws.subscribe((evt) => {
      switch (evt.type) {
        case 'branding.updated':
          void refreshBranding();
          break;
        case 'userdata.updated':
          emit('userdata', { itemId: evt.itemId, userData: evt.userData });
          break;
        case 'recording.updated':
          emit('recording', evt.recording);
          break;
        case 'library.updated':
          emit('libraryUpdated', { libraryId: evt.libraryId });
          break;
        case 'session.terminated':
          emit('sessionTerminated', { sessionId: evt.sessionId, reason: evt.reason });
          break;
        case 'notification':
          emit('notification', { unread: evt.unread });
          break;
        case 'pair.updated':
          emit('pairUpdated', { status: evt.status });
          break;
        case 'pair.request': {
          // Someone signed in with another account wants to use their phone as this TV's remote: ask here.
          const req = evt.request;
          Alert.alert(tr('app.session.wantsToControlThis', { fromUserName: req.fromUserName }), tr('app.session.fromDeviceControl', { device: req.fromDeviceName }), [
            { text: tr('web.requests.decline'), style: 'cancel', onPress: () => void api.respondPair(req.id, false).catch(() => undefined) },
            { text: tr('web.remoteHost.allow'), onPress: () => void api.respondPair(req.id, true).catch(() => undefined) },
          ]);
          break;
        }
        case 'session.message':
          // A message from the server administrator (dashboard "Send message").
          Alert.alert(evt.header || tr('web.serverMessages.messageFrom', { from: evt.from }), evt.text);
          break;
      }
    });
    // A server restart gives it a new key for media-URL tokens, and the socket reconnects after one: renew the media
    // token then, or Cast, external players and the theme song would keep a token the server no longer accepts.
    let reconnect = false;
    const offOpen = ws.onOpen(() => {
      if (reconnect) void api.refreshUrlToken();
      reconnect = true;
    });
    ws.start();
    setSocket(ws);
    const appState = AppState.addEventListener('change', (s) => {
      if (s === 'active') ws.reconnectNow();
    });
    return () => {
      appState.remove();
      unsub();
      offOpen();
      ws.stop();
      setSocket(null);
    };
  }, [status, api, refreshBranding]);

  // Refresh branding when returning to the foreground (cheap and catches missed WS events).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshBranding();
    });
    return () => sub.remove();
  }, [refreshBranding]);

  const addServer = useCallback(
    async (input: string, opts: { allowHttp?: boolean; fromLink?: boolean } = {}) => {
      const dev = device ?? (await getDeviceInfo());
      // iOS and tvOS (react-native-tvos reports 'ios') allow plain HTTP to fewer local names (appleAllowsHttp).
      const { baseUrl, info: sys } = await probeServer(input, { ...opts, apple: Platform.OS === 'ios' });
      const now = new Date().toISOString();
      const existing = serversRef.current.find((s) => s.id === sys.id);
      // Any address can answer with a saved server's id, so the sign-in saved for one address never goes to another:
      // the same server at a new address is signed in to again (QA, 2026-12-11).
      const moved = !!existing && !sameOrigin(existing.url, baseUrl);
      // A link never changes a saved server's address: a server that moved is added by hand.
      if (moved && opts.fromLink) throw new Error(tr('app.connect.linkSavedServer', { name: existing.name, address: existing.url }));
      if (moved) await Promise.all([secureRemove(tokenKey(existing.id)), setJSON(userKey(existing.id), null), forgetRecentSearches(existing.id)]);
      const srv: SavedServer = existing
        ? { ...existing, url: baseUrl, name: sys.name, lastUsedAt: now, ...(moved ? { userName: null } : {}) }
        : { id: sys.id, name: sys.name, url: baseUrl, addedAt: now, lastUsedAt: now };
      await persistServers([srv, ...serversRef.current.filter((s) => s.id !== sys.id)]);
      setUser(null);
      setStatus('booting');
      await activate(srv, dev);
      return srv;
    },
    [device, activate, persistServers],
  );

  const selectServer = useCallback(
    async (id: string) => {
      const srv = serversRef.current.find((s) => s.id === id);
      if (!srv || !device) return;
      const updated = { ...srv, lastUsedAt: new Date().toISOString() };
      await persistServers(serversRef.current.map((s) => (s.id === id ? updated : s)));
      setUser(null);
      setInfo(null);
      setStatus('booting');
      await activate(updated, device);
    },
    [device, activate, persistServers],
  );

  const removeServer = useCallback(
    async (id: string) => {
      const srv = serversRef.current.find((s) => s.id === id);
      const stored = await secureGet(tokenKey(id));
      // Its cached profile, branding and recent searches go with the sign-in.
      await Promise.all([secureRemove(tokenKey(id)), setJSON(userKey(id), null), setJSON(brandingKey(id), null), forgetRecentSearches(id)]);
      const list = serversRef.current.filter((s) => s.id !== id);
      await persistServers(list);
      emit('serverRemoved', { serverId: id });
      if (server?.id === id) {
        setServer(null);
        setBranding(null);
        setUser(null);
        setToken(null);
        if (list[0] && device) await activate(list[0], device);
        else setStatus('no-server');
      }
      // Signed out on the server too (best effort: it may be unreachable), so this device's sign-in doesn't stay valid
      // and listed under the account's devices. Only now: a request still in flight with that token that comes back
      // 401 no longer matches the token in use, so it can't sign out the server this device moved on to.
      if (srv && stored && device) void new MediaMaxClient({ baseUrl: srv.url, token: stored, device }).logout().catch(() => undefined);
    },
    [server, device, activate, persistServers],
  );

  const completeLogin = useCallback(
    async (auth: AuthResponse) => {
      if (!server) return;
      await Promise.all([secureSet(tokenKey(server.id), auth.token), api?.withToken(auth.token).refreshUrlToken()]);
      void setJSON(userKey(server.id), auth.user);
      setToken(auth.token);
      setUser(auth.user);
      // Accounts with profiles continue to "Who's watching?" (the auth guard routes there).
      setNeedsProfilePick(!!auth.user.profileCount);
      await persistServers(
        serversRef.current.map((s) => (s.id === server.id ? { ...s, userName: auth.user.displayName, lastUsedAt: new Date().toISOString() } : s)),
      );
      setStatus('signed-in');
    },
    [api, server, persistServers],
  );

  const signOut = useCallback(async () => {
    try {
      await api?.logout();
    } catch {
      /* best effort */
    }
    await clearToken();
  }, [api, clearToken]);

  // Always the picker (it has Add profile, and Sign out to change account): signing straight out of an account
  // without profiles lost the TV's sign-in for anyone looking for where to add one.
  const switchProfile = useCallback(async (_opts?: { manage?: boolean }) => {
    setNeedsProfilePick(true);
  }, []);

  const completeProfilePick = useCallback(
    async (auth?: AuthResponse) => {
      if (auth && server) {
        await Promise.all([secureSet(tokenKey(server.id), auth.token), api?.withToken(auth.token).refreshUrlToken()]);
        void setJSON(userKey(server.id), auth.user);
        setToken(auth.token);
        setUser(auth.user);
        await persistServers(serversRef.current.map((s) => (s.id === server.id ? { ...s, userName: auth.user.displayName } : s)));
      }
      setNeedsProfilePick(false);
    },
    [api, server, persistServers],
  );

  const updatePreferences = useCallback(
    async (p: Partial<UserPreferences>) => {
      if (!api || !user) return;
      const optimistic: User = { ...user, preferences: { ...user.preferences, ...p } };
      setUser(optimistic);
      try {
        const updated = await api.updateMe({ preferences: p });
        setUser(updated);
        if (server) void setJSON(userKey(server.id), updated);
      } catch (e) {
        setUser(user);
        throw e;
      }
    },
    [api, user, server],
  );

  const retry = useCallback(async () => {
    if (server && device) {
      setStatus('booting');
      await activate(server, device);
    }
  }, [server, device, activate]);

  // Offline (launched without a connection, a TV powered on before its Wi-Fi was up): reconnect by itself when the
  // network comes back, when the app returns to the foreground, and with a backoff in between. Quietly: no splash
  // (status stays 'offline' until the server answers), so the Downloads tab keeps working meanwhile.
  const reconnecting = useRef(false);
  useEffect(() => {
    if (status !== 'offline' || !server || !device) return;
    let alive = true;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tryNow = async () => {
      if (!alive || reconnecting.current) return;
      reconnecting.current = true;
      try {
        await activate(server, device, { quiet: true });
      } catch {
        /* still offline */
      } finally {
        reconnecting.current = false;
      }
    };
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void tryNow().then(() => {
          if (!alive) return;
          attempt++;
          schedule();
        });
      }, offlineRetryDelay(attempt));
    };
    schedule();
    const subs: { remove(): void }[] = [];
    try {
      subs.push(
        Network.addNetworkStateListener((n) => {
          if (n.isConnected === false || n.type === Network.NetworkStateType.NONE) return;
          attempt = 0;
          void tryNow();
        }),
      );
    } catch {
      /* module unavailable: the backoff still retries */
    }
    subs.push(AppState.addEventListener('change', (s) => s === 'active' && void tryNow()));
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      subs.forEach((x) => x.remove());
    };
  }, [status, server, device, activate]);

  const features = useMemo<FeatureFlags>(() => ({ ...ALL_FEATURES, ...(branding?.features ?? info?.features ?? {}) }), [branding, info]);

  const value: SessionValue = {
    status,
    device,
    servers,
    server,
    info,
    branding,
    user,
    api,
    features,
    lockServer: !!extra.lockServer,
    error,
    addServer,
    selectServer,
    removeServer,
    completeLogin,
    signOut,
    switchProfile,
    needsProfilePick,
    completeProfilePick,
    refreshBranding,
    refreshUser,
    updatePreferences,
    retry,
    socket,
  };
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession outside SessionProvider');
  return ctx;
}

/** The client for a signed-in screen. Throws if used before sign-in (guarded by the router). */
export function useApi(): MediaMaxClient {
  const { api } = useSession();
  if (!api) throw new Error('No active server');
  return api;
}

/** Effective permissions: server features AND the user's own allowances. */
export function useCapabilities() {
  const { features, user, status, info } = useSession();
  const online = useOnline();
  const offline = status === 'offline' || (!Platform.isTV && !online);
  return useMemo(
    () => {
      const requests = !!features.requests && status === 'signed-in' && !offline;
      // Kids profiles without any request permission have no Discover (the server refuses it), as in the web app.
      const kidsNoRequests = !!user?.isKids && !!user.requestPermissions && (['movie', 'show', 'music', 'book'] as const).every((k) => user.requestPermissions![k] === 'none');
      // What plugins find, when this user may use them (never Kids profiles, never store builds): Discover's Music
      // (songs), Movies (films) and TV (episodes) tabs.
      const pluginsOn = !STORE_BUILD && status === 'signed-in' && !offline && !!user && !user.isKids && (!!user.allowExternalSources || user.isAdmin);
      const pluginKinds = pluginsOn ? (info?.sourceSearchKinds ?? []).filter((k) => k === 'track' || k === 'movie' || k === 'episode') : [];
      const pluginMusic = pluginKinds.includes('track');
      return {
      liveTv: features.liveTv && (user?.allowLiveTv ?? true),
      dvr: features.dvr && features.liveTv && (user?.allowDvr ?? false),
      music: features.music,
      photos: features.photos,
      downloads: features.downloads && (user?.allowDownloads ?? false),
      linkCodes: features.linkCodes,
      requests,
      pluginMusic,
      pluginKinds,
      /** Discover has something to show: requests, or plugins' tabs. */
      discover: (requests && !kidsNoRequests) || pluginKinds.length > 0,
      syncPlay: features.syncPlay && status === 'signed-in' && !offline,
      profilePicker: features.profilePicker,
      offline,
      };
    },
    [features, user, status, offline, info],
  );
}
