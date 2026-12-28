/**
 * What a settings page sends when it is saved, web and phone: what was changed on it since it was loaded. The server lays that
 * over what it has stored, so what another page, the phone or the server itself has changed meanwhile isn't undone. (No
 * imports: the file is copied as it is.)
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
 * The top-level keys of `draft` that differ from `original`, with their whole (draft) values: what a save sends to
 * an endpoint that merges top-level keys (PUT /settings), so settings changed meanwhile elsewhere are left alone.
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
 * What a save sends: the changed parts whole, but of `transcoding` only its changed settings, because others of them can
 * change while the page is open (the server fills in the hardware it finds). Empty when nothing was changed.
 */
export function settingsToSave<T extends { transcoding: object }>(loaded: T, draft: T): Partial<T> {
  const changed = topLevelPatch(loaded, draft);
  if (changed.transcoding) changed.transcoding = topLevelPatch(loaded.transcoding, draft.transcoding) as T['transcoding'];
  return changed;
}
