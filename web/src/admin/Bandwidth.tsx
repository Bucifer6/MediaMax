import { useEffect, useMemo, useRef, useState } from 'react';
import type { BandwidthReport } from '@mediamax/shared';
import { formatBitrate } from '../utils/format';
import { formatLocale, t as tr } from '../i18n';
import { chartWindow, hourlyRows, nearest, stackPaths, xTicks, yTicks } from './bandwidthChart';

const H = 200;
const PAD = { top: 10, right: 12, bottom: 24, left: 64 };

/** "0 kbps" rather than a dash: nothing streaming is a real value here. */
export const rate = (kbps: number) => (kbps > 0 ? formatBitrate(kbps) : '0 kbps');

const clock = (t: number) => new Date(t).toLocaleTimeString(formatLocale(), { hour: '2-digit', minute: '2-digit' });

/** Stacked area of the last 24 hours (home network below, remote on top), with a crosshair tooltip and a table view. */
export function BandwidthChart({ report }: { report: BandwidthReport }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [table]);

  const samples = report.history;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => Date.now(), [report]);
  const { start, end } = chartWindow(samples, now);
  const peak = samples.reduce((m, s) => Math.max(m, s.local + s.remote), 0);
  const ticks = yTicks(peak);
  const top = ticks[ticks.length - 1];
  const iw = w - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;
  const x = (t: number) => PAD.left + ((t - start) / Math.max(1, end - start)) * iw;
  const y = (v: number) => PAD.top + ih - (v / top) * ih;
  const paths = useMemo(() => stackPaths(samples.filter((s) => s.t >= start), x, y),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [samples, start, end, w, top]);
  const hours = Math.max(1, Math.round((end - start) / 3_600_000));
  const hit = hover != null ? nearest(samples, hover) : null;

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    if (px < PAD.left || px > w - PAD.right) return setHover(null);
    setHover(start + ((px - PAD.left) / iw) * (end - start));
  };

  return (
    <div className="bw-chart">
      <div className="bw-head">
        <ul className="bw-legend">
          <li><span className="bw-swatch local" aria-hidden="true" />{tr('admin.overview.homeNetwork')} <strong>{rate(report.now.localKbps)}</strong></li>
          <li><span className="bw-swatch remote" aria-hidden="true" />{tr('admin.overview.remoteNetwork')} <strong>{rate(report.now.remoteKbps)}</strong></li>
        </ul>
        <span className="muted bw-range">{tr('admin.overview.lastHours', { hours })}</span>
        <button className="btn btn-sm btn-ghost" onClick={() => setTable((v) => !v)} aria-pressed={table}>
          {table ? tr('admin.overview.showChart') : tr('admin.overview.showTable')}
        </button>
      </div>
      {(peak > 0 || report.now.unknown > 0 || !!report.remoteMaxKbps) && (
        <p className="muted bw-meta">
          {[peak > 0 ? tr('admin.overview.peak', { value: formatBitrate(peak) }) : null,
            report.now.unknown > 0 ? tr('admin.overview.unknownBitrate', { count: report.now.unknown }) : null,
            report.remoteMaxKbps ? tr('admin.overview.remoteLimit', { value: rate(report.remoteMaxKbps) }) : null].filter(Boolean).join(' · ')}
        </p>
      )}
      {table ? (
        <div className="bw-table-wrap">
          <table className="table bw-table">
            <thead><tr><th>{tr('admin.overview.bandwidthTime')}</th><th>{tr('admin.overview.homeNetwork')}</th><th>{tr('admin.overview.remoteNetwork')}</th><th>{tr('admin.overview.bandwidthTotal')}</th><th>{tr('admin.overview.busiestMinute')}</th></tr></thead>
            <tbody>
              {hourlyRows(samples).map((r) => (
                <tr key={r.t}>
                  <td>{clock(r.t)}</td><td>{rate(r.local)}</td><td>{rate(r.remote)}</td><td>{rate(r.local + r.remote)}</td><td>{rate(r.peak)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!samples.length && <p className="muted">{tr('admin.overview.noStreamingYet')}</p>}
        </div>
      ) : (
        <div className="bw-plot" ref={wrap}>
          <svg width={w} height={H} role="img" aria-label={tr('admin.overview.bandwidthChartLabel', { hours })} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
            {ticks.map((v) => (
              <g key={v}>
                <line className="bw-grid" x1={PAD.left} x2={w - PAD.right} y1={y(v)} y2={y(v)} />
                <text className="bw-axis" x={PAD.left - 8} y={y(v)} dy="0.32em" textAnchor="end">{v === 0 ? '0' : formatBitrate(v)}</text>
              </g>
            ))}
            {xTicks(start, end, Math.max(2, Math.floor(iw / 80))).map((t) => (
              <text key={t} className="bw-axis" x={x(t)} y={H - 6} textAnchor="middle">{clock(t)}</text>
            ))}
            <path className="bw-area local" d={paths.localArea} />
            <path className="bw-area remote" d={paths.remoteArea} />
            <path className="bw-line remote" d={paths.totalLine} />
            <path className="bw-line local" d={paths.localLine} />
            {hit && (
              <g className="bw-cross">
                <line x1={x(hit.t)} x2={x(hit.t)} y1={PAD.top} y2={PAD.top + ih} />
                <circle className="local" cx={x(hit.t)} cy={y(hit.local)} r={4} />
                <circle className="remote" cx={x(hit.t)} cy={y(hit.local + hit.remote)} r={4} />
              </g>
            )}
          </svg>
          {hit && (
            <div className="bw-tip" style={{ left: Math.min(x(hit.t) + 12, w - 190), top: PAD.top }} role="status">
              <div className="bw-tip-time">{clock(hit.t)}</div>
              <div><span className="bw-swatch local" aria-hidden="true" />{tr('admin.overview.homeNetwork')}<strong>{rate(hit.local)}</strong></div>
              <div><span className="bw-swatch remote" aria-hidden="true" />{tr('admin.overview.remoteNetwork')}<strong>{rate(hit.remote)}</strong></div>
              <div className="bw-tip-total">{tr('admin.overview.bandwidthTotal')}<strong>{rate(hit.local + hit.remote)}</strong></div>
            </div>
          )}
          {!samples.length && <p className="muted bw-empty">{tr('admin.overview.noStreamingYet')}</p>}
        </div>
      )}
      <p className="muted bw-note">{tr('admin.overview.bandwidthNote')}</p>
    </div>
  );
}
