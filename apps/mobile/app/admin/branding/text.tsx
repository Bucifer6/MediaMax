import { SettingSection } from '@/components/SettingRow';
import { AdminPage, SaveBar, TextField } from '@/admin/ui';
import { useBrandingSlice } from '@/admin/branding/studio';
import { t as tr } from '@/i18n';

const KEYS = ['serverName', 'tagline', 'loginMessage', 'footerText', 'supportUrl'] as const;

/** Server name, tagline, sign-in message, footer and support link. */
export default function BrandingText() {
  const s = useBrandingSlice(KEYS);
  const d = s.draft;
  return (
    <AdminPage
      title={tr('admin.branding.text')}
      refreshing={s.q.refreshing}
      onRefresh={() => void s.q.refresh()}
      loading={!d && s.q.loading}
      error={!d ? s.q.error : null}
      onRetry={() => void s.q.refresh()}
      footer={<SaveBar dirty={s.dirty} saving={s.saving} onSave={() => void s.save((x) => ({ ...x, serverName: x.serverName.trim(), supportUrl: x.supportUrl?.trim() || null }))} onDiscard={s.discard} label={tr('admin.branding.publish')} />}
    >
      {d ? (
        <SettingSection>
          <TextField label={tr('admin.branding.serverName')} value={d.serverName} onChange={(v) => s.set('serverName', v)} autoCapitalize="words" maxLength={80} />
          <TextField label={tr('admin.branding.tagline')} value={d.tagline} onChange={(v) => s.set('tagline', v)} autoCapitalize="sentences" maxLength={160} />
          <TextField label={tr('admin.branding.loginMessage')} hint={tr('admin.branding.shownOnTheSign')} value={d.loginMessage} onChange={(v) => s.set('loginMessage', v)} multiline autoCapitalize="sentences" />
          <TextField label={tr('admin.branding.footerText')} value={d.footerText} onChange={(v) => s.set('footerText', v)} autoCapitalize="sentences" />
          <TextField label={tr('admin.branding.supportUrl')} value={d.supportUrl ?? ''} onChange={(v) => s.set('supportUrl', v || null)} keyboardType="url" placeholder="https://…" />
        </SettingSection>
      ) : null}
    </AdminPage>
  );
}
