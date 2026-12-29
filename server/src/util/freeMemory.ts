import os from 'node:os';

/** How much memory programs can still get. An object, so that tests can put their own answer in its place. */
export const freeMemory = {
  /** null: not known. (macOS: its figure leaves out what the system would give back at once, so it is nearly always small.) */
  bytes: (): number | null => (process.platform === 'darwin' ? null : os.freemem()),
};
