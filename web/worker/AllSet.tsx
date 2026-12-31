import { t } from './i18n';
import { doneLines } from './lines';
import { Lines, useAsksFirst, type StepProps } from './parts';

export function AllSet({ page, press }: StepProps) {
  const onAction = useAsksFirst({ page, press });
  return (
    <>
      <Lines lines={doneLines(page)} onAction={onAction} />
      {page.full && (
        <div className="form-actions">
          <button type="button" className="btn btn-primary" onClick={() => void press('continue', { step: 'done' })}>{t('worker.do.showStatus')}</button>
        </div>
      )}
    </>
  );
}
