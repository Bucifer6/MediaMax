/**
 * "New episode" alerts (phones and tablets): local notifications on the day an episode of a show you follow airs,
 * planned from your server's calendar. Opt-in per device (Settings → Notifications); nothing goes through a push
 * service: the app re-plans when it comes to the foreground (at most every 6 hours).
 */
import { AppState, Platform } from 'react-native';
import { router } from 'expo-router';
import { getJSON, setJSON } from '@/api/storage';
import type { MediaMaxClient } from '@/api/client';
import { episodeAlertPlan } from './episodeAlertPlan';
import { t as tr } from '@/i18n';

const KEY = 'mm.alerts.episodes';
const LAST_KEY = 'mm.alerts.episodes.last';
const EVERY_MS = 6 * 3600000;

export const episodeAlertsSupported = Platform.OS !== 'web' && !Platform.isTV;

type NotificationsModule = typeof import('expo-notifications');
let mod: NotificationsModule | null = null;
/** Loaded on first use: tvOS builds have no notifications module, and loading it at start-up would crash them. */
function notifications(): NotificationsModule | null {
  if (!episodeAlertsSupported) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  mod ??= require('expo-notifications') as NotificationsModule;
  return mod;
}

const CHANNEL = 'episodes';
let prepared = false;
/** Android 13+: a channel must exist before asking; alerts also show while the app is open. */
async function prepare(N: NotificationsModule) {
  if (prepared) return;
  prepared = true;
  N.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }) });
  if (Platform.OS === 'android') await N.setNotificationChannelAsync(CHANNEL, { name: tr('app.calendar.newEpisodes'), importance: N.AndroidImportance.DEFAULT });
}

/** "YYYY-MM-DD" of a local date. */
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const openUrl = (url: unknown) => {
  // A show (episode alerts) or a channel (programme reminders, programReminders.ts).
  if (typeof url === 'string' && /^\/(item|live)\/[\w%.:-]+$/.test(url)) router.push(url as never);
};

/** The notifications module, set up (handler, Android channel) and allowed by the user; null when it can't be. */
export async function notificationsAllowed(): Promise<NotificationsModule | null> {
  const N = notifications();
  if (!N) return null;
  await prepare(N);
  const p = await N.requestPermissionsAsync();
  return p.granted ? N : null;
}
export const NOTIFICATION_CHANNEL = CHANNEL;

export const getEpisodeAlerts = () => getJSON<boolean>(KEY, false);

/** Turn alerts on (asks for notification permission) or off (clears what was planned). Returns the new state. */
export async function setEpisodeAlerts(on: boolean, api: MediaMaxClient): Promise<boolean> {
  const N = notifications();
  if (!N) return false;
  if (on) {
    await prepare(N);
    const p = await N.requestPermissionsAsync();
    if (!p.granted) return false;
  }
  await setJSON(KEY, on);
  await setJSON(LAST_KEY, 0);
  if (on) await planEpisodeAlerts(api, true);
  else await clearPlanned();
  return on;
}

export async function clearPlanned() {
  const N = notifications();
  if (!N) return;
  const list = await N.getAllScheduledNotificationsAsync();
  await Promise.all(list.filter((n) => n.identifier.startsWith('vibe-ep-')).map((n) => N.cancelScheduledNotificationAsync(n.identifier)));
  // Nothing is planned any more: the next plan must run, not wait out the 6-hour throttle. (planEpisodeAlerts
  // calls this too and stamps LAST_KEY after scheduling.)
  await setJSON(LAST_KEY, 0);
}

export async function planEpisodeAlerts(api: MediaMaxClient, force = false) {
  const N = notifications();
  if (!N || !(await getEpisodeAlerts())) return;
  await prepare(N);
  const last = await getJSON<number>(LAST_KEY, 0);
  if (!force && Date.now() - last < EVERY_MS) return;
  const from = localDay(new Date());
  const to = localDay(new Date(Date.now() + 14 * 86400000));
  const cal = await api.calendar({ from, to });
  await clearPlanned();
  for (const a of episodeAlertPlan(cal.entries ?? [])) {
    await N.scheduleNotificationAsync({
      identifier: a.id,
      content: { title: a.title, body: a.body, data: { url: `/item/${a.itemId}` } },
      trigger: { type: N.SchedulableTriggerInputTypes.DATE, date: new Date(a.at), ...(Platform.OS === 'android' ? { channelId: CHANNEL } : {}) },
    });
  }
  await setJSON(LAST_KEY, Date.now());
}

/** The alert tap that started the app is handled once per process, not again on every profile switch. */
let launchHandled = false;

/** Re-plan whenever the app comes back to the foreground (`force`: now, e.g. another profile). Returns the unsubscribe. */
export function watchEpisodeAlerts(api: MediaMaxClient, force = false): () => void {
  const N = notifications();
  if (!N) return () => undefined;
  void planEpisodeAlerts(api, force).catch(() => undefined);
  const sub = AppState.addEventListener('change', (s) => {
    if (s === 'active') void planEpisodeAlerts(api).catch(() => undefined);
  });
  // Tapping an alert opens the show (also when the tap started the app).
  if (!launchHandled) {
    launchHandled = true;
    void N.getLastNotificationResponseAsync()
      .then((r) => {
        if (!r) return;
        openUrl(r.notification.request.content.data?.url);
        // Also forget it natively, so a JS reload (or a later read) does not open the same show again.
        void N.clearLastNotificationResponseAsync().catch(() => undefined);
      })
      .catch(() => undefined);
  }
  const tap = N.addNotificationResponseReceivedListener((r) => openUrl(r.notification.request.content.data?.url));
  return () => {
    sub.remove();
    tap.remove();
  };
}
