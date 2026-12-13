/**
 * "Play rules" on the phone: pick the preset Your DJ, Mix and Endless use, and create / edit / delete presets
 * (genres only / never, artists, years, BPM, energy, clean only, minimum rating, maximum length). The admin's
 * enforced restrictions for this profile (GET /dj/rules) are shown as locked chips: they always apply on top.
 * Simpler than the web editor (no source picker); presets are saved as the whole `djRules` preference object.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, View } from 'react-native';
import type { DjRulePreset, DjRules } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import {
  cleanRules, cycleGenre, djRulesPrefs, genreState, newPresetId, numField, removePreset, ruleChips, rulesSummary, serializeRulesPrefs, setActivePreset,
  splitList, upsertPreset, type DjRulesPrefs,
} from '@/player/djRules';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { Button } from './Button';
import { Chip } from './Chip';
import { Focusable } from './Focusable';
import { Icon } from './Icon';
import { Input } from './Input';
import { Sheet } from './Sheet';
import { T } from './Text';
import { t as tr } from '@/i18n';

/** The listener's presets and the one in use, plus a setter that saves the whole object. */
export function useRulePresets() {
  const { user, updatePreferences } = useSession();
  const prefs = djRulesPrefs(user?.preferences);
  const setPrefs = (p: DjRulesPrefs) => updatePreferences({ djRules: serializeRulesPrefs(p) });
  return { prefs, setPrefs, active: prefs.presets.find((p) => p.id === prefs.activePresetId) ?? null };
}

/** Admin-enforced rules for this profile ({} when none, offline, or unknown). */
export function useEnforcedRules(enabled: boolean): DjRules {
  const { api, status } = useSession();
  const [enforced, setEnforced] = useState<DjRules>({});
  useEffect(() => {
    if (!enabled || !api || status !== 'signed-in') return;
    const ctrl = new AbortController();
    api
      .djRules(ctrl.signal)
      .then((r) => setEnforced(r.enforced ?? {}))
      .catch(() => !ctrl.signal.aborted && setEnforced({}));
    return () => ctrl.abort();
  }, [enabled, api, status]);
  return enforced;
}

/** Locked chips for the admin's restrictions. */
export function EnforcedChips({ rules }: { rules: DjRules }) {
  const t = useTheme();
  const chips = ruleChips(rules);
  if (!chips.length) return null;
  return (
    <View style={{ gap: t.space.xs }} accessibilityLabel={tr('web.playRules.setByYourAdmin')}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon name="lock-closed" size={14} color={t.colors.textMuted} />
        <T variant="caption" tone="muted">{tr('app.playRulesSheet.setByYourAdmin')}</T>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {chips.map((c) => (
          <View key={`${c.field}:${c.value ?? ''}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: t.alpha(t.colors.text, 0.06), borderWidth: 1, borderColor: t.colors.border }}>
            <Icon name="lock-closed" size={11} color={t.colors.textMuted} />
            <T variant="caption" tone="muted">{c.label}</T>
          </View>
        ))}
      </View>
    </View>
  );
}

/** Genres of the music libraries this profile can see (for the genre chips). */
function useMusicGenres(enabled: boolean): string[] {
  const libs = useQuery(enabled ? 'libraries' : null, (a) => a.libraries());
  const music = (libs.data ?? []).filter((l) => l.type === 'music');
  const first = music[0]?.id ?? null;
  const g = useQuery(enabled && first ? `genres:${first}` : null, (a) => a.genres(first!), { staleMs: 300000 });
  return (g.data ?? []).slice(0, 60);
}

export function PlayRulesSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const t = useTheme();
  const { prefs, setPrefs } = useRulePresets();
  const enforced = useEnforcedRules(visible);
  const [editing, setEditing] = useState<DjRulePreset | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The editor's button waiting for the server (it stays open until the save is through). */
  const [busy, setBusy] = useState<'use' | 'save' | 'delete' | null>(null);
  useEffect(() => {
    if (!visible) {
      setEditing(null);
      setError(null);
    }
  }, [visible]);

  const edit = (p: DjRulePreset | null) => {
    setError(null);
    setEditing(p);
  };
  // The change shows at once but is rolled back if the server refuses it, so callers wait for the answer.
  const save = async (p: DjRulesPrefs): Promise<boolean> => {
    setError(null);
    try {
      await setPrefs(p);
      return true;
    } catch {
      setError(tr('app.playRulesSheet.couldNotSaveYour'));
      return false;
    }
  };
  /** Saves from the editor and closes it only once the server has it, so a failed save keeps what was typed. */
  const saveAndClose = async (p: DjRulesPrefs, button: 'use' | 'save' | 'delete') => {
    setBusy(button);
    const ok = await save(p);
    setBusy(null);
    if (ok) setEditing(null);
  };
  const choose = (id: string | null) => void save(setActivePreset(prefs, id));
  const remove = (p: DjRulePreset) =>
    Alert.alert(tr('web.playRules.deleteName', { name: p.name }), tr('app.playRules.stopUsing'), [
      { text: tr('player.cancel'), style: 'cancel' },
      { text: tr('item.delete'), style: 'destructive', onPress: () => void saveAndClose(removePreset(prefs, p.id), 'delete') },
    ]);

  // One sheet (a second Modal while the first one closes misbehaves on iOS): the list, or the editor.
  if (editing) {
    return (
      <Sheet visible={visible} title={editing.id ? tr('app.playRulesSheet.editPreset') : tr('web.playRules.newPreset')} onClose={onClose}>
      <PresetEditor
        key={editing.id || 'new'}
        visible={visible}
        preset={editing}
        enforced={enforced}
        busy={busy}
        error={error}
        onCancel={() => edit(null)}
        onDelete={editing.id ? () => remove(editing) : undefined}
        onSave={(p, activate) => void saveAndClose(upsertPreset(prefs, { ...p, id: p.id || newPresetId() }, activate), activate ? 'use' : 'save')}
      />
      </Sheet>
    );
  }

  return (
    <Sheet visible={visible} title={tr('settings.radioHost.playRules')} subtitle={tr('app.playRulesSheet.whatYourDjMix')} onClose={onClose}>
      {error ? <T tone="danger" variant="small">{error}</T> : null}
      <PresetRow name={tr('web.playRules.everything')} summary={tr('web.playRules.yourWholeMusicLibrary')} selected={!prefs.activePresetId} onPress={() => choose(null)} />
      {prefs.presets.map((p) => (
        <PresetRow key={p.id} name={p.name} summary={rulesSummary(p.rules, 3)} selected={prefs.activePresetId === p.id} onPress={() => choose(p.id)} onEdit={() => edit(p)} />
      ))}
      <Button label={tr('web.playRules.newPreset')} icon="add" variant="secondary" onPress={() => edit({ id: '', name: '', rules: {} })} />
      <EnforcedChips rules={enforced} />
      <T variant="caption" tone="muted">{tr('app.playRulesSheet.changesApplyFromThe')}</T>
      <View style={{ height: t.space.xs }} />
    </Sheet>
  );
}

function PresetRow({ name, summary, selected, onPress, onEdit }: { name: string; summary: string; selected: boolean; onPress: () => void; onEdit?: () => void }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
      <Focusable
        onPress={onPress}
        accessibilityRole="radio"
        accessibilityState={{ selected }}
        style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.sm, borderRadius: t.radius, backgroundColor: selected ? t.alpha(t.colors.primary, 0.14) : 'transparent' }}
      >
        <Icon name={selected ? 'radio-button-on' : 'radio-button-off'} color={selected ? t.colors.primary : t.colors.textMuted} size={20} />
        <View style={{ flex: 1 }}>
          <T weight="700" numberOfLines={1}>{name}</T>
          <T variant="caption" tone="muted" numberOfLines={1}>{summary}</T>
        </View>
      </Focusable>
      {onEdit ? (
        <Focusable onPress={onEdit} ringRadius={999} style={{ padding: 8 }} accessibilityLabel={tr('settings.profiles.editNamed', { name })}>
          <Icon name="create-outline" size={20} color={t.colors.textMuted} />
        </Focusable>
      ) : null}
    </View>
  );
}

const ENERGY: { key: string; label: string; min?: number; max?: number }[] = [
  { key: 'any', get label() { return tr('web.dj.any'); } },
  { key: 'calm', get label() { return tr('app.playRulesSheet.calm'); }, max: 0.5 },
  { key: 'lively', get label() { return tr('app.playRulesSheet.lively'); }, min: 0.6 },
];
const RATINGS: { key: number; label: string }[] = [
  { key: 0, get label() { return tr('web.dj.any'); } },
  { key: 6, label: '3★+' },
  { key: 8, label: '4★+' },
  { key: 10, label: '5★' },
];
const LENGTHS: { key: number; label: string }[] = [
  { key: 0, get label() { return tr('web.dj.any'); } },
  { key: 240, get label() { return tr('app.playRulesSheet.4Min'); } },
  { key: 300, get label() { return tr('app.playRulesSheet.5Min'); } },
  { key: 420, get label() { return tr('app.playRulesSheet.7Min'); } },
  { key: 600, get label() { return tr('app.playRulesSheet.10Min'); } },
];

/** Typed into "Another genre": added as an "only" genre (one already in the rules keeps its state). */
function addGenre(r: DjRules, typed: string): DjRules {
  const g = typed.trim();
  return g && genreState(r, g) === 'any' ? cycleGenre(r, g) : r;
}

function PresetEditor({
  visible, preset, enforced, busy, error, onSave, onCancel, onDelete,
}: {
  visible: boolean;
  preset: DjRulePreset;
  enforced: DjRules;
  busy: 'use' | 'save' | 'delete' | null;
  error: string | null;
  onSave: (p: DjRulePreset, activate: boolean) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const t = useTheme();
  const genres = useMusicGenres(visible);
  const [name, setName] = useState(preset.name);
  const [rules, setRules] = useState<DjRules>(preset.rules);
  const [incArtists, setIncArtists] = useState((preset.rules.includeArtists ?? []).join(', '));
  const [excArtists, setExcArtists] = useState((preset.rules.excludeArtists ?? []).join(', '));
  const [yearMin, setYearMin] = useState(preset.rules.yearMin?.toString() ?? '');
  const [yearMax, setYearMax] = useState(preset.rules.yearMax?.toString() ?? '');
  const [bpmMin, setBpmMin] = useState(preset.rules.bpmMin?.toString() ?? '');
  const [bpmMax, setBpmMax] = useState(preset.rules.bpmMax?.toString() ?? '');
  const [extraGenre, setExtraGenre] = useState('');
  const set = (patch: Partial<DjRules>) => setRules((r) => ({ ...r, ...patch }));
  // Genres already in the rules but not in the library list (typed ones, other libraries) stay visible.
  const genreChips = useMemo(() => {
    const seen = new Set<string>();
    return [...(rules.includeGenres ?? []), ...(rules.excludeGenres ?? []), ...genres].filter((g) => {
      const k = g.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [genres, rules.includeGenres, rules.excludeGenres]);
  const energyKey = rules.energyMax != null && rules.energyMax <= 0.5 ? 'calm' : rules.energyMin != null && rules.energyMin >= 0.6 ? 'lively' : 'any';

  const addExtraGenre = () => {
    setRules((r) => addGenre(r, extraGenre));
    setExtraGenre('');
  };

  // A genre still in the "Another genre" box counts too: Save without pressing Return shouldn't lose it.
  const build = (): DjRulePreset => ({
    id: preset.id,
    name: name.trim() || tr('web.djRules.myRules'),
    rules: cleanRules({
      ...addGenre(rules, extraGenre),
      includeArtists: splitList(incArtists),
      excludeArtists: splitList(excArtists),
      yearMin: numField(yearMin),
      yearMax: numField(yearMax),
      bpmMin: numField(bpmMin),
      bpmMax: numField(bpmMax),
    }),
  });

  return (
    <>
      <Input label={tr('settings.profiles.name')} value={name} onChangeText={setName} placeholder={tr('app.playRulesSheet.eGKidsFocus')} maxLength={60} />

      <Section title={tr('roulette.genres')} hint={tr('app.playRulesSheet.tapOnceForOnly')}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {genreChips.map((g) => {
            const st = genreState(rules, g);
            return <Chip key={g} label={st === 'only' ? tr('app.playRulesSheet.only', { value: g }) : st === 'never' ? tr('web.djRules.no', { value: g }) : g} icon={st === 'only' ? 'checkmark' : st === 'never' ? 'close' : undefined} selected={st !== 'any'} onPress={() => setRules((r) => cycleGenre(r, g))} />;
          })}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
          <View style={{ flex: 1 }}>
            <Input value={extraGenre} onChangeText={setExtraGenre} placeholder={tr('app.playRulesSheet.anotherGenre')} returnKeyType="done" onSubmitEditing={addExtraGenre} />
          </View>
          <Button icon="add" variant="secondary" onPress={addExtraGenre} disabled={!extraGenre.trim()} accessibilityLabel={tr('app.playRulesSheet.addGenre')} />
        </View>
      </Section>

      <Section title={tr('web.playRules.artists')} hint={tr('app.playRulesSheet.namesSeparatedByCommas')}>
        <Input value={incArtists} onChangeText={setIncArtists} placeholder={tr('web.playRules.onlyTheseArtists')} autoCapitalize="words" />
        <Input value={excArtists} onChangeText={setExcArtists} placeholder={tr('web.playRules.neverTheseArtists')} autoCapitalize="words" />
      </Section>

      <Section title={tr('app.playRulesSheet.years')}>
        <Row>
          <View style={{ flex: 1 }}><Input value={yearMin} onChangeText={setYearMin} placeholder={tr('app.playRulesSheet.fromEG1990')} keyboardType="number-pad" maxLength={4} /></View>
          <View style={{ flex: 1 }}><Input value={yearMax} onChangeText={setYearMax} placeholder={tr('app.playRulesSheet.toEG1999')} keyboardType="number-pad" maxLength={4} /></View>
        </Row>
      </Section>

      <Section title={tr('app.dj.tempoBpm')} hint={tr('app.playRulesSheet.onlyAnalysedTracksAre')}>
        <Row>
          <View style={{ flex: 1 }}><Input value={bpmMin} onChangeText={setBpmMin} placeholder={tr('web.playRules.min')} keyboardType="number-pad" maxLength={3} /></View>
          <View style={{ flex: 1 }}><Input value={bpmMax} onChangeText={setBpmMax} placeholder={tr('web.playRules.max')} keyboardType="number-pad" maxLength={3} /></View>
        </Row>
      </Section>

      <Section title={tr('web.dj.energy')}>
        <Row>
          {ENERGY.map((e) => <Chip key={e.key} label={e.label} selected={energyKey === e.key} onPress={() => set({ energyMin: e.min, energyMax: e.max })} />)}
        </Row>
      </Section>

      <Section title={tr('item.yourRating')}>
        <Row>
          {RATINGS.map((r) => <Chip key={r.key} label={r.label} selected={(rules.minRating ?? 0) === r.key} onPress={() => set({ minRating: r.key || undefined })} />)}
        </Row>
      </Section>

      <Section title={tr('web.playRules.longestSong')}>
        <Row>
          {LENGTHS.map((l) => <Chip key={l.key} label={l.label} selected={(rules.maxDurationSec ?? 0) === l.key} onPress={() => set({ maxDurationSec: l.key || undefined })} />)}
        </Row>
      </Section>

      <Focusable onPress={() => set({ cleanOnly: !rules.cleanOnly })} accessibilityRole="switch" accessibilityState={{ checked: !!rules.cleanOnly }} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, paddingVertical: t.space.sm }}>
        <Icon name={rules.cleanOnly ? 'checkbox' : 'square-outline'} color={rules.cleanOnly ? t.colors.primary : t.colors.textMuted} />
        <View style={{ flex: 1 }}>
          <T weight="700">{tr('web.playRules.cleanOnly')}</T>
          <T variant="caption" tone="muted">{tr('web.playRules.leaveOutSongsTagged')}</T>
        </View>
      </Focusable>

      <EnforcedChips rules={enforced} />

      {error ? <T tone="danger" variant="small" accessibilityLiveRegion="polite">{error}</T> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm, marginTop: t.space.sm }}>
        <Button label={tr('web.playRules.saveAndUse')} icon="checkmark" onPress={() => onSave(build(), true)} loading={busy === 'use'} disabled={!!busy && busy !== 'use'} />
        <Button label={tr('settings.audio.save')} variant="secondary" onPress={() => onSave(build(), false)} loading={busy === 'save'} disabled={!!busy && busy !== 'save'} />
        <Button label={tr('player.cancel')} variant="ghost" onPress={onCancel} disabled={!!busy} />
        {onDelete ? <Button label={tr('item.delete')} icon="trash-outline" variant="danger" onPress={onDelete} loading={busy === 'delete'} disabled={!!busy && busy !== 'delete'} /> : null}
      </View>
    </>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space.xs }}>
      <T variant="caption" tone="muted" style={{ textTransform: 'uppercase' }}>{title}</T>
      {hint ? <T variant="caption" tone="muted">{hint}</T> : null}
      {children}
    </View>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{children}</View>;
}
