/**
 * Pure helpers for the plugins, smart home, storage and downloads admin screens (no React, no i18n), tested in
 * tests/admin-extras.test.mjs.
 */
import type { PluginCatalogEntry, PluginSetting } from '@/api/types';
import { compareVersions } from '@/utils/versions';

/** How the server masks a saved secret plugin setting. */
export const PLUGIN_SECRET_MASK = '••••••••';

/** "01:02:03" or "1.02:03:04" (a download client's time left) → parts; null when unknown, the text when unreadable. */
export function arrTimeLeft(t: string | null | undefined): { d: number; h: number; min: number; s: number } | string | null {
  if (!t) return null;
  const m = t.match(/^(?:(\d+)\.)?(\d+):(\d+):(\d+)/);
  if (!m) return t;
  return { d: Number(m[1] ?? 0), h: Number(m[2]), min: Number(m[3]), s: Number(m[4]) };
}

/** Short "1 d 2 h" / "3 h 4 min" / "5 min" / "6 s" form of arrTimeLeft. */
export function formatTimeLeft(t: string | null | undefined): string {
  const p = arrTimeLeft(t);
  if (p === null) return '—';
  if (typeof p === 'string') return p;
  if (p.d) return `${p.d} d ${p.h} h`;
  if (p.h) return `${p.h} h ${p.min} min`;
  if (p.min) return `${p.min} min`;
  return `${p.s} s`;
}

/** Plugin repositories must be https (plain http only for localhost, like the server rule). */
export function isRepositoryUrl(v: string): boolean {
  const m = v.trim().match(/^(https?):\/\/([^/:?#]+)(?::\d+)?(?:[/?#]|$)/i);
  if (!m) return false;
  const host = m[2].toLowerCase();
  return m[1].toLowerCase() === 'https' || host === 'localhost' || host === '127.0.0.1';
}

export function hostOf(url: string): string {
  const m = url.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i);
  return m ? m[1] : url;
}

/** "HH:MM" (24 h). */
export function isClockTime(v: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(v.trim());
}

/** Where a catalogue entry stands against what is installed. */
export function catalogState(e: Pick<PluginCatalogEntry, 'versions' | 'installedVersion'>, installedVersion?: string | null): { state: 'new' | 'update' | 'current'; latest: string | null } {
  const latest = [...e.versions].sort((a, b) => compareVersions(b.version, a.version))[0]?.version ?? null;
  const current = e.installedVersion ?? installedVersion ?? null;
  const state = !current ? 'new' : latest && compareVersions(latest, current) > 0 ? 'update' : 'current';
  return { state, latest };
}

export type PluginFormValue = string | boolean | null;

/** Editable value of one plugin setting: booleans as booleans, everything else as text. */
export function pluginInitialValue(s: Pick<PluginSetting, 'type' | 'default'>, current: string | number | boolean | null | undefined): PluginFormValue {
  const v = current !== undefined ? current : s.default ?? null;
  if (s.type === 'boolean') return v === true || v === 'true';
  return v == null ? '' : String(v);
}

/**
 * The PUT /admin/plugins/:id/settings body from the form, or the errors per key. Untouched secrets are left out so
 * the server keeps the saved value; numbers are sent as numbers (empty → null).
 */
export function pluginSettingsPayload(
  defs: readonly Pick<PluginSetting, 'key' | 'type' | 'required'>[],
  values: Record<string, PluginFormValue>,
  touched: ReadonlySet<string>,
): { values: Record<string, string | number | boolean | null>; errors: Record<string, 'required' | 'number'> } {
  const errors: Record<string, 'required' | 'number'> = {};
  const out: Record<string, string | number | boolean | null> = {};
  for (const s of defs) {
    const v = values[s.key];
    if (s.type === 'secret' && !touched.has(s.key)) {
      if (s.required && !v) errors[s.key] = 'required';
      continue;
    }
    const empty = v === '' || v == null;
    if (s.type === 'number' && !empty && !Number.isFinite(Number(v))) errors[s.key] = 'number';
    else if (s.required && s.type !== 'boolean' && empty) errors[s.key] = 'required';
    out[s.key] = s.type === 'number' ? (empty ? null : Number(v)) : s.type === 'select' && empty ? null : v;
  }
  return { values: out, errors };
}

/** Webhook ids Home Assistant accepts. */
export function cleanWebhookId(v: string): string {
  return v.replace(/[^A-Za-z0-9_-]/g, '');
}
