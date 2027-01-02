import { useState } from 'react';
import { Spinner } from '../src/components/ui';
import { t } from './i18n';
import { filledOnStatus, modeLines, MODES, statusLines } from './lines';
import { asksAddress, Lines, ModeChoice, OnlyWhenUnused, useAddress, useAsksFirst, type StepProps } from './parts';

export function Status({ page, press, pause }: StepProps) {
  const [settings, setSettings] = useState(false);
  const { full, status } = page;
  const said = statusLines(page);
  const { field, lines, onAction } = useAddress({ lines: said, asked: asksAddress(said) || !!full?.typed, typed: full?.typed, press: useAsksFirst({ page, press }) });
  if (!status) return <Spinner />;
  /** Where a line has a button, the page has no second one. */
  const has = (what: string) => said.some(({ does }) => does?.some((button) => button.what === what));
  // One button is filled at most.
  const main = filledOnStatus(page);
  return (
    <>
      <Lines lines={lines} onAction={onAction} main={main}>{field(!main && !status.paused)}</Lines>
      {status.testing && lines[0]?.key === 'worker.hardware.testing' && <Spinner />}
      <div className="worker-buttons worker-last">
        {/* Everybody at this computer may do that. (While it is asked whether to go on with a server, "Go on" is about that.) */}
        {!full?.confirm && (
          <button type="button" className={`btn${status.paused && !main ? ' btn-primary' : ''}`} onClick={() => pause(!status.paused)}>{t(status.paused ? 'admin.workers.goOn' : 'admin.workers.pause')}</button>
        )}
        {full && (
          <>
            {!status.testing && !has('test') && <button type="button" className="btn" onClick={() => void press('test')}>{t('worker.do.testAgain')}</button>}
            {!has('forget') && <button type="button" className="btn" onClick={() => void onAction('forget')}>{t('worker.do.changeServer')}</button>}
            <button type="button" className="btn" aria-expanded={settings} onClick={() => setSettings(!settings)}>{t('nav.settings')}</button>
          </>
        )}
      </div>
      {full && settings && (
        <div className="worker-settings">
          <OnlyWhenUnused on={full.onlyWhenUnused} press={press} />
          <h2>{t('worker.mode.title')}</h2>
          <ModeChoice label={t('worker.mode.title')} of={MODES} picked={full.mode} press={press} />
          {!has('mode') && <Lines lines={modeLines(full)} onAction={press} />}
        </div>
      )}
    </>
  );
}
