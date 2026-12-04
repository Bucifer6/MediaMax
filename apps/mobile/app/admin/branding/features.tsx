import { SettingSection } from '@/components/SettingRow';
import { AdminPage, SaveBar, SwitchField } from '@/admin/ui';
import { FEATURES } from '@/admin/branding/options';
import { Hint, useBrandingSlice } from '@/admin/branding/studio';
import { t as tr } from '@/i18n';

/** Server-wide feature switches every app follows (Live TV, DVR, music, requests…). */
export default function BrandingFeatures() {
  const s = useBrandingSlice(['features'] as const);
  const f = s.draft?.features;
  return (
    <AdminPage
      title={tr('admin.branding.features')}
      refreshing={s.q.refreshing}
      onRefresh={() => void s.q.refresh()}
      loading={!f && s.q.loading}
      error={!f ? s.q.error : null}
      onRetry={() => void s.q.refresh()}
      footer={<SaveBar dirty={s.dirty} saving={s.saving} onSave={() => void s.save()} onDiscard={s.discard} label={tr('admin.branding.publish')} />}
    >
      <Hint>{tr('admin.branding.everythingHereIsServed')}</Hint>
      {f ? (
        <SettingSection>
          {FEATURES().map((x) => (
            <SwitchField key={x.key} icon={x.icon} label={x.label} hint={x.hint} value={!!f[x.key]} onChange={(v) => s.set('features', { ...f, [x.key]: v })} />
          ))}
        </SettingSection>
      ) : null}
    </AdminPage>
  );
}
