import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Input } from '@/components/Input';
import { Screen, ScreenHeader } from '@/components/Screen';
import { SettingRow, SettingSection } from '@/components/SettingRow';
import { useStackBottomSpace } from '@/components/StackSpace';
import { EmptyState } from '@/components/States';
import { groupedSections } from '@/admin/nav';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

/** The admin home: every section, grouped like the web admin, with a filter. */
export default function AdminIndex() {
  const t = useTheme();
  const { info, server } = useSession();
  const bottom = useStackBottomSpace(t.space.xxl);
  const [q, setQ] = useState('');
  const groups = groupedSections(q);
  return (
    <Screen>
      <ScreenHeader title={tr('nav.admin')} subtitle={`${info?.name ?? server?.name ?? ''}${info?.version ? ` · v${info.version}` : ''}`} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, width: '100%', maxWidth: 900, alignSelf: 'center' }}>
        <View style={{ marginBottom: t.space.md }}>
          <Input icon="search" value={q} onChangeText={setQ} placeholder={tr('app.admin.filterSections')} autoCapitalize="none" autoCorrect={false} returnKeyType="search" clearButtonMode="while-editing" />
        </View>
        {groups.map((g) => (
          <SettingSection key={g.group} title={g.title}>
            {g.items.map((s) => (
              <SettingRow key={s.href} icon={s.icon} label={s.label} onPress={() => router.push(s.href as never)} />
            ))}
          </SettingSection>
        ))}
        {!groups.length ? <EmptyState icon="search" title={tr('app.admin.noSectionsMatch')} /> : null}
      </ScrollView>
    </Screen>
  );
}
