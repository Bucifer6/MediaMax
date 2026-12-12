import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { shortCode } from '../util/ids.js';
import { limitAddress, sweepExpired, type Failure } from '../util/lockout.js';
import { HttpError, retryLater } from '../util/errors.js';
import { logger } from '../util/log.js';
import { ownerOnly } from '../util/ownerOnly.js';

const log = logger('setup');

/**
 * The one-time code that sets up a new server from anywhere but its own address on the home network: a page whose
 * name an attacker re-pointed at the server (DNS rebinding), a reverse proxy's domain before a public address is
 * saved, or the internet. Printed in the server log and kept in `setup-code.txt` in the data folder (owner-only) until
 * setup is done; a new one at every start.
 */
let code: string | null = null;
const failures = new Map<string, Failure>();
const MAX_TRIES = 5;
const LOCK_MS = 15 * 60_000;
export const setupCodeFile = () => path.join(config.dataDir, 'setup-code.txt');
const norm = (s: string) => s.replace(/[\s-]/g, '').toUpperCase();

/** Make a new code, print it and save it. Called at start while the server has no accounts. */
export function announceSetupCode(): string {
  code = `${shortCode(4)}-${shortCode(4)}`;
  const file = setupCodeFile();
  try {
    fs.writeFileSync(file, `${code}\n`, { mode: 0o600 });
    ownerOnly(file, 0o600);
  } catch (e) {
    log.warn(`Could not save the setup code in ${file}: ${(e as Error).message}`);
  }
  log.warn(`Vibe is not set up yet. Open it by its address on your home network to set it up; opened any other way, the setup page asks for setup code ${code} (also in ${file}).`);
  return code;
}

/** Throws unless `input` is the current code. Five wrong codes from one address lock it out for 15 minutes. */
export function checkSetupCode(input: unknown, ip: string | null | undefined): void {
  const key = limitAddress(ip);
  const f = failures.get(key);
  if (f && f.until > Date.now() && f.n >= MAX_TRIES) {
    const seconds = (f.until - Date.now()) / 1000;
    throw retryLater(429, `Too many wrong setup codes. Try again in ${Math.ceil(seconds / 60)} minute(s).`, 'account_locked', seconds);
  }
  if (typeof input !== 'string' || !norm(input)) {
    throw new HttpError(403, 'Enter the setup code from the server log (or setup-code.txt in its data folder)', 'setup_code_required');
  }
  const current = code ?? announceSetupCode();
  const a = crypto.createHash('sha256').update(norm(input)).digest();
  const b = crypto.createHash('sha256').update(norm(current)).digest();
  if (!crypto.timingSafeEqual(a, b)) {
    if (!f || f.until < Date.now()) {
      sweepExpired(failures);
      failures.set(key, { n: 1, until: Date.now() + LOCK_MS });
    } else if (++f.n >= MAX_TRIES) f.until = Date.now() + LOCK_MS; // 15 minutes from the last try, not the first
    throw new HttpError(403, 'That setup code is not right. Copy it from the server log (or setup-code.txt in its data folder).', 'setup_code_invalid');
  }
  failures.delete(key);
}

/** Setup is done: the code is no longer needed anywhere. */
export function forgetSetupCode(): void {
  code = null;
  failures.clear();
  try {
    fs.rmSync(setupCodeFile(), { force: true });
  } catch {
    /* already gone, or a read-only data folder */
  }
}
