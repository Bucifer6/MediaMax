/** Admin → user: DJ restrictions this user can't override (bound Your DJ, Mix / endless and smart order). */
import type { DjRules } from '@/api/types';
import { SettingSection } from '@/components/SettingRow';
import { t as tr } from '@/i18n';
import { compactObject } from './form';
import { ListField } from './SchemaForm';
import { Note, NumberField, SelectField, SwitchField } from './ui';

export function DjRestrictionsEditor({ value, onChange }: { value: DjRules; onChange: (r: DjRules) => void }) {
  const v = value;
  const set = (p: Partial<DjRules>) => onChange(compactObject({ ...v, ...p }));
  const list = (k: 'includeGenres' | 'excludeGenres' | 'includeArtists' | 'excludeArtists', label: string) => (
    <ListField label={label} placeholder={tr('web.itemModals.commaSeparated')} value={v[k] ?? []} onChange={(x) => set({ [k]: x.length ? x : undefined })} />
  );
  const num = (k: 'yearMin' | 'yearMax' | 'bpmMin' | 'bpmMax' | 'minRating', label: string, min: number, max: number) => (
    <NumberField label={label} value={v[k] ?? null} rules={{ min, max, nullable: true, integer: k !== 'minRating' }} onChange={(n) => set({ [k]: n ?? undefined })} />
  );
  const energy = v.energyMax != null && v.energyMax <= 0.5 ? 'calm' : v.energyMin != null && v.energyMin >= 0.5 ? 'lively' : '';
  const active = Object.keys(v).length > 0;
  return (
    <>
      <SettingSection title={`${tr('admin.aiDjRestrictions.djRestrictions')} ${active ? tr('admin.aiDjRestrictions.active') : tr('admin.aiDjRestrictions.none')}`}>
        {list('includeGenres', tr('admin.aiDjRestrictions.onlyGenres'))}
        {list('excludeGenres', tr('admin.aiDjRestrictions.neverGenres'))}
        {list('includeArtists', tr('admin.aiDjRestrictions.onlyArtists'))}
        {list('excludeArtists', tr('admin.aiDjRestrictions.neverArtists'))}
        {num('yearMin', tr('admin.aiDjRestrictions.releasedFrom'), 1900, 2100)}
        {num('yearMax', tr('admin.aiDjRestrictions.releasedUntil'), 1900, 2100)}
        {num('bpmMin', tr('admin.aiDjRestrictions.tempoFrom'), 40, 250)}
        {num('bpmMax', tr('admin.aiDjRestrictions.tempoTo'), 40, 250)}
        <SelectField
          label={tr('web.dj.energy')}
          hint={tr('admin.aiDjRestrictions.fromTheTrackAnalysis')}
          value={energy}
          options={[
            { value: '', label: tr('web.dj.any') },
            { value: 'calm', label: tr('admin.aiDjRestrictions.calmOnly') },
            { value: 'lively', label: tr('admin.aiDjRestrictions.livelyOnly') },
          ]}
          onChange={(e) => set(e === 'calm' ? { energyMin: undefined, energyMax: 0.5 } : e === 'lively' ? { energyMin: 0.5, energyMax: undefined } : { energyMin: undefined, energyMax: undefined })}
        />
        <NumberField label={tr('admin.aiDjRestrictions.longestTrackMinutes')} value={v.maxDurationSec != null ? Math.round(v.maxDurationSec / 60) : null} rules={{ min: 1, max: 360, nullable: true }} onChange={(n) => set({ maxDurationSec: n != null ? n * 60 : undefined })} />
        {num('minRating', tr('app.admin.minimumRating'), 0, 10)}
        <SwitchField label={tr('web.playRules.cleanOnly')} hint={tr('admin.aiDjRestrictions.leavesOutTracksTagged')} value={!!v.cleanOnly} onChange={(x) => set({ cleanOnly: x || undefined })} />
      </SettingSection>
      <Note style={{ marginTop: -12, marginBottom: 12 }}>{tr('admin.aiDjRestrictions.limitsWhatYourDj')}</Note>
    </>
  );
}
