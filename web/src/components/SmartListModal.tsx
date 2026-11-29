import { useEffect, useMemo, useState } from 'react';
import type { Item, ItemSort, Paged, SmartFilter, SmartRule, SmartRuleField, SmartRuleOp } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { errorMessage } from '../api/client';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useAsync, useDebounced } from '../hooks';
import { PosterCard, CardSkeleton } from './Cards';
import { Field, Modal, Spinner } from './ui';
import { Icon } from './Icon';
import { t as tr } from '../i18n';

type ValueKind = 'genre' | 'text' | 'number' | 'bool' | 'library' | 'type' | 'resolution';

interface FieldDef {
  label: string;
  ops: SmartRuleOp[];
  kind: ValueKind;
  /** Unit shown after a number input. */
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
}

export const SMART_FIELDS: Record<SmartRuleField, FieldDef> = {
  genre: { get label() { return tr('admin.branding.genre'); }, ops: ['is', 'isNot', 'contains'], kind: 'genre' },
  year: { get label() { return tr('web.library.year'); }, ops: ['is', 'isNot', 'gte', 'lte', 'between'], kind: 'number', min: 1880, max: 2100 },
  rating: { get label() { return tr('roulette.rating'); }, ops: ['gte', 'lte', 'between', 'is'], kind: 'number', min: 0, max: 10, step: 0.1, unit: '/ 10' },
  contentRating: { get label() { return tr('web.smartListModal.contentRating'); }, ops: ['is', 'isNot'], kind: 'text', get placeholder() { return tr('web.smartListModal.pg13'); } },
  addedDays: { get label() { return tr('web.library.dateAdded'); }, ops: ['lte', 'gte'], kind: 'number', min: 0, get unit() { return tr('web.smartListModal.days'); } },
  played: { get label() { return tr('item.watched'); }, ops: ['is'], kind: 'bool' },
  favorite: { get label() { return tr('item.favourite'); }, ops: ['is'], kind: 'bool' },
  inProgress: { get label() { return tr('web.smartListModal.inProgress'); }, ops: ['is'], kind: 'bool' },
  person: { get label() { return tr('web.smartListModal.person'); }, ops: ['contains', 'isNot'], kind: 'text', get placeholder() { return tr('web.smartListModal.actorDirector'); } },
  studio: { get label() { return tr('item.studio'); }, ops: ['is', 'isNot', 'contains'], kind: 'text', get placeholder() { return tr('web.smartListModal.studioOrNetwork'); } },
  library: { get label() { return tr('roulette.library'); }, ops: ['is', 'isNot'], kind: 'library' },
  type: { get label() { return tr('web.requests.type'); }, ops: ['is', 'isNot'], kind: 'type' },
  durationMin: { get label() { return tr('item.duration'); }, ops: ['gte', 'lte', 'between'], kind: 'number', min: 0, unit: 'min' },
  title: { get label() { return tr('admin.branding.title'); }, ops: ['contains', 'is', 'isNot'], kind: 'text', get placeholder() { return tr('admin.branding.text'); } },
  resolution: { get label() { return tr('player.stat.resolution'); }, ops: ['is', 'isNot'], kind: 'resolution' },
};

const FIELD_ORDER: SmartRuleField[] = ['genre', 'year', 'rating', 'addedDays', 'played', 'favorite', 'inProgress', 'person', 'studio', 'contentRating', 'library', 'type', 'durationMin', 'resolution', 'title'];

const OP_LABEL: Record<SmartRuleOp, string> = { get is() { return tr('web.smartListModal.is'); }, get isNot() { return tr('web.smartListModal.isNot'); }, get contains() { return tr('web.smartListModal.contains'); }, get gte() { return tr('web.smartListModal.isAtLeast'); }, get lte() { return tr('web.smartListModal.isAtMost'); }, get between() { return tr('web.smartListModal.isBetween'); } };

export function opLabel(field: SmartRuleField, op: SmartRuleOp): string {
  if (field === 'addedDays') return op === 'lte' ? tr('web.smartListModal.withinTheLast') : op === 'gte' ? tr('web.smartListModal.moreThan') : OP_LABEL[op];
  if (field === 'resolution') return op === 'is' ? tr('web.smartListModal.isAtLeast') : tr('web.smartListModal.isBelow');
  return OP_LABEL[op];
}

const TYPES: { value: string; label: string }[] = [
  { value: 'movie', get label() { return tr('roulette.movie'); } },
  { value: 'show', get label() { return tr('web.smartListModal.tvShow'); } },
  { value: 'season', get label() { return tr('item.season'); } },
  { value: 'episode', get label() { return tr('web.smartListModal.episode'); } },
  { value: 'video', get label() { return tr('item.video'); } },
  { value: 'artist', get label() { return tr('item.artist'); } },
  { value: 'album', get label() { return tr('web.smartListModal.album'); } },
  { value: 'track', get label() { return tr('web.smartListModal.song'); } },
  { value: 'audiobook', get label() { return tr('item.audiobook'); } },
  { value: 'podcast', get label() { return tr('item.podcast'); } },
  { value: 'podcastepisode', get label() { return tr('web.smartListModal.podcastEpisode'); } },
  { value: 'photo', get label() { return tr('web.smartListModal.photo'); } },
];
const RESOLUTIONS = ['4K', '1080p', '720p', '480p', 'SD'];
const SORTS: { value: ItemSort; label: string }[] = [
  { value: 'addedAt', get label() { return tr('web.library.dateAdded'); } },
  { value: 'title', get label() { return tr('admin.branding.title'); } },
  { value: 'year', get label() { return tr('web.library.year'); } },
  { value: 'releaseDate', get label() { return tr('web.library.releaseDate'); } },
  { value: 'rating', get label() { return tr('roulette.rating'); } },
  { value: 'lastPlayed', get label() { return tr('item.lastPlayed'); } },
  { value: 'random', get label() { return tr('web.library.random'); } },
];

function defaultValue(field: SmartRuleField, op: SmartRuleOp, genres: string[], libraryId?: string): SmartRule['value'] {
  const def = SMART_FIELDS[field];
  if (op === 'between') return field === 'year' ? [2000, new Date().getFullYear()] : field === 'rating' ? [7, 10] : [60, 120];
  switch (def.kind) {
    case 'bool': return true;
    case 'genre': return op === 'contains' ? '' : genres[0] ?? '';
    case 'library': return libraryId ?? '';
    case 'type': return 'movie';
    case 'resolution': return '1080p';
    case 'number': return field === 'addedDays' ? 30 : field === 'year' ? new Date().getFullYear() : field === 'rating' ? 7 : field === 'durationMin' ? 90 : 0;
    default: return '';
  }
}

/** Is the rule complete enough to send to the server? */
function ruleValid(r: SmartRule): boolean {
  const def = SMART_FIELDS[r.field];
  if (!def || !def.ops.includes(r.op)) return false;
  if (r.op === 'between') return Array.isArray(r.value) && r.value.every((n) => Number.isFinite(n));
  if (def.kind === 'number') return typeof r.value === 'number' && Number.isFinite(r.value);
  if (def.kind === 'bool') return typeof r.value === 'boolean';
  return typeof r.value === 'string' && r.value.trim() !== '';
}

const numOrNaN = (s: string) => (s.trim() === '' ? NaN : Number(s));

function RuleValue({ rule, onChange, genres }: { rule: SmartRule; onChange: (v: SmartRule['value']) => void; genres: string[] }) {
  const { libraries } = useApp();
  const def = SMART_FIELDS[rule.field];
  const aria = `${def.label} value`;
  if (rule.op === 'between') {
    const [a, b] = Array.isArray(rule.value) ? rule.value : [NaN, NaN];
    const show = (n: number) => (Number.isFinite(n) ? String(n) : '');
    return (
      <span className="smart-range">
        <input className="input input-sm" type="number" min={def.min} max={def.max} step={def.step} value={show(a)} onChange={(e) => onChange([numOrNaN(e.target.value), b])} aria-label={tr('web.smartListModal.labelFrom', { label: def.label })} />
        <span className="muted">{tr('web.smartListModal.and')}</span>
        <input className="input input-sm" type="number" min={def.min} max={def.max} step={def.step} value={show(b)} onChange={(e) => onChange([a, numOrNaN(e.target.value)])} aria-label={tr('web.smartListModal.to', { label: def.label })} />
        {def.unit && <span className="muted smart-unit">{def.unit}</span>}
      </span>
    );
  }
  switch (def.kind) {
    case 'bool':
      return (
        <select className="select input-sm" value={rule.value === false ? 'no' : 'yes'} onChange={(e) => onChange(e.target.value === 'yes')} aria-label={aria}>
          <option value="yes">{tr('web.match.yes')}</option>
          <option value="no">{tr('web.match.no')}</option>
        </select>
      );
    case 'genre':
      if (rule.op !== 'contains' && genres.length) {
        const v = String(rule.value ?? '');
        return (
          <select className="select input-sm" value={v} onChange={(e) => onChange(e.target.value)} aria-label={aria}>
            {!genres.includes(v) && <option value={v}>{v || tr('web.smartListModal.chooseAGenre')}</option>}
            {genres.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        );
      }
      return <input className="input input-sm" value={String(rule.value ?? '')} onChange={(e) => onChange(e.target.value)} placeholder={tr('admin.branding.genre')} aria-label={aria} />;
    case 'library':
      return (
        <select className="select input-sm" value={String(rule.value ?? '')} onChange={(e) => onChange(e.target.value)} aria-label={aria}>
          <option value="">{tr('admin.branding.chooseALibrary')}</option>
          {libraries.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      );
    case 'type':
      return (
        <select className="select input-sm" value={String(rule.value ?? 'movie')} onChange={(e) => onChange(e.target.value)} aria-label={aria}>
          {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
      );
    case 'resolution':
      return (
        <select className="select input-sm" value={String(rule.value ?? '1080p')} onChange={(e) => onChange(e.target.value)} aria-label={aria}>
          {RESOLUTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      );
    case 'number':
      return (
        <span className="smart-range">
          <input
            className="input input-sm"
            type="number"
            min={def.min}
            max={def.max}
            step={def.step}
            value={typeof rule.value === 'number' && Number.isFinite(rule.value) ? String(rule.value) : ''}
            onChange={(e) => onChange(numOrNaN(e.target.value))}
            aria-label={aria}
          />
          {def.unit && <span className="muted smart-unit">{rule.field === 'addedDays' && rule.op === 'gte' ? tr('web.smartListModal.daysAgo') : def.unit}</span>}
        </span>
      );
    default:
      return <input className="input input-sm" value={String(rule.value ?? '')} onChange={(e) => onChange(e.target.value)} placeholder={def.placeholder} aria-label={aria} />;
  }
}

const EMPTY_FILTER: SmartFilter = { match: 'all', rules: [], sort: 'addedAt', order: 'desc', limit: null };

/**
 * Rule builder for smart collections / playlists. Creates (POST /smart) or, with `item`, edits (PUT /smart/:id).
 */
export function SmartListModal({
  open, onClose, kind, item, onSaved,
}: { open: boolean; onClose: () => void; kind: 'collection' | 'playlist'; item?: Item | null; onSaved: (item: Item) => void }) {
  const toast = useToast();
  const genres = useAsync(async () => (open ? api.items.genres().catch(() => [] as string[]) : ([] as string[])), [open]);
  const genreList = genres.data ?? [];
  const [title, setTitle] = useState('');
  const [overview, setOverview] = useState('');
  const [filter, setFilter] = useState<SmartFilter>(EMPTY_FILTER);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<Paged<Item> | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(item?.title ?? '');
    setOverview(item?.overview ?? '');
    setFilter(item?.smart ? { ...EMPTY_FILTER, ...item.smart, rules: item.smart.rules.map((r) => ({ ...r })) } : { ...EMPTY_FILTER, rules: [{ field: 'addedDays', op: 'lte', value: 30 }] });
    setPreview(null);
    setPreviewError(null);
  }, [open, item]);

  const validRules = filter.rules.filter(ruleValid);
  const incomplete = filter.rules.length - validRules.length;
  const sendable: SmartFilter = useMemo(() => ({ ...filter, rules: validRules }), [JSON.stringify(filter)]); // eslint-disable-line react-hooks/exhaustive-deps
  const debouncedKey = useDebounced(open ? JSON.stringify(sendable) : '', 450);

  useEffect(() => {
    if (!open || !debouncedKey) return;
    const f = JSON.parse(debouncedKey) as SmartFilter;
    if (!f.rules.length) {
      setPreview(null);
      setPreviewError(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    api.smart
      .preview(f, 24)
      .then((p) => { if (!cancelled) { setPreview(p); setPreviewError(null); } })
      .catch((e) => { if (!cancelled) setPreviewError(errorMessage(e)); })
      .finally(() => { if (!cancelled) setPreviewLoading(false); });
    return () => { cancelled = true; };
  }, [debouncedKey, open]);

  const setRule = (i: number, r: Partial<SmartRule>) => setFilter((f) => ({ ...f, rules: f.rules.map((x, j) => (j === i ? { ...x, ...r } : x)) }));
  const changeField = (i: number, field: SmartRuleField) => {
    const op = SMART_FIELDS[field].ops[0];
    setRule(i, { field, op, value: defaultValue(field, op, genreList) });
  };
  const changeOp = (i: number, op: SmartRuleOp) => {
    const r = filter.rules[i];
    const wasRange = r.op === 'between';
    const isRange = op === 'between';
    const kindChanged = SMART_FIELDS[r.field].kind === 'genre' && (r.op === 'contains') !== (op === 'contains');
    setRule(i, { op, value: wasRange !== isRange || kindChanged ? defaultValue(r.field, op, genreList) : r.value });
  };
  const addRule = () => setFilter((f) => ({ ...f, rules: [...f.rules, { field: 'genre', op: 'is', value: defaultValue('genre', 'is', genreList) }] }));
  const removeRule = (i: number) => setFilter((f) => ({ ...f, rules: f.rules.filter((_, j) => j !== i) }));

  const canSave = title.trim() !== '' && validRules.length > 0 && incomplete === 0 && !saving;
  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      const saved = item
        ? await api.smart.update(item.id, { title: title.trim(), overview: overview.trim(), filter: sendable })
        : await api.smart.create({ kind, title: title.trim(), overview: overview.trim() || undefined, filter: sendable });
      toast.success(item ? tr('web.smartListModal.rulesUpdated') : tr('web.smartListModal.smartCreated', { kind }));
      onSaved(saved);
      onClose();
    } catch (e) {
      toast.error(e);
    } finally {
      setSaving(false);
    }
  };

  const noun = kind === 'collection' ? 'collection' : 'playlist';
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      className="smart-modal"
      title={item ? tr('web.smartListModal.editRules', { title: item.title }) : tr('web.smartListModal.newSmart', { noun })}
      footer={
        <>
          {incomplete > 0 && <span className="form-error smart-foot-msg">{tr('web.smartListModal.rulesNeedValue', { count: incomplete })}</span>}
          <button className="btn btn-ghost" onClick={onClose}>{tr('player.cancel')}</button>
          <button className="btn btn-primary" onClick={() => void save()} disabled={!canSave}>
            {saving ? <Spinner size={16} /> : <Icon name="check" size={16} />} {item ? tr('web.smartListModal.saveRules') : tr('web.smartListModal.createSmart', { noun })}
          </button>
        </>
      }
    >
      <div className="smart-layout">
        <div className="form-grid smart-form">
          <div className="form-row">
            <Field label={tr('admin.branding.title')}><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === 'collection' ? tr('web.smartListModal.recentlyAdded4k') : tr('web.smartListModal.unwatchedComedies')} autoFocus /></Field>
            <Field label={tr('web.smartListModal.description')}><input className="input" value={overview} onChange={(e) => setOverview(e.target.value)} placeholder={tr('web.sourceForm.optional')} /></Field>
          </div>

          <div className="smart-match">
            <span>{tr('web.smartListModal.includeItemsThatMatch')}</span>
            <select className="select input-sm" value={filter.match} onChange={(e) => setFilter({ ...filter, match: e.target.value as SmartFilter['match'] })} aria-label={tr('admin.guideAdmin.match')}>
              <option value="all">{tr('admin.backups.all')}</option>
              <option value="any">{tr('web.smartListModal.any')}</option>
            </select>
            <span>{tr('web.smartListModal.ofTheseRules')}</span>
          </div>

          <ul className="smart-rules">
            {filter.rules.map((r, i) => (
              <li key={i} className={`smart-rule ${ruleValid(r) ? '' : 'invalid'}`}>
                <select className="select input-sm" value={r.field} onChange={(e) => changeField(i, e.target.value as SmartRuleField)} aria-label={tr('web.smartListModal.field')}>
                  {FIELD_ORDER.map((f) => <option key={f} value={f}>{SMART_FIELDS[f].label}</option>)}
                </select>
                <select className="select input-sm" value={r.op} onChange={(e) => changeOp(i, e.target.value as SmartRuleOp)} aria-label={tr('web.smartListModal.operator')} disabled={SMART_FIELDS[r.field].ops.length < 2}>
                  {SMART_FIELDS[r.field].ops.map((op) => <option key={op} value={op}>{opLabel(r.field, op)}</option>)}
                </select>
                <div className="smart-value">
                  <RuleValue rule={r} genres={genreList} onChange={(value) => setRule(i, { value })} />
                </div>
                <button className="btn-icon" onClick={() => removeRule(i)} aria-label={tr('web.smartListModal.removeRule')} title={tr('web.smartListModal.removeRule')}><Icon name="trash" size={16} /></button>
              </li>
            ))}
          </ul>
          <div>
            <button className="btn btn-sm" onClick={addRule} disabled={filter.rules.length >= 25}><Icon name="plus" size={14} /> {tr('web.smartListModal.addRule')}</button>
          </div>

          <div className="form-row form-row-3">
            <Field label={tr('web.library.sortBy')}>
              <select className="select" value={filter.sort} onChange={(e) => setFilter({ ...filter, sort: e.target.value as ItemSort })}>
                {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </Field>
            <Field label={tr('web.smartListModal.order')}>
              <select className="select" value={filter.order} onChange={(e) => setFilter({ ...filter, order: e.target.value as SmartFilter['order'] })} disabled={filter.sort === 'random'}>
                <option value="desc">{tr('web.library.descending')}</option>
                <option value="asc">{tr('web.library.ascending')}</option>
              </select>
            </Field>
            <Field label={tr('admin.branding.limit')} hint={tr('web.smartListModal.emptyNoLimit')}>
              <input className="input" type="number" min={1} max={1000} value={filter.limit ?? ''} onChange={(e) => setFilter({ ...filter, limit: e.target.value ? Math.max(1, Math.min(1000, Math.round(Number(e.target.value)) || 1)) : null })} placeholder={tr('admin.serverSettings.noLimit')} />
            </Field>
          </div>
        </div>

        <section className="smart-preview" aria-live="polite">
          <h3 className="smart-preview-head">
            {tr('player.preview')}
            {preview && <span className="muted">{tr('web.itemDetail.items', { count: filter.limit ? Math.min(filter.limit, preview.total) : preview.total })}</span>}
            {previewLoading && <Spinner size={16} />}
          </h3>
          {!validRules.length ? (
            <p className="muted">{tr('web.smartListModal.addARuleTo')}</p>
          ) : previewError ? (
            <p className="form-error">{previewError}</p>
          ) : !preview ? (
            <div className="grid smart-preview-grid">{Array.from({ length: 6 }).map((_, i) => <CardSkeleton key={i} />)}</div>
          ) : !preview.items.length ? (
            <p className="muted">{tr('web.smartListModal.nothingMatchesTheseRules')}</p>
          ) : (
            <div className={`grid smart-preview-grid ${previewLoading ? 'dim' : ''}`}>
              {preview.items.map((it) => <PosterCard key={it.id} item={it} width="100%" shape="poster" showProgress={false} />)}
            </div>
          )}
        </section>
      </div>
    </Modal>
  );
}
