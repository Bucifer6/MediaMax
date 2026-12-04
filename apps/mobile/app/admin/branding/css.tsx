import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { AdminPage, Note, SaveBar, TextField } from '@/admin/ui';
import { Hint, useBrandingSlice } from '@/admin/branding/studio';
import { t as tr } from '@/i18n';

/** Extra CSS injected into every web client after the theme (the phone apps ignore it). */
export default function BrandingCss() {
  const s = useBrandingSlice(['customCss'] as const);
  const d = s.draft;
  return (
    <AdminPage
      title={tr('admin.branding.customCss')}
      refreshing={s.q.refreshing}
      onRefresh={() => void s.q.refresh()}
      loading={!d && s.q.loading}
      error={!d ? s.q.error : null}
      onRetry={() => void s.q.refresh()}
      footer={<SaveBar dirty={s.dirty} saving={s.saving} onSave={() => void s.save()} onDiscard={s.discard} label={tr('admin.branding.publish')} />}
    >
      <Hint>
        {tr('admin.branding.injectedIntoEveryWeb')} var(--c-primary), var(--radius){tr('admin.branding.soYourCssFollows')}
      </Hint>
      <Note>{tr('app.admin.cssWebOnly')}</Note>
      {d ? (
        <SettingSection>
          <TextField label={tr('admin.branding.customCss')} value={d.customCss} onChange={(v) => s.set('customCss', v)} multiline mono placeholder={'/* Example */\n.hero-title { letter-spacing: -0.04em; }'} />
        </SettingSection>
      ) : null}
      <T variant="caption" tone="muted" selectable style={{ fontWeight: '400' }}>
        {tr('admin.branding.usefulSelectors')}: .rail .topbar .hero .hero-title .row-title .card .card-art .detail .player .login .login-card .miniplayer
      </T>
    </AdminPage>
  );
}
