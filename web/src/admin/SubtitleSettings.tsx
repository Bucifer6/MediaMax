import { useCallback, useEffect, useState } from 'react';
import type { SubtitleOcrJob, SubtitleOcrStatus, SubtitleProviderInfo, SubtitleSettings, SubtitleToolsReport } from '@mediamax/shared';
import { http } from '../api/client';
import { useToast } from '../state/toast';
import { Badge, Field, ProgressBar, Spinner, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { formatDateTime, languageName } from '../utils/format';
import { t as tr } from '../i18n';

export const SUBTITLE_DEFAULTS: SubtitleSettings = {
  providers: [{ id: 'opensubtitles', enabled: true }, { id: 'subsro', enabled: true }],
  subsRo: { apiKey: null, baseUrl: 'https://api.subs.ro/v1.0' },
  languages: [],
  sync: false,
  minScore: 0,
  saveMode: 'data',
  ocr: { scheduled: false, preferOverBurnIn: true },
};

/** "ro, en ,fr" → ["ro","en","fr"] */
function parseLanguages(text: string): string[] {
  return Array.from(new Set(text.split(/[,\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean)));
}

/** Detected external tools, shown like the hardware detection: found (with path) or missing (with what it enables). */
function ToolsStatus() {
  const [tools, setTools] = useState<SubtitleToolsReport | null>(null);
  const [busy, setBusy] = useState(false);
  const load = (refresh = false) => {
    setBusy(true);
    http.get<SubtitleToolsReport>('/admin/subtitles/tools', refresh ? { refresh: '1' } : {}).then(setTools).catch(() => setTools(null)).finally(() => setBusy(false));
  };
  useEffect(() => load(), []);
  const rows: { key: keyof SubtitleToolsReport; name: string; what: string }[] = [
    { key: 'alass', name: 'alass', what: tr('admin.subtitleSettings.alassWhat') },
    { key: 'unrar', name: 'unrar', what: tr('admin.subtitleSettings.unrarWhat') },
    { key: 'sevenZip', name: tr('admin.subtitleSettings.7Zip7z'), what: tr('admin.subtitleSettings.sevenZipWhat') },
    { key: 'tesseract', name: 'Tesseract', what: tr('admin.subtitleSettings.tesseractWhat') },
  ];
  return (
    <section className="hwd">
      <div className="hwd-bar">
        <div>
          <strong>{tr('admin.subtitleSettings.subtitleTools')}</strong>
          <div className="muted hwd-sub">{tr('admin.subtitleSettings.optionalProgramsFoundOn')}</div>
        </div>
        <button type="button" className="btn" onClick={() => load(true)} disabled={busy}>
          {busy ? <Spinner size={16} /> : <Icon name="refresh" size={16} />} {tr('admin.subtitleSettings.checkAgain')}
        </button>
      </div>
      <ul className="subtools-list">
        {rows.map((r) => {
          const found = tools?.[r.key] ?? null;
          return (
            <li key={r.key}>
              <Icon name={found ? 'checkCircle' : 'x'} size={16} />
              <span><strong>{r.name}</strong> <span className="muted">— {r.what}</span></span>
              {tools == null ? <Badge tone="muted">{tr('admin.storage.unknown')}</Badge> : found ? <Badge tone="success"><span title={found}>{tr('admin.renderers.found')}</span></Badge> : <Badge tone="muted">{tr('admin.serverImport.notFound')}</Badge>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const ocrApi = {
  status: (refresh = false) => http.get<SubtitleOcrStatus>('/admin/subtitles/ocr', refresh ? { refresh: '1' } : {}),
  run: () => http.post<{ ok: boolean }>('/admin/subtitles/ocr/run'),
  stop: () => http.post<{ ok: boolean }>('/admin/subtitles/ocr/stop'),
  remove: (id: string) => http.del<{ ok: boolean }>(`/admin/subtitles/ocr/jobs/${encodeURIComponent(id)}`),
  clear: () => http.post<{ ok: boolean }>('/admin/subtitles/ocr/clear', { status: 'all' }),
};

function OcrJobRow({ j, onRemove }: { j: SubtitleOcrJob; onRemove?: () => void }) {
  const tone = j.status === 'done' ? 'success' : j.status === 'error' ? 'danger' : j.status === 'skipped' ? 'warning' : j.status === 'running' ? 'primary' : 'muted';
  return (
    <li className="ai-job">
      <div className="ai-job-main">
        <strong>{j.title}</strong>
        <span className="muted">
          {[j.language ? languageName(j.language) : null, j.format.toUpperCase(), j.ocrLanguage ? tr('admin.subtitleSettings.ocrReadWith', { language: j.ocrLanguage }) : null,
            j.cues ? tr('admin.subtitleSettings.ocrLines', { count: j.cues }) : null, j.finishedAt ? formatDateTime(j.finishedAt) : null].filter(Boolean).join(' · ')}
        </span>
        {j.status === 'running' && <ProgressBar value={j.progress} />}
        {j.error && <span className={j.status === 'error' ? 'form-error' : 'muted'}>{j.error}</span>}
      </div>
      <Badge tone={tone}>{tr(`status.job.${j.status}`)}</Badge>
      {onRemove && <button type="button" className="btn-icon" onClick={onRemove} aria-label={tr('admin.aiSettings.removeFromTheList')}><Icon name="x" size={16} /></button>}
    </li>
  );
}

/** Tesseract's state and the OCR queue (live while something runs). */
function OcrQueue() {
  const toast = useToast();
  const [st, setSt] = useState<SubtitleOcrStatus | null>(null);
  const load = useCallback((refresh = false) => ocrApi.status(refresh).then(setSt).catch(() => setSt(null)), []);
  useEffect(() => {
    void load();
  }, [load]);
  const busy = !!st?.running || !!st?.queued.length;
  useEffect(() => {
    if (!busy) return;
    const t = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(t);
  }, [busy, load]);
  const act = async (fn: () => Promise<unknown>, msg?: string) => {
    try {
      await fn();
      if (msg) toast.success(msg);
      void load();
    } catch (e) {
      toast.error(e);
    }
  };
  if (!st) return null;
  const e = st.engine;
  return (
    <div className="ai-queue">
      <div className="row-gap">
        {e.ready
          ? <Badge tone="success">{tr('admin.subtitleSettings.ocrEngine', { version: e.version ?? '?', languages: e.languages.join(', ') })}</Badge>
          : e.problems.map((p) => <Badge key={p} tone="warning">{p}</Badge>)}
        <button type="button" className="btn btn-sm" onClick={() => void load(true)}><Icon name="refresh" size={14} /> {tr('admin.subtitleSettings.checkAgain')}</button>
        <button type="button" className="btn btn-sm" onClick={() => void act(ocrApi.run, tr('admin.subtitleSettings.ocrStarted'))} disabled={!e.ready || !!st.running || !st.queued.length}><Icon name="play" size={14} /> {tr('admin.serverSettings.runNow')}</button>
        {st.running && <button type="button" className="btn btn-sm" onClick={() => void act(ocrApi.stop, tr('admin.subtitleSettings.ocrStopping'))}><Icon name="stop" size={14} /> {tr('settings.downloadRules.stop')}</button>}
        {st.recent.length > 0 && <button type="button" className="btn btn-sm" onClick={() => void act(ocrApi.clear)}><Icon name="trash" size={14} /> {tr('admin.subtitleSettings.ocrClear')}</button>}
      </div>
      {st.running && <ul className="ai-jobs"><OcrJobRow j={st.running} /></ul>}
      <h4>{tr('admin.subtitleSettings.ocrQueue')} <span className="muted">{st.queued.length}</span></h4>
      {st.queued.length
        ? <ul className="ai-jobs">{st.queued.slice(0, 20).map((j) => <OcrJobRow key={j.id} j={j} onRemove={() => void act(() => ocrApi.remove(j.id))} />)}</ul>
        : <p className="muted">{tr('admin.subtitleSettings.ocrNothingQueued')}</p>}
      <h4>{tr('admin.subtitleSettings.ocrRecent')}</h4>
      {st.recent.length ? <ul className="ai-jobs">{st.recent.slice(0, 30).map((j) => <OcrJobRow key={j.id} j={j} />)}</ul> : <p className="muted">{tr('admin.subtitleSettings.ocrNothingYet')}</p>}
    </div>
  );
}

/** Server settings → Subtitles: providers (order + enable), Subs.ro, languages, matching, sync and storage, OCR. */
export function SubtitleSettingsPanel({ value, onChange }: { value: SubtitleSettings | undefined; onChange: (v: SubtitleSettings) => void }) {
  const v: SubtitleSettings = { ...SUBTITLE_DEFAULTS, ...(value ?? {}), subsRo: { ...SUBTITLE_DEFAULTS.subsRo, ...(value?.subsRo ?? {}) }, ocr: { ...SUBTITLE_DEFAULTS.ocr!, ...(value?.ocr ?? {}) } };
  const set = (p: Partial<SubtitleSettings>) => onChange({ ...v, ...p });
  const [infos, setInfos] = useState<SubtitleProviderInfo[] | null>(null);
  const [langText, setLangText] = useState<string | null>(null);
  useEffect(() => {
    http.get<SubtitleProviderInfo[]>('/admin/subtitles/providers').then(setInfos).catch(() => setInfos(null));
  }, []);

  // Rows in the configured order, then any provider the server knows that isn't listed yet (new plugins).
  const ordered = [...v.providers];
  for (const i of infos ?? []) if (!ordered.some((o) => o.id === i.id)) ordered.push({ id: i.id, enabled: true });
  const info = (id: string) => infos?.find((i) => i.id === id);
  const label = (id: string) => info(id)?.name ?? (id === 'opensubtitles' ? 'OpenSubtitles' : id === 'subsro' ? 'Subs.ro' : id);
  const move = (i: number, d: -1 | 1) => {
    const next = [...ordered];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    set({ providers: next });
  };
  const toggle = (id: string, enabled: boolean) => set({ providers: ordered.map((p) => (p.id === id ? { ...p, enabled } : p)) });

  return (
    <div className="form-grid">
      <h3 className="section-title">{tr('admin.subtitleSettings.providers')}</h3>
      <p className="muted">{tr('admin.subtitleSettings.searchesAskEveryEnabled')}</p>
      <ul className="subproviders-list">
        {ordered.map((p, i) => {
          const inf = info(p.id);
          return (
            <li key={p.id} className="subproviders-row">
              <span className="subproviders-order">
                <button type="button" className="btn-icon" onClick={() => move(i, -1)} disabled={i === 0} aria-label={tr('admin.subtitleSettings.moveValueUp', { value: label(p.id) })}><Icon name="chevronUp" size={16} /></button>
                <button type="button" className="btn-icon" onClick={() => move(i, 1)} disabled={i === ordered.length - 1} aria-label={tr('admin.subtitleSettings.moveValueDown', { value: label(p.id) })}><Icon name="chevronDown" size={16} /></button>
              </span>
              <span className="subproviders-name">
                <strong>{label(p.id)}</strong>
                {inf && !inf.builtin && <Badge tone="muted">{tr('admin.subtitleSettings.plugin')}</Badge>}
                {inf && !inf.configured && <Badge tone="warning">{tr('admin.subtitleSettings.needsApiKey')}</Badge>}
                {!inf && infos && <Badge tone="muted">{tr('admin.subtitleSettings.notInstalled')}</Badge>}
              </span>
              <Switch checked={p.enabled} onChange={(on) => toggle(p.id, on)} label={<span className="sr-only">{tr('admin.subtitleSettings.enable')} {label(p.id)}</span>} />
            </li>
          );
        })}
      </ul>

      <h3 className="section-title">Subs.ro</h3>
      <p className="muted">{tr('admin.subtitleSettings.romanianSubtitlesAskSubs')}</p>
      <div className="form-row">
        <Field label={tr('settings.security.apiKey')}>
          <input className="input mono" type="password" value={v.subsRo.apiKey ?? ''} onChange={(e) => set({ subsRo: { ...v.subsRo, apiKey: e.target.value.trim() || null } })} autoComplete="new-password" spellCheck={false} />
        </Field>
        <Field label={tr('admin.subtitleSettings.apiAddress')} hint={tr('admin.subtitleSettings.changeOnlyIfSubs')}>
          <input className="input mono" value={v.subsRo.baseUrl} onChange={(e) => set({ subsRo: { ...v.subsRo, baseUrl: e.target.value } })} spellCheck={false} />
        </Field>
      </div>

      <h3 className="section-title">{tr('admin.subtitleSettings.automaticDownloads')}</h3>
      <Field label={tr('admin.subtitleSettings.languages')} hint={tr('admin.subtitleSettings.twoLetterCodesIn')}>
        <input
          className="input"
          value={langText ?? v.languages.join(', ')}
          onChange={(e) => { setLangText(e.target.value); set({ languages: parseLanguages(e.target.value) }); }}
          onBlur={() => setLangText(null)}
          placeholder={tr('admin.aiSettings.roEn')}
          spellCheck={false}
        />
      </Field>
      <Field label={tr('admin.subtitleSettings.minimumMatchScoreMinscore', { minScore: v.minScore })} hint={tr('admin.subtitleSettings.0TakesTheBest')}>
        <input type="range" min={0} max={100} step={5} value={v.minScore} onChange={(e) => set({ minScore: Number(e.target.value) })} />
      </Field>

      <h3 className="section-title">{tr('admin.subtitleSettings.afterDownload')}</h3>
      <p className="muted">{tr('admin.subtitleSettings.everySubtitleIsConverted')}</p>
      <Switch checked={v.sync} onChange={(sync) => set({ sync })} label={tr('admin.subtitleSettings.syncDownloadedSubtitles')} hint={tr('admin.subtitleSettings.reTimeEachDownload')} />
      <Field label={tr('admin.subtitleSettings.saveTo')}>
        <select className="input" value={v.saveMode} onChange={(e) => set({ saveMode: e.target.value === 'sidecar' ? 'sidecar' : 'data' })}>
          <option value="data">{tr('admin.subtitleSettings.vibesDataFolderWorks')}</option>
          <option value="sidecar">{tr('admin.subtitleSettings.nextToTheVideo')}</option>
        </select>
      </Field>
      <ToolsStatus />

      <h3 className="section-title">{tr('admin.subtitleSettings.ocrTitle')}</h3>
      <p className="muted">{tr('admin.subtitleSettings.ocrIntro')}</p>
      <Switch checked={v.ocr!.preferOverBurnIn} onChange={(on) => set({ ocr: { ...v.ocr!, preferOverBurnIn: on } })} label={tr('admin.subtitleSettings.ocrPreferText')} hint={tr('admin.subtitleSettings.ocrPreferTextHint')} />
      <Switch checked={v.ocr!.scheduled} onChange={(on) => set({ ocr: { ...v.ocr!, scheduled: on } })} label={tr('admin.subtitleSettings.ocrScheduled')} hint={tr('admin.subtitleSettings.ocrScheduledHint')} />
      <OcrQueue />
    </div>
  );
}
