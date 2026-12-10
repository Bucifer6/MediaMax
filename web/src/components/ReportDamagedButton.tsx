/**
 * One-tap "Report damaged" on Now Playing (server services/damaged.ts): the track goes on the damaged list that admins
 * clean up under Admin > Damaged tracks. Lit once reported (asked once per track; the server keeps one report each).
 */
import { useEffect, useState } from 'react';
import { http } from '../api/client';
import { useToast } from '../state/toast';
import { Icon } from './Icon';
import { t as tr } from '../i18n';

export function ReportDamagedButton({ itemId, className }: { itemId: string; className?: string }) {
  const toast = useToast();
  const [reported, setReported] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setReported(false);
    let live = true;
    http.get<{ reported: boolean }>(`/items/${encodeURIComponent(itemId)}/damaged`).then((r) => live && setReported(r.reported)).catch(() => {});
    return () => {
      live = false;
    };
  }, [itemId]);
  const report = async () => {
    if (reported || busy) return;
    setBusy(true);
    try {
      await http.post(`/items/${encodeURIComponent(itemId)}/damaged`, {});
      setReported(true);
      toast.success(tr('app.damaged.thanks'));
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const label = reported ? tr('app.damaged.reported') : tr('app.damaged.report');
  return (
    <button type="button" className={`btn-icon ${reported ? 'active' : ''} ${className ?? ''}`} onClick={() => void report()} disabled={busy} aria-pressed={reported} aria-label={label} title={label}>
      <Icon name="flag" size={18} />
    </button>
  );
}
