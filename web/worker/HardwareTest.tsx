import { useEffect, useState } from 'react';
import type { HwDetectReport, HwMethodResult } from '@mediamax/shared';
import { askAgain } from '../src/admin/askAgain';
import { Badge, Spinner } from '../src/components/ui';
import { formatTime } from '../src/utils/format';
import { hwBadge, hwLabel, hwText, hwToneMapping } from '../src/utils/hwText';
import { report as askReport } from './ask';
import { t } from './i18n';
import { detailLines, hardwareLines } from './lines';
import { Lines, OnlyWhenUnused, Words, type StepProps } from './parts';
import type { WorkerPage } from './workerPage';

/** How often it asks for the report while there is none: as often as the page asks for its state. */
const REPORT_EVERY_MS = 2000;

export function HardwareTest({ page, press }: StepProps) {
  const [details, setDetails] = useState(false);
  const { full } = page;
  const lines = hardwareLines(page);
  if (!full) return <Lines lines={lines} onAction={press} />;
  const testing = lines[0]?.key === 'worker.hardware.testing';
  // (Where something has failed its line has this button.)
  const canTest = !!full.hardware && full.hardware.test !== 'running' && !lines.some(({ does }) => does?.some(({ what }) => what === 'test'));
  return (
    <>
      <Lines lines={lines} onAction={press} mode={full.mode} />
      {testing && <Spinner />}
      <OnlyWhenUnused on={full.onlyWhenUnused} press={press} />
      {/* The test goes on by itself. */}
      <div className="form-actions">
        <button type="button" className="btn btn-primary" onClick={() => void press('continue', { step: 'hardware' })}>{t('item.continue')}</button>
      </div>
      {(!testing || canTest) && (
        <div className="worker-buttons worker-last">
          {!testing && <button type="button" className="btn" aria-expanded={details} onClick={() => setDetails(!details)}>{t('common.details')}</button>}
          {canTest && <button type="button" className="btn" onClick={() => void press('test')}>{t('worker.do.testAgain')}</button>}
        </div>
      )}
      {details && !testing && <Details page={page} />}
    </>
  );
}

/** What the test has found of each device that is there. */
function Details({ page }: { page: WorkerPage }) {
  /** null: there is none yet. undefined: the answer isn't there yet. */
  const [report, setReport] = useState<HwDetectReport | null | 'failed'>();
  const test = page.full?.hardware?.test;
  // Another test, another report. As long as there is none it goes on asking.
  useEffect(() => {
    const { stop } = askAgain(askReport, (now) => {
      setReport(now);
      if (now) stop();
    }, REPORT_EVERY_MS, () => setReport('failed'));
    return stop;
  }, [test, page.startId]);
  return (
    <div className="worker-report">
      <Lines lines={detailLines(page)} onAction={() => undefined} />
      {report === undefined && <Spinner />}
      {report === null && <Words line={{ key: 'worker.report.none' }} />}
      {report === 'failed' && <Words line={{ key: 'worker.report.failed', tone: 'warn' }} />}
      {report && report !== 'failed' && (
        <>
          <ul>{report.methods.filter(({ available }) => available).map((m) => <Method key={m.id} m={m} />)}</ul>
          <p className="muted">{t('admin.hardwareDetect.lastRunFfmpegS', { toLocaleTimeString: formatTime(report.ranAt), value: report.ffmpeg.version ?? '?', value2: (report.durationMs / 1000).toFixed(1) })}</p>
        </>
      )}
    </div>
  );
}

function Method({ m }: { m: HwMethodResult }) {
  const { tone, text } = hwBadge(m);
  return (
    <li>
      <div className="worker-report-head"><strong>{hwLabel(m.label)}</strong><Badge tone={tone}>{text}</Badge></div>
      {m.deviceName && <p>{m.deviceName}</p>}
      {m.works ? <p className="muted">{t('admin.hardwareDetect.hdrSdrToneMapping')}: {hwToneMapping(m.toneMapping).text}</p> : m.error && <p className="muted">{hwText(m.error)}</p>}
    </li>
  );
}
