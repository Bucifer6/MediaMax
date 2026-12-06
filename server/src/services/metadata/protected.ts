import { parseJson } from '../../util/misc.js';

/**
 * Fields the metadata providers (TMDB, the built-in ones, plugins) must leave alone: the ones the user locked, and the
 * ones the item's NFO set (local metadata comes first; the scanner records them in extra.nfoFields). Camel-case names,
 * as in locked_fields.
 */
export function protectedFields(row: { locked_fields?: unknown; extra?: unknown }): Set<string> {
  const nfo = parseJson<{ nfoFields?: unknown }>(row.extra as string, {}).nfoFields;
  return new Set([...parseJson<string[]>(row.locked_fields as string, []), ...(Array.isArray(nfo) ? nfo.filter((f): f is string => typeof f === 'string') : [])]);
}
