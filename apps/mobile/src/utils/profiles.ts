/** Profile editor choices and rules (web components/ProfileEditor.tsx, api/profiles.ts), pure for tests. */
import type { RequestPermissions } from '@/api/types';
import { t as tr } from '@/i18n';

export const PROFILE_COLORS = ['#e50914', '#f5b700', '#2a9d8f', '#4361ee', '#7b2cbf', '#ef476f', '#06d6a0', '#ff7a59', '#8d6e63', '#48cae4'];

/** Audio / subtitle language choices ('' = server default); names in their own language. */
export const PROFILE_LANGUAGES: [string, string][] = [
  ['en', 'English'], ['de', 'Deutsch'], ['fr', 'Français'], ['es', 'Español'], ['it', 'Italiano'], ['nl', 'Nederlands'], ['pt', 'Português'], ['sv', 'Svenska'],
  ['da', 'Dansk'], ['no', 'Norsk'], ['fi', 'Suomi'], ['pl', 'Polski'], ['ro', 'Română'], ['tr', 'Türkçe'], ['ja', '日本語'], ['ko', '한국어'], ['zh', '中文'],
];

export const RATING_CHOICES: { value: string; label: () => string }[] = [
  { value: 'TV-Y', label: () => tr('web.profiles.tvYAllChildren') },
  { value: 'TV-Y7', label: () => tr('web.profiles.tvY77') },
  { value: 'G', label: () => tr('web.profiles.gGeneralAudiences') },
  { value: 'PG', label: () => tr('web.profiles.pgParentalGuidance') },
  { value: '12A', label: () => '12A / 12' },
  { value: 'PG-13', label: () => tr('web.profiles.pg1313') },
  { value: 'TV-14', label: () => tr('web.profiles.tv1414') },
  { value: '15', label: () => '15' },
  { value: 'R', label: () => 'R · 17+' },
  { value: 'TV-MA', label: () => tr('web.profiles.tvMaMature') },
];

export const DEFAULT_REQUEST_PERMISSIONS: RequestPermissions = {
  movie: 'request', show: 'request', movie4k: 'none', show4k: 'none', music: 'request', book: 'request',
  manageRequests: false, reportIssues: true, watchlistAutoRequest: false,
};
/** A profile's own permissions start with nothing requestable (the owner opens them up). */
export const LOCKED_REQUEST_PERMISSIONS: RequestPermissions = { ...DEFAULT_REQUEST_PERMISSIONS, movie: 'none', show: 'none', music: 'none', book: 'none' };

export interface ProfileDraft {
  isKids: boolean;
  kidsTheme: boolean;
  hideUnrated: boolean;
  /** Skip explicit music (optional: drafts without it are left alone). */
  hideExplicit?: boolean;
  maxContentRating: string | null;
  requestPermissions: RequestPermissions | null;
}

/** Turning "kids profile" on also turns on the kids theme, hides unrated titles and explicit music, sets a rating limit and blocks requests. */
export function withKids<D extends ProfileDraft>(d: D, on: boolean, kidsDefaultRating = 'PG'): D {
  return {
    ...d,
    isKids: on,
    kidsTheme: on,
    hideUnrated: on ? true : d.hideUnrated,
    ...(d.hideExplicit !== undefined ? { hideExplicit: on ? true : d.hideExplicit } : {}),
    maxContentRating: on && !d.maxContentRating ? kidsDefaultRating : d.maxContentRating,
    requestPermissions: on ? { ...LOCKED_REQUEST_PERMISSIONS, reportIssues: false } : d.requestPermissions,
  };
}

/** Library access: null = all of the owner's libraries. */
export function toggleLibrary(cur: string[] | null, all: string[], id: string): string[] | null {
  const base = cur ?? all;
  const next = base.includes(id) ? base.filter((x) => x !== id) : [...base, id];
  return next.length === all.length && all.every((x) => next.includes(x)) ? null : next;
}

export const pinValid = (pin: string) => /^\d{4,8}$/.test(pin);
