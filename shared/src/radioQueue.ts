/**
 * Which songs of a top-up go into the queue of a radio (and of Endless on the web). When every song that fits has been
 * played, the server sends the ones played longest ago again. The players used to drop every song already in the queue,
 * played or not, so a radio over few songs stopped after its first round.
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
