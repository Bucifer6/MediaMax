import { useState, type FormEvent } from 'react';
import { Icon } from '../src/components/Icon';
import { t } from './i18n';
import { serverLines, type PageLine } from './lines';
import { Lines, useAddress, Words, type Press, type StepProps } from './parts';

/** What "Connect" sends with a line, where it can be pressed. */
const connectOf = ({ does }: PageLine) => does?.find(({ what }) => what === 'connect')?.body as { key: string } | undefined;

export function FindServer({ page, press }: StepProps) {
  const { full } = page;
  const said = serverLines(page);
  // (While somebody is asked whether to go on, that is all there is.)
  const asked = !!full && !full.confirm;
  const { open, show, field, lines, onAction } = useAddress({ lines: said, asked, typed: full?.typed, press });
  const servers = lines.filter(connectOf);
  const others = lines.filter((line) => !connectOf(line));
  return (
    <>
      <Lines lines={others.filter(({ strong }) => strong)} onAction={onAction} />
      {servers.length > 1 ? <ServerList servers={servers} label={t('worker.server.several')} press={press} /> : servers.map((line) => (
        <div key={line.key} className="worker-server">
          <Words line={line} />
          <button type="button" className="btn btn-primary" onClick={() => press('connect', connectOf(line))}>{t('app.connect.connect')}</button>
        </div>
      ))}
      <Lines lines={others.filter(({ strong }) => !strong)} onAction={onAction} />
      {field(!servers.length)}
      {asked && (
        <div className="worker-buttons worker-last">
          <button type="button" className="btn" onClick={() => press('search')}><Icon name="search" size={16} /> {t('worker.do.searchAgain')}</button>
          {!open && <button type="button" className="btn" onClick={show}>{t('worker.do.typeAddress')}</button>}
        </div>
      )}
    </>
  );
}

/** Several servers: one is picked. (The browser asks for it where nobody has.) */
function ServerList({ servers, label, press }: { servers: PageLine[]; label: string; press: Press }) {
  const [picked, setPicked] = useState<string | null>(null);
  const connect = (e: FormEvent) => {
    e.preventDefault();
    press('connect', { key: picked });
  };
  return (
    <form className="worker-form" onSubmit={connect}>
      <div role="radiogroup" aria-label={label} className="worker-list">
        {servers.map((line) => {
          const { key } = connectOf(line)!;
          return (
            <label key={key} className="worker-server">
              <input type="radio" name="server" required checked={picked === key} onChange={() => setPicked(key)} />
              <Words line={line} />
            </label>
          );
        })}
      </div>
      <div className="form-actions"><button className="btn btn-primary">{t('app.connect.connect')}</button></div>
    </form>
  );
}
