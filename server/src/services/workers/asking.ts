/** Whether new computers may ask to join. */
import { objectOr } from '../../util/misc.js';
import { getKv, setKv } from '../settings.js';

/** Vibe Worker, the program that asks, can be had. As long as it can't nobody may ask, unless that was switched on over the API. */
export const APP_IS_OUT: boolean = false;

const KV = 'workerComputers';
/** The row with what is chosen about the computers that help: whether new ones may ask, and when each is to help (helpers.ts). Nothing in it is checked. */
export const computersRow = (): { mayAsk?: unknown; choices?: unknown } => objectOr(getKv<unknown>(KV, null));
/** Only this is new in the row. All else stays, also what a later version has stored there. */
export const storeInRow = (news: ReturnType<typeof computersRow>): void => setKv(KV, { ...computersRow(), format: 1, ...news });

export function mayAsk(): boolean {
  const { mayAsk: chosen } = computersRow();
  return typeof chosen === 'boolean' ? chosen : APP_IS_OUT;
}

export const setMayAsk = (on: boolean): void => storeInRow({ mayAsk: on });
