/**
 * Programme reminders ("Remind me" in the guide, web livetv/reminders.ts): a local notification a minute before the
 * programme starts, kept on this device. Tapping it opens the channel. Phones and tablets only (no notifications
 * module on TVs).
 */
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import type { Channel, Program } from '@/api/types';
import { getJSON, setJSON } from '@/api/storage';
import { t as tr } from '@/i18n';
import { reminderAt, reminderId } from '@/utils/reminders';
import { episodeAlertsSupported, NOTIFICATION_CHANNEL, notificationsAllowed } from './episodeAlerts';

export const remindersSupported = episodeAlertsSupported;
const KEY = 'mm.reminders.programs';

type Saved = Record<string, number>;
const listeners = new Set<() => void>();
let cache: Saved | null = null;
async function load(): Promise<Saved> {
  if (cache) return cache;
  const all = await getJSON<Saved>(KEY, {});
  // Forget reminders that already fired.
  const now = Date.now();
  cache = Object.fromEntries(Object.entries(all).filter(([, at]) => at > now - 3600000));
  return cache;
}
async function save(next: Saved) {
  cache = next;
  await setJSON(KEY, next);
  listeners.forEach((l) => l());
}

/** Is a reminder set for this programme (re-renders when reminders change)? */
export function useReminder(programId: string | null | undefined): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!programId || !remindersSupported) return;
    let live = true;
    const read = () => void load().then((s) => live && setOn(!!s[programId]));
    read();
    listeners.add(read);
    return () => {
      live = false;
      listeners.delete(read);
    };
  }, [programId]);
  return on;
}

/** Set or remove the reminder; returns whether one is set now (false also when notifications aren't allowed). */
export async function toggleReminder(p: Program, channel: Pick<Channel, 'id' | 'name'> | null | undefined): Promise<boolean> {
  const saved = await load();
  const id = reminderId(p.id);
  const N = await notificationsAllowed();
  if (saved[p.id]) {
    if (N) await N.cancelScheduledNotificationAsync(id).catch(() => undefined);
    const next = { ...saved };
    delete next[p.id];
    await save(next);
    return false;
  }
  const at = reminderAt(p.start);
  if (!N || at == null) return false;
  const body = tr('web.reminders.starts', { title: p.title, value: tr('web.reminders.inAMinute'), value2: channel?.name ? ` ${tr('web.reminders.on', { channelName: channel.name })}` : '' });
  await N.scheduleNotificationAsync({
    identifier: id,
    content: { title: p.title, body, data: { url: `/live/${encodeURIComponent(p.channelId)}` } },
    trigger: { type: N.SchedulableTriggerInputTypes.DATE, date: new Date(at), ...(Platform.OS === 'android' ? { channelId: NOTIFICATION_CHANNEL } : {}) },
  });
  await save({ ...saved, [p.id]: at });
  return true;
}
