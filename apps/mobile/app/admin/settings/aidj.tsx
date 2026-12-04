import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import type { AiDjSettings } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { playSample } from '@/admin/playSample';
import { ActionRow, Actions, AdminPage, Note, notify, SaveBar, SelectField, showError, SwitchField, TextField } from '@/admin/ui';
import { useSettingsForm } from '@/admin/useSettingsForm';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

/** Admin → Server settings → AI DJ: the DJ's own options and chain tests. Models and voices are in Admin → AI. */
export default function AdminAiDjSettings() {
  const t = useTheme();
  const admin = useAdminApi();
  const f = useSettingsForm();
  const [testing, setTesting] = useState<'llm' | 'tts' | null>(null);
  const v = f.draft?.aiDj;
  const set = (p: Partial<AiDjSettings>) => f.setDraft((d) => (d ? { ...d, aiDj: { ...d.aiDj, ...p } } : d));
  const test = async (kind: 'llm' | 'tts') => {
    setTesting(kind);
    try {
      const r = await admin.djAiTest(kind);
      if (kind === 'llm') notify(tr('admin.aiDjSettings.theModelAnsweredIn', { ms: r.ms ?? 0, value: r.usage?.max ? ` ${tr('admin.aiDjSettings.callsToday', { used: r.usage.used, max: r.usage.max })}` : '' }));
      else if (r.audioUrl) {
        playSample(admin.client, r.audioUrl);
        notify(tr('admin.aiDjSettings.playingATestLine'));
      }
    } catch (e) {
      showError(e);
    } finally {
      setTesting(null);
    }
  };
  return (
    <AdminPage
      title={tr('admin.serverSettings.aiDj')}
      loading={!v && !f.q.error}
      error={!v ? f.q.error : null}
      onRetry={() => void f.refresh()}
      refreshing={f.q.refreshing}
      onRefresh={() => void f.refresh()}
      footer={<SaveBar dirty={f.dirty} saving={f.saving} onSave={() => void f.save()} onDiscard={f.discard} />}
    >
      {v ? (
        <View style={{ gap: t.space.xs }}>
          <Note>{tr('admin.aiDjSettings.theAiDjTurns')}</Note>
          <SettingSection>
            <SwitchField label={tr('admin.aiDjSettings.enableTheAiDj')} hint={tr('admin.aiDjSettings.showsAskTheDj')} value={v.enabled} onChange={(enabled) => set({ enabled })} />
            <TextField label={tr('admin.aiDjSettings.hostName')} maxLength={40} autoCapitalize="words" value={v.hostName} onChange={(x) => set({ hostName: x || 'Max' })} />
            <SelectField<AiDjSettings['chattiness']>
              label={tr('admin.aiDjSettings.howOftenTheHost')}
              value={v.chattiness}
              options={[
                { value: 'rare', label: tr('admin.aiDjSettings.nowAndThenEvery') },
                { value: 'normal', label: tr('admin.aiDjSettings.regularlyEvery2ndSong') },
                { value: 'chatty', label: tr('admin.aiDjSettings.betweenEverySong') },
              ]}
              onChange={(chattiness) => set({ chattiness })}
            />
          </SettingSection>
          <SettingSection title={tr('admin.aiDjSettings.languageModelsAndVoices')}>
            <ActionRow icon="sparkles-outline" label={tr('admin.aiDjSettings.adminAi')} detail={`${tr('admin.aiDjSettings.bothAreOrderedFallback')} ${tr('admin.aiDjSettings.fallbackQuiet')}`} onPress={() => router.push('/admin/ai' as never)} />
          </SettingSection>
          <Actions>
            <Button icon="flash-outline" label={tr('admin.aiDjSettings.testTheModelChain')} size="sm" variant="secondary" loading={testing === 'llm'} disabled={!!testing} onPress={() => void test('llm')} />
            <Button icon="volume-high-outline" label={tr('admin.aiDjSettings.testTheVoiceChain')} size="sm" variant="secondary" loading={testing === 'tts'} disabled={!!testing} onPress={() => void test('tts')} />
          </Actions>
        </View>
      ) : null}
    </AdminPage>
  );
}
