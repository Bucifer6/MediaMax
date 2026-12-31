/** What the steps of Vibe Worker's page are made of, in the look of the server's own setup (SetupWizard.tsx). */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { lineText } from '../src/admin/computerLines';
import { MARK_FULL, MARK_VIEWBOX } from '../src/brand/art';
import { Icon } from '../src/components/Icon';
import { LightField } from '../src/components/LightField';
import { Field, Switch, useConfirm } from '../src/components/ui';
import { hwText } from '../src/utils/hwText';
import { t, type MessageKey } from './i18n';
import { serverOf, type PageLine } from './lines';
import type { PageAction, PageStep, WorkerPage } from './workerPage';

/** Ends when the page shows what has come of it. */
export type Press = (what: PageAction, body?: object) => Promise<void> | void;
export interface StepProps { page: WorkerPage; press: Press; pause: (on: boolean) => void }
type Mode = NonNullable<WorkerPage['full']>['mode'];

const STEPS: { step: PageStep; label: MessageKey }[] = [
  { step: 'welcome', label: 'web.setupWizard.welcome' }, { step: 'server', label: 'worker.step.server' }, { step: 'approval', label: 'worker.step.approval' },
  { step: 'hardware', label: 'worker.step.hardware' }, { step: 'done', label: 'common.done' },
];

export function Steps({ at }: { at: PageStep }) {
  const now = STEPS.findIndex(({ step }) => step === at);
  return (
    <ol className="setup-steps" aria-label={t('web.setupWizard.stepValueOfLength', { value: now + 1, length: STEPS.length })}>
      {STEPS.map(({ step, label }, i) => (
        <li key={step} className={i === now ? 'active' : i < now ? 'done' : ''} aria-current={i === now ? 'step' : undefined}>
          <span className="step-label">{t(label)}</span>
        </li>
      ))}
    </ol>
  );
}

const MARK = { __html: MARK_FULL.replaceAll('{id}', 'mark') };

/** The frame around every step. What changes in it by itself is read out. `covered`: the step is there, but not to be seen now. */
export function Card({ step, covered, children }: { step: PageStep; covered: boolean; children: ReactNode }) {
  const body = useRef<HTMLDivElement>(null);
  const focused = useRef<HTMLElement | null>(null);
  const wasCovered = useRef(false);
  // Much goes that somebody has just pressed. The focus goes to what stands there now, or the next Tab would begin at the top of the page. And what was covered
  // has it again as before: somebody may have been typing there.
  useEffect(() => {
    const back = wasCovered.current && !covered;
    wasCovered.current = covered;
    const last = focused.current;
    if (!last || covered || document.activeElement !== document.body) return;
    if (!last.isConnected) (body.current!.querySelector('h1') ?? body.current!).focus();
    else if (back) last.focus();
  });
  return (
    <div className="setup vibe-auth worker">
      <LightField />
      <div className="setup-brand worker-brand">
        <svg width="40" height="40" viewBox={MARK_VIEWBOX} aria-hidden dangerouslySetInnerHTML={MARK} />
        Vibe Worker
      </div>
      <main className="setup-card">
        {step !== 'status' && <Steps at={step} />}
        <div ref={body} className="setup-body" tabIndex={-1} aria-live="polite" onFocus={(e) => {
          // (A question that stands over the page isn't in it.)
          if (e.currentTarget.contains(e.target)) focused.current = e.target;
        }}>{children}</div>
      </main>
    </div>
  );
}

const wordsOf = (line: PageLine) => lineText({ ...line, error: undefined }, (key, vars) => t(key as MessageKey, vars), hwText);

/** The words of a line. The headline is the heading of its step. */
export function Words({ line }: { line: PageLine }) {
  const words = <>{line.tone && <Icon name={line.tone === 'ok' ? 'check' : 'alert'} size={line.strong ? 22 : 16} />}<span>{wordsOf(line)}</span></>;
  const className = `worker-line${line.tone ? ` is-${line.tone}` : ''}${line.key.startsWith('worker.hint.') ? ' is-hint' : ''}`;
  return line.strong ? <h1 className={className} tabIndex={-1}>{words}</h1> : <p className={className}>{words}</p>;
}

interface LinesProps {
  lines: PageLine[];
  onAction: Press;
  /** The button that is filled. */
  main?: string;
  /** How it runs now, for a line that lets somebody choose. */
  mode?: Mode;
  /** Stands above the buttons of the headline, which come last: they are about all of it. */
  children?: ReactNode;
}
export function Lines({ lines, onAction, main, mode, children }: LinesProps) {
  return (
    <>
      {/* (Two servers can have the same line and the same problem.) */}
      {lines.map((line, i) => (
        <div key={`${i} ${line.key}`} className="worker-of-line">
          <Words line={line} />
          {!line.strong && (mode && line.does?.some(({ what }) => what === 'mode')
            ? <ModeChoice label={wordsOf(line)} mode={mode} background="worker.do.stayBackground" tray="worker.do.useCard" press={onAction} />
            : <LineButtons line={line} onAction={onAction} main={main} />)}
        </div>
      ))}
      {children}
      {lines.filter(({ strong }) => strong).map((line) => <LineButtons key={line.key} line={line} onAction={onAction} main={main} />)}
    </>
  );
}

export function LineButtons({ line: { does, error }, onAction, main }: { line: PageLine } & Pick<LinesProps, 'onAction' | 'main'>) {
  const [why, setWhy] = useState(false);
  if (!does?.length) return null;
  return (
    <>
      {why && error && <p className="muted worker-why">{hwText(error)}</p>}
      <div className="worker-buttons">
        {does.map(({ key, what, body }) => (
          <button
            key={key} type="button" className={`btn${what === main ? ' btn-primary' : ''}`} aria-expanded={what === 'why' ? why : undefined}
            onClick={() => (what === 'why' ? setWhy(!why) : what !== 'details' && onAction(what, body))}
          >
            {t(key as MessageKey)}
          </button>
        ))}
      </div>
    </>
  );
}

/* ----------------------------- what is chosen ----------------------------- */

/** What somebody chooses shows at once, until the program's own state says it, or that nothing has come of it. */
export function useChosen<T>(is: T, choose: (value: T) => Promise<void> | void): [T, (value: T) => void] {
  const [chosen, setChosen] = useState<{ value: T } | null>(null);
  return [chosen ? chosen.value : is, (value) => {
    const mine = { value };
    setChosen(mine);
    void Promise.resolve(choose(value)).finally(() => setChosen((now) => (now === mine ? null : now)));
  }];
}

/** In the background, or beside the clock of somebody who is signed in: with the words of the place where it is asked. */
export function ModeChoice({ label, mode, background, tray, press }: { label: string; mode: Mode; background: MessageKey; tray: MessageKey; press: Press }) {
  const [picked, pick] = useChosen(mode, (to) => press('mode', { mode: to }));
  return (
    <div role="radiogroup" aria-label={label} className="worker-choice">
      {([['background', background], ['tray', tray]] as const).map(([value, key]) => (
        <label key={value}>
          <input type="radio" name="mode" checked={picked === value} onChange={() => pick(value)} />
          <span>{t(key)}</span>
        </label>
      ))}
    </div>
  );
}

/** Saved at once. */
export function OnlyWhenUnused({ on, press }: { on: boolean; press: Press }) {
  const [checked, choose] = useChosen(on, (to) => press('onlyWhenUnused', { on: to }));
  return <Switch checked={checked} onChange={choose} label={t('worker.hardware.onlyWhenUnused')} />;
}

/** Before a server is left for good it asks: only an administrator there can take that back. */
export function useAsksFirst({ page, press }: Pick<StepProps, 'page' | 'press'>): Press {
  const confirm = useConfirm();
  return async (what, body) => {
    if (what === 'forget') {
      const pressed = document.activeElement as HTMLElement | null;
      const yes = await confirm({ title: t('worker.leave.title', { server: serverOf(page) }), message: t('worker.leave.text'), confirmLabel: t('worker.leave.yes'), danger: true });
      // (The question takes the focus and doesn't give it back.)
      pressed?.focus();
      if (!yes) return;
    }
    await press(what, body);
  };
}

/* ----------------------------- the address of a server ----------------------------- */

/** With these the page asks for an address, and there is nothing else to do. */
const NEEDS_ADDRESS = ['worker.server.none', 'worker.problem.elsewhere'];
const isAddress = ({ what }: { what: string }) => what === 'address';

/**
 * The field for an address: "Type the address" opens it, and it opens by itself where nothing else helps, or where what was typed is wrong. It stays open for as
 * long as `asked`, whatever the search finds, for somebody may be typing. `lines`: without that button while the field is there.
 */
export function useAddress({ lines, asked, typed, press }: { lines: PageLine[]; asked: boolean; typed: NonNullable<WorkerPage['full']>['typed'] | undefined; press: Press }) {
  const [open, setOpen] = useState<'pressed' | 'itself' | null>(null);
  const needed = !!typed?.problem || lines.some(({ key }) => NEEDS_ADDRESS.includes(key));
  if (!asked && open) setOpen(null);
  if (asked && !open && needed) setOpen('itself');
  const onAction: Press = (what, body) => (what === 'address' ? setOpen('pressed') : press(what, body));
  return {
    open: !!open,
    show: () => setOpen('pressed'),
    onAction,
    lines: open ? lines.map((line) => ({ ...line, does: line.does?.filter((button) => !isAddress(button)) })) : lines,
    field: (main: boolean) => open && <AddressField text={typed?.text ?? ''} focus={open === 'pressed'} main={main} onSend={(text) => press('address', { text })} />,
  };
}
export const asksAddress = (lines: PageLine[]): boolean => lines.some(({ does }) => does?.some(isAddress));

function AddressField({ text, focus, main, onSend }: { text: string; focus: boolean; main: boolean; onSend: (text: string) => void }) {
  const [address, setAddress] = useState(text);
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (address.trim()) onSend(address.trim());
  };
  return (
    <form className="worker-address" onSubmit={send}>
      <Field label={t('worker.server.address')}>
        <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} autoFocus={focus} inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} />
      </Field>
      <button className={`btn${main ? ' btn-primary' : ''}`}>{t('item.continue')}</button>
    </form>
  );
}
