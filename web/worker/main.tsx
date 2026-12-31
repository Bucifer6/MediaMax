/**
 * The page of Vibe Worker, on the computer that helps: setup, and later its status. Built apart from the web app (vite.worker.config.ts) and served by the program
 * itself (server/src/worker/page.ts), without anything of the server's API. What it says in each state: lines.ts.
 */
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/styles/fonts.css';
import '../src/styles/base.css';
import '../src/styles/components.css';
import { askAgain, type AskAgain } from '../src/admin/askAgain';
import { ConfirmProvider, Spinner } from '../src/components/ui';
import { AllSet } from './AllSet';
import { Approval } from './Approval';
import { act, open, pause, state } from './ask';
import { FindServer } from './FindServer';
import { HardwareTest } from './HardwareTest';
import { ready, t } from './i18n';
import { Card, type StepProps } from './parts';
import { Status } from './Status';
import { Welcome } from './Welcome';
import './worker.css';
import type { PageStep, WorkerPage } from './workerPage';

/**
 * everyMs: how often it asks. silentMs: after so long without an answer nobody is expected to come back by themselves. oldMs: a state from before that isn't shown
 * any more. The computer has slept meanwhile, or a browser has let a hidden tab wait: a code can be over by then. lookMs: how often it looks at the clock for that.
 */
export const pageTiming = { everyMs: 2000, silentMs: 60_000, oldMs: 10_000, lookMs: 500 };

const PAGES: Record<PageStep, ComponentType<StepProps>> = { welcome: Welcome, server: FindServer, approval: Approval, hardware: HardwareTest, done: AllSet, status: Status };

/** (By the clock on the wall, which goes on while the computer sleeps, and which somebody can set back.) */
const isOld = (at: number): boolean => Math.abs(Date.now() - at) > pageTiming.oldMs;

/** What there is to show now. An answer to a question from before the computer has slept doesn't count. */
async function stateNow(): Promise<WorkerPage> {
  for (;;) {
    const askedAt = Date.now();
    const page = await state();
    if (!isOld(askedAt)) return page;
  }
}

function App() {
  const [page, setPage] = useState<WorkerPage | null>(null);
  /** The program behind the page doesn't answer, or what is known is old. */
  const [without, setWithout] = useState<'starting' | 'silent' | 'old' | null>(null);
  /** The last press came to nothing. */
  const [failed, setFailed] = useState(false);
  const asks = useRef<AskAgain<WorkerPage> | null>(null);
  useEffect(() => {
    let version: string | null = null;
    let shownAt: number | null = null;
    let awaySince = 0;
    const show = (now: WorkerPage) => {
      version ??= now.version;
      // It was updated: the page that goes with it is another one.
      if (now.version !== version) return location.reload();
      shownAt = Date.now();
      setPage(now);
      setWithout(null);
    };
    const { again, stop } = asks.current = askAgain(stateNow, show, pageTiming.everyMs, (times) => {
      if (times === 1) awaySince = Date.now();
      setWithout(Date.now() - awaySince < pageTiming.silentMs ? 'starting' : 'silent');
    });
    const look = () => {
      if (shownAt === null || !isOld(shownAt)) return;
      shownAt = null;
      setWithout((now) => now ?? 'old');
      again();
    };
    const timer = setInterval(look, pageTiming.lookMs);
    // (Browsers let a tab that nobody sees ask once a minute, and "Open Vibe at home" hides this one.)
    const seen = () => {
      if (document.hidden) return;
      look();
      again();
    };
    document.addEventListener('visibilitychange', seen);
    return () => {
      stop();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', seen);
    };
  }, []);
  /** Ends when the page shows what has come of it. (While nobody answers, the questions that go on say so.) */
  const change = async (begin: () => Promise<void>) => {
    setFailed(false);
    await begin().catch(() => setFailed(true));
    await stateNow().then((now) => asks.current?.newest(now), () => undefined);
  };

  if (!page && !without) return <div className="worker-loading"><Spinner size={40} /></div>;
  // The step is the program's, not the tab's: after a reload, or in another tab, it goes on where it was.
  const Step = page && PAGES[page.step];
  return (
    <Card step={page?.step ?? 'status'} covered={!!without}>
      {without === 'old' ? <Spinner /> : without && <p>{t(`worker.page.${without}`)}</p>}
      {/* (What somebody has typed there stays.) */}
      <div className="worker-step" hidden={!!without}>
        {page && Step && (
          <ConfirmProvider key={page.step} covered={!!without}>
            <Step page={page} press={(what, body) => change(() => act(what, body))} pause={(on) => void change(() => pause(on))} />
          </ConfirmProvider>
        )}
        {failed && <p className="form-error" role="alert">{t('worker.page.nothingChanged')}</p>}
      </div>
    </Card>
  );
}

void Promise.allSettled([ready, open()]).then(() => createRoot(document.getElementById('root')!).render(<App />));
