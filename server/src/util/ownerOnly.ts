import fs from 'node:fs';

/**
 * Take away other accounts' access to a file or folder that holds secrets (it never widens access). POSIX only:
 * on Windows the installer's folder ACLs do this. Best effort: a missing file, or one owned by another account
 * (a folder shared on a NAS), is left as it is.
 */
export function ownerOnly(p: string, mode: number) {
  if (process.platform === 'win32') return;
  try {
    const st = fs.statSync(p);
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) return;
    if ((st.mode & 0o777 & ~mode) !== 0) fs.chmodSync(p, st.mode & 0o777 & mode);
  } catch {
    /* missing or not ours */
  }
}
