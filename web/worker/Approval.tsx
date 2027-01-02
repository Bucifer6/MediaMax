import { codeText } from '../src/admin/computerLines';
import { Icon } from '../src/components/Icon';
import { t } from './i18n';
import { approvalLines, serverOf } from './lines';
import { asksAddress, LineButtons, Lines, useAddress, Words, type StepProps } from './parts';

export function Approval({ page, press }: StepProps) {
  const { full } = page;
  const said = approvalLines(page);
  const { open, field, lines, onAction } = useAddress({ lines: said, asked: asksAddress(said), typed: full?.typed, press });
  const code = full?.pairing?.code;
  // (Only while it is waited for: a code never stands beside anything else.)
  if (!code || !full.server || said[0]?.key !== 'worker.approval.waiting') {
    // (Where its words ask for an address, that button comes first.)
    const main = said[0]?.does?.find(({ what }) => what === 'address' || what === 'askAgain')?.what;
    return <Lines lines={lines} onAction={onAction} main={open ? undefined : main}>{field(true)}</Lines>;
  }
  const [headline, ...how] = lines;
  return (
    <>
      <Words line={headline!} />
      {/* (A browser that translates pages would take it for a number.) */}
      <p className="worker-code" translate="no">{codeText(code)}</p>
      <Lines lines={how} onAction={onAction} />
      <div className="form-actions">
        <LineButtons line={headline!} onAction={onAction} />
        <a className="btn btn-primary" href={`${full.server.url}/admin`} target="_blank" rel="noreferrer">{t('worker.do.open', { server: serverOf(page) })} <Icon name="external" size={16} /></a>
      </div>
    </>
  );
}
