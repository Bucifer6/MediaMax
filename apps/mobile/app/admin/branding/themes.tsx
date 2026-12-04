import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import type { Branding, Theme, ThemeSchedule } from '@/api/types';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { daysInMonth, formatMonthDay, parseMonthDay, rid } from '@/admin/brandingColors';
import { Actions, AdminPage, Badge, Badges, Card, Heading, notify, SaveBar, SelectField, showError, SwitchField, TextField } from '@/admin/ui';
import { Hint, ThemeSwatches, useBranding, useBrandingSlice } from '@/admin/branding/studio';
import { useTheme } from '@/theme';
import { getLocale, t as tr } from '@/i18n';

function monthOptions() {
  const fmt = (() => {
    try {
      return new Intl.DateTimeFormat(getLocale(), { month: 'long' });
    } catch {
      return null;
    }
  })();
  return Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: fmt ? fmt.format(new Date(2024, i, 1)) : String(i + 1) }));
}

/** "MM-DD" as a day picker and a month picker. */
function MonthDayField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const { month, day } = parseMonthDay(value);
  return (
    <>
      <SelectField label={tr('admin.branding.labelMonth', { label })} value={month} options={monthOptions()} onChange={(m) => onChange(formatMonthDay(m, day))} />
      <SelectField label={tr('admin.branding.labelDay', { label })} value={day} options={Array.from({ length: daysInMonth(month) }, (_, i) => ({ value: i + 1, label: String(i + 1) }))} onChange={(d) => onChange(formatMonthDay(month, d))} />
    </>
  );
}

/** Seasonal themes: date windows that swap the default theme every year. */
type ScheduleSlice = ReturnType<typeof useBrandingSlice<'themeSchedules'>>;

function Schedules({ s, themes, activeId }: { s: ScheduleSlice; themes: Theme[]; activeId: string | null }) {
  const list = s.draft?.themeSchedules ?? [];
  const setList = (next: ThemeSchedule[]) => s.set('themeSchedules', next);
  const update = (i: number, p: Partial<ThemeSchedule>) => setList(list.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const add = (preset?: Partial<ThemeSchedule>) =>
    setList([...list, { id: rid(), name: tr('admin.branding.seasonalTheme'), enabled: true, start: '12-01', end: '01-06', themeId: themes.find((x) => x.id === 'festive')?.id ?? themes[0]?.id ?? '', ...preset }]);
  if (!s.draft) return null;
  return (
    <>
      <Heading>{tr('admin.branding.seasonalThemes')}</Heading>
      <Hint>{tr('admin.branding.replaceTheDefaultTheme')}</Hint>
      {list.map((x, i) => (
        <SettingSection key={x.id}>
          <TextField label={tr('settings.profiles.name')} value={x.name} onChange={(name) => update(i, { name })} autoCapitalize="words" />
          <MonthDayField label={tr('admin.branding.from')} value={x.start} onChange={(start) => update(i, { start })} />
          <MonthDayField label={tr('admin.branding.to')} value={x.end} onChange={(end) => update(i, { end })} />
          <SelectField label={tr('settings.theme')} value={x.themeId} options={themes.map((th) => ({ value: th.id, label: th.name }))} onChange={(themeId) => update(i, { themeId })} />
          <SwitchField label={tr('admin.branding.enabled')} hint={x.id === activeId ? tr('admin.branding.activeNow') : undefined} value={x.enabled} onChange={(enabled) => update(i, { enabled })} />
          <View style={{ padding: 8 }}>
            <Button icon="trash-outline" label={tr('admin.branding.removeSeasonalTheme')} variant="ghost" size="sm" onPress={() => setList(list.filter((_, j) => j !== i))} />
          </View>
        </SettingSection>
      ))}
      <Actions>
        <Button icon="add" label={tr('admin.branding.addSeasonalTheme')} size="sm" variant="secondary" onPress={() => add()} />
        {!list.some((x) => x.name === 'Christmas') && themes.some((x) => x.id === 'festive') ? (
          <Button label={tr('admin.branding.christmasFestive')} size="sm" variant="ghost" onPress={() => add({ name: tr('admin.branding.christmas'), start: '12-01', end: '01-06', themeId: 'festive' })} />
        ) : null}
        {!list.some((x) => x.name === 'Halloween') ? <Button label={tr('admin.branding.halloween')} size="sm" variant="ghost" onPress={() => add({ name: tr('admin.branding.halloween2'), start: '10-20', end: '11-01' })} /> : null}
      </Actions>
    </>
  );
}

/** Every theme (built-in presets and the admin's own), the default, user choice and seasonal themes. */
export default function BrandingThemes() {
  const t = useTheme();
  const { q, admin, publish } = useBranding();
  const [busy, setBusy] = useState(false);
  const s = useBrandingSlice(['themeSchedules'] as const);
  const b = q.data;
  const newTheme = async (from: Branding) => {
    const base = from.themes.find((x) => x.id === from.baseThemeId) ?? from.themes[0];
    if (!base) return;
    setBusy(true);
    try {
      const { id: _id, builtIn: _b, ...rest } = base;
      const before = new Set(from.themes.map((x) => x.id));
      const name = tr('admin.branding.newTheme');
      const next = await admin.createTheme({ ...rest, name });
      publish(next);
      notify(tr('admin.branding.createdThemeName', { name }));
      const created = next.themes.find((x) => !before.has(x.id));
      if (created) router.push(`/admin/branding/theme/${created.id}` as never);
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  const setAllow = async (v: boolean) => {
    try {
      publish(await admin.updateBranding({ allowUserThemes: v }));
    } catch (e) {
      showError(e);
    }
  };
  return (
    <AdminPage
      title={tr('settings.theme')}
      right={b ? <Button icon="add" size="sm" accessibilityLabel={tr('admin.branding.newTheme')} loading={busy} onPress={() => void newTheme(b)} /> : undefined}
      refreshing={q.refreshing}
      onRefresh={() => void q.refresh()}
      loading={!b && q.loading}
      error={!b ? q.error : null}
      onRetry={() => void q.refresh()}
      footer={s.dirty ? <SaveBar dirty saving={s.saving} onSave={() => void s.save()} onDiscard={s.discard} label={tr('admin.branding.publish')} /> : undefined}
    >
      {b ? (
        <>
          <SettingSection>
            <SwitchField label={tr('admin.branding.letUsersChooseA')} value={b.allowUserThemes} onChange={(v) => void setAllow(v)} />
          </SettingSection>
          {b.themes.map((th) => (
            <Card key={th.id} onPress={() => router.push(`/admin/branding/theme/${th.id}` as never)} accessibilityLabel={th.name}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md }}>
                <ThemeSwatches theme={th} />
                <T weight="700" style={{ flex: 1 }} numberOfLines={1}>
                  {th.name}
                </T>
              </View>
              <Badges>
                {th.id === b.baseThemeId ? <Badge tone="primary" label={tr('item.default')} /> : null}
                {b.activeThemeScheduleId && th.id === b.defaultThemeId && th.id !== b.baseThemeId ? <Badge tone="success" label={tr('admin.branding.seasonalNow')} /> : null}
                {th.builtIn ? <Badge label={tr('admin.branding.builtIn')} /> : null}
                <Badge label={th.mode === 'light' ? tr('settings.light') : tr('settings.dark')} />
              </Badges>
            </Card>
          ))}
          <Schedules s={s} themes={b.themes} activeId={b.activeThemeScheduleId} />
        </>
      ) : null}
    </AdminPage>
  );
}
