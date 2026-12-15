import fs from 'node:fs';

const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);

/**
 * Renames a freshly written folder into place, retrying while Windows refuses. Antivirus (Bitdefender, Defender)
 * opens new .dll/.node/.exe files to scan them right after they are closed, and while it holds them a rename of their
 * folder fails with EPERM, EACCES or EBUSY. The scan ends within seconds, so waiting a little and trying again works.
 */
export async function renameWithRetry(from: string, to: string, { attempts = 20, delayMs = 250, rename = fs.promises.rename } = {}): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      return await rename(from, to);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? '';
      if (i >= attempts || !BUSY.has(code)) throw e;
      await new Promise((r) => setTimeout(r, Math.min(delayMs * i, 2000)));
    }
  }
}
