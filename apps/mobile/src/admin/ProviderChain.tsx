/**
 * An ordered AI provider chain (language models or voices), as in the web admin's ProviderChainEditor: reorder with
 * up/down, enable/disable, edit, test (saved providers only), add from presets. Keys are write-only.
 */
import { useState } from 'react';
import { View } from 'react-native';
import type { AiLlmKind, AiLlmProvider, AiProviderHealth, AiTtsKind, AiTtsProvider } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { Button } from '@/components/Button';
import { SettingSection } from '@/components/SettingRow';
import { Sheet } from '@/components/Sheet';
import { T } from '@/components/Text';
import { moveItem } from './form';
import { groupLabel, healthTone, type ProviderGroup, type ProviderPreset } from './playback';
import { playSample } from './playSample';
import { ActionRow, Actions, Badge, Badges, Card, Note, notify, NumberField, SelectField, showError, SwitchField, TextField, type Choice } from './ui';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

type AnyProvider = AiLlmProvider | AiTtsProvider;
type Patch = Partial<Omit<AiLlmProvider, 'kind'> & Omit<AiTtsProvider, 'kind'>> & { kind?: AiLlmKind | AiTtsKind };

const LLM_KINDS = (): Choice<AiLlmKind>[] => [
  { value: 'openai', label: tr('admin.aiDjSettings.openaiCompatible') },
  { value: 'ollama', label: tr('admin.aiDjSettings.ollamaNative') },
  { value: 'anthropic', label: tr('admin.aiChain.anthropic') },
  { value: 'gemini', label: 'Gemini' },
];
const TTS_KINDS = (): Choice<AiTtsKind>[] => [
  { value: 'piper', label: tr('admin.aiDjSettings.piper') },
  { value: 'kokoro', label: tr('admin.aiDjSettings.kokoro') },
  { value: 'openai', label: tr('admin.aiDjSettings.openaiCompatible') },
  { value: 'elevenlabs', label: 'ElevenLabs' },
];

export function ProviderChain<P extends AnyProvider>({ kind, list, onChange, health, presets, savedIds }: {
  kind: 'llm' | 'tts';
  list: P[];
  onChange: (list: P[]) => void;
  health: AiProviderHealth[];
  presets: ProviderPreset<P>[];
  /** Providers already saved on the server (only those can be tested). */
  savedIds: Set<string>;
}) {
  const t = useTheme();
  const admin = useAdminApi();
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const set = (i: number, patch: Patch) => onChange(list.map((p, j) => (j === i ? ({ ...p, ...patch } as P) : p)));
  const kindLabel = (p: AnyProvider) => (kind === 'llm' ? LLM_KINDS() : TTS_KINDS()).find((k) => k.value === p.kind)?.label ?? p.kind;

  const test = async (p: P) => {
    setTesting(p.id);
    try {
      const r = await admin.aiTestProvider(kind, p.id);
      if (!r.ok) showError(new Error(`${p.name}: ${r.error ?? tr('admin.aiDjSettings.noReply')}`));
      else if (kind === 'tts' && r.sample) {
        playSample(admin.client, r.sample);
        notify(tr('admin.aiDjSettings.nameAnsweredInMs', { name: p.name, ms: r.ms }));
      } else notify(tr('admin.aiDjSettings.answeredInMs', { name: p.name, ms: r.ms, value: r.sample ? `: “${r.sample}”` : '' }));
    } catch (e) {
      showError(e);
    } finally {
      setTesting(null);
    }
  };

  return (
    <View style={{ gap: t.space.sm }}>
      {list.length === 0 ? <Note>{kind === 'llm' ? tr('admin.aiDjSettings.noLanguageModelEvery') : tr('admin.aiDjSettings.noServerVoiceEach')}</Note> : null}
      {list.map((p, i) => {
        const h = health.find((x) => x.id === p.id && x.kind === kind);
        const tone = healthTone(p, h);
        const isOpen = open === p.id;
        const tp = p as AiTtsProvider;
        const piper = kind === 'tts' && tp.kind === 'piper';
        return (
          <Card key={p.id} style={{ opacity: p.enabled ? 1 : 0.7 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.xs }}>
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: tone === 'ok' ? t.colors.success : tone === 'cooling' ? t.colors.warning : tone === 'error' ? t.colors.danger : t.colors.border }} />
              <T weight="700" style={{ flex: 1 }} numberOfLines={2}>
                {`${i + 1}. ${p.name}`}
              </T>
              <Button icon="arrow-up" size="sm" variant="ghost" disabled={i === 0} accessibilityLabel={tr('admin.branding.moveUp')} onPress={() => onChange(moveItem(list, i, -1))} />
              <Button icon="arrow-down" size="sm" variant="ghost" disabled={i === list.length - 1} accessibilityLabel={tr('admin.branding.moveDown')} onPress={() => onChange(moveItem(list, i, 1))} />
            </View>
            <T variant="small" tone="muted">
              {[kindLabel(p), p.model, h ? tr('admin.aiDjSettings.calls24H', { calls24h: h.calls24h }) : null].filter(Boolean).join(' · ')}
            </T>
            <Badges>
              {p.paid ? <Badge label={tr('admin.aiDjSettings.paid')} tone="warning" /> : null}
              {tone === 'ok' ? <Badge label={tr('admin.aiDjSettings.working')} tone="success" /> : null}
              {tone === 'cooling' && h?.cooldownUntil ? <Badge label={tr('admin.aiDjSettings.coolingDownUntil', { toLocaleTimeString: new Date(h.cooldownUntil).toLocaleTimeString() })} tone="warning" /> : null}
            </Badges>
            {(tone === 'error' || tone === 'cooling') && h?.lastError ? (
              <T variant="small" tone="danger">
                {`${h.lastError}${h.lastErrorAt ? ` · ${new Date(h.lastErrorAt).toLocaleString()}` : ''}`}
              </T>
            ) : null}
            <View style={{ marginHorizontal: -t.space.md }}>
              <SwitchField label={tr('admin.branding.enabled')} value={p.enabled} onChange={(enabled) => set(i, { enabled })} />
            </View>
            <Actions>
              <Button icon={isOpen ? 'chevron-up' : 'create-outline'} label={isOpen ? tr('common.done') : tr('common.edit')} size="sm" variant="secondary" onPress={() => setOpen(isOpen ? null : p.id)} />
              <Button
                icon={kind === 'llm' ? 'flash-outline' : 'volume-high-outline'}
                label={savedIds.has(p.id) ? tr('admin.serverSettings.test') : `${tr('admin.serverSettings.test')} ${tr('admin.aiDjSettings.saveFirst2')}`}
                size="sm"
                variant="secondary"
                loading={testing === p.id}
                disabled={!!testing || !savedIds.has(p.id)}
                onPress={() => void test(p)}
              />
              <Button icon="trash-outline" label={tr('item.remove')} size="sm" variant="ghost" onPress={() => onChange(list.filter((_, j) => j !== i))} />
            </Actions>
            {isOpen ? (
              <View style={{ marginHorizontal: -t.space.md }}>
                <SettingSection>
                  <TextField label={tr('settings.profiles.name')} maxLength={80} autoCapitalize="words" value={p.name} onChange={(name) => set(i, { name })} />
                  {kind === 'llm' ? (
                    <SelectField<AiLlmKind> label={tr('admin.aiDjSettings.apiType')} value={(p as AiLlmProvider).kind} options={LLM_KINDS()} onChange={(k) => set(i, { kind: k })} />
                  ) : (
                    <SelectField<AiTtsKind> label={tr('admin.aiDjSettings.apiType')} value={tp.kind} options={TTS_KINDS()} onChange={(k) => set(i, { kind: k })} />
                  )}
                  <TextField label={piper ? tr('admin.aiDjSettings.piperHttpServerUrl') : tr('settings.listenbrainz.apiUrl')} mono keyboardType="url" value={p.url} onChange={(url) => set(i, { url })} />
                  {!piper ? <TextField label={tr('admin.aiSettings.model')} mono value={p.model ?? ''} onChange={(model) => set(i, { model })} /> : null}
                  {kind === 'tts' && !piper ? <TextField label={tp.kind === 'elevenlabs' ? tr('admin.aiDjSettings.voiceId') : tr('settings.radioHost.voice')} mono value={tp.voice ?? ''} onChange={(voice) => set(i, { voice })} /> : null}
                  {piper && !tp.url ? (
                    <>
                      <TextField label={tr('admin.aiDjSettings.voiceModelOnnx')} hint={tr('admin.aiDjSettings.piperOnTheServers')} mono value={tp.voiceModel ?? ''} onChange={(x) => set(i, { voiceModel: x || null })} />
                      <NumberField label={tr('admin.aiDjSettings.speaker')} rules={{ min: 0, integer: true, nullable: true }} value={tp.speaker ?? null} onChange={(speaker) => set(i, { speaker })} />
                    </>
                  ) : null}
                  {!piper ? (
                    <TextField
                      label={tr('settings.security.apiKey')}
                      hint={p.hasKey ? tr('admin.aiDjSettings.aKeyIsStored') : tr('admin.aiDjSettings.onlyForHostedServices')}
                      placeholder={p.hasKey ? tr('admin.aiDjSettings.storedTypeToReplace') : tr('admin.aiDjSettings.notNeededForLocal')}
                      mono
                      secure
                      value={p.apiKey ?? ''}
                      onChange={(x) => set(i, { apiKey: x || undefined })}
                    />
                  ) : null}
                  {!piper && p.hasKey ? <ActionRow icon="trash-outline" label={tr('admin.aiDjSettings.removeStoredKey')} destructive chevron={false} onPress={() => set(i, { apiKey: '', hasKey: false })} /> : null}
                  <SwitchField label={tr('admin.aiDjSettings.paidService')} hint={tr('admin.aiDjSettings.shownAsPaidGive')} value={!!p.paid} onChange={(paid) => set(i, { paid })} />
                  <NumberField label={tr('admin.aiDjSettings.dailyCapCallsThis')} hint={tr('admin.aiDjSettings.overTheCapThe')} placeholder={tr('admin.aiDjSettings.noCap')} rules={{ min: 0, integer: true, nullable: true }} value={p.dailyCap ?? null} onChange={(dailyCap) => set(i, { dailyCap })} />
                </SettingSection>
              </View>
            ) : null}
          </Card>
        );
      })}
      <Actions>
        <Button icon="add" label={`${tr('admin.guideAdmin.add')} ${kind === 'llm' ? tr('admin.aiDjSettings.aLanguageModel') : tr('admin.aiDjSettings.aVoice')}`} size="sm" onPress={() => setAdding(true)} />
      </Actions>
      <Sheet visible={adding} onClose={() => setAdding(false)} title={kind === 'llm' ? tr('admin.aiDjSettings.aLanguageModel') : tr('admin.aiDjSettings.aVoice')}>
        <View style={{ marginHorizontal: -16 }}>
          {(['local', 'free', 'paid'] as ProviderGroup[]).map((g) => {
            const ps = presets.filter((p) => p.group === g);
            if (!ps.length) return null;
            return (
              <SettingSection key={g} title={groupLabel(g)}>
                {ps.map((p) => (
                  <ActionRow
                    key={p.id}
                    label={p.label}
                    detail={p.note}
                    onPress={() => {
                      const np = p.make();
                      onChange([...list, np]);
                      setOpen(np.id);
                      setAdding(false);
                    }}
                  />
                ))}
              </SettingSection>
            );
          })}
        </View>
      </Sheet>
    </View>
  );
}
