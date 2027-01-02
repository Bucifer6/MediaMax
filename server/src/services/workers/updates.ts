/**
 * Who asks a computer that helps to come to this server's version, and when. Only Vibe Worker can do that by itself (`selfUpdate` in its hello); what it does then is
 * worker/update.ts. It is asked once on each line, first only to fetch that version. When it has, it is told to install it as soon as no film is there, and
 * from that word on it gets no new one, for it is about to go. (One that has its place there already, though nothing is converted just then, can still begin a run:
 * when it is only starting, or somebody skips back to a part that this computer has made. It then goes on as any film does whose computer leaves.)
 *
 * routes/workers.ts looks at each line for this, right after the computer was told which version this server has: it takes no other one. All of it is in memory.
 * registry.ts and helpers.ts need this file as well, so nothing of it is called while the modules load.
 */
import type { TranscodeWorkerInfo } from '@mediamax/shared';
import type { UpdateState } from '../../worker/update.js';
import { config } from '../../config.js';
import { logger } from '../../util/log.js';
import { compareSemver } from '../../util/semver.js';
import { shownName } from '../../util/shownName.js';
import { filmsAt } from '../gpuSelect.js';
import { updateStatus } from '../updates.js';
import { lookForChanges } from './helpers.js';
import type { About } from './protocol.js';
import { LONGEST_TEXT, requestUpdate, updatesFrom, workerName } from './registry.js';

const log = logger('workers');

/** (start) `installMs`: a computer that was told to install and is still there after that gets films again. */
export const updateLimits = { installMs: 10 * 60_000 };

/** By worker id, what has been said on its present line. `why`: the reason that came with that. `half`: it has this version, and says that not all of it is installed. */
interface OnLine { asked: boolean; said: UpdateState | null; why: string; half: boolean; installs?: ReturnType<typeof setTimeout> }
const lines = new Map<string, OnLine>();
/** By worker id: an administrator has pressed Update for this version. `said`: the computer has been told that. */
const pressed = new Map<string, { version: string; said: boolean }>();

const STATES: readonly unknown[] = ['fetching', 'fetched', 'installing', 'gone', 'offline', 'failed'] satisfies UpdateState[];

function lineOf(id: string): OnLine {
  let its = lines.get(id);
  if (!its) lines.set(id, (its = { asked: false, said: null, why: '', half: false }));
  return its;
}

/** Its version against this server's, as compareSemver says it. null: it isn't there, or can't update itself. */
function against(id: string): number | null {
  const version = updatesFrom(id);
  return version === null ? null : compareSemver(version, config.version);
}
const isOlder = (id: string): boolean => (against(id) ?? 0) < 0;
const isDue = (id: string): boolean => isOlder(id) || !!lines.get(id)?.half;

/** Helpers follow this server by themselves: as it does on its own Updates page. One that can't update itself needs no check for new versions for that. */
function automatic(): boolean {
  const { autoInstall, autoCheck, canSelfUpdate } = updateStatus();
  return autoInstall && (autoCheck || !canSelfUpdate);
}
const isPressed = (id: string): boolean => pressed.get(id)?.version === config.version;
/** (One that is half done and has this version goes on by itself.) */
const isWanted = (id: string): boolean => isPressed(id) || (isOlder(id) && automatic());

function ask(id: string, install: boolean): void {
  const press = isPressed(id) ? pressed.get(id)! : null;
  requestUpdate(id, config.version, install, !!press && !press.said);
  if (press) press.said = true;
}

/** Asks a computer for its update, or tells it to install it, if it is time for that. */
export function lookAtUpdate(id: string): void {
  if (!isDue(id) || !isWanted(id)) return;
  const its = lineOf(id);
  if (!its.asked) {
    its.asked = true;
    ask(id, false);
  } else if (its.said === 'fetched' && !its.installs && !filmsAt(id)) {
    // (In one step: whoever looks for a machine after this finds that it takes no film.)
    its.installs = setTimeout(() => hears(id, 'failed', 'it was told to install it, and is still there as it was'), updateLimits.installMs).unref();
    ask(id, true);
    lookForChanges();
  }
}

/** An administrator presses Update. false: it can't update itself, or there is nothing to update. */
export function pressUpdate(id: string): boolean {
  if (!isDue(id)) return false;
  pressed.set(id, { version: config.version, said: false });
  const its = lineOf(id);
  // (What it has fetched is there: it only waits for the word to install it.)
  if (its.said !== 'fetched' && !its.installs) its.asked = false;
  lookAtUpdate(id);
  return true;
}

/** A computer says how far its update is. Nobody has checked that. */
export function updateState(id: string, state: unknown, message?: unknown): void {
  if (against(id) !== null && STATES.includes(state)) hears(id, state as UpdateState, shownName(message, LONGEST_TEXT));
}

function hears(id: string, state: UpdateState, why: string): void {
  const its = lineOf(id);
  if (state === 'failed') {
    if (against(id) === 0) its.half = true;
    if (its.said !== 'failed') log.warn(`Worker ${workerName(id)} could not be updated to ${config.version}${why ? `: ${why}` : ''}`);
  }
  [its.said, its.why] = [state, why];
  // (`fetched` can be the answer to an earlier word, on its way when it was told to install.)
  if (state !== 'installing' && state !== 'fetched') endInstall(its);
}

/** Nothing comes of it, or it is over. */
function endInstall(its: OnLine): void {
  if (!its.installs) return;
  clearTimeout(its.installs);
  delete its.installs;
  lookForChanges();
}

/** It is about to go, so it gets no film (helpers.ts). */
export const installsUpdate = (id: string): boolean => !!lines.get(id)?.installs;

/** Its line has ended, or it has a new one. (registry.ts, which says so, tells of the change.) */
export function updateLineEnds(id: string): void {
  clearTimeout(lines.get(id)?.installs);
  lines.delete(id);
}
/** A computer was removed. */
export function forgetUpdate(id: string): void {
  updateLineEnds(id);
  pressed.delete(id);
}

/** How the update of a computer that is there stands, for Admin. undefined: it needs none, or can't be updated from here. */
export function updateOf(id: string): TranscodeWorkerInfo['update'] {
  if (!isDue(id)) return undefined;
  const said = lines.get(id)?.said;
  if (said === 'failed') return 'failed';
  // (That a trial version can't be had is no reason to give it up for a newer one, so nothing is said to be done.)
  if (said === 'gone') return updateStatus().updateAvailable && !config.version.includes('-') ? 'serverFirst' : 'notYet';
  // (That computer couldn't fetch it: its way there is cut, or its task that updates doesn't do its work. updateReason tells which. It goes on trying by itself.)
  if (said === 'offline') return 'notYet';
  if (!said || (said === 'fetched' && !isWanted(id))) return 'wanted';
  return 'running';
}

/** Why that is `notYet`, if it is the computer that has said it. Nobody has checked that. */
export function updateReason(id: string): string | undefined {
  const its = lines.get(id);
  return (isDue(id) && its?.said === 'offline' && its.why) || undefined;
}

/** The same for the page of that computer: the version that it is to have, and what that waits for. null: none, or one that can't be had yet. */
export function updateFor(id: string): About['update'] {
  const said = lines.get(id)?.said;
  if (!isOlder(id) || said === 'gone' || said === 'offline') return null;
  return { to: config.version, waits: !isWanted(id) ? 'admin' : filmsAt(id) ? 'films' : null };
}
