/**
 * What a settings page sends when it is saved, web and phone: the parts of the settings that were changed on it since it was
 * loaded, and none that weren't. A part goes whole, only of `transcoding` the changed settings alone. The server lays that over
 * what it has stored, so a part that another page, the phone or the server itself has changed meanwhile isn't undone.
 * (Tests: web/test/settingsDraft.test.ts, apps/mobile/tests/admin-form.test.mjs.)
 *
 * The canonical copy lives in shared/src/settingsPatch.ts; `node scripts/sync-types.mjs` copies it verbatim to web/src/admin and
 * apps/mobile/src/admin. (So it imports nothing.)
 */

type Obj = Record<string, unknown>;

/** JSON equality (settings are plain JSON). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

/**
 * The top-level keys of `draft` that differ from `original`, with their whole (draft) values: which parts were changed, for
 * `isDirty` and `settingsToSave`. (Not what a save sends: that is less.)
 */
export function topLevelPatch<T extends object>(original: T, draft: T): Partial<T> {
  const out: Partial<T> = {};
  const keys = new Set([...Object.keys(original), ...Object.keys(draft)]) as Set<keyof T & string>;
  for (const k of keys) {
    if (!sameValue((original as Obj)[k], (draft as Obj)[k])) out[k] = draft[k];
  }
  return out;
}

/** True when the draft has unsaved changes. */
export function isDirty<T extends object>(original: T | null | undefined, draft: T | null | undefined): boolean {
  if (!original || !draft) return false;
  return Object.keys(topLevelPatch(original, draft)).length > 0;
}

/**
 * [part, setting]: what the server keeps in two parts and mirrors from the other one, `ai.llm` and `subtitles.languages`
 * (server/src/services/settings.ts updateSettings). These two and no others, because an old value here, when the other part isn't
 * sent, counts as a change of that part: it would undo what another page saved there. What is missing here the server keeps.
 */
const MIRRORED = [['aiDj', 'llm'], ['openSubtitles', 'autoLanguages']] as const;

/**
 * What a save sends: the changed parts whole, except
 * - of `transcoding` only its changed settings, because others of them can change while the page is open (the server fills in the
 *   hardware it finds), and with a changed list of entries its number (`targetsRev`): by that the server keeps those that it has
 *   added since;
 * - without a mirrored setting that wasn't changed itself.
 * Empty when nothing was changed.
 */
export function settingsToSave<T extends { transcoding: object }>(loaded: T, draft: T): Partial<T> {
  const changed = topLevelPatch(loaded, draft) as Obj;
  if (changed.transcoding) {
    const { targetsRev } = draft.transcoding as Listed;
    const settings = topLevelPatch(loaded.transcoding, draft.transcoding);
    changed.transcoding = 'targets' in settings && targetsRev !== undefined ? { ...settings, targetsRev } : settings;
  }
  for (const [part, setting] of MIRRORED) {
    const now = changed[part] as Obj | undefined;
    if (!now || !sameValue(now[setting], ((loaded as Obj)[part] as Obj | undefined)?.[setting])) continue;
    const { [setting]: _unchanged, ...rest } = now;
    changed[part] = rest;
  }
  return changed as Partial<T>;
}

/** The list of transcoding entries, with its number and those with which the server has added some (TranscodeTarget.added). */
type Listed = { targets?: { id: string; added?: number }[]; targetsRev?: number };

/**
 * The server has added entries to the list while a page was open (`now`: its settings as they are). They go to the end of the list both in
 * what the page has loaded and in what is edited there, so that they are no change of this page. Everything else on it stays as it is.
 */
export function withAdded<T extends { transcoding: object }>(loaded: T, draft: T, now: T): { loaded: T; draft: T } {
  const { targetsRev: known = 0 } = loaded.transcoding as Listed;
  const { targets = [], targetsRev = 0 } = now.transcoding as Listed;
  if (targetsRev <= known) return { loaded, draft };
  const taken = (s: T): T => {
    const { targets: its = [] } = s.transcoding as Listed;
    const added = targets.filter((x) => (x.added ?? 0) > known && !its.some((y) => y.id === x.id));
    return { ...s, transcoding: { ...s.transcoding, targets: [...its, ...added], targetsRev } };
  };
  return { loaded: taken(loaded), draft: taken(draft) };
}

/**
 * One save: `send` gets what was changed and answers with all settings as the server has them now. When nothing was changed it
 * isn't called, and the answer is what was loaded. The page takes the answer as both what it has loaded and what is edited.
 */
export async function saveChanges<T extends { transcoding: object }>(loaded: T, draft: T, send: (changed: Partial<T>) => Promise<T>): Promise<T> {
  const changed = settingsToSave(loaded, draft);
  return Object.keys(changed).length ? send(changed) : loaded;
}
