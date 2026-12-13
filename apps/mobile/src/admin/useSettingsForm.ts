import { useCallback, useEffect, useState } from 'react';
import type { ServerSettings } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { isDirty, topLevelPatch } from './form';
import { notify, showError } from './ui';
import { t as tr } from '@/i18n';

/**
 * Load the server settings into an editable draft and save only the top-level keys that changed
 * (PUT /settings merges top-level keys). Shared by every settings screen of the phone admin.
 */
export function useSettingsForm() {
  const admin = useAdminApi();
  const q = useQuery('admin:settings', () => admin.settings(), { staleMs: 0 });
  const [orig, setOrig] = useState<ServerSettings | null>(null);
  const [draft, setDraft] = useState<ServerSettings | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (q.data && !orig) {
      setOrig(q.data);
      setDraft(q.data);
    }
  }, [q.data, orig]);
  const dirty = isDirty(orig, draft);
  /** Resolves false when it failed (the error is already shown). */
  const save = useCallback(async (): Promise<boolean> => {
    if (!orig || !draft) return false;
    setSaving(true);
    try {
      const s = await admin.saveSettings(topLevelPatch(orig, draft));
      q.setData(() => s);
      setOrig(s);
      setDraft(s);
      invalidate('admin:settings');
      notify(tr('app.admin.allChangesSaved'));
      return true;
    } catch (e) {
      showError(e);
      return false;
    } finally {
      setSaving(false);
    }
  }, [admin, orig, draft, q]);
  const discard = useCallback(() => setDraft(orig), [orig]);
  const refresh = useCallback(async () => {
    await q.refresh();
  }, [q]);
  useEffect(() => {
    // A pull-to-refresh with nothing edited takes the fresh copy.
    if (q.data && orig && q.data !== orig && !dirty) {
      setOrig(q.data);
      setDraft(q.data);
    }
  }, [q.data]); // eslint-disable-line react-hooks/exhaustive-deps
  return { q, orig, draft, setDraft, dirty, saving, save, discard, refresh };
}
