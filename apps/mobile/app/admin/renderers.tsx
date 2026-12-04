import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { ManualRendererRequest, RendererAdminView, RendererPlayState, RendererSettings } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { RENDERER_ICON, RENDERER_KIND_LABEL } from '@/cast/renderers';
import { isDirty } from '@/admin/form';
import { relativeTime } from '@/admin/format';
import { Actions, AdminPage, Badge, Badges, Body, Card, confirmAction, Heading, Note, notify, NumberField, SaveBar, SelectField, showError, SwitchField, TextField } from '@/admin/ui';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

const PLAY_STATE_LABEL: Record<RendererPlayState, () => string> = {
  idle: () => tr('admin.storage.idle'),
  buffering: () => tr('admin.overview.stateBuffering'),
  playing: () => tr('admin.overview.statePlaying'),
  paused: () => tr('player.paused'),
  stopped: () => tr('admin.network.stopped'),
};
const EMPTY_FORM: ManualRendererRequest = { kind: 'kodi', host: '', port: 8080, username: '', password: '', descriptionUrl: '', name: '' };

/** Admin → Play to devices: DLNA / Sonos / Kodi renderers the server can send media to. */
export default function AdminRenderers() {
  const t = useTheme();
  const admin = useAdminApi();
  const q = useQuery('admin:renderers', () => admin.renderersAdmin(), { staleMs: 0 });
  const [s, setS] = useState<RendererSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<ManualRendererRequest>(EMPTY_FORM);
  useEffect(() => {
    if (q.data) setS(q.data.settings);
  }, [q.data]);
  const v = q.data;
  const dirty = isDirty(v?.settings, s);
  const apply = (next: RendererAdminView) => {
    q.setData(() => next);
    setS(next.settings);
  };
  const save = async () => {
    if (!s) return;
    setSaving(true);
    try {
      apply(await admin.saveRendererSettings({ ...s, streamBaseUrl: s.streamBaseUrl?.trim() || null }));
      notify(tr('admin.renderers.playToSettingsSaved'));
    } catch (e) {
      showError(e);
    } finally {
      setSaving(false);
    }
  };
  const search = async () => {
    setSearching(true);
    try {
      await admin.discoverRenderers();
      apply(await admin.renderersAdmin());
    } catch (e) {
      showError(e);
    } finally {
      setSearching(false);
    }
  };
  const add = async () => {
    setAdding(true);
    try {
      const body: ManualRendererRequest =
        form.kind === 'kodi'
          ? { kind: 'kodi', host: form.host?.trim(), port: Number(form.port) || 8080, username: form.username?.trim() || undefined, password: form.password || undefined, name: form.name?.trim() || undefined }
          : { kind: 'dlna', descriptionUrl: form.descriptionUrl?.trim(), name: form.name?.trim() || undefined };
      apply(await admin.addRenderer(body));
      setForm({ ...form, host: '', password: '', descriptionUrl: '', name: '' });
      notify(tr('admin.renderers.deviceAdded'));
    } catch (e) {
      showError(e);
    } finally {
      setAdding(false);
    }
  };
  const remove = async (id: string, name: string) => {
    if (!(await confirmAction(tr('admin.arrSettings.removeName', { name }), undefined, tr('item.remove')))) return;
    try {
      apply(await admin.removeRenderer(id));
    } catch (e) {
      showError(e);
    }
  };
  const kodi = form.kind === 'kodi';
  return (
    <AdminPage
      title={tr('admin.renderers.playToDevices')}
      subtitle={tr('admin.renderers.sendMoviesShowsAnd')}
      refreshing={q.refreshing}
      onRefresh={() => void q.refresh()}
      footer={s ? <SaveBar dirty={dirty} saving={saving} onSave={() => void save()} onDiscard={() => v && setS(v.settings)} /> : undefined}
    >
      <Body q={q}>
        {(view) =>
          s ? (
            <View style={{ gap: t.space.xs }}>
              <SettingSection title={tr('nav.settings')}>
                <SwitchField label={tr('admin.renderers.enablePlayToDevices')} hint={tr('admin.renderers.findDlnaUpnpTvs')} value={s.enabled} onChange={(enabled) => setS({ ...s, enabled })} />
                <SwitchField label={tr('admin.renderers.findKodiAutomaticallyMdns')} hint={tr('admin.renderers.kodiAnnouncesItsRemote')} disabled={!s.enabled} value={s.mdns} onChange={(mdns) => setS({ ...s, mdns })} />
                <TextField
                  label={tr('admin.renderers.streamAddressForDevices')}
                  hint={tr('admin.renderers.devicesFetchStreamsFrom')}
                  placeholder="http://192.168.1.10:8484"
                  keyboardType="url"
                  editable={s.enabled}
                  value={s.streamBaseUrl ?? ''}
                  onChange={(streamBaseUrl) => setS({ ...s, streamBaseUrl })}
                />
                <SwitchField label={tr('admin.renderers.allowDevicesOutsidePrivate')} hint={tr('admin.renderers.offRecommendedManuallyAdded')} disabled={!s.enabled} value={s.allowPublicHosts} onChange={(allowPublicHosts) => setS({ ...s, allowPublicHosts })} />
              </SettingSection>

              <Heading right={<Button icon="refresh" label={tr('admin.renderers.searchNetwork')} size="sm" variant="secondary" loading={searching} disabled={!s.enabled || dirty} onPress={() => void search()} />}>{tr('settings.devices')}</Heading>
              <Note>
                {`${view.lastDiscoveryAt ? tr('admin.renderers.lastSearched', { value: relativeTime(view.lastDiscoveryAt) }) : tr('admin.renderers.notSearchedYet')} ${tr('admin.renderers.discoveryUsesSsdp')}${s.mdns ? ` ${tr('admin.renderers.andMdns')}` : ''} ${tr('admin.renderers.andOnlyWorksWhen')}`}
              </Note>
              {view.renderers.length ? (
                view.renderers.map((r) => (
                  <Card key={r.id}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                      <Icon name={RENDERER_ICON[r.kind]} size={22} color={t.colors.primary} />
                      <View style={{ flex: 1 }}>
                        <T weight="700" numberOfLines={1}>
                          {r.name}
                        </T>
                        <T variant="small" tone="muted" numberOfLines={2}>
                          {[RENDERER_KIND_LABEL[r.kind], r.manufacturer === RENDERER_KIND_LABEL[r.kind] ? null : r.manufacturer, r.model, r.host].filter(Boolean).join(' · ')}
                        </T>
                      </View>
                      {r.manual && view.manual.some((m) => m.id === r.id) ? (
                        <Button icon="trash-outline" size="sm" variant="ghost" accessibilityLabel={tr('admin.arrSettings.removeName', { name: r.name })} onPress={() => void remove(r.id, r.name)} />
                      ) : null}
                    </View>
                    <Badges>
                      {r.nowPlaying ? <Badge label={`${PLAY_STATE_LABEL[r.nowPlaying.state]?.() ?? r.nowPlaying.state} · ${r.nowPlaying.userName}`} tone="primary" /> : null}
                      {!r.supportsVideo ? <Badge label={tr('admin.renderers.audioOnly')} /> : null}
                      {r.manual ? <Badge label={tr('admin.renderers.addedManually')} tone="primary" /> : <Badge label={r.online ? tr('admin.renderers.found') : tr('admin.renderers.notSeenRecently')} tone={r.online ? 'success' : 'muted'} />}
                    </Badges>
                  </Card>
                ))
              ) : (
                <Note>{tr('admin.renderers.noDevicesFoundYet')}</Note>
              )}

              <SettingSection title={tr('admin.renderers.addADeviceManually')}>
                <SelectField<'kodi' | 'dlna'>
                  label={tr('web.requests.type')}
                  value={form.kind}
                  options={[
                    { value: 'kodi', label: tr('admin.renderers.kodiJsonRpc') },
                    { value: 'dlna', label: tr('admin.renderers.dlnaUpnpRendererOr') },
                  ]}
                  onChange={(kind) => setForm({ ...form, kind })}
                />
                <TextField label={tr('admin.renderers.nameOptional')} placeholder={kodi ? tr('admin.renderers.livingRoomKodi') : tr('admin.renderers.bedroomTv')} autoCapitalize="words" value={form.name ?? ''} onChange={(name) => setForm({ ...form, name })} />
                {kodi ? (
                  <>
                    <TextField label={tr('admin.renderers.hostOrIpAddress')} hint={tr('admin.renderers.inKodiSettingsServices')} placeholder="192.168.1.30" keyboardType="url" value={form.host ?? ''} onChange={(host) => setForm({ ...form, host })} />
                    <NumberField label={tr('admin.renderers.port')} rules={{ min: 1, max: 65535, integer: true }} value={form.port ?? 8080} onChange={(port) => setForm({ ...form, port: port ?? 8080 })} />
                    <TextField label={tr('settings.security.username')} placeholder="kodi" value={form.username ?? ''} onChange={(username) => setForm({ ...form, username })} />
                    <TextField label={tr('settings.password')} secure value={form.password ?? ''} onChange={(password) => setForm({ ...form, password })} />
                  </>
                ) : (
                  <TextField
                    label={tr('web.sourceForm.deviceDescriptionUrl')}
                    hint={tr('admin.renderers.theLocationTheDevice')}
                    placeholder="http://192.168.1.20:1400/xml/device_description.xml"
                    keyboardType="url"
                    mono
                    value={form.descriptionUrl ?? ''}
                    onChange={(descriptionUrl) => setForm({ ...form, descriptionUrl })}
                  />
                )}
              </SettingSection>
              <Actions>
                <Button icon="add" label={tr('admin.renderers.addDevice')} size="sm" loading={adding} disabled={!s.enabled || (kodi ? !form.host?.trim() : !form.descriptionUrl?.trim())} onPress={() => void add()} />
              </Actions>

              <Heading>{tr('admin.renderers.howStreamsReachDevices')}</Heading>
              <Note>{tr('admin.renderers.tvsAndSpeakersCant')}</Note>
            </View>
          ) : null
        }
      </Body>
    </AdminPage>
  );
}
