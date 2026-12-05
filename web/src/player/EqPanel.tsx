import { useMusic } from './music';
import { SUSPENDS_WEB_AUDIO_IN_BACKGROUND } from './musicOutput';
import { bandLabel, EQ_BANDS_HZ, EQ_MAX_DB, EQ_PRESET_IDS, presetLabel, withBand, withPreset, type EqPresetId } from './eq';
import { Switch } from '../components/ui';
import { t as tr } from '../i18n';

const fmtDb = (db: number) => `${db > 0 ? '+' : ''}${db}`;

/**
 * Music equaliser: on/off, presets and 10 band sliders. Changes are heard straight away and saved to the profile
 * (music.tsx setEq). Used on Now Playing (popover) and in Settings → Music.
 */
export function EqPanel({ compact = false }: { compact?: boolean }) {
  const m = useMusic();
  const eq = m.eq;
  return (
    <div className={`eq-panel ${compact ? 'eq-compact' : ''} ${eq.enabled ? '' : 'eq-off'}`}>
      <Switch
        checked={eq.enabled}
        onChange={(v) => m.setEq({ ...eq, enabled: v })}
        label={compact ? tr('eq.title') : tr('eq.on')}
        hint={compact ? undefined : <>{tr('eq.hint')}{SUSPENDS_WEB_AUDIO_IN_BACKGROUND ? <> {tr('eq.iosHint')}</> : null}</>}
      />
      <div className="eq-head">
        <label className="eq-preset">
          <span className="field-label">{tr('eq.preset')}</span>
          <select
            className="select select-sm"
            value={EQ_PRESET_IDS.includes(eq.preset as EqPresetId) ? eq.preset : 'custom'}
            onChange={(e) => e.target.value !== 'custom' && m.setEq({ ...withPreset(eq, e.target.value as EqPresetId), enabled: true })}
          >
            {EQ_PRESET_IDS.map((id) => <option key={id} value={id}>{presetLabel(id)}</option>)}
            {!EQ_PRESET_IDS.includes(eq.preset as EqPresetId) && <option value="custom">{presetLabel('custom')}</option>}
          </select>
        </label>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => m.setEq(withPreset(eq, 'flat'))} disabled={eq.gains.every((g) => g === 0)}>
          {tr('eq.reset')}
        </button>
      </div>
      <div className="eq-bands" role="group" aria-label={tr('eq.title')}>
        {EQ_BANDS_HZ.map((hz, i) => (
          <label key={hz} className="eq-band">
            <span className="eq-db">{fmtDb(eq.gains[i] ?? 0)}</span>
            <span className="eq-track">
            <input
              type="range"
              className="eq-slider"
              min={-EQ_MAX_DB}
              max={EQ_MAX_DB}
              step={0.5}
              value={eq.gains[i] ?? 0}
              onChange={(e) => m.setEq({ ...withBand(eq, i, Number(e.target.value)), enabled: true })}
              aria-label={tr('eq.band', { band: bandLabel(hz) })}
              aria-valuetext={`${fmtDb(eq.gains[i] ?? 0)} dB`}
            />
            </span>
            <span className="eq-hz">{bandLabel(hz)}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
