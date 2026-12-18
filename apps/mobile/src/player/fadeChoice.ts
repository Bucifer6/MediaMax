/**
 * "A fade length was picked on this phone": a per-device flag, kept per server and signed-in user or profile
 * (`vibe.music.fadeChosen.<serverId>.<userId>`), so two profiles on one phone don't share it. Until it is set the
 * phone plays the server's 0 as 5 s (crossfade.ts effectiveFadeSec, owner's decision 2026-12-18). Set when the
 * listener picks any value in Settings → Playback → Crossfade seconds. Pure (no React Native imports; the storage is
 * passed in), tested in Node (tests/fade-choice.test.mjs); src/state/fadeChoice.ts wires it to AsyncStorage.
 */

/** Where the flag is kept on this device, followed by `.<serverId>.<userId>`. */
export const FADE_CHOSEN_KEY = 'vibe.music.fadeChosen';

export const fadeChosenKey = (owner: string) => `${FADE_CHOSEN_KEY}.${owner}`;

/** Whose flag: the signed-in user or profile on this server (null: nobody signed in). */
export function fadeChoiceOwner(serverId: string | null | undefined, userId: string | null | undefined): string | null {
  return serverId && userId ? `${serverId}.${userId}` : null;
}

/** The device storage the flag lives in (AsyncStorage through getJSON / setJSON in the app). */
export interface FlagStorage {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

/**
 * The flags, shared by the music provider and Settings. Each user's flag is read once; until the read completes it
 * reads as false (the phone plays 5 s meanwhile).
 */
export class FadeChoiceStore {
  private readonly chosen = new Set<string>();
  private readonly read = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private readonly storage: FlagStorage;

  constructor(storage: FlagStorage) {
    this.storage = storage;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** Whether `owner` picked a fade on this phone (false until read, and when nobody is signed in). */
  get(owner: string | null): boolean {
    return !!owner && this.chosen.has(owner);
  }

  /** Reads `owner`'s stored flag, once per owner. A failed read counts as not chosen. */
  load(owner: string | null): Promise<void> {
    if (!owner || this.read.has(owner)) return Promise.resolve();
    this.read.add(owner);
    return this.storage.get(fadeChosenKey(owner)).then(
      (v) => {
        if (v === true && !this.chosen.has(owner)) this.mark(owner);
      },
      () => undefined,
    );
  }

  /** The listener picked a fade on this phone: from now on the stored value is followed, Off included. */
  async choose(owner: string | null): Promise<void> {
    if (!owner) return;
    if (!this.chosen.has(owner)) this.mark(owner);
    try {
      await this.storage.set(fadeChosenKey(owner), true);
    } catch {
      /* kept for this run of the app; picked again after a restart if the save failed */
    }
  }

  private mark(owner: string) {
    this.chosen.add(owner);
    this.listeners.forEach((l) => l());
  }
}
