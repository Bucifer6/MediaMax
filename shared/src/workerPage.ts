/**
 * What the page of Vibe Worker is told by the program behind it: on the computer that helps, at every look (`GET /local/state`), and what it can ask of it. Types only.
 *
 * The canonical copy lives in shared/src/workerPage.ts; `node scripts/sync-types.mjs` copies it verbatim to server/src/worker and web/worker. (So it imports nothing.)
 */

/**
 * What keeps a server from being helped. blocked: it answers the search, but its page can't be reached. proxied: something in between has passed the request on.
 * elsewhere: it says that it was reached at another address than the search has found. self: it is this very computer. another: not the one that this computer is
 * paired with. nothing: no Vibe server answers there.
 */
export type ServerProblem = 'blocked' | 'certificate' | 'notHome' | 'proxied' | 'elsewhere' | 'self' | 'notSetUp' | 'serverTooOld' | 'workerTooOld' | 'another' | 'nothing' | 'badAddress';

/** `key`: id@address:port, for one server can answer from two addresses. `url`: with its port. `checking`: it is being asked whether it can be reached. */
export interface SeenServer { key: string; id: string; name: string; address: string; url: string; version: string; checking: boolean; problem: ServerProblem | null }

export type PageStep = 'welcome' | 'server' | 'approval' | 'hardware' | 'done' | 'status';

export interface PageStatus {
  /** posing: the server has another key than the one that was stored. twice: another computer has the line with the same pairing. */
  link: 'ok' | 'away' | 'removed' | 'unknown' | 'posing' | 'twice' | 'versions';
  /** Why it is away, and with `versions` which of the two is too old. */
  why: ServerProblem | null;
  /** For how long the server hasn't been reached. */
  lostMs: number | null;
  films: number;
  paused: boolean;
  battery: boolean;
  /** It waits because somebody uses this computer. `noIcon`: it only counts as that, because somebody's icon says nothing. */
  inUse: boolean;
  noIcon: boolean;
  testing: boolean;
  /** ffmpeg: that is missing. nothing: no device passes its test. */
  broken: 'ffmpeg' | 'nothing' | null;
  hasCard: boolean;
  /** Another computer that helps, or the server, has a card that works. */
  othersHaveCard: boolean;
  /** `waits`: for the end of the films here, or for an administrator. */
  update: { to: string; waits: 'films' | 'admin' | null; failed?: true } | null;
}

export interface WorkerPage {
  version: string;
  /** Another one at each start of the program. */
  startId: string;
  /** view: somebody who may look and pause, and change nothing else. */
  access: 'view' | 'full';
  step: PageStep;
  name: string;
  serverName: string | null;
  status: PageStatus | null;
  /** Always null with `view`. */
  full: null | {
    /** How it runs now. */
    mode: 'background' | 'tray';
    /** Somebody has chosen the other way, which waits. person: for whoever set this computer up to be signed in and to allow it. setup: for the setup program, for it isn't known who that was. */
    modeWaits?: 'person' | 'setup';
    /** The one that is asked, or paired. */
    server: SeenServer | null;
    onlyWhenUnused: boolean;
    /** Whether the server that was left last has heard of that. Missing: none was left since the program started. */
    leaveHeard?: boolean;
    /** The name of that server, when it hasn't: this computer is still in its list. */
    left?: string;
    /** After how long without use Windows puts this computer to sleep. 0: never; null: that isn't known. */
    sleepsAfterMin: number | null;
    search: { sinceMs: number; found: SeenServer[] } | null;
    /** What somebody has typed, for as long as nothing else has come of it. `problem` null: it is being asked. */
    typed: { text: string; problem: ServerProblem | null } | null;
    /** The server at the typed address names another one. */
    confirm: { typed: string; seen: string } | null;
    /** `insteadOf`: the name of the server that is paired, when it is another one that has the request. Missing: it is that one, or none is paired. */
    pairing: { code: string | null; insteadOf?: string; ended: 'declined' | 'expired' | 'full' | 'tooOften' | 'off' | 'brokenOff' | null; againInMs: number | null } | null;
    hardware: {
      test: 'running' | 'done' | 'unfinished' | 'broken';
      /** What the test has found, in English as the hardware report has it. The same with a card. */
      error: string | null;
      /** When an unfinished one begins again. null: that isn't a matter of time, as while this computer is paused or converts a film. */
      againInMs: number | null;
      /** The figures: how many times as fast as it plays such a film is converted there. */
      processor: { name: string; fullHd: number | null } | null;
      /** `stays`: one that works only while somebody is signed in, and somebody has chosen to stay in the background. */
      cards: { name: string; works: boolean; error: string | null; fullHd: number | null; fourKHdr: number | null; stays?: true }[];
      /** Of the best device. */
      fourKHdr: number | null;
      /** The name of a card that works only while somebody is signed in: of several the first one without `stays`. */
      cardNeedsDesktop: string | null;
      /** Somebody uses this computer over Remote Desktop. */
      remote: boolean;
      battery: boolean;
      networkMbps: number | null;
    } | null;
  };
}

/** goOn, stop: after `confirm`; stop also ends a pairing. continue: with the `step` at which it was pressed. mode: `{ mode }`, and `stays` where that is the answer about a card that works only while somebody is signed in. onlyWhenUnused: `{ on }`. forget: leaves the server for good. */
export type PageAction = 'name' | 'search' | 'address' | 'connect' | 'goOn' | 'stop' | 'askAgain' | 'test' | 'onlyWhenUnused' | 'continue' | 'mode' | 'forget';
