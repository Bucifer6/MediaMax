/**
 * The devices of an approved computer on the list of Advanced mode: each that has passed its test comes in by itself, once. Whoever takes it out there doesn't
 * get it again, for its key is kept with the computer (ApprovedComputer.offered). A computer that was paired by the command gets no entries: those are made by hand.
 */
import type { TranscodeTarget } from '@mediamax/shared';
import { db } from '../../db.js';
import { newId } from '../../util/ids.js';
import { logger } from '../../util/log.js';
import { cardsOf, deviceAside } from '../cardsAside.js';
import { devicesOf, resolveTarget } from '../gpuSelect.js';
import { changeTargets, getSettings, MOST_TARGETS } from '../settings.js';
import { approvedComputers, saveApproved } from './computers.js';
import { workerName, workerReport } from './registry.js';

const log = logger('workers');

/** A card goes before the processor of its own computer, whose result often comes first; everything else to the end. */
function withDevice(list: TranscodeTarget[], device: TranscodeTarget): TranscodeTarget[] {
  const processor = device.hwAccel === 'none' ? -1 : list.findIndex((x) => x.workerId === device.workerId && x.hwAccel === 'none');
  return processor < 0 ? [...list, device] : list.toSpliced(processor, 0, device);
}

function addNew(workerId: string): number {
  const { transcoding } = getSettings();
  const computers = approvedComputers();
  const computer = computers.find((c) => c.id === workerId);
  const report = workerReport(workerId);
  if (transcoding.mode !== 'advanced' || !computer || !report) return 0;

  const resolved = (x: TranscodeTarget) => resolveTarget(x, report, transcoding, report.platform);
  const keyOf = (x: TranscodeTarget) => resolved(x).physicalKey.slice(cardsOf(workerId).length);
  const list = transcoding.targets ?? [];
  // (An entry that somebody has made for a device counts like one that came by itself. A damaged row has no `offered`.)
  const before: string[] = Array.isArray(computer.offered) ? computer.offered : [];
  const known = new Set([...before, ...list.filter((x) => x.workerId === workerId).map(keyOf)]);
  const missing = devicesOf(report, workerId).filter((x) => {
    const device = resolved(x);
    return !!device.method?.works && !deviceAside(device) && !known.has(keyOf(x));
  });
  // Cards first: also when there isn't room for all.
  missing.sort((a, b) => Number(a.hwAccel === 'none') - Number(b.hwAccel === 'none'));
  const coming = missing.slice(0, Math.max(0, MOST_TARGETS - list.length));
  if (coming.length < missing.length) {
    log.info(`${missing.length - coming.length} of the devices of ${workerName(workerId)} could not be added to the list of Advanced mode, which has room for ${MOST_TARGETS} entries`);
  }

  const offered = [...known, ...coming.map(keyOf)];
  if (offered.length === before.length) return 0;
  db.tx(() => {
    saveApproved(computers.map((c) => (c === computer ? { ...c, offered } : c)));
    if (coming.length) changeTargets((now) => coming.map((x) => ({ ...x, id: newId() })).reduce(withDevice, now));
  });
  if (coming.length) log.info(`${workerName(workerId)}: ${coming.length} of its devices added to the list of Advanced mode`);
  return coming.length;
}

/**
 * Put those devices of a computer on the list of Advanced mode that haven't been there yet. Answers how many: 0 in Basic mode, for a computer that was paired by
 * the command, and without a report. When they can't be stored only the log says so: what has led here has happened all the same, and the next report tries again.
 */
export function offerDevices(workerId: string): number {
  try {
    return addNew(workerId);
  } catch (e) {
    log.warn(`The devices of ${workerName(workerId)} could not be added to the list of Advanced mode: ${(e as Error).message}`);
    return 0;
  }
}

/** The same for all computers: Advanced mode has been switched on. */
export const offerAll = (): number => approvedComputers().reduce((sum, { id }) => sum + offerDevices(id), 0);
