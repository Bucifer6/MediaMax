/**
 * Jellyfin apps: named values read from a JSON body first (names matched without regard to case), then from the
 * query string, for the routes the website calls with either (`POST /LiveTv/Programs` and the like).
 */
import { bodyField, type JfCall, type JfQuery } from './router.js';

const splitList = (s: string): string[] => s.split(',').map((v) => v.trim()).filter(Boolean);

export function bodyQuery(c: JfCall): JfQuery & { raw(name: string): unknown } {
  const q = c.q;
  /** The body's value, or undefined when the body lacks it (or has it as null) so the query string answers. */
  const fromBody = (name: string): unknown => {
    const v = bodyField(c.body, name);
    return v === null ? undefined : v;
  };
  const scalar = (v: unknown): string | undefined =>
    typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint' ? String(v) : undefined;
  return {
    get(name) {
      const v = fromBody(name);
      return v === undefined ? q.get(name) : scalar(v);
    },
    list(name) {
      const v = fromBody(name);
      if (v === undefined) return q.list(name);
      if (Array.isArray(v)) return v.flatMap((x) => (typeof x === 'string' ? splitList(x) : []));
      return typeof v === 'string' ? splitList(v) : [];
    },
    bool(name) {
      const v = fromBody(name);
      if (v === undefined) return q.bool(name);
      if (typeof v === 'boolean') return v;
      const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
      return s === 'true' ? true : s === 'false' ? false : undefined;
    },
    int(name) {
      const v = fromBody(name);
      if (v === undefined) return q.int(name);
      if (typeof v === 'number') return Number.isFinite(v) ? Math.trunc(v) : undefined;
      return typeof v === 'string' && /^\s*-?\d+\s*$/.test(v) ? parseInt(v, 10) : undefined;
    },
    raw(name) {
      const v = fromBody(name);
      return v === undefined ? q.get(name) : v;
    },
  };
}
