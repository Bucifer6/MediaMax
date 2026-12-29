import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { CreatedTranscodeWorker, ServerSettings, TranscodeWorkerInfo, UseIt } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { copyText } from '../pages/SecuritySettings';
import { useToast } from '../state/toast';
import { useConfirm, Badge, Field, Spinner } from '../components/ui';
import { Icon } from '../components/Icon';
import { t as tr, type MessageKey } from '../i18n';
import { asideSince, hwText } from '../utils/hwText';
import { askAgain, type AskAgain } from './askAgain';
import { CardsAside } from './CardsAside';
import { computerLines, lineText, waitsFor, type Line } from './computerLines';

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

/** What the rest of the page shows of the computers. */
const elsewhere = (computers: TranscodeWorkerInfo[]) => JSON.stringify(computers.map(({ id, name, online, report }) => [id, name, online, report]));

function LineOf({ line }: { line: Line }) {
  return (
    <p className={`oc-line${line.tone ? ` oc-${line.tone}` : ''}`}>
      {line.tone && <Icon name={line.tone === 'ok' ? 'check' : 'alert'} size={14} />}
      <span>{lineText(line, (key, vars) => tr(key as MessageKey, vars), hwText)}</span>
    </p>
  );
}

/** One computer. Everything here is a request of its own and saved at once; an error is about that request alone. */
function Computer({ c, transcoding, onChanged, reload }: {
  c: TranscodeWorkerInfo; transcoding: ServerSettings['transcoding']; onChanged: (c: TranscodeWorkerInfo) => void; reload: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  /** Chosen just now: the server hasn't answered yet. */
  const [choosing, setChoosing] = useState<UseIt | null>(null);
  /** The new name while somebody writes it; null: nobody does. */
  const [newName, setNewName] = useState<string | null>(null);
  const renameButton = useRef<HTMLButtonElement>(null);

  const waits = waitsFor(c, transcoding);
  // (That it helps only when nobody else can would be wrong for one that gets no films at all.)
  const last = waits || c.use === 'never' ? null : c.last;
  const [state, ...rest] = computerLines({ ...c, since: c.since && asideSince(c.since), last });

  /** True: it is saved. */
  const change = async (body: Parameters<typeof api.admin.updateWorker>[1]) => {
    try {
      onChanged(await api.admin.updateWorker(c.id, body));
      return true;
    } catch (e) {
      toast.error(e);
      reload();
      return false;
    }
  };
  const choose = async (use: UseIt) => {
    setChoosing(use);
    await change({ use });
    // (Somebody can have chosen again meanwhile.)
    setChoosing((now) => (now === use ? null : now));
  };
  const endRename = () => {
    setNewName(null);
    renameButton.current?.focus();
  };
  const rename = async (e: FormEvent) => {
    e.preventDefault();
    if (newName?.trim() && (await change({ name: newName.trim() }))) endRename();
  };
  const testAgain = async () => {
    try {
      await api.admin.detectWorker(c.id);
      toast.success(tr('admin.workers.detectStarted', { name: c.name }));
    } catch (e) {
      toast.error(e);
    }
    reload();
  };
  const remove = async () => {
    if (!(await confirm({ title: tr('admin.workers.removeTitle', { name: c.name }), message: tr('admin.workers.removeMessage'), confirmLabel: tr('admin.targets.remove'), danger: true }))) return;
    try {
      await api.admin.removeWorker(c.id);
    } catch (e) {
      toast.error(e);
    }
    reload();
  };

  const about = [c.host, c.platform && `${c.platform}/${c.arch}`, c.version && `Vibe ${c.version}`, c.ffmpegVersion?.replace(/^ffmpeg version (\S+).*/, 'ffmpeg $1')].filter(Boolean).join(' · ');
  const use = choosing ?? c.use ?? '';
  return (
    <div className="oc-card" role="group" aria-label={c.name}>
      <div className="oc-head">
        <strong className="oc-name">{c.name}</strong>
        <LineOf line={state} />
        {c.detecting && <Badge tone="primary">{tr('admin.workers.detecting')}</Badge>}
      </div>
      <div className="oc-lines">
        {rest.map((line, i) => <LineOf key={i} line={line} />)}
        <CardsAside cards={c.cardsAside} where="computer" />
        {about && <p className="oc-line muted">{about}</p>}
      </div>
      {newName !== null && (
        <form className="oc-form" onSubmit={(e) => void rename(e)}>
          <Field label={tr('admin.workers.pairName')}>
            <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={60} autoFocus />
          </Field>
          <div className="oc-actions">
            <button type="submit" className="btn" disabled={!newName.trim()}>{tr('settings.audio.save')}</button>
            <button type="button" className="btn" onClick={endRename}>{tr('player.cancel')}</button>
          </div>
        </form>
      )}
      <Field className="oc-use" label={tr('admin.workers.use')} hint={waits && tr(waits as MessageKey)}>
        <select className="select" value={use} onChange={(e) => void choose(e.target.value as UseIt)}>
          {!use && <option value="">{tr('admin.workers.use.none')}</option>}
          {USES.map((o) => <option key={o.value} value={o.value}>{o.label()}</option>)}
        </select>
      </Field>
      <div className="oc-actions">
        {c.paused !== undefined && (
          <button type="button" className="btn" disabled={!c.online} onClick={() => void change({ paused: !c.paused })}>
            <Icon name={c.paused ? 'play' : 'pause'} size={16} /> {c.paused ? tr('admin.workers.goOn') : tr('admin.workers.pause')}
          </button>
        )}
        <button ref={renameButton} type="button" className="btn" onClick={() => setNewName(c.name)}><Icon name="edit" size={16} /> {tr('web.playlist.rename')}</button>
        <button type="button" className="btn" disabled={!c.online || c.detecting} onClick={() => void testAgain()}><Icon name="zap" size={16} /> {tr('admin.workers.testAgain')}</button>
        <button type="button" className="btn" onClick={() => void remove()}><Icon name="trash" size={16} /> {tr('admin.targets.remove')}</button>
      </div>
    </div>
  );
}

/**
 * Server settings → Transcoding → Other computers, in both modes: which other computers convert films for this server, what each is doing
 * and what it manages, whether it is to help, and how another one is paired. Nothing here waits for "Save changes".
 * `transcoding`: as it is set on the page. `onComputers`: what the rest of the page shows of them has changed.
 */
export function OtherComputers({ transcoding, onComputers }: { transcoding: ServerSettings['transcoding']; onComputers: (computers: TranscodeWorkerInfo[]) => void }) {
  const toast = useToast();
  const [computers, setComputers] = useState<TranscodeWorkerInfo[] | null>(null);
  const [name, setName] = useState('');
  const [created, setCreated] = useState<CreatedTranscodeWorker | null>(null);
  const [busy, setBusy] = useState(false);
  const asks = useRef<AskAgain<TranscodeWorkerInfo[]> | null>(null);
  const shown = useRef<TranscodeWorkerInfo[] | null>(null);

  const show = (now: TranscodeWorkerInfo[]) => {
    const before = shown.current;
    shown.current = now;
    setComputers(now);
    // (Not with every answer: that draws the whole page again, also a field in which something is just being typed.)
    if (!before || elsewhere(now) !== elsewhere(before)) onComputers(now);
  };
  useEffect(() => {
    asks.current = askAgain(api.admin.workers, show, 5000);
    return asks.current.stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const reload = () => asks.current?.again();
  const changed = (c: TranscodeWorkerInfo) => asks.current?.newest((shown.current ?? []).map((x) => (x.id === c.id ? c : x)));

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
  // copyText falls back to a hidden textarea where the clipboard API is missing (plain http on the LAN).
  const copy = (text: string) => {
    void copyText(text).then((ok) => (ok ? toast.success(tr('admin.workers.copied')) : toast.show(tr('settings.security.copyFailedSelectThe'), 'error')));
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

  return (
    <section className="oc">
      <div>
        <h3 className="section-title">{tr('admin.workers.title')}</h3>
        <p className="muted oc-intro">{tr('admin.workers.intro')}</p>
      </div>
      {computers === null ? <Spinner size={18} /> : computers.length === 0 ? <p className="muted">{tr('admin.workers.none')}</p>
        : computers.map((c) => <Computer key={c.id} c={c} transcoding={transcoding} onChanged={changed} reload={reload} />)}
      <form className="oc-form" onSubmit={(e) => void pair(e)}>
        <h4 className="oc-add">{tr('admin.workers.add')}</h4>
        <Field label={tr('admin.workers.pairName')}>
          <input className="input" value={name} placeholder={tr('admin.workers.defaultName')} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </Field>
        <div className="oc-actions">
          <button type="submit" className="btn" disabled={busy}>{busy ? <Spinner size={16} /> : <Icon name="plus" size={16} />} {tr('admin.workers.pair')}</button>
        </div>
      </form>
      {created && (
        <div className="oc-card oc-created">
          <p><strong>{tr('admin.workers.pairedTitle', { name: created.worker.name })}</strong> {tr('admin.workers.pairedHint')}</p>
          <pre className="mono oc-command">{workerCommand(serverUrl, created.key)}</pre>
          <p className="muted">{tr('admin.workers.onWindows')}</p>
          <pre className="mono oc-command">{workerCommand(serverUrl, created.key, true)}</pre>
          <div className="oc-actions">
            <button type="button" className="btn" onClick={() => copy(workerCommand(serverUrl, created.key))}><Icon name="copy" size={16} /> {tr('admin.workers.copyCommand')}</button>
            <button type="button" className="btn" onClick={() => copy(workerCommand(serverUrl, created.key, true))}><Icon name="copy" size={16} /> {tr('admin.workers.copyWindows')}</button>
            <button type="button" className="btn" onClick={() => setCreated(null)}>{tr('admin.workers.done')}</button>
          </div>
        </div>
      )}
    </section>
  );
}
