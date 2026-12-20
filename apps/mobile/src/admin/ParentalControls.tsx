import { useState } from 'react';
import type { ViewingWindow } from '@/api/types';
import { SettingSection } from '@/components/SettingRow';
import { weekdayNames } from '@/utils/format';
import { t as tr } from '@/i18n';
import { ActionRow, MultiSelectField, Note, SelectField, TextField } from './ui';

export interface ParentalValue {
  blockedTags: string[];
  allowedTags: string[];
  viewingSchedule: ViewingWindow[];
}

/** Half-hour steps; the end list runs to 24:00 (the end of the day). */
const STEPS = Array.from({ length: 49 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The message key of the first problem the server would refuse the schedule for (its own reply is in English). */
export function scheduleProblem(s: ViewingWindow[]): 'parental.windowNeedsDay' | 'parental.windowEndAfterStart' | null {
  if (s.some((w) => !w.days.length)) return 'parental.windowNeedsDay';
  if (s.some((w) => toMin(w.end) <= toMin(w.start))) return 'parental.windowEndAfterStart';
  return null;
}

const parseTags = (text: string) => {
  const out: string[] = [];
  for (const part of text.split(',')) {
    const t = part.trim().slice(0, 64);
    if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out.slice(0, 50);
};

/** A comma-separated tag list. The typed text is kept as typed (a trailing comma or space survives) while the list is sent up. */
function TagsField({ label, hint, tags, onChange }: { label: string; hint: string; tags: string[]; onChange: (t: string[]) => void }) {
  const [text, setText] = useState(tags.join(', '));
  return (
    <TextField label={label} hint={hint} placeholder={tr('parental.tagsCommaSeparated')} autoCapitalize="words" value={text}
      onChange={(v) => {
        setText(v);
        onChange(parseTags(v));
      }} />
  );
}

/**
 * Blocked / allowed tags and the viewing schedule of a user or profile (Emby's "block items with tags", "allow only
 * items with tags" and access schedule). The web editor is components/ParentalControlsEditor.tsx.
 */
export function ParentalControls({ value, onChange }: { value: ParentalValue; onChange: (v: ParentalValue) => void }) {
  const days = weekdayNames('short').map((label, i) => ({ value: String(i), label }));
  const set = (p: Partial<ParentalValue>) => onChange({ ...value, ...p });
  const setWindow = (i: number, p: Partial<ViewingWindow>) => set({ viewingSchedule: value.viewingSchedule.map((w, n) => (n === i ? { ...w, ...p } : w)) });
  const timeChoices = (end: boolean, current: string) => {
    const steps = end ? STEPS.slice(1) : STEPS.slice(0, -1);
    // A time set elsewhere off the half-hour grid stays selectable.
    return (steps.includes(current) ? steps : [...steps, current].sort()).map((s) => ({ value: s, label: s === '24:00' ? tr('parental.endOfDay', { time: s }) : s }));
  };
  const problem = scheduleProblem(value.viewingSchedule);
  return (
    <>
      <SettingSection title={tr('parental.title')}>
        <Note>{tr('parental.hint')}</Note>
        <TagsField label={tr('parental.blockedTags')} hint={tr('parental.blockedTagsHint')} tags={value.blockedTags} onChange={(t) => set({ blockedTags: t })} />
        <TagsField label={tr('parental.allowedTags')} hint={tr('parental.allowedTagsHint')} tags={value.allowedTags} onChange={(t) => set({ allowedTags: t })} />
      </SettingSection>
      <SettingSection title={tr('parental.schedule')}>
        <Note>{tr('parental.scheduleHint')}</Note>
        {value.viewingSchedule.length === 0 ? <Note>{tr('parental.anyTime')}</Note> : null}
        {value.viewingSchedule.map((w, i) => (
          <SettingSection key={i}>
            <MultiSelectField label={tr('web.dvr.days')} options={days} selected={w.days.map(String)}
              onChange={(v) => setWindow(i, { days: (v ?? []).map(Number).sort((a, b) => a - b) })} />
            <SelectField label={tr('admin.branding.from')} value={w.start} options={timeChoices(false, w.start)} onChange={(v) => setWindow(i, { start: v })} />
            <SelectField label={tr('admin.branding.to')} value={w.end} options={timeChoices(true, w.end)} onChange={(v) => setWindow(i, { end: v })} />
            <ActionRow icon="trash-outline" label={tr('parental.removeWindow')} destructive chevron={false} onPress={() => set({ viewingSchedule: value.viewingSchedule.filter((_, n) => n !== i) })} />
          </SettingSection>
        ))}
        {problem ? <Note tone="danger">{tr(problem)}</Note> : null}
        {value.viewingSchedule.length < 28 ? (
          <ActionRow icon="add" label={tr('parental.addWindow')} chevron={false}
            onPress={() => set({ viewingSchedule: [...value.viewingSchedule, { days: [0, 1, 2, 3, 4, 5, 6], start: '07:00', end: '20:00' }] })} />
        ) : null}
      </SettingSection>
    </>
  );
}
