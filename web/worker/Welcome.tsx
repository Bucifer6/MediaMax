import { useState, type FormEvent } from 'react';
import { Icon } from '../src/components/Icon';
import { Field } from '../src/components/ui';
import { t } from './i18n';
import { Lines, type StepProps } from './parts';

export function Welcome({ page, press }: StepProps) {
  const [name, setName] = useState(page.name);
  const start = (e: FormEvent) => {
    e.preventDefault();
    press('name', { name: name.trim() });
  };
  return (
    <>
      <h1 tabIndex={-1}>{t('web.setupWizard.welcome')}</h1>
      <p>{t('worker.welcome.text')}</p>
      {page.full ? (
        <form className="worker-form" onSubmit={start}>
          {/* (Without a name it takes that of the computer.) */}
          <Field label={t('admin.workers.pairName')}>
            <input className="input" value={name} placeholder={page.name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" spellCheck={false} autoFocus />
          </Field>
          <div className="form-actions">
            <button className="btn btn-primary btn-lg">{t('web.setupWizard.getStarted')} <Icon name="chevronRight" size={18} /></button>
          </div>
        </form>
      ) : <Lines lines={[{ key: 'worker.page.viewOnly' }]} onAction={press} />}
    </>
  );
}
