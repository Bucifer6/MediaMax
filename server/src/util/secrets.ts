import { HttpError } from './errors.js';

/**
 * The scheme, host and port an address names, which is what a stored secret belongs to. A bare "host" or "host:port"
 * (an SMTP server, a broker typed without a scheme) counts as itself. Empty for no address.
 */
export function endpointOf(addr: unknown): string {
  const s = typeof addr === 'string' ? addr.trim() : '';
  if (!s) return '';
  const u = URL.parse(/^[a-z][a-z\d+.-]*:\/\//i.test(s) ? s : `tcp://${s}`);
  return (u?.host ? `${u.protocol}//${u.host}` : s).toLowerCase();
}

/**
 * A secret the settings pages send back as the mask (or leave out) stands for the stored one, but only for the address
 * it was saved with. Kept for a new address it would be sent to whoever runs that one: anyone who may change the
 * settings (an admin API key included) could point a service at a host of their own and collect the key. Then the
 * person types it again (400 `secret_required`).
 *
 * `stored` is returned as is when the address is unchanged or nothing is stored.
 */
export function keptSecret<T>(stored: T, addressNow: unknown, addressBefore: unknown, what: string): T {
  if (stored && endpointOf(addressNow) !== endpointOf(addressBefore)) {
    throw new HttpError(400, `The address changed: enter the ${what} again`, 'secret_required');
  }
  return stored;
}
