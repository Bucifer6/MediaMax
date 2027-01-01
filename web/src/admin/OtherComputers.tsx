import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ComputersAsking, CreatedTranscodeWorker, ServerSettings, TranscodeWorkerInfo, UseIt } from '@mediamax/shared';
import { ApiRequestError, errorMessage } from '../api/client';
import { api } from '../api/endpoints';
import { copyText } from '../pages/SecuritySettings';
import { useAsync } from '../hooks';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useConfirm, Badge, ErrorState, Field, Spinner, Switch } from '../components/ui';
import { Icon, type IconName } from '../components/Icon';
import { t as tr, type MessageKey } from '../i18n';
import { asideSince, hwText } from '../utils/hwText';
import { askAgain, type AskAgain } from './askAgain';
import { CardsAside } from './CardsAside';
import { changedElsewhere } from './computerCards';
import { ComputerRequests } from './ComputerRequests';
import { canUpdate, computerLines, lineText, listDecides, twiceHere, updateLine, waitsFor, type Line } from './computerLines';
import { oneAtATime } from './oneAtATime';

/** Where Vibe Worker is, when the server doesn't know a download: it isn't allowed to look for one, or hasn't found one. */
const RELEASES_URL = 'https://github.com/Bucifer6/MediaMax/releases';

/** How often the server is asked for what changes by itself here, and again for what it hasn't answered. */
const ASK_MS = 5000;

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[?::1\]?)$/i;

const USES: { value: UseIt; label: () => string }[] = [
  { value: 'auto', label: () => tr('admin.workers.use.auto') },
  { value: 'busy', label: () => tr('admin.workers.use.busy') },
  { value: 'never', label: () => tr('admin.workers.use.never') },
];

/** The command that starts Vibe's worker on the other computer. */
function workerCommand(serverUrl: string, key: string, windows = false): string {
  return `${windows ? 'vibe.exe' : 'vibe'} worker --server ${serverUrl} --key ${key}`;
}

function LineOf({ line }: { line: Line }) {
  return (
    <p className={`oc-line${line.tone ? ` oc-${line.tone}` : ''}`}>
      {line.tone && <Icon name={line.tone === 'ok' ? 'check' : 'alert'} size={14} />}
      <span>{lineText(line, (key, vars) => tr(key as MessageKey, vars), hwText)}</span>
    </p>
  );
}

/** What the server has been asked for about a computer. `use`: what was chosen. */
interface Asked {
  what: 'use' | 'pause' | 'rename' | 'test' | 'update' | 'remove';
  use?: UseIt;
}

/** Of several choices the last one counts, also when the first is still on its way. */
const lastChoice = (now: Asked, onItsWay: Asked) => now.what === 'use' && onItsWay.what === 'use';

/**
 * One computer. Everything here is a request of its own and saved at once; an error is about that request alone. While one is on its way, nothing else
 * can be pressed here, but a choice can be changed, and what was chosen is shown. (That is said with aria-disabled: an element that is really disabled loses the focus.)
 * `twice`: it is in the list a second time. `onGone`: it isn't paired any more. `focusLost`: with its card the focus goes, or it is nowhere already, as after
 * the question whether to remove it.
 */
function Computer({ c, twice, transcoding, onChanged, onGone, reload }: {
  c: TranscodeWorkerInfo; twice: boolean; transcoding: ServerSettings['transcoding']; onChanged: (c: TranscodeWorkerInfo) => void; onGone: (id: string, focusLost: boolean) => void; reload: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const { system } = useApp();
  const [asked, setAsked] = useState<Asked | null>(null);
  const [one] = useState(() => oneAtATime<Asked>(setAsked, lastChoice));
  /** The new name while somebody writes it; null: nobody does. */
  const [newName, setNewName] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const updateButton = useRef<HTMLButtonElement>(null);

  const waits = waitsFor(c, transcoding);
  const hint = waits ?? listDecides(c, transcoding);
  const [state, ...rest] = computerLines(c, { time: asideSince, waits });
  const update = updateLine({ ...c, serverVersion: system?.version });

  const gone = () => onGone(c.id, document.activeElement === document.body || !!card.current?.contains(document.activeElement));
  const ask = (what: Asked, request: () => Promise<void>) => one(what, async () => {
    try {
      await request();
    } catch (e) {
      toast.error(e);
      if (e instanceof ApiRequestError && e.code === 'worker_unknown') gone();
      else reload();
    }
  });
  const change = (what: Asked, body: Parameters<typeof api.admin.updateWorker>[1], saved?: () => void) => void ask(what, async () => {
    onChanged(await api.admin.updateWorker(c.id, body));
    saved?.();
  });
  const openRename = () => {
    if (asked) return;
    if (newName === null) setNewName(c.name);
    else nameField.current?.focus();
  };
  const endRename = () => {
    setNewName(null);
    renameButton.current?.focus();
  };
  const rename = (e: FormEvent) => {
    e.preventDefault();
    const name = newName?.trim();
    if (name) change({ what: 'rename' }, { name }, endRename);
  };
  const testAgain = () => void ask({ what: 'test' }, async () => {
    await api.admin.detectWorker(c.id);
    toast.success(tr('admin.workers.detectStarted', { name: c.name }));
    reload();
  });
  const bringUpToDate = () => void ask({ what: 'update' }, async () => {
    await api.admin.bringUpToDate(c.id);
    toast.success(tr('admin.workers.update.started', { name: c.name }));
    // (The button goes as soon as that computer has heard of it. Whoever has gone on to something else meanwhile stays there.)
    if (document.activeElement === document.body || document.activeElement === updateButton.current) card.current?.focus({ preventScroll: true });
    reload();
  });
  const remove = async () => {
    if (asked || !(await confirm({ title: tr('admin.workers.removeTitle', { name: c.name }), message: tr(c.paired === 'approved' ? 'admin.workers.removeApproved' : 'admin.workers.removeMessage'), confirmLabel: tr('admin.targets.remove'), danger: true }))) return;
    void ask({ what: 'remove' }, async () => {
      await api.admin.removeWorker(c.id);
      gone();
    });
  };
  const waiting = asked ? true : undefined;
  const icon = (what: Asked['what'], name: IconName) => (asked?.what === what ? <Spinner size={16} /> : <Icon name={name} size={16} />);

  const about = [c.host, c.platform && `${c.platform}/${c.arch}`, c.version && `Vibe ${c.version}`, c.ffmpegVersion?.replace(/^ffmpeg version (\S+).*/, 'ffmpeg $1')].filter(Boolean).join(' · ');
  const use = asked?.use ?? c.use ?? '';
  return (
    <div ref={card} className="oc-card" role="group" aria-label={c.name} tabIndex={-1}>
      <div className="oc-head">
        <strong className="oc-name">{c.name}</strong>
        <LineOf line={state} />
        {c.detecting && <Badge tone="primary">{tr('admin.workers.detecting')}</Badge>}
      </div>
      <div className="oc-lines">
        {rest.map((line, i) => <LineOf key={i} line={line} />)}
        <CardsAside cards={c.cardsAside} where="computer" />
        {update && <LineOf line={update} />}
        {twice && <LineOf line={{ key: 'admin.workers.twice' }} />}
        {about && <p className="oc-line muted">{about}</p>}
      </div>
      {newName !== null && (
        <form className="oc-form" onSubmit={rename}>
          <Field label={tr('admin.workers.pairName')}>
            <input ref={nameField} className="input" value={newName} readOnly={asked?.what === 'rename'} onChange={(e) => setNewName(e.target.value)} maxLength={60} autoFocus />
          </Field>
          <div className="oc-actions">
            <button type="submit" className="btn" disabled={!newName.trim()} aria-disabled={waiting}>{asked?.what === 'rename' && <Spinner size={16} />} {tr('settings.audio.save')}</button>
            <button type="button" className="btn" aria-disabled={waiting} onClick={() => !asked && endRename()}>{tr('player.cancel')}</button>
          </div>
        </form>
      )}
      <Field className="oc-use" label={tr('admin.workers.use')} hint={hint && tr(hint as MessageKey)}>
        <select className="select" value={use} aria-disabled={asked && asked.what !== 'use' ? true : undefined} onChange={(e) => { const use = e.target.value as UseIt; change({ what: 'use', use }, { use }); }}>
          {!use && <option value="">{tr('admin.workers.use.none')}</option>}
          {USES.map((o) => <option key={o.value} value={o.value}>{o.label()}</option>)}
        </select>
      </Field>
      <div className="oc-actions">
        {canUpdate(c) && <button ref={updateButton} type="button" className="btn" aria-disabled={waiting} onClick={bringUpToDate}>{icon('update', 'download')} {tr('admin.workers.update')}</button>}
        {c.paused !== undefined && (
          <button type="button" className="btn" disabled={!c.online} aria-disabled={waiting} onClick={() => change({ what: 'pause' }, { paused: !c.paused })}>
            {icon('pause', c.paused ? 'play' : 'pause')} {c.paused ? tr('admin.workers.goOn') : tr('admin.workers.pause')}
          </button>
        )}
        <button ref={renameButton} type="button" className="btn" aria-disabled={waiting} aria-expanded={newName !== null} onClick={openRename}><Icon name="edit" size={16} /> {tr('web.playlist.rename')}</button>
        <button type="button" className="btn" disabled={!c.online || c.detecting} aria-disabled={waiting} onClick={testAgain}>{icon('test', 'zap')} {tr('admin.workers.testAgain')}</button>
        <button type="button" className="btn" aria-disabled={waiting} onClick={() => void remove()}>{icon('remove', 'trash')} {tr('admin.targets.remove')}</button>
      </div>
    </div>
  );
}

/** Why there is no list of the computers: nobody answers, or what the server says. */
const whyNot = (error: unknown) => (error instanceof ApiRequestError && error.code === 'network' ? tr('admin.workers.noAnswer') : errorMessage(error));

/**
 * What belongs to pairing by a command, which is made here and shown once. It stays with the section, and not with the form: that gets another place
 * when the server says that Vibe Worker is out, also while somebody is at it. `focused`: whether something in the form has the focus.
 */
function usePairing(reload: () => void) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [created, setCreated] = useState<CreatedTranscodeWorker | null>(null);
  const [busy, setBusy] = useState(false);
  const focused = useRef(false);

  const pair = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      setCreated(await api.admin.pairWorker(name.trim() || tr('admin.workers.defaultName')));
      setName('');
      reload();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };
  // The command runs on another computer: a dashboard opened as localhost (the Windows tray app, the installer) must not
  // put "localhost" in it. Use this server's LAN address instead.
  const [serverUrl, setServerUrl] = useState(window.location.origin);
  useEffect(() => {
    if (!LOOPBACK.test(window.location.hostname)) return;
    let alive = true;
    api.admin.remoteAccess().then((st) => {
      if (alive && st.lanAddress && !LOOPBACK.test(st.lanAddress)) setServerUrl(`${window.location.protocol}//${st.lanAddress.includes(':') ? `[${st.lanAddress}]` : st.lanAddress}:${st.port}`);
    }, () => {});
    return () => { alive = false; };
  }, []);
  return { name, setName, created, setCreated, busy, focused, pair, serverUrl };
}
type Pairing = ReturnType<typeof usePairing>;

/** A computer is paired by a command. `title`: what stands above it. */
function PairByCommand({ title, pairing }: { title?: string; pairing: Pairing }) {
  const toast = useToast();
  const { name, setName, created, setCreated, busy, focused, pair, serverUrl } = pairing;
  const nameField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // (The form has got another place while somebody was at it. What goes from the page tells nobody that it has lost the focus.)
    if (focused.current) nameField.current?.focus();
  }, [focused]);

  const done = () => {
    setCreated(null);
    nameField.current?.focus();
  };
  // copyText falls back to a hidden textarea where the clipboard API is missing (plain http on the LAN).
  const copy = (text: string) => {
    void copyText(text).then((ok) => (ok ? toast.success(tr('admin.workers.copied')) : toast.show(tr('settings.security.copyFailedSelectThe'), 'error')));
  };
  const note = { onFocus: () => { focused.current = true; }, onBlur: () => { focused.current = false; } };

  return (
    <>
      <form className="oc-form" onSubmit={(e) => void pair(e)} {...note}>
        {title && <h4 className="oc-add">{title}</h4>}
        <Field label={tr('admin.workers.pairName')}>
          <input ref={nameField} className="input" value={name} placeholder={tr('admin.workers.defaultName')} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </Field>
        <div className="oc-actions">
          <button type="submit" className="btn" disabled={busy}>{busy ? <Spinner size={16} /> : <Icon name="plus" size={16} />} {tr('admin.workers.pair')}</button>
        </div>
      </form>
      {created && (
        <div className="oc-card oc-created" {...note}>
          <p><strong>{tr('admin.workers.pairedTitle', { name: created.worker.name })}</strong> {tr('admin.workers.pairedHint')}</p>
          <pre className="mono oc-command">{workerCommand(serverUrl, created.key)}</pre>
          <p className="muted">{tr('admin.workers.onWindows')}</p>
          <pre className="mono oc-command">{workerCommand(serverUrl, created.key, true)}</pre>
          <div className="oc-actions">
            <button type="button" className="btn" onClick={() => copy(workerCommand(serverUrl, created.key))}><Icon name="copy" size={16} /> {tr('admin.workers.copyCommand')}</button>
            <button type="button" className="btn" onClick={() => copy(workerCommand(serverUrl, created.key, true))}><Icon name="copy" size={16} /> {tr('admin.workers.copyWindows')}</button>
            <button type="button" className="btn" onClick={done}>{tr('admin.workers.done')}</button>
          </div>
        </div>
      )}
    </>
  );
}

/** A switch that is saved at once. What was chosen last is shown meanwhile, and is what counts. `save` has to end. */
function SavedSwitch({ on, save, label, hint }: { on: boolean; save: (on: boolean) => Promise<void>; label: string; hint: string }) {
  const toast = useToast();
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [one] = useState(() => oneAtATime<boolean>(setChosen, () => true));
  return <Switch checked={chosen ?? on} onChange={(now) => void one(now, () => save(now).catch(toast.error))} label={label} hint={hint} />;
}

/**
 * How another computer comes to help, once Vibe Worker can be had: two steps, and a command for those that it isn't made for. `asking`: what the server says of new
 * computers; `onAsking`: a newer answer. `pairing`: that command, which begins open when somebody is at it already.
 */
function AddComputer({ asking, onAsking, pairing }: { asking: ComputersAsking; onAsking: (now: ComputersAsking) => void; pairing: Pairing }) {
  const [openAtFirst] = useState(() => !!(pairing.name || pairing.busy || pairing.created || pairing.focused.current));
  const updates = useAsync(() => api.admin.updates(), []);
  const { error, reload: askUpdates } = updates;
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(askUpdates, ASK_MS);
    return () => clearTimeout(timer);
  }, [error, askUpdates]);
  const { download, seen, limited } = asking;
  return (
    <div className="oc-new">
      <h4 className="oc-add">{tr('admin.workers.add')}</h4>
      <ol className="oc-steps">
        <li>
          <p>{tr('admin.workers.join.install')}</p>
          {download
            ? <a className="btn" href={download.url}><Icon name="download" size={16} /> {tr('admin.workers.join.download', { version: download.version })}</a>
            : <a className="btn" href={RELEASES_URL} target="_blank" rel="noreferrer"><Icon name="external" size={16} /> {tr('admin.workers.join.downloadPage')}</a>}
        </li>
        <li>
          <p>{tr('admin.workers.join.connect')}</p>
          {seen.map(({ name }, i) => <LineOf key={i} line={{ key: 'admin.workers.join.seen', vars: { name } }} />)}
          {limited.map(({ address }) => <LineOf key={address} line={{ key: 'admin.workers.join.limited', vars: { address }, tone: 'warn' }} />)}
        </li>
      </ol>
      <details className="oc-fold" open={openAtFirst}>
        <summary>{tr('admin.workers.join.byCommand')}</summary>
        <PairByCommand pairing={pairing} />
      </details>
      <div>
        <SavedSwitch on={asking.mayAsk} save={async (on) => onAsking(await api.admin.letComputersAsk(on))} label={tr('admin.workers.join.mayAsk')} hint={tr('admin.workers.join.mayAskHint')} />
        {/* (A server that updates itself has this switch on its Updates page.) */}
        {updates.data && !updates.data.canSelfUpdate && (
          <SavedSwitch on={updates.data.autoInstall} label={tr('admin.workers.join.updates')} hint={tr('admin.workers.join.updatesHint')}
            save={async (on) => {
              const { autoInstall } = (await api.admin.updateComputersAlone(on)).updates;
              updates.setData((now) => now && { ...now, autoInstall });
            }} />
        )}
      </div>
    </div>
  );
}

/**
 * Server settings → Transcoding → Other computers, in both modes: which other computers convert films for this server, what each is doing
 * and what it manages, whether it is to help, which new ones ask to, and how another one is added. Nothing here waits for "Save changes".
 * `transcoding`: as it is set on the page. `onComputers`: what the rest of the page shows of them has changed.
 */
export function OtherComputers({ transcoding, onComputers }: { transcoding: ServerSettings['transcoding']; onComputers: (computers: TranscodeWorkerInfo[]) => void }) {
  const { refreshSystem } = useApp();
  const [computers, setComputers] = useState<TranscodeWorkerInfo[] | null>(null);
  /** The server hasn't answered the last questions: so many, and why. */
  const [failing, setFailing] = useState<{ times: number; error: unknown } | null>(null);
  /** What the server says of new computers; null: nothing yet. */
  const [asking, setAsking] = useState<ComputersAsking | null>(null);
  /** It hasn't answered a question about them. Until it has answered one, a computer can be paired by the command all the same. */
  const [askingFailed, setAskingFailed] = useState(false);
  const asksNew = useRef<AskAgain<ComputersAsking> | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const asks = useRef<AskAgain<TranscodeWorkerInfo[]> | null>(null);
  const shown = useRef<TranscodeWorkerInfo[] | null>(null);

  const show = (now: TranscodeWorkerInfo[]) => {
    const before = shown.current;
    shown.current = now;
    setComputers(now);
    setFailing(null);
    if (changedElsewhere(before, now)) onComputers(now);
  };
  useEffect(() => {
    asks.current = askAgain(api.admin.workers, show, ASK_MS, (times, error) => setFailing({ times, error }));
    return asks.current.stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const reload = () => asks.current?.again();
  const pairing = usePairing(reload);
  const changed = (c: TranscodeWorkerInfo) => asks.current?.newest((shown.current ?? []).map((x) => (x.id === c.id ? c : x)));
  const gone = (id: string, focusLost: boolean) => {
    asks.current?.newest((shown.current ?? []).filter((x) => x.id !== id));
    // (Or the next Tab would begin at the top of the page.)
    if (focusLost) heading.current?.focus({ preventScroll: true });
  };
  // What is said of an update names this server's version, and this page can be from before the server came to it. So it asks again when what is said changes,
  // and when the server answers after it didn't: it can have come to another version meanwhile.
  const updates = (computers ?? []).flatMap(({ id, update }) => (update ? `${id} ${update}` : [])).join();
  const answers = !failing;
  useEffect(() => {
    if (updates && answers) void refreshSystem();
  }, [updates, answers, refreshSystem]);

  return (
    <section className="oc">
      <div>
        <h3 ref={heading} tabIndex={-1} className="section-title">{tr('admin.workers.title')}</h3>
        <p className="muted oc-intro">{tr(asking?.out ? 'admin.workers.introApp' : 'admin.workers.intro')}</p>
      </div>
      <ComputerRequests everyMs={ASK_MS} heading={heading} onApproved={reload} onAnswer={setAsking} onNoAnswer={() => setAskingFailed(true)} asks={asksNew} />
      {computers !== null && failing && failing.times > 1 && (
        <p className="oc-line oc-warn" role="status"><Icon name="alert" size={14} /> <span>{tr('admin.workers.noAnswer')}</span></p>
      )}
      {computers === null ? (failing ? <ErrorState message={whyNot(failing.error)} /> : <Spinner size={18} />) : computers.length === 0 ? <p className="muted">{tr('admin.workers.none')}</p>
        : computers.map((c) => <Computer key={c.id} c={c} twice={twiceHere(c, computers)} transcoding={transcoding} onChanged={changed} onGone={gone} reload={reload} />)}
      {asking?.out ? <AddComputer asking={asking} onAsking={(now) => asksNew.current?.newest(now)} pairing={pairing} />
        : (asking || askingFailed) && <PairByCommand title={tr('admin.workers.add')} pairing={pairing} />}
    </section>
  );
}
