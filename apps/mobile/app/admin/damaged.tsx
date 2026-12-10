/**
 * Damaged tracks (server services/damaged.ts): what listeners reported from Now Playing (stutters, skips, won't play…)
 * plus, on "Find unreadable files", tracks whose files the scanner could not read. Select rows, then take them off the
 * list or delete them: a delete removes the files from the server's disk (asked first) and the tracks from the library.
 */
import { useState } from 'react';
import { View } from 'react-native';
import type { DamagedReport } from '@/api/types';
import { damagedReasonLabel } from '@/player/damaged';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { T } from '@/components/Text';
import { AdminPage, Badge, Card, confirmAction, Note, notify, showError } from '@/admin/ui';
import { useTheme } from '@/theme';
import { formatDate } from '@/utils/format';
import { t as tr } from '@/i18n';


const fmtSize = (n: number | null) => (n == null ? '' : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);

function Row({ r, selected, onToggle }: { r: DamagedReport; selected: boolean; onToggle: () => void }) {
  const t = useTheme();
  const by = r.item.grandparentTitle ?? r.item.parentTitle ?? '';
  return (
    <Card onPress={onToggle} accessibilityLabel={`${r.item.title}${by ? `, ${by}` : ''}, ${damagedReasonLabel(r.reason)}`}>
      <View style={{ flexDirection: 'row', gap: t.space.md, alignItems: 'flex-start' }}>
        <Icon name={selected ? 'checkbox' : 'square-outline'} size={22} color={selected ? t.colors.primary : t.colors.textMuted} />
        <View style={{ flex: 1, gap: 4 }}>
          <T weight="700" numberOfLines={2}>{r.item.title}</T>
          {by ? <T tone="muted" numberOfLines={1}>{by}</T> : null}
          <View style={{ flexDirection: 'row', gap: t.space.xs, flexWrap: 'wrap' }}>
            <Badge label={damagedReasonLabel(r.reason)} tone={r.reason === 'unreadable' ? 'danger' : 'warning'} />
          </View>
          {r.note ? <T variant="small">{r.note}</T> : null}
          <T variant="small" tone="muted">
            {r.reportedBy ? tr('app.damaged.reportedBy', { name: r.reportedBy, date: formatDate(r.reportedAt) }) : tr('app.damaged.foundByServer', { date: formatDate(r.reportedAt) })}
          </T>
          {r.files.map((f) => (
            <T key={f.path} variant="caption" tone="muted" selectable numberOfLines={2} style={{ fontFamily: 'monospace', fontWeight: '400' }}>
              {f.path}{f.size != null ? ` · ${fmtSize(f.size)}` : ''}
            </T>
          ))}
        </View>
      </View>
    </Card>
  );
}

export default function DamagedTracks() {
  const t = useTheme();
  const admin = useAdminApi();
  const q = useQuery('admin:damaged', () => admin.damaged(), { staleMs: 0 });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<'scan' | 'dismiss' | 'delete' | null>(null);
  const list = q.data ?? [];
  const chosen = list.filter((r) => sel.has(r.item.id));
  const toggle = (id: string) => setSel((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const allOn = list.length > 0 && chosen.length === list.length;

  const run = async (kind: 'scan' | 'dismiss' | 'delete', fn: () => Promise<void>) => {
    setBusy(kind);
    try {
      await fn();
      await q.refresh();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  };
  const scan = () => run('scan', async () => {
    const r = await admin.damagedScan();
    notify(tr('app.damaged.found', { count: r.added }));
  });
  const dismiss = () => run('dismiss', async () => {
    await admin.damagedDismiss(chosen.map((r) => r.item.id));
    setSel(new Set());
  });
  const remove = async () => {
    const files = chosen.reduce((n, r) => n + r.files.length, 0);
    const ok = await confirmAction(tr('app.damaged.deleteTitle', { count: chosen.length }), tr('app.damaged.deleteMessage', { count: files }), tr('app.damaged.delete'));
    if (!ok) return;
    await run('delete', async () => {
      const r = await admin.damagedDelete(chosen.map((x) => x.item.id));
      setSel(new Set(r.failed.map((f) => f.itemId)));
      if (r.failed.length) showError(r.failed.map((f) => `${f.title}: ${f.error}`).join('\n'), tr('app.damaged.someNotDeleted', { count: r.failed.length }));
      else notify(tr('app.damaged.deleted', { count: r.deleted.length }));
    });
  };

  return (
    <AdminPage
      title={tr('app.damaged.title')}
      subtitle={tr('app.damaged.subtitle')}
      loading={!q.data && !q.error}
      error={!q.data ? q.error : null}
      onRetry={() => void q.refresh()}
      refreshing={q.refreshing}
      onRefresh={() => void q.refresh()}
    >
      <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
        <Button label={tr('app.damaged.findUnreadable')} icon="search" variant="secondary" size="sm" loading={busy === 'scan'} disabled={!!busy} onPress={() => void scan()} />
        {list.length ? <Button label={allOn ? tr('app.damaged.selectNone') : tr('app.damaged.selectAll')} variant="ghost" size="sm" disabled={!!busy} onPress={() => setSel(allOn ? new Set() : new Set(list.map((r) => r.item.id)))} /> : null}
      </View>
      {!list.length && q.data ? <Note>{tr('app.damaged.empty')}</Note> : null}
      {list.map((r) => (
        <Row key={r.item.id} r={r} selected={sel.has(r.item.id)} onToggle={() => toggle(r.item.id)} />
      ))}
      {chosen.length ? (
        <View style={{ flexDirection: 'row', gap: t.space.sm, flexWrap: 'wrap' }}>
          <Button label={tr('app.damaged.deleteSelected', { count: chosen.length })} icon="trash-outline" variant="danger" loading={busy === 'delete'} disabled={!!busy} onPress={() => void remove()} />
          <Button label={tr('app.damaged.dismiss')} variant="ghost" loading={busy === 'dismiss'} disabled={!!busy} onPress={() => void dismiss()} />
        </View>
      ) : null}
      {list.length ? <Note tone="warning">{tr('app.damaged.deleteNote')}</Note> : null}
    </AdminPage>
  );
}
