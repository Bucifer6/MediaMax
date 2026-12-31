/** What the steps of Vibe Worker's page are made of, in the look of the server's own setup (SetupWizard.tsx). */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { lineText } from '../src/admin/computerLines';
import { MARK_FULL, MARK_VIEWBOX } from '../src/brand/art';
import { Icon } from '../src/components/Icon';
import { LightField } from '../src/components/LightField';
import { Field } from '../src/components/ui';
import { hwText } from '../src/utils/hwText';
import { t, type MessageKey } from './i18n';
import type { PageLine } from './lines';
import type { PageAction, PageStep, WorkerPage } from './workerPage';

export type Press = (what: PageAction, body?: object) => void;
export interface StepProps { page: WorkerPage; press: Press }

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

/** The frame around every step. What changes in it by itself is read out. */
export function Card({ step, children }: { step: PageStep; children: ReactNode }) {
  const body = useRef<HTMLDivElement>(null);
  const focused = useRef<Element | null>(null);
  // Much goes that somebody has just pressed. The focus goes to what stands there now, or the next Tab would begin at the top of the page.
  useEffect(() => {
    if (!focused.current || focused.current.isConnected || document.activeElement !== document.body) return;
    (body.current!.querySelector('h1') ?? body.current!).focus();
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
        <div ref={body} className="setup-body" tabIndex={-1} aria-live="polite" onFocus={(e) => { focused.current = e.target; }}>{children}</div>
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
  /** Stands above the buttons of the headline, which come last: they are about all of it. */
  children?: ReactNode;
}
export function Lines({ lines, onAction, main, children }: LinesProps) {
  return (
    <>
      {/* (Two servers can have the same line and the same problem.) */}
      {lines.map((line, i) => (
        <div key={`${i} ${line.key}`} className="worker-of-line">
          <Words line={line} />
          {!line.strong && <LineButtons line={line} onAction={onAction} main={main} />}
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
  return {
    open: !!open,
    show: () => setOpen('pressed'),
    onAction: ((what, body) => (what === 'address' ? setOpen('pressed') : press(what, body))) satisfies Press,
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
