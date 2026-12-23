/**
 * The queue of a radio (and of Endless on the web): which songs of a top-up go into it, and Shuffle. When every song that
 * fits has been played, the server sends the ones played longest ago again. The players used to drop every song already in
 * the queue, played or not, so a radio over few songs stopped after its first round. So a song can be in the queue twice.
 * And which of several starts of a queue is the newest.
 *
 * Pure and dependency-free: copied to web/src/player and apps/mobile/src/player by scripts/sync-types.mjs.
 */

/**
 * The songs of `answer`, in order, that are not the current song or still to come (`queue` from `index` on) and not
 * twice in the answer. A song that has been played may come again. Empty: nothing to add, so leave the queue as it is
 * (a changed queue makes the player ask again).
 */
export function newForQueue<T extends { id: string }>(queue: readonly { id: string }[], index: number, answer: readonly T[]): T[] {
  const ahead = new Set(queue.slice(Math.max(0, index)).map((q) => q.id));
  return answer.filter((t) => !ahead.has(t.id) && (ahead.add(t.id), true));
}

/**
 * `list` in its order, except that no song follows itself (nor `before`, the song played before the list) while another
 * one can go between. A song that makes up more than half of what is left goes next, or its copies would be left over.
 */
export function apart<T extends { id: string }>(list: readonly T[], before?: T): T[] {
  const left = [...list];
  const count = new Map<string, number>();
  for (const t of left) count.set(t.id, (count.get(t.id) ?? 0) + 1);
  if (count.size === left.length && !(before && count.has(before.id))) return left;
  const repeated = [...count.keys()].filter((id) => count.get(id)! > 1);
  const out: T[] = [];
  let last = before?.id;
  while (left.length) {
    const most = repeated.find((id) => id !== last && count.get(id)! * 2 > left.length);
    const at = left.findIndex((t) => (most ? t.id === most : t.id !== last));
    const [next] = left.splice(Math.max(0, at), 1);
    count.set(next.id, count.get(next.id)! - 1);
    out.push(next);
    last = next.id;
  }
  return out;
}

/**
 * Shuffle: the current song, then the others in random order, played ones too. A played copy of a song that is current or
 * still to come stays out, so a radio that has gone round does not get its songs twice. Two copies that are both still to
 * come were put there on purpose: both stay, `apart`.
 */
export function shuffledQueue<T extends { id: string }>(queue: readonly T[], index: number, random: () => number = Math.random): T[] {
  const ahead = queue.slice(Math.max(0, index));
  const ids = new Set(ahead.map((t) => t.id));
  const current = index >= 0 ? ahead.shift() : undefined;
  const rest = [...queue.slice(0, Math.max(0, index)).filter((t) => !ids.has(t.id)), ...ahead];
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return current ? [current, ...apart(rest, current)] : apart(rest);
}

/**
 * Counts the starts of one player: everything that puts a new queue in place (Play, a radio, a mix, Your DJ) or empties
 * it. Each calls this when it is pressed, before it asks the server, and what it gets tells whether it is still the
 * newest. When it is not, its answer came late and is dropped, a failure too: it used to replace what was started since.
 */
export function startCounter(): () => () => boolean {
  let newest = 0;
  return () => {
    const mine = ++newest;
    return () => mine === newest;
  };
}
