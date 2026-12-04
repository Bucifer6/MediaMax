import { router } from 'expo-router';
import { SettingRow, SettingSection } from '@/components/SettingRow';
import { SETTINGS_TABS } from '@/admin/settings/tabs';
import { AdminPage } from '@/admin/ui';
import { t as tr } from '@/i18n';

/** Server settings: one row per tab of the web admin's settings page. */
export default function AdminSettingsIndex() {
  return (
    <AdminPage title={tr('admin.serverSettings.serverSettings')}>
      <SettingSection>
        {SETTINGS_TABS.map((s) => (
          <SettingRow key={s.id} icon={s.icon} label={s.label()} onPress={() => router.push(s.href as never)} />
        ))}
      </SettingSection>
    </AdminPage>
  );
}
