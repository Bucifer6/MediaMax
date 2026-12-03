import { useEffect, useState } from 'react';
import type { ArtworkTarget, BuiltinProviderId, MetadataProviderId, MetadataProviderInfo, MetadataSettings, MetadataSettingsResponse, MetadataTestResult } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useToast } from '../state/toast';
import { Badge, ErrorState, Field, Skeleton, Spinner, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { formatBytes } from '../utils/format';
import '../styles/metadata.css';
import { MusicIdentificationSettings } from './MusicIdentification';
import { t as tr } from '../i18n';

const MASK = '••••';
const TARGETS: { value: ArtworkTarget; label: string }[] = [
  { value: 'movie', get label() { return tr('admin.branding.movies'); } },
  { value: 'show', get label() { return tr('web.requests.shows'); } },
  { value: 'artist', get label() { return tr('web.playRules.artists'); } },
  { value: 'album', get label() { return tr('web.library.albums'); } },
  { value: 'audiobook', get label() { return tr('web.search.audiobooks'); } },
];
const TYPE_LABEL: Record<string, string> = { get movie() { return tr('admin.branding.movies'); }, get show() { return tr('web.requests.shows'); }, get season() { return tr('web.requests.seasons'); }, get episode() { return tr('item.episodes'); }, get artist() { return tr('web.playRules.artists'); }, get album() { return tr('web.library.albums'); }, get audiobook() { return tr('web.search.audiobooks'); }, get track() { return tr('settings.lyrics'); } };

/** Server settings → Metadata: built-in providers (enable, keys, priority, artwork source, Test). Saves on its own. */
export function MetadataSettingsPanel() {
  const toast = useToast();
  const [resp, setResp] = useState<MetadataSettingsResponse | null>(null);
  const [s, setS] = useState<MetadataSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<MetadataProviderId | null>(null);
  const [results, setResults] = useState<Partial<Record<MetadataProviderId, MetadataTestResult>>>({});
  const [refreshing, setRefreshing] = useState(false);

  const apply = (r: MetadataSettingsResponse) => {
    setResp(r);
    setS(r.settings);
    setDirty(false);
  };
  const load = () => {
    setError(null);
    api.metadata.get().then(apply).catch((e) => setError((e as Error).message));
  };
  useEffect(load, []);

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!resp || !s) return <Skeleton h={400} />;

  const info = (id: MetadataProviderId) => resp.providers.find((p) => p.id === id);
  const ordered = s.order.map(info).filter((p): p is MetadataProviderInfo => !!p);
  const setP = (id: BuiltinProviderId, patch: Partial<MetadataSettings['providers'][BuiltinProviderId]>) => {
    setS({ ...s, providers: { ...s.providers, [id]: { ...s.providers[id], ...patch } } });
    setDirty(true);
  };
  const move = (id: MetadataProviderId, dir: -1 | 1) => {
    const order = [...s.order];
    const i = order.indexOf(id);
    const j = i + dir;
    // TMDB always runs first for movies and shows; it stays at the top.
    if (j < 1 || j >= order.length || id === 'tmdb') return;
    [order[i], order[j]] = [order[j], order[i]];
    setS({ ...s, order });
    setDirty(true);
  };

  const save = async (quiet = false) => {
    setSaving(true);
    try {
      apply(await api.metadata.save(s));
      if (!quiet) toast.success(tr('admin.metadataSettings.metadataSettingsSaved'));
      return true;
    } catch (e) {
      toast.error(e);
      return false;
    } finally {
      setSaving(false);
    }
  };
  const test = async (id: MetadataProviderId) => {
    setTesting(id);
    try {
      const cfg = id === 'tmdb' ? undefined : s.providers[id as BuiltinProviderId];
      const r = await api.metadata.test(id, cfg ? { apiKey: cfg.apiKey, pin: cfg.pin ?? null } : {});
      setResults((x) => ({ ...x, [id]: r }));
    } catch (e) {
      setResults((x) => ({ ...x, [id]: { ok: false, message: (e as Error).message, ms: 0 } }));
    } finally {
      setTesting(null);
    }
  };
  const refreshAll = async () => {
    setRefreshing(true);
    try {
      if (dirty && !(await save(true))) return;
      await api.admin.runTask('refresh-metadata');
      toast.success(tr('admin.metadataSettings.refreshingAllMetadataFollow'));
    } catch (e) {
      toast.error(e);
    } finally {
      setRefreshing(false);
    }
  };
  const clearCache = async () => {
    try {
      await api.metadata.clearCache();
      setResp({ ...resp, cache: { entries: 0, bytes: 0 } });
      toast.success(tr('admin.metadataSettings.metadataCacheCleared'));
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <div className="md-settings">
      <div className="md-toolbar">
        <p className="muted md-intro">
          {tr('admin.metadataSettings.builtInProvidersFill')} <b>{tr('admin.metadataSettings.emptyUnlocked')}</b> {tr('admin.metadataSettings.fieldsInTheOrder')}
        </p>
        <div className="md-toolbar-actions">
          <button className="btn" onClick={() => void refreshAll()} disabled={refreshing}>{refreshing ? <Spinner size={16} /> : <Icon name="refresh" size={16} />} {tr('admin.metadataSettings.refreshAllMetadata')}</button>
          <button className="btn btn-primary" onClick={() => void save()} disabled={!dirty || saving}>{saving ? <Spinner size={18} /> : tr('admin.metadataSettings.saveMetadataSettings')}</button>
        </div>
      </div>

      <h3 className="md-h">{tr('admin.subtitleSettings.providers')} <small className="muted">{tr('admin.metadataSettings.priorityOrderHighestFirst')}</small></h3>
      <div className="md-list">
        {ordered.map((p, i) => {
          const isTmdb = p.id === 'tmdb';
          const cfg = isTmdb ? null : s.providers[p.id as BuiltinProviderId];
          const res = results[p.id];
          const enabled = isTmdb ? p.enabled : cfg!.enabled;
          const needsKey = p.key === 'required' && !isTmdb && !cfg!.apiKey;
          return (
            <section key={p.id} className={`md-card ${enabled ? '' : 'md-off'}`}>
              <div className="md-card-head">
                <div className="md-order">
                  <button className="btn-icon" onClick={() => move(p.id, -1)} disabled={isTmdb || i <= 1} aria-label={tr('nav.moveUp', { name: p.name })}><Icon name="chevronUp" size={16} /></button>
                  <span className="md-rank">{i + 1}</span>
                  <button className="btn-icon" onClick={() => move(p.id, 1)} disabled={isTmdb || i === ordered.length - 1} aria-label={tr('nav.moveDown', { name: p.name })}><Icon name="chevronDown" size={16} /></button>
                </div>
                <div className="md-title">
                  <strong>{p.name}</strong>
                  <span className="md-badges">
                    {p.key === 'none' ? <Badge tone="success">{tr('admin.metadataSettings.noKey')}</Badge> : p.key === 'optional' ? <Badge tone="muted">{tr('admin.metadataSettings.optionalKey')}</Badge> : <Badge tone="primary">{tr('settings.security.apiKey')}</Badge>}
                    {p.types.filter((t) => TYPE_LABEL[t] && t !== 'season' && t !== 'episode').map((t) => <Badge key={t} tone="muted">{TYPE_LABEL[t]}</Badge>)}
                    {enabled && (p.ready ? <Badge tone="success"><Icon name="check" size={11} /> {tr('admin.invites.active')}</Badge> : needsKey ? <Badge tone="warning">{tr('admin.metadataSettings.needsAKey')}</Badge> : null)}
                  </span>
                </div>
                {isTmdb ? (
                  <span className="muted small">{tr('admin.metadataSettings.keyOnTheGeneral')}</span>
                ) : (
                  <Switch checked={cfg!.enabled} onChange={(v) => setP(p.id as BuiltinProviderId, { enabled: v })} label={<span className="sr-only">{tr('admin.metadataSettings.enableName', { name: p.name })}</span>} />
                )}
              </div>
              <p className="md-desc">{p.description}</p>
              {!isTmdb && p.key !== 'none' && (
                <div className={`form-row ${p.pin ? '' : 'md-row-1'}`}>
                  <Field label={p.key === 'optional' ? tr('admin.metadataSettings.apiKeyOptional') : tr('settings.security.apiKey')} hint={p.keyUrl ? <a href={p.keyUrl} target="_blank" rel="noreferrer" className="link-strong">{tr('admin.metadataSettings.getAKey')} <Icon name="external" size={12} /></a> : undefined}>
                    <SecretInput value={cfg!.apiKey} onChange={(v) => setP(p.id as BuiltinProviderId, { apiKey: v })} label={tr('admin.metadataSettings.nameApiKey', { name: p.name })} />
                  </Field>
                  {p.pin && (
                    <Field label={tr('admin.metadataSettings.subscriberPinOptional')} hint={tr('admin.metadataSettings.onlyForThetvdbSubscriber')}>
                      <SecretInput value={cfg!.pin ?? null} onChange={(v) => setP(p.id as BuiltinProviderId, { pin: v })} label={tr('admin.metadataSettings.thetvdbPin')} />
                    </Field>
                  )}
                </div>
              )}
              <div className="md-foot">
                <span className="muted small"><Icon name="info" size={12} /> {p.cost} {p.rateLimit}</span>
                {p.missing != null && p.missingLabel && (
                  <span className={`small ${p.missing ? '' : 'muted'}`} title={tr('admin.metadataSettings.itemsInLibrariesWith')}>
                    <Icon name="database" size={12} /> {p.missing.toLocaleString()} {p.missingLabel}
                  </span>
                )}
                <span className="spacer" />
                {res && <span className={`small md-test ${res.ok ? 'ok' : 'fail'}`}><Icon name={res.ok ? 'checkCircle' : 'alert'} size={13} /> {res.message}{res.ms ? ` (${res.ms} ms)` : ''}</span>}
                <button className="btn btn-sm" onClick={() => void test(p.id)} disabled={testing === p.id}>{testing === p.id ? <Spinner size={14} /> : <Icon name="zap" size={14} />} {tr('admin.serverSettings.test')}</button>
              </div>
            </section>
          );
        })}
      </div>

      <h3 className="md-h">{tr('admin.metadataSettings.preferredArtworkSource')}</h3>
      <p className="muted small">{tr('admin.metadataSettings.automaticKeepsLocalAnd')}</p>
      <div className="md-art">
        {TARGETS.map((t) => (
          <Field key={t.value} label={t.label}>
            <select className="select" value={s.artwork[t.value]} onChange={(e) => { setS({ ...s, artwork: { ...s.artwork, [t.value]: e.target.value as MetadataProviderId | 'auto' } }); setDirty(true); }}>
              <option value="auto">{tr('settings.automatic')}</option>
              {resp.providers.filter((p) => p.artwork.includes(t.value)).map((p) => <option key={p.id} value={p.id}>{p.name}{p.ready ? '' : ` ${tr('admin.metadataSettings.notActive')}`}</option>)}
            </select>
          </Field>
        ))}
      </div>

      <h3 className="md-h">{tr('admin.metadataSettings.cache')}</h3>
      <div className="md-cache">
        <Field label={tr('admin.metadataSettings.keepProviderResponsesFor')} hint={tr('admin.metadataSettings.0TurnsTheCache')}>
          <input className="input" type="number" min={0} max={2160} value={s.cacheTtlHours} onChange={(e) => { setS({ ...s, cacheTtlHours: Math.max(0, Number(e.target.value) || 0) }); setDirty(true); }} />
        </Field>
        <span className="muted small">{resp.cache.entries.toLocaleString()} {tr('admin.metadataSettings.cachedResponses')} {formatBytes(resp.cache.bytes)}</span>
        <button className="btn btn-sm" onClick={() => void clearCache()} disabled={!resp.cache.entries}><Icon name="trash" size={14} /> {tr('admin.metadataSettings.clearCache')}</button>
      </div>

      <MusicIdentificationSettings />
    </div>
  );
}

/** Write-only key field: a stored key comes back as "••••"; typing replaces it, the × removes it. */
export function SecretInput({ value, onChange, label }: { value: string | null; onChange: (v: string | null) => void; label: string }) {
  const stored = value === MASK;
  return (
    <div className="md-secret">
      <input
        className="input mono"
        type="password"
        autoComplete="off"
        aria-label={label}
        value={stored ? '' : value ?? ''}
        placeholder={stored ? tr('admin.metadataSettings.savedTypeToReplace') : tr('admin.remoteAccess.notSet')}
        onChange={(e) => onChange(e.target.value || (stored ? MASK : null))}
      />
      {(stored || value) && <button type="button" className="btn-icon" onClick={() => onChange(null)} aria-label={tr('admin.metadataSettings.removeLabel', { label })} title={tr('item.remove')}><Icon name="x" size={14} /></button>}
    </div>
  );
}
