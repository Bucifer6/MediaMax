/**
 * Create or edit a DVR series rule (web pages/Dvr.tsx rule modal): title match, padding, how many to keep, days,
 * an optional time window, priority, new-only / skip-repeats and on/off. PATCH /dvr/rules/:id or POST /dvr/rules.
 */
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import type { RecordingRule } from '@/api/types';
import { dvr } from '@/api/dvr';
import { useApi } from '@/state/session';
import { useTheme } from '@/theme';
import { weekdayNames } from '@/utils/format';
import { type RuleDraft, normalizeTime, ruleBody } from '@/utils/dvrRule';
import { t as tr } from '@/i18n';
import { Button } from './Button';
import { Chip } from './Chip';
import { Input, type TextInputRef } from './Input';
import { SettingRow, SettingSection } from './SettingRow';
import { Sheet } from './Sheet';
import { T } from './Text';

const num = (v: number | null | undefined) => (v == null ? '' : String(v));
const digits = (s: string, max = 3) => s.replace(/\D/g, '').slice(0, max);

export function RuleEditSheet({ rule, pad, onClose, onSaved }: { rule: RuleDraft | null; pad: { before: number; after: number }; onClose: () => void; onSaved: (r: RecordingRule) => void }) {
  const t = useTheme();
  const api = useApi();
  const [d, setD] = useState<RuleDraft>({});
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A From / To that can't be read as a time: said under the two fields, in place of their hint. */
  const [timeError, setTimeError] = useState(false);
  const fromRef = useRef<TextInputRef>(null);
  const toRef = useRef<TextInputRef>(null);
  useEffect(() => {
    if (!rule) return;
    setD(rule);
    setFrom(rule.timeFrom ?? '');
    setTo(rule.timeTo ?? '');
    setError(null);
    setTimeError(false);
  }, [rule]);
  if (!rule) return null;
  const set = (p: RuleDraft) => setD((x) => ({ ...x, ...p }));
  const days = weekdayNames('short');
  const save = async () => {
    const tf = from.trim() ? normalizeTime(from) : null;
    const tt = to.trim() ? normalizeTime(to) : null;
    const bad = from.trim() && !tf ? fromRef : to.trim() && !tt ? toRef : null;
    if (bad) {
      setTimeError(true);
      // Into the field to fix (its outline lights up); not on TV, where that would open the keyboard.
      if (!t.isTV) bad.current?.focus();
      AccessibilityInfo.announceForAccessibility(tr('app.ruleEditSheet.timeInvalid'));
      return;
    }
    setTimeError(false);
    setBusy(true);
    setError(null);
    try {
      const body = ruleBody({ ...d, timeFrom: tf, timeTo: tt }, pad);
      const out = d.id ? await dvr(api).updateRule(d.id, body) : await api.createRule(body);
      onSaved(out);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible title={d.id ? tr('web.dvr.editSeriesRule') : tr('web.dvr.newSeriesRule')} onClose={onClose}>
      <Input label={tr('web.dvr.titleContains')} value={d.titleMatch ?? ''} onChangeText={(v) => set({ titleMatch: v })} autoFocus={!d.id && !t.isTV} maxLength={200} />
      <View style={{ flexDirection: 'row', gap: t.space.sm }}>
        <View style={{ flex: 1 }}>
          <Input label={tr('web.dvr.startEarlyMin')} value={num(d.paddingBeforeMin)} onChangeText={(v) => set({ paddingBeforeMin: v ? Number(digits(v)) : 0 })} keyboardType="number-pad" />
        </View>
        <View style={{ flex: 1 }}>
          <Input label={tr('web.dvr.endLateMin')} value={num(d.paddingAfterMin)} onChangeText={(v) => set({ paddingAfterMin: v ? Number(digits(v)) : 0 })} keyboardType="number-pad" />
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: t.space.sm }}>
        <View style={{ flex: 1 }}>
          <Input label={tr('web.dvr.keepLatest')} value={num(d.keepLatest)} placeholder={tr('web.dvr.blankKeepAll')} onChangeText={(v) => set({ keepLatest: digits(v) ? Number(digits(v)) : null })} keyboardType="number-pad" />
        </View>
        <View style={{ flex: 1 }}>
          <Input label={tr('admin.guideAdmin.priority')} value={num(d.priority ?? 50)} onChangeText={(v) => set({ priority: v ? Number(digits(v, 2)) : 0 })} keyboardType="number-pad" />
        </View>
      </View>
      <T variant="small" tone="muted">
        {tr('web.dvr.099WinsTuner')}
      </T>
      <View style={{ gap: t.space.xs }}>
        <T variant="caption" tone="muted" style={{ textTransform: 'uppercase' }}>
          {tr('web.dvr.days')}
        </T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.xs }}>
          {days.map((name, i) => {
            const on = d.daysOfWeek?.includes(i) ?? false;
            return <Chip key={i} label={name} toggle selected={on} onPress={() => set({ daysOfWeek: on ? (d.daysOfWeek ?? []).filter((x) => x !== i) : [...(d.daysOfWeek ?? []), i].sort((a, b) => a - b) })} />;
          })}
        </View>
        <T variant="small" tone="muted">
          {tr('web.dvr.noneSelectedEveryDay')}
        </T>
      </View>
      <View style={{ flexDirection: 'row', gap: t.space.sm }}>
        <View style={{ flex: 1 }}>
          <Input
            ref={fromRef}
            label={tr('admin.branding.from')}
            value={from}
            onChangeText={(v) => {
              setFrom(v);
              setTimeError(false);
            }}
            placeholder="18:00"
            keyboardType="numbers-and-punctuation"
            maxLength={5}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Input
            ref={toRef}
            label={tr('admin.branding.to')}
            value={to}
            onChangeText={(v) => {
              setTo(v);
              setTimeError(false);
            }}
            placeholder="23:00"
            keyboardType="numbers-and-punctuation"
            maxLength={5}
          />
        </View>
      </View>
      {timeError ? (
        <T variant="small" tone="danger" weight="600">
          {tr('app.ruleEditSheet.timeInvalid')}
        </T>
      ) : (
        <T variant="small" tone="muted">
          {tr('web.dvr.optionalTimeWindow')}
        </T>
      )}
      <SettingSection>
        <SettingRow label={tr('web.dvr.newEpisodesOnly')} toggle={d.newOnly ?? true} onToggle={(v) => set({ newOnly: v })} />
        <SettingRow label={tr('web.dvr.skipEpisodesAlreadyRecorded')} toggle={d.skipRepeats ?? true} onToggle={(v) => set({ skipRepeats: v })} />
        <SettingRow label={tr('admin.branding.enabled')} toggle={d.enabled ?? true} onToggle={(v) => set({ enabled: v })} />
      </SettingSection>
      {error ? (
        <T tone="danger" weight="600">
          {error}
        </T>
      ) : null}
      <Button label={tr('settings.audio.save')} icon="checkmark" onPress={() => void save()} loading={busy} disabled={!d.titleMatch?.trim()} block />
    </Sheet>
  );
}
