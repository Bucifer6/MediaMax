/** Whether new computers may ask to join. */
import { objectOr } from '../../util/misc.js';
import { getKv, setKv } from '../settings.js';

/** Vibe Worker, the program that asks, can be had. As long as it can't nobody may ask, unless that was switched on over the API. */
export const APP_IS_OUT: boolean = false;

/** Beside what is chosen for each computer (helpers.ts). */
const KV = 'workerComputers';

export function mayAsk(): boolean {
  const { mayAsk: chosen }: { mayAsk?: unknown } = objectOr(getKv<unknown>(KV, null));
  return typeof chosen === 'boolean' ? chosen : APP_IS_OUT;
}

export function setMayAsk(on: boolean): void {
  setKv(KV, { format: 1, ...objectOr(getKv<unknown>(KV, null)), mayAsk: on });
}
