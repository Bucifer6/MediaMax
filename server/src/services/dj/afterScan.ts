/** After a library scan: start DJ analysis if new or changed tracks are waiting. Resolves whether it started it. */
export async function analyseAfterScan(pending: () => number, run: () => Promise<boolean>): Promise<boolean> {
  if (pending() <= 0) return false;
  await run();
  return true;
}
