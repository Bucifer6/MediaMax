import type { ServerSettings, ToneMapAlgorithm, ToneMapFormat } from '@mediamax/shared';
import { Field, Switch } from '../components/ui';
import { t as tr } from '../i18n';

type Transcoding = ServerSettings['transcoding'];

/** Curves in menu order; the technical names are not translated (they are what the filters and papers call them). */
const CURVES: { value: ToneMapAlgorithm; label: () => string }[] = [
  { value: 'auto', label: () => tr('admin.toneMap.curveAuto') },
  { value: 'bt2390', label: () => 'BT.2390' },
  { value: 'bt2446a', label: () => `BT.2446 Method A · ${tr('admin.toneMap.libplaceboOnly')}` },
  { value: 'spline', label: () => `Spline · ${tr('admin.toneMap.libplaceboOnly')}` },
  { value: 'st2094-40', label: () => `SMPTE ST 2094-40 · ${tr('admin.toneMap.libplaceboOnly')}` },
  { value: 'st2094-10', label: () => `SMPTE ST 2094-10 · ${tr('admin.toneMap.libplaceboOnly')}` },
  { value: 'hable', label: () => 'Hable' },
  { value: 'reinhard', label: () => 'Reinhard' },
  { value: 'mobius', label: () => 'Möbius' },
  { value: 'clip', label: () => 'Clip' },
  { value: 'linear', label: () => 'Linear' },
  { value: 'gamma', label: () => 'Gamma' },
];
const FORMATS: { value: ToneMapFormat; label: string }[] = [
  { value: 'hdr10', label: 'HDR10' },
  { value: 'hdr10plus', label: 'HDR10+' },
  { value: 'hlg', label: 'HLG' },
  { value: 'dolbyVision', label: 'Dolby Vision' },
];

/** Settings → Transcoding: HDR → SDR tone-mapping (on/off, GPU, curve per HDR format, still images). */
export function ToneMapSettings({ value: t, onChange }: { value: Transcoding; onChange: (p: Partial<Transcoding>) => void }) {
  const off = !t.toneMapHdr;
  const perFormat = t.toneMapAlgorithms ?? {};
  const setFormat = (f: ToneMapFormat, v: string) => {
    const next = { ...perFormat };
    if (v) next[f] = v as ToneMapAlgorithm;
    else delete next[f];
    onChange({ toneMapAlgorithms: next });
  };
  return (
    <>
      <Switch checked={t.toneMapHdr} onChange={(v) => onChange({ toneMapHdr: v })} label={tr('admin.serverSettings.toneMapHdrTo')} hint={tr('admin.serverSettings.keepsColoursCorrectOn')} />
      <Switch checked={t.hardwareToneMapping ?? true} onChange={(v) => onChange({ hardwareToneMapping: v })} disabled={off} label={tr('admin.serverSettings.toneMapOnThe')} hint={tr('admin.serverSettings.vaApiQuickSync')} />
      <Field label={tr('admin.toneMap.curve')} hint={tr('admin.toneMap.curveHint')}>
        <select className="select" value={t.toneMapAlgorithm ?? 'auto'} disabled={off} onChange={(e) => onChange({ toneMapAlgorithm: e.target.value as ToneMapAlgorithm })}>
          {CURVES.map((c) => <option key={c.value} value={c.value}>{c.label()}</option>)}
        </select>
      </Field>
      <details className="tonemap-formats">
        <summary>{tr('admin.toneMap.perFormat')}</summary>
        <p className="muted">{tr('admin.toneMap.perFormatHint')}</p>
        <div className="form-row">
          {FORMATS.map((f) => (
            <Field key={f.value} label={f.label}>
              <select className="select" value={perFormat[f.value] ?? ''} disabled={off} onChange={(e) => setFormat(f.value, e.target.value)}>
                <option value="">{tr('admin.toneMap.sameAsDefault')}</option>
                {CURVES.map((c) => <option key={c.value} value={c.value}>{c.label()}</option>)}
              </select>
            </Field>
          ))}
        </div>
      </details>
      <Switch checked={t.toneMapImages !== false} onChange={(v) => onChange({ toneMapImages: v })} label={tr('admin.toneMap.images')} hint={tr('admin.toneMap.imagesHint')} />
    </>
  );
}
