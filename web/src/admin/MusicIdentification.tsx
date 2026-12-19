import { useEffect, useState } from 'react';
import type { MusicSettings, MusicSettingsResponse } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { Badge, Field, Skeleton, Spinner, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { SecretInput } from './MetadataSettings';
import { t as tr } from '../i18n';
import { chartCountriesInput, MAX_CHART_COUNTRIES } from '../utils/madeForYou';
import '../styles/music.css';

/**
 * Server settings → Metadata → Music identification: AcoustID key (write-only) + automatic identification of untagged
 * tracks, song recognition (on/off, progress, run now), which release types "Missing from your library" leaves out
 * on artist pages, and the countries of the weekly chart playlists.
 */
export function MusicIdentificationSettings() {
  const toast = useToast();
  const [resp, setResp] = useState<MusicSettingsResponse | null>(null);
  const [s, setS] = useState<MusicSettings | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The Charts field as typed ("us, gb ro"); its valid codes go into the settings as they're typed. */
  const [chartsText, setChartsText] = useState('');

  const apply = (r: MusicSettingsResponse) => {
    setResp(r);
    setS(r.settings);
    setChartsText(r.settings.charts?.countries.join(', ') ?? '');
    setDirty(false);
  };
  useEffect(() => {
    api.music.settings().then(apply).catch((e) => setError((e as Error).message));
  }, []);
  if (error) return <p className="muted small"><Icon name="alert" size={14} /> {error}</p>;
  if (!resp || !s) return <Skeleton h={200} />;

  const setA = (patch: Partial<MusicSettings['acoustid']>) => { setS({ ...s, acoustid: { ...s.acoustid, ...patch } }); setDirty(true); };
  const setH = (patch: Partial<MusicSettings['missingHide']>) => { setS({ ...s, missingHide: { ...s.missingHide, ...patch } }); setDirty(true); };
  const setR = (patch: Partial<MusicSettings['recognition']>) => { setS({ ...s, recognition: { ...s.recognition, ...patch } }); setDirty(true); };
  const charts = chartCountriesInput(chartsText);
  const chartsError = charts.invalid.length
    ? tr('admin.musicIdentification.chartCountriesInvalid', { codes: charts.invalid.join(', ') })
    : charts.tooMany ? tr('admin.musicIdentification.chartCountriesTooMany', { max: MAX_CHART_COUNTRIES }) : null;
  const setCharts = (text: string) => { setChartsText(text); setS({ ...s, charts: { countries: chartCountriesInput(text).countries } }); setDirty(true); };
  const save = async () => {
    setSaving(true);
    try {
      apply(await api.music.saveSettings(s));
      toast.success(tr('admin.musicIdentification.musicSettingsSaved'));
    } catch (e) {
      toast.error(e);
    } finally {
      setSaving(false);
    }
  };
  const runNow = async () => {
    try {
      await api.music.identifyUntagged();
      toast.success(tr('admin.musicIdentification.identifyingUntaggedTracksIn'));
    } catch (e) {
      toast.error(e);
    }
  };
  const recogniseNow = async () => {
    try {
      await api.admin.runTask('recognise-music');
      toast.success(tr('admin.musicIdentification.recognisingSongsIn'));
    } catch (e) {
      toast.error(e);
    }
  };
  const fp = resp.fingerprinter;
  const rec = resp.recognition;
  return (
    <div className="music-id-settings" id="music-identification">
      <h3 className="md-h">{tr('admin.musicIdentification.musicIdentification')}</h3>
      <p className="muted small">
        {tr('admin.musicIdentification.musicbrainzIdsInYour')} <a href="https://picard.musicbrainz.org" target="_blank" rel="noopener noreferrer">{tr('admin.musicIdentification.musicbrainzPicard')}</a>{tr('admin.musicIdentification.areUsedDirectlyFor')} <a href="https://acoustid.org" target="_blank" rel="noopener noreferrer">{tr('admin.musicIdentification.acoustid')}</a>. {tr('admin.musicIdentification.savedInVibeOnly')}
      </p>
      <div className="md-card">
        <div className="md-card-head">
          <strong>{tr('admin.musicIdentification.acoustid')}</strong>
          <Badge tone={fp.available ? 'success' : 'warning'}>{fp.available ? fp.detail : tr('admin.musicIdentification.noFingerprinter')}</Badge>
          {resp.untagged > 0 && <Badge tone="muted">{tr('admin.musicIdentification.untaggedTracks', { count: resp.untagged, value: resp.untagged.toLocaleString() })}</Badge>}
        </div>
        {!fp.available && <p className="muted small"><Icon name="info" size={14} /> {fp.detail}. {tr('admin.musicIdentification.dockerIncludesIt')}</p>}
        <Field label={tr('admin.musicIdentification.applicationApiKey')} hint={<>{tr('admin.musicIdentification.freeSignInAt')} <a href="https://acoustid.org/new-application" target="_blank" rel="noopener noreferrer">{tr('admin.musicIdentification.registerAnApplication')}</a> {tr('admin.musicIdentification.andCopyItsApi')}</>}>
          <SecretInput value={s.acoustid.apiKey} onChange={(v) => setA({ apiKey: v })} label={tr('admin.musicIdentification.acoustidApiKey')} />
        </Field>
        <Switch checked={s.acoustid.autoIdentify} onChange={(v) => setA({ autoIdentify: v })} label={tr('admin.musicIdentification.identifyUntaggedTracksAutomatically')} hint={tr('admin.musicIdentification.afterEachMusicScan')} />
        <Field label={tr('admin.musicIdentification.applyMatchesAutomaticallyFrom')} hint={tr('admin.musicIdentification.0AlwaysAskFix')}>
          <input className="input" type="number" min={0} max={1} step={0.05} value={s.acoustid.autoApplyScore} onChange={(e) => setA({ autoApplyScore: Math.max(0, Math.min(1, Number(e.target.value) || 0)) })} />
        </Field>
        <button className="btn btn-sm" onClick={() => void runNow()} disabled={!fp.available || !s.acoustid.apiKey || dirty}><Icon name="audio" size={14} /> {tr('admin.musicIdentification.identifyUntaggedTracksNow')}</button>
      </div>
      <div className="md-card">
        <div className="md-card-head"><strong>{tr('admin.musicIdentification.songRecognition')}</strong></div>
        <Switch checked={s.recognition.enabled} onChange={(v) => setR({ enabled: v })} label={tr('admin.musicIdentification.recogniseSongsOnline')} hint={tr('admin.musicIdentification.recognitionHint')} />
        <p className="muted small"><Icon name="info" size={14} /> {tr('admin.musicIdentification.recognitionServices')}</p>
        {rec && (
          <div className="row-gap">
            <Badge tone="muted">{tr('admin.musicIdentification.recognitionTracks')}: {rec.tracks.toLocaleString()}</Badge>
            <Badge tone="muted">{tr('admin.musicIdentification.recognitionIdentified')}: {rec.identified.toLocaleString()}</Badge>
            <Badge tone="muted">{tr('admin.musicIdentification.recognitionWithSongGenres')}: {rec.withSongGenres.toLocaleString()}</Badge>
            <Badge tone="muted">{tr('admin.musicIdentification.recognitionArtistsLinked')}: {rec.artistsLinked.toLocaleString()}</Badge>
            {rec.soundAnalysed != null && <Badge tone="muted">{tr('admin.musicIdentification.recognitionSoundAnalysed')}: {rec.soundTotal != null ? tr('admin.musicIdentification.recognitionCountOfTotal', { count: rec.soundAnalysed.toLocaleString(), total: rec.soundTotal.toLocaleString() }) : rec.soundAnalysed.toLocaleString()}</Badge>}
            {rec.djAnalysed != null && <Badge tone={rec.djAnalysisFailed ? 'warning' : 'muted'}>{tr('admin.musicIdentification.recognitionDjAnalysed')}: {rec.djAnalysisTotal != null ? tr('admin.musicIdentification.recognitionCountOfTotal', { count: rec.djAnalysed.toLocaleString(), total: rec.djAnalysisTotal.toLocaleString() }) : rec.djAnalysed.toLocaleString()}{rec.djAnalysisFailed ? ` · ${tr('admin.musicIdentification.recognitionFailedCount', { count: rec.djAnalysisFailed.toLocaleString() })}` : ''}</Badge>}
            {rec.learned != null && <Badge tone="muted">{tr('admin.musicIdentification.recognitionLearned')}: {rec.learned.toLocaleString()}</Badge>}
            {rec.learnerAccuracy !== undefined && <Badge tone="muted">{tr('admin.musicIdentification.recognitionLearnerAccuracy')}: {rec.learnerAccuracy == null ? tr('admin.musicIdentification.recognitionLearnerAccuracyNone') : `${Math.round(rec.learnerAccuracy * 100)}%`}</Badge>}
          </div>
        )}
        <button className="btn btn-sm" onClick={() => void recogniseNow()} disabled={!s.recognition.enabled || dirty}><Icon name="audio" size={14} /> {tr('admin.musicIdentification.recogniseNow')}</button>
      </div>
      <div className="md-card">
        <div className="md-card-head"><strong>{tr('admin.musicIdentification.missingFromYourLibrary')}</strong></div>
        <p className="muted small">{tr('admin.musicIdentification.releaseGroupsFromMusicbrainz')}</p>
        <div className="music-hide-grid">
          <Switch checked={s.missingHide.singles} onChange={(v) => setH({ singles: v })} label={tr('admin.musicIdentification.singles')} />
          <Switch checked={s.missingHide.eps} onChange={(v) => setH({ eps: v })} label={tr('admin.musicIdentification.eps')} />
          <Switch checked={s.missingHide.compilations} onChange={(v) => setH({ compilations: v })} label={tr('admin.musicIdentification.compilations')} />
          <Switch checked={s.missingHide.live} onChange={(v) => setH({ live: v })} label={tr('admin.musicIdentification.liveAlbums')} />
          <Switch checked={s.missingHide.other} onChange={(v) => setH({ other: v })} label={tr('admin.musicIdentification.soundtracksRemixesDemosAnd')} />
        </div>
      </div>
      {/* Older servers have no chart playlists (no `charts` in their settings): no field. */}
      {s.charts && (
        <div className="md-card">
          <div className="md-card-head"><strong>{tr('admin.musicIdentification.charts')}</strong></div>
          <Field label={tr('admin.musicIdentification.chartCountries')} hint={tr('admin.musicIdentification.chartCountriesHint', { max: MAX_CHART_COUNTRIES })}>
            <input className="input" value={chartsText} onChange={(e) => setCharts(e.target.value)} placeholder="us, gb, ro" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-invalid={chartsError ? true : undefined} />
          </Field>
          {chartsError && <p className="form-error" role="alert">{chartsError}</p>}
        </div>
      )}
      <div className="row-gap">
        <button className="btn btn-primary" onClick={() => void save()} disabled={!dirty || saving || !!chartsError}>{saving ? <Spinner size={16} /> : <Icon name="check" size={16} />} {tr('admin.musicIdentification.saveMusicSettings')}</button>
      </div>
    </div>
  );
}
