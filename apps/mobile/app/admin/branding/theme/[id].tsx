import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, View } from 'react-native';
import type { Theme, ThemeColors } from '@/api/types';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { isDirty } from '@/admin/form';
import { autoTextOn } from '@/admin/brandingColors';
import { Actions, AdminPage, Badges, confirmAction, Note, notify, NumberField, SaveBar, SelectField, showError, TextField } from '@/admin/ui';
import { COLOR_KEYS, colorLabel, FONTS } from '@/admin/branding/options';
import { ColorField, ContrastBadge, useBranding } from '@/admin/branding/studio';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

/** Edit one theme: colours (with contrast checks), corner radius, web font, poster/card/hero styles. */
export default function BrandingThemeEditor() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { q, admin, publish } = useBranding();
  const stored = q.data?.themes.find((x) => x.id === id);
  const [draft, setDraft] = useState<Theme | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = isDirty(stored, draft);
  useEffect(() => {
    if (stored && (!draft || (!dirty && draft !== stored))) setDraft(stored);
  }, [stored]); // eslint-disable-line react-hooks/exhaustive-deps
  const builtIn = !!stored?.builtIn;
  const set = <K extends keyof Theme>(k: K, v: Theme[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));
  const setColor = (k: keyof ThemeColors, v: string) => setDraft((d) => (d ? { ...d, colors: { ...d.colors, [k]: v } } : d));

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      publish(await admin.updateTheme(draft));
      notify(tr('admin.branding.brandingPublishedToEvery'));
    } catch (e) {
      showError(e);
    } finally {
      setSaving(false);
    }
  };
  const duplicate = async () => {
    const base = draft ?? stored;
    if (!base || !q.data) return;
    setBusy(true);
    try {
      const { id: _id, builtIn: _b, ...rest } = base;
      const before = new Set(q.data.themes.map((x) => x.id));
      const name = tr('admin.branding.themeCopy', { name: base.name });
      const b = await admin.createTheme({ ...rest, name });
      publish(b);
      notify(tr('admin.branding.createdThemeName', { name }));
      const created = b.themes.find((x) => !before.has(x.id));
      if (created) router.replace(`/admin/branding/theme/${created.id}` as never);
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  const makeDefault = async () => {
    if (!stored) return;
    setBusy(true);
    try {
      publish(await admin.updateBranding({ baseThemeId: stored.id }));
      notify(tr('admin.branding.brandingPublishedToEvery'));
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!stored) return;
    if (!(await confirmAction(tr('admin.branding.deleteThemeName', { name: stored.name }), tr('admin.branding.usersWhoPickedIt'), tr('item.delete')))) return;
    setBusy(true);
    try {
      publish(await admin.deleteTheme(stored.id));
      router.back();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  const fonts = FONTS();
  const preset = draft ? fonts.find((f) => f.family === draft.fontFamily) : undefined;
  const auto = () => {
    const c = draft ? autoTextOn(draft.colors.primary) : null;
    if (c) setColor('primaryText', c);
    else Alert.alert(tr('admin.branding.autoButtonText'), tr('app.admin.hexOnly'));
  };

  return (
    <AdminPage
      title={stored?.name ?? tr('settings.theme')}
      subtitle={stored && q.data?.baseThemeId === stored.id ? tr('item.default') : undefined}
      refreshing={q.refreshing}
      onRefresh={() => void q.refresh()}
      loading={!draft && q.loading}
      error={!draft ? (q.error ?? (q.data ? tr('app.admin.themeNotFound') : null)) : null}
      onRetry={() => void q.refresh()}
      // Duplicate and Delete leave by themselves.
      footer={!builtIn ? <SaveBar dirty={dirty} saving={saving} guard={!busy} onSave={() => void save()} onDiscard={() => setDraft(stored ?? null)} label={tr('admin.branding.publish')} /> : undefined}
    >
      {draft && stored ? (
        <>
          <Actions>
            <Button icon="copy-outline" label={tr('admin.branding.duplicate')} size="sm" variant="secondary" disabled={busy} onPress={() => void duplicate()} />
            <Button icon="checkmark" label={tr('admin.branding.makeDefault')} size="sm" variant="secondary" disabled={busy || q.data?.baseThemeId === stored.id || dirty} onPress={() => void makeDefault()} />
            {!builtIn ? <Button icon="trash-outline" label={tr('item.delete')} size="sm" variant="ghost" disabled={busy} onPress={() => void remove()} /> : null}
          </Actions>
          {builtIn ? <Note>{tr('app.admin.builtInThemeReadOnly')}</Note> : null}
          <View pointerEvents={builtIn ? 'none' : 'auto'} style={{ opacity: builtIn ? 0.7 : 1, gap: t.space.sm }}>
            <SettingSection>
              <TextField label={tr('admin.branding.themeName')} value={draft.name} onChange={(v) => set('name', v)} autoCapitalize="words" maxLength={60} />
              <SelectField
                label={tr('admin.branding.mode')}
                value={draft.mode}
                options={[
                  { value: 'dark', label: tr('settings.dark') },
                  { value: 'light', label: tr('settings.light') },
                ]}
                onChange={(v) => set('mode', v)}
              />
            </SettingSection>
            <Badges>
              <ContrastBadge fg={draft.colors.text} bg={draft.colors.background} label={tr('admin.branding.text')} />
              <ContrastBadge fg={draft.colors.textMuted} bg={draft.colors.background} label={tr('player.muted')} />
              <ContrastBadge fg={draft.colors.primaryText} bg={draft.colors.primary} label={tr('admin.branding.button')} />
            </Badges>
            {!builtIn ? (
              <Actions>
                <Button icon="sparkles-outline" label={tr('admin.branding.autoButtonText')} size="sm" variant="ghost" onPress={auto} />
              </Actions>
            ) : null}
            <SettingSection title={tr('app.admin.colours')}>
              {COLOR_KEYS.map((k) => (
                <ColorField key={k} label={colorLabel(k)} value={draft.colors[k] ?? ''} onChange={(v) => setColor(k, v)} editable={!builtIn} />
              ))}
            </SettingSection>
            <SettingSection title={tr('app.admin.shapeAndType')}>
              <NumberField label={tr('admin.branding.cornerRadiusPx', { radius: draft.radius })} value={draft.radius} rules={{ min: 0, max: 28, integer: true }} onChange={(v) => set('radius', v ?? 0)} />
              <SelectField
                label={tr('substyle.field.font')}
                hint={tr('app.admin.webFontHint')}
                value={preset?.label ?? 'custom'}
                options={[...fonts.map((f) => ({ value: f.label, label: f.label })), { value: 'custom', label: tr('admin.branding.custom') }]}
                onChange={(v) => {
                  const f = fonts.find((x) => x.label === v);
                  if (f) setDraft((d) => (d ? { ...d, fontFamily: f.family, fontUrl: f.url } : d));
                }}
              />
              <TextField label={tr('admin.branding.cssFontFamily')} value={draft.fontFamily} onChange={(v) => set('fontFamily', v)} mono editable={!builtIn} />
              <TextField label={tr('admin.branding.fontStylesheetUrl')} hint={tr('admin.branding.anyGoogleFontsOr')} value={draft.fontUrl ?? ''} onChange={(v) => set('fontUrl', v.trim() ? v : null)} mono keyboardType="url" placeholder="https://fonts.googleapis.com/css2?family=…" editable={!builtIn} />
              <SelectField
                label={tr('admin.branding.posterShape')}
                value={draft.posterShape}
                options={(['rounded', 'square', 'pill'] as const).map((v) => ({ value: v, label: v }))}
                onChange={(v) => set('posterShape', v)}
              />
              <SelectField label={tr('admin.branding.cardSize')} value={draft.cardSize} options={(['small', 'medium', 'large'] as const).map((v) => ({ value: v, label: v }))} onChange={(v) => set('cardSize', v)} />
              <SelectField label={tr('admin.branding.heroStyle')} value={draft.heroStyle} options={(['carousel', 'static', 'none'] as const).map((v) => ({ value: v, label: v }))} onChange={(v) => set('heroStyle', v)} />
            </SettingSection>
          </View>
        </>
      ) : null}
    </AdminPage>
  );
}
