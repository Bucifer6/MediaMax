/**
 * Settings › Playback › Subtitle appearance: the web's subtitle editor (Settings › Subtitles) for phones and TVs.
 * Presets, fine-tuning (size, colours, outline, box, shadow), hearing-impaired and right-to-left clean-up, the swear
 * word filter, the viewer's word replacements and HDR comfort, with a live preview. Saved to the profile
 * (preferences.subtitleStyle / subtitleFilter), so every Vibe player uses it. Every control is a D-pad stop on TV.
 */
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import type { SubtitleStyle, SubtitleTextFilter } from '@/api/types';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Input } from '@/components/Input';
import { KeyboardAwareScrollView } from '@/components/KeyboardAware';
import { OptionSheet } from '@/components/OptionSheet';
import { Screen, ScreenHeader } from '@/components/Screen';
import { SettingRow, SettingSection } from '@/components/SettingRow';
import { useStackBottomSpace } from '@/components/StackSpace';
import { T } from '@/components/Text';
import { t as tr, type MessageKey } from '@/i18n';
import {
  isDefaultSubtitleStyle, MAX_REPLACEMENT_LENGTH, MAX_REPLACEMENTS, RESET_SUBTITLE_STYLE, SUBTITLE_FIELD_KEYS, SUBTITLE_PRESETS,
  SUBTITLE_RANGES, SUBTITLE_SWATCHES, cleanReplacements, rangeChoices, rangeDefault, replacementsChanged, subtitleLift, subtitleLook,
  subtitleStyleOf, type RangeField, type SubtitlePresetField, type WordReplacement,
} from '@/player/subtitleStyle';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { FocusGuide } from '@/tv';
import { showError } from '@/admin/ui';

type ColourField = 'textColor' | 'backgroundColor' | 'outlineColor' | 'hdrTextColor';
type Picker = { kind: 'preset'; field: SubtitlePresetField } | { kind: 'range'; field: RangeField } | { kind: 'mask' } | null;

/** A key from the preset tables: a message key, or a literal like "10%". */
const label = (key: string) => (/^[a-z]/i.test(key) && key.includes('.') ? tr(key as MessageKey) : key);

const RANGE_LABELS: Record<RangeField, MessageKey> = {
  fontScale: 'settings.textSize',
  backgroundOpacity: 'settings.boxOpacity',
  outlineWidth: 'settings.outlineWidth',
  shadowOpacity: 'settings.shadowOpacity',
  shadowBlur: 'settings.shadowBlur',
  cornerRadius: 'settings.boxCorners',
  hdrBrightness: 'settings.hdrBrightness',
};

export default function SubtitleSettings() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  const { user, updatePreferences } = useSession();
  const [picker, setPicker] = useState<Picker>(null);
  const p = user?.preferences;
  if (!p) return null;
  const style = subtitleStyleOf(p.subtitleStyle);
  const filter: SubtitleTextFilter = p.subtitleFilter ?? {};

  // The change is undone when the save fails; say so where it can be seen, not at the top of a long page.
  const save = async (patch: Parameters<typeof updatePreferences>[0]) => {
    setPicker(null);
    try {
      await updatePreferences(patch);
    } catch (e) {
      showError(e, tr('app.settings.couldNotSave'));
    }
  };
  const set = (patch: Partial<SubtitleStyle>) => save({ subtitleStyle: { ...style, ...patch } });
  const setFilter = (f: Partial<SubtitleTextFilter>) => save({ subtitleFilter: { ...filter, ...f } });
  const presetFields = Object.keys(SUBTITLE_PRESETS) as SubtitlePresetField[];
  const presetLabel = (field: SubtitlePresetField) => {
    const v = style[field] ?? (field === 'verticalOffset' ? 0 : undefined);
    const o = (SUBTITLE_PRESETS[field] as { value: unknown; key: string }[]).find((x) => x.value === v);
    return o ? label(o.key) : String(v ?? '');
  };
  const rangeValue = (field: RangeField) => style[field] ?? rangeDefault(field, style);
  const range = (field: RangeField) => (
    <SettingRow key={field} label={tr(RANGE_LABELS[field])} value={`${rangeValue(field)}${SUBTITLE_RANGES[field].unit}`} onPress={() => setPicker({ kind: 'range', field })} />
  );
  const boxed = style.background === 'box' || style.background === 'boxSolid';

  return (
    <Screen>
      <ScreenHeader title={tr('app.subtitles.appearance')} />
      <KeyboardAwareScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, alignItems: t.isTV ? 'center' : undefined }}>
        <View style={{ width: '100%', maxWidth: t.isTV ? t.s(820) : undefined }}>
          <SubtitlePreview style={style} />
          <SettingSection title={tr('settings.subtitles')}>
            {presetFields.map((field, i) => (
              <SettingRow key={field} label={tr(SUBTITLE_FIELD_KEYS[field] as MessageKey)} value={presetLabel(field)} onPress={() => setPicker({ kind: 'preset', field })} hasTVPreferredFocus={i === 0} />
            ))}
          </SettingSection>
          <SettingSection title={tr('settings.fineTune')}>
            {range('fontScale')}
            <SwatchRow label={tr('settings.textColour')} value={style.textColor ?? null} onPick={(c) => set({ textColor: c ?? (null as never) })} />
            <SwatchRow label={tr('settings.outlineColour')} value={style.outlineColor ?? null} onPick={(c) => set({ outlineColor: c ?? (null as never) })} />
            {range('outlineWidth')}
            <SwatchRow label={tr('settings.boxColour')} value={style.backgroundColor ?? null} onPick={(c) => set({ backgroundColor: c ?? (null as never) })} />
            {boxed ? range('backgroundOpacity') : null}
            {boxed ? range('cornerRadius') : null}
            {range('shadowOpacity')}
            {range('shadowBlur')}
            <SettingRow label={tr('settings.boldText')} toggle={style.bold !== false} onToggle={(v) => set({ bold: v })} />
            <SettingRow label={tr('settings.hideHearingImpairedCues')} toggle={!!style.stripSdh} onToggle={(v) => set({ stripSdh: v })} />
            <SettingRow label={tr('settings.fixRightToLeft')} toggle={style.rtlFix !== false} onToggle={(v) => set({ rtlFix: v })} />
            <SettingRow label={tr('settings.hideSwearWords')} toggle={!!filter.profanity} onToggle={(v) => setFilter({ profanity: v })} />
            {filter.profanity ? (
              <SettingRow label={tr('settings.swearWordStyle')} value={filter.mask === 'full' ? tr('settings.swearWordStars') : tr('settings.swearWordFirstLetter')} onPress={() => setPicker({ kind: 'mask' })} />
            ) : null}
          </SettingSection>
          <WordReplacements list={filter.replacements ?? []} onChange={(replacements) => void setFilter({ replacements })} />
          <SettingSection title={tr('settings.hdrComfort')}>
            <SettingRow label={tr('settings.dimSubtitlesDuringHdr')} toggle={!!style.hdrStyleEnabled} onToggle={(v) => set({ hdrStyleEnabled: v })} />
            {style.hdrStyleEnabled ? (
              <>
                <SettingRow label={tr('settings.dimThePlayerControls')} toggle={!!style.hdrDimPlayerControls} onToggle={(v) => set({ hdrDimPlayerControls: v })} />
                <SwatchRow label={tr('settings.hdrSubtitleColour')} value={style.hdrTextColor ?? '#FFFFFF'} onPick={(c) => set({ hdrTextColor: c ?? '#FFFFFF' })} allowPreset={false} />
                {range('hdrBrightness')}
              </>
            ) : null}
            <T variant="small" tone="muted" style={{ padding: t.space.md }}>{tr('settings.brightWhiteSubtitlesCan')}</T>
          </SettingSection>
          <T variant="small" tone="muted" style={{ marginHorizontal: t.space.sm, marginBottom: t.space.md }}>{tr('app.subtitles.note')}</T>
          {!isDefaultSubtitleStyle(p.subtitleStyle) ? (
            <View style={{ alignItems: 'flex-start' }}>
              <Button label={tr('settings.resetToDefault')} icon="refresh-outline" variant="secondary" onPress={() => void save({ subtitleStyle: RESET_SUBTITLE_STYLE })} />
            </View>
          ) : null}
        </View>
      </KeyboardAwareScrollView>
      <OptionSheet
        visible={picker?.kind === 'preset'}
        title={picker?.kind === 'preset' ? tr(SUBTITLE_FIELD_KEYS[picker.field] as MessageKey) : undefined}
        options={picker?.kind === 'preset' ? (SUBTITLE_PRESETS[picker.field] as { value: string | number; key: string }[]).map((o) => ({ key: String(o.value), label: label(o.key), selected: o.value === (style[picker.field] ?? (picker.field === 'verticalOffset' ? 0 : undefined)) })) : []}
        onSelect={(k) => {
          if (picker?.kind !== 'preset') return;
          const o = (SUBTITLE_PRESETS[picker.field] as { value: string | number }[]).find((x) => String(x.value) === k);
          if (o) void set({ [picker.field]: o.value } as Partial<SubtitleStyle>);
        }}
        onClose={() => setPicker(null)}
      />
      <OptionSheet
        visible={picker?.kind === 'range'}
        title={picker?.kind === 'range' ? tr(RANGE_LABELS[picker.field]) : undefined}
        options={picker?.kind === 'range' ? rangeChoices(picker.field, style[picker.field]).map((v) => ({ key: String(v), label: `${v}${SUBTITLE_RANGES[picker.field].unit}`, selected: v === rangeValue(picker.field) })) : []}
        onSelect={(k) => picker?.kind === 'range' && void set({ [picker.field]: Number(k) } as Partial<SubtitleStyle>)}
        onClose={() => setPicker(null)}
      />
      <OptionSheet
        visible={picker?.kind === 'mask'}
        title={tr('settings.swearWordStyle')}
        options={[
          { key: 'first', label: tr('settings.swearWordFirstLetter'), selected: filter.mask !== 'full' },
          { key: 'full', label: tr('settings.swearWordStars'), selected: filter.mask === 'full' },
        ]}
        onSelect={(k) => void setFilter({ mask: k === 'full' ? 'full' : 'first' })}
        onClose={() => setPicker(null)}
      />
    </Screen>
  );
}

/** The sample line over a dark "video" frame, in the chosen look (the player's own drawing rules). */
function SubtitlePreview({ style }: { style: SubtitleStyle }) {
  const t = useTheme();
  const look = subtitleLook(style, Platform.OS);
  const h = t.isTV ? t.s(220) : 170;
  const base = t.isTV ? t.s(26) : 18;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={tr('settings.subtitlePreview')} style={{ height: h, borderRadius: t.radius, overflow: 'hidden', marginBottom: t.space.lg, justifyContent: 'flex-end', alignItems: 'center' }}>
      <LinearGradient colors={['#3B3450', '#1B2433', '#0B0B10']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ position: 'absolute', inset: 0 }} />
      <T variant="caption" color="rgba(255,255,255,0.7)" on={false} style={{ position: 'absolute', top: t.space.sm, left: t.space.md, textTransform: 'uppercase' }}>{tr('player.preview')}</T>
      <View style={{ paddingHorizontal: t.space.md, marginBottom: t.space.md + subtitleLift(style, h, t.isTV ? t.s(24) : 18) }}>
        <T
          center
          on={false}
          weight={look.weight}
          color={look.color}
          style={{ fontSize: base * look.scale, lineHeight: base * 1.35 * look.scale, fontFamily: look.fontFamily, backgroundColor: look.backgroundColor, borderRadius: look.borderRadius, overflow: 'hidden', paddingHorizontal: 8, textShadowColor: look.textShadowColor, textShadowRadius: look.textShadowRadius, textShadowOffset: look.textShadowOffset }}
        >
          {tr('web.settings.iNeverSaidShe')}
        </T>
      </View>
    </View>
  );
}

/** A colour field as swatches (one D-pad stop each) plus "Use preset" to clear it. */
function SwatchRow({ label: text, value, onPick, allowPreset = true }: { label: string; value: string | null; onPick: (c: string | null) => void; allowPreset?: boolean }) {
  const t = useTheme();
  const size = t.isTV ? t.s(30) : 28;
  return (
    <View style={{ paddingHorizontal: t.space.md, paddingVertical: t.isTV ? t.s(12) : 11, gap: t.space.sm, borderBottomWidth: 0.5, borderBottomColor: t.colors.border }}>
      <T weight="600">{text}</T>
      <FocusGuide style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space.sm }}>
        {SUBTITLE_SWATCHES.map((c) => {
          const on = value?.toUpperCase() === c;
          return (
            <Focusable
              key={c}
              onPress={() => onPick(c)}
              ringRadius={999}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${text} ${c}`}
              style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c, borderWidth: on ? 3 : 1, borderColor: on ? t.colors.primary : t.ink.border, alignItems: 'center', justifyContent: 'center' }}
            >
              {on ? <Icon name="checkmark" size={size * 0.55} color={c === '#000000' || c === '#9E9E9E' ? '#FFFFFF' : '#000000'} /> : null}
            </Focusable>
          );
        })}
        {allowPreset && value ? <Chip label={tr('settings.usePreset')} onPress={() => onPick(null)} /> : null}
      </FocusGuide>
    </View>
  );
}

/** The viewer's own word replacements (plain text, whole words): saved when a field is left or a row removed. */
function WordReplacements({ list, onChange }: { list: WordReplacement[]; onChange: (l: WordReplacement[]) => void }) {
  const t = useTheme();
  const [rows, setRows] = useState<WordReplacement[]>(list);
  const saved = JSON.stringify(list);
  useEffect(() => setRows(JSON.parse(saved) as WordReplacement[]), [saved]);
  const commit = (next: WordReplacement[]) => {
    if (replacementsChanged(next, list)) onChange(cleanReplacements(next));
  };
  const edit = (i: number, patch: Partial<WordReplacement>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <SettingSection title={tr('settings.wordReplacements')}>
      <View style={{ padding: t.space.md, gap: t.space.md }}>
        <T variant="small" tone="muted">{tr('settings.wordReplacementsHint')}</T>
        {rows.map((r, i) => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
            <View style={{ flex: 1 }}>
              <Input value={r.from} maxLength={MAX_REPLACEMENT_LENGTH} placeholder={tr('settings.replaceWord')} accessibilityLabel={tr('settings.replaceWord')} autoCapitalize="none" autoCorrect={false} onChangeText={(v) => edit(i, { from: v })} onBlur={() => commit(rows)} onSubmitEditing={() => commit(rows)} />
            </View>
            <Icon name="arrow-forward" color={t.colors.textMuted} size={t.isTV ? t.s(20) : 16} />
            <View style={{ flex: 1 }}>
              <Input value={r.to} maxLength={MAX_REPLACEMENT_LENGTH} placeholder={tr('settings.replaceWith')} accessibilityLabel={tr('settings.replaceWith')} autoCapitalize="none" autoCorrect={false} onChangeText={(v) => edit(i, { to: v })} onBlur={() => commit(rows)} onSubmitEditing={() => commit(rows)} />
            </View>
            <Focusable
              onPress={() => {
                const next = rows.filter((_, j) => j !== i);
                setRows(next);
                commit(next);
              }}
              ringRadius={999}
              accessibilityLabel={tr('settings.removeReplacement', { from: r.from || '…' })}
              style={{ padding: t.space.sm, borderRadius: 999 }}
            >
              <Icon name="trash-outline" color={t.colors.danger} size={t.isTV ? t.s(22) : 20} />
            </Focusable>
          </View>
        ))}
        {rows.length < MAX_REPLACEMENTS ? (
          <View style={{ alignItems: 'flex-start' }}>
            <Button label={tr('settings.addReplacement')} icon="add" variant="secondary" size="sm" onPress={() => setRows([...rows, { from: '', to: '' }])} />
          </View>
        ) : null}
      </View>
    </SettingSection>
  );
}
