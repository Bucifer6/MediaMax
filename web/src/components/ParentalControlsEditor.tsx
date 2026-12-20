import { useEffect, useId, useState } from 'react';
import type { ViewingWindow } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { Chip, Field } from './ui';
import { Icon } from './Icon';
import { weekdayNames } from '../utils/format';
import { t as tr } from '../i18n';
import '../styles/requests.css';
import '../styles/profiles.css';

export interface ParentalValue {
  blockedTags: string[];
  allowedTags: string[];
  viewingSchedule: ViewingWindow[];
}

/** Half-hour steps; the end list runs to 24:00 (the end of the day), which a time input cannot show. */
const STEPS = Array.from({ length: 49 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** A schedule the server will take (it says why otherwise, but in English): the message key of the first problem. */
export function scheduleProblem(s: ViewingWindow[]): 'parental.windowNeedsDay' | 'parental.windowEndAfterStart' | null {
  if (s.some((w) => !w.days.length)) return 'parental.windowNeedsDay';
  if (s.some((w) => toMin(w.end) <= toMin(w.start))) return 'parental.windowEndAfterStart';
  return null;
}

/** Genre names the editor suggests as tags (all of the server's for an administrator). Loaded once per page. */
let suggestionCache: Promise<string[]> | null = null;
function useTagSuggestions(): string[] {
  const [list, setList] = useState<string[]>([]);
  useEffect(() => {
    suggestionCache ??= api.items.genres().catch(() => { suggestionCache = null; return []; });
    let live = true;
    void suggestionCache.then((l) => { if (live) setList(l); });
    return () => { live = false; };
  }, []);
  return list;
}

function TagList({ label, hint, tags, onChange, suggestions }: { label: string; hint: string; tags: string[]; onChange: (t: string[]) => void; suggestions: string[] }) {
  const [text, setText] = useState('');
  const listId = useId();
  const add = (raw: string) => {
    const next = [...tags];
    for (const part of raw.split(',')) {
      const t = part.trim().slice(0, 64);
      if (t && !next.some((x) => x.toLowerCase() === t.toLowerCase())) next.push(t);
    }
    if (next.length !== tags.length) onChange(next.slice(0, 50));
    setText('');
  };
  return (
    <Field label={label} hint={hint}>
      <div className="parental-tags">
        {tags.map((t) => (
          <Chip key={t} size="sm" onRemove={() => onChange(tags.filter((x) => x !== t))} title={tr('parental.removeTag', { tag: t })}>{t}</Chip>
        ))}
        <input className="input input-sm" list={listId} value={text} placeholder={tr('parental.addTag')} aria-label={`${label}: ${tr('parental.addTag')}`}
          onChange={(e) => {
            // Picking a suggestion (or typing a comma) adds the tag straight away.
            const v = e.target.value;
            if (v.includes(',') || suggestions.includes(v)) add(v);
            else setText(v);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && text.trim()) {
              e.preventDefault();
              add(text);
            } else if (e.key === 'Backspace' && !text && tags.length) onChange(tags.slice(0, -1));
          }}
          onBlur={() => text.trim() && add(text)} />
        <datalist id={listId}>
          {suggestions.filter((s) => !tags.some((t) => t.toLowerCase() === s.toLowerCase())).map((s) => <option key={s} value={s} />)}
        </datalist>
      </div>
    </Field>
  );
}

function TimeSelect({ value, onChange, end, label }: { value: string; onChange: (v: string) => void; end?: boolean; label: string }) {
  const steps = end ? STEPS.slice(1) : STEPS.slice(0, -1);
  // A time set elsewhere (the API, the phone app) off the half-hour grid is kept as an option.
  const options = steps.includes(value) ? steps : [...steps, value].sort();
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      {options.map((s) => <option key={s} value={s}>{s === '24:00' ? tr('parental.endOfDay', { time: s }) : s}</option>)}
    </select>
  );
}

/**
 * Blocked / allowed tags and the viewing schedule of a user or profile (Emby's "block items with tags", "allow only
 * items with tags" and access schedule). Used by Admin → Users and the profile editor.
 */
export function ParentalControlsEditor({ value, onChange }: { value: ParentalValue; onChange: (v: ParentalValue) => void }) {
  const suggestions = useTagSuggestions();
  const days = weekdayNames('short');
  const set = (p: Partial<ParentalValue>) => onChange({ ...value, ...p });
  const setWindow = (i: number, p: Partial<ViewingWindow>) => set({ viewingSchedule: value.viewingSchedule.map((w, n) => (n === i ? { ...w, ...p } : w)) });
  const problem = scheduleProblem(value.viewingSchedule);
  return (
    <section className="perm-section parental-controls">
      <header><h4><Icon name="shield" size={16} /> {tr('parental.title')}</h4></header>
      <p className="field-hint">{tr('parental.hint')}</p>
      <div className="form-row">
        <TagList label={tr('parental.blockedTags')} hint={tr('parental.blockedTagsHint')} tags={value.blockedTags} onChange={(t) => set({ blockedTags: t })} suggestions={suggestions} />
        <TagList label={tr('parental.allowedTags')} hint={tr('parental.allowedTagsHint')} tags={value.allowedTags} onChange={(t) => set({ allowedTags: t })} suggestions={suggestions} />
      </div>
      <div className="field">
        <span className="field-label">{tr('parental.schedule')}</span>
        <small className="field-hint">{tr('parental.scheduleHint')}</small>
        {value.viewingSchedule.length === 0 && <small className="muted">{tr('parental.anyTime')}</small>}
        {value.viewingSchedule.map((w, i) => (
          <div key={i} className="parental-window">
            <div className="chip-row" role="group" aria-label={tr('web.dvr.daysOfTheWeek')}>
              {days.map((d, day) => {
                const on = w.days.includes(day);
                return <Chip key={day} size="sm" active={on} onClick={() => setWindow(i, { days: on ? w.days.filter((x) => x !== day) : [...w.days, day].sort((a, b) => a - b) })}>{d}</Chip>;
              })}
            </div>
            <div className="parental-times">
              <TimeSelect value={w.start} onChange={(v) => setWindow(i, { start: v })} label={tr('admin.branding.from')} />
              <span aria-hidden="true">–</span>
              <TimeSelect value={w.end} onChange={(v) => setWindow(i, { end: v })} end label={tr('admin.branding.to')} />
              <button type="button" className="btn-icon" onClick={() => set({ viewingSchedule: value.viewingSchedule.filter((_, n) => n !== i) })} aria-label={tr('parental.removeWindow')} title={tr('parental.removeWindow')}>
                <Icon name="trash" size={16} />
              </button>
            </div>
          </div>
        ))}
        {problem && <small className="field-error" role="alert">{tr(problem)}</small>}
        {value.viewingSchedule.length < 28 && (
          <button type="button" className="btn btn-sm btn-ghost parental-add" onClick={() => set({ viewingSchedule: [...value.viewingSchedule, { days: [0, 1, 2, 3, 4, 5, 6], start: '07:00', end: '20:00' }] })}>
            <Icon name="plus" size={16} /> {tr('parental.addWindow')}
          </button>
        )}
      </div>
    </section>
  );
}
