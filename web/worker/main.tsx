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
import { Spinner } from '../src/components/ui';
import { Approval } from './Approval';
import { act, open, state } from './ask';
import { FindServer } from './FindServer';
import { ready, t } from './i18n';
import { Card, type Press, type StepProps } from './parts';
import { Welcome } from './Welcome';
import './worker.css';
import type { PageStep, WorkerPage } from './workerPage';

const EVERY_MS = 2000;

const PAGES: Partial<Record<PageStep, ComponentType<StepProps>>> = { welcome: Welcome, server: FindServer, approval: Approval };

function App() {
  const [page, setPage] = useState<WorkerPage | null>(null);
  /** The last press came to nothing. */
  const [failed, setFailed] = useState(false);
  const asks = useRef<AskAgain<WorkerPage> | null>(null);
  useEffect(() => {
    const { again, stop } = asks.current = askAgain(state, setPage, EVERY_MS);
    // (Browsers let a tab that nobody sees ask once a minute, and "Open Vibe at home" hides this one.)
    const seen = () => {
      if (!document.hidden) again();
    };
    document.addEventListener('visibilitychange', seen);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', seen);
    };
  }, []);
  const press: Press = (what, body) => {
    setFailed(false);
    void act(what, body).catch(() => setFailed(true)).finally(() => asks.current?.again());
  };

  if (!page) return <div className="worker-loading"><Spinner size={40} /></div>;
  // The step is the program's, not the tab's: after a reload, or in another tab, it goes on where it was.
  const Step = PAGES[page.step];
  return (
    <Card step={page.step}>
      {Step && <Step key={page.step} page={page} press={press} />}
      {failed && <p className="form-error" role="alert">{t('worker.page.nothingChanged')}</p>}
    </Card>
  );
}

void Promise.allSettled([ready, open()]).then(() => createRoot(document.getElementById('root')!).render(<App />));
