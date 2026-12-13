import { Redirect, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Share, View } from 'react-native';
import type { ServerSettings } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { T } from '@/components/Text';
import { SchemaForm, type SectionSpec } from '@/admin/SchemaForm';
import { ArrEditor } from '@/admin/settings/Arr';
import { oidcCallbackUrl, withSettingsDefaults } from '@/admin/settings/defaults';
import { MetadataSettingsScreen } from '@/admin/settings/Metadata';
import { NotificationAgentsEditor } from '@/admin/settings/NotificationAgents';
import { RequestsEditor } from '@/admin/settings/Requests';
import { cinemaSpec, dlnaSpec, dvrSpec, generalSpec, lastfmSpec, ratingsSpec, segmentsSpec, ssoSpec, traktSpec, trickplaySpec, type SpecContext } from '@/admin/settings/specs';
import { settingsTab, type SettingsTabId } from '@/admin/settings/tabs';
import { WebhooksEditor } from '@/admin/settings/Webhooks';
import { useSettingsForm } from '@/admin/useSettingsForm';
import { AdminPage, Card, notify, SaveBar, showError } from '@/admin/ui';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';

/** Tabs served by this screen (the rest have their own routes). */
const HERE: SettingsTabId[] = ['general', 'metadata', 'cinema', 'segments', 'ratings', 'dvr', 'requests', 'notifications', 'arr', 'sso', 'trickplay', 'trakt', 'lastfm', 'dlna', 'webhooks'];

export default function AdminSettingsTab() {
  const { tab } = useLocalSearchParams<{ tab: string }>();
  const info = settingsTab(tab);
  if (!info) return <Redirect href={'/admin/settings' as never} />;
  if (!HERE.includes(info.id)) return <Redirect href={info.href as never} />;
  if (info.id === 'metadata') return <MetadataSettingsScreen title={info.label()} />;
  return <SettingsTabForm id={info.id} title={info.label()} />;
}

function SettingsTabForm({ id, title }: { id: SettingsTabId; title: string }) {
  const t = useTheme();
  const admin = useAdminApi();
  const { server } = useSession();
  const f = useSettingsForm();
  const needUsers = id === 'dlna';
  const needLibs = id === 'cinema';
  const users = useQuery(needUsers ? 'admin:users' : 'admin:users:skip', () => (needUsers ? admin.users() : Promise.resolve([])));
  const libs = useQuery(needLibs ? 'admin:libraries' : 'admin:libraries:skip', () => (needLibs ? admin.libraries() : Promise.resolve([])));
  const [runningTp, setRunningTp] = useState(false);
  const ctx: SpecContext = { users: users.data ?? [], libraries: libs.data ?? [] };
  const value = f.draft ? withSettingsDefaults(f.draft) : null;
  // Keep defaults only for the keys actually edited, so a save sends just what changed.
  const onChange = (next: ServerSettings) => {
    const base = f.draft;
    if (!base || !value) return f.setDraft(next);
    const out = { ...next } as Record<string, unknown>;
    for (const k of Object.keys(out)) {
      if (out[k] !== (value as unknown as Record<string, unknown>)[k]) continue;
      if (k in base) out[k] = (base as unknown as Record<string, unknown>)[k];
      else delete out[k];
    }
    f.setDraft(out as unknown as ServerSettings);
  };

  const runTrickplay = async () => {
    setRunningTp(true);
    try {
      // A failed save has been reported already; generating with the old settings is not what was asked for.
      if (f.dirty && !(await f.save())) return;
      await admin.runTask('trickplay');
      notify(tr('admin.serverSettings.generatingScrubPreviewsFollow'));
    } catch (e) {
      showError(e);
    } finally {
      setRunningTp(false);
    }
  };

  const ssoCallback = (s: ServerSettings) => {
    const url = oidcCallbackUrl(s.publicUrl, server?.url ?? '');
    return (
      <Card>
        <T weight="700">{tr('admin.serverSettings.redirectUriToRegister')}</T>
        <T variant="small" selectable style={{ fontFamily: 'monospace' }}>
          {url}
        </T>
        <Button icon="share-outline" label={tr('app.admin.shareLink')} size="sm" variant="secondary" onPress={() => void Share.share({ message: url }).catch(() => undefined)} style={{ alignSelf: 'flex-start' }} />
        {!s.publicUrl ? (
          <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
            {tr('admin.serverSettings.setAPublicUrl')}
          </T>
        ) : null}
      </Card>
    );
  };

  const spec = (): SectionSpec<ServerSettings>[] | null => {
    switch (id) {
      case 'general':
        return generalSpec();
      case 'cinema':
        return cinemaSpec(ctx);
      case 'segments':
        return segmentsSpec();
      case 'ratings':
        return ratingsSpec();
      case 'dvr':
        return dvrSpec();
      case 'trickplay':
        return trickplaySpec();
      case 'trakt':
        return traktSpec();
      case 'lastfm':
        return lastfmSpec();
      case 'sso':
        return ssoSpec(ssoCallback);
      case 'dlna':
        return dlnaSpec(ctx);
      default:
        return null;
    }
  };

  const body = (v: ServerSettings) => {
    const sections = spec();
    if (sections) return <SchemaForm sections={sections} value={v} onChange={onChange} />;
    switch (id) {
      case 'requests':
        return <RequestsEditor value={v} onChange={onChange} />;
      case 'notifications':
        return <NotificationAgentsEditor value={v.notificationAgents ?? []} onChange={(notificationAgents) => onChange({ ...v, notificationAgents })} />;
      case 'arr':
        return <ArrEditor value={v.arr ?? []} onChange={(arr) => onChange({ ...v, arr })} publicUrl={v.publicUrl} />;
      case 'webhooks':
        return <WebhooksEditor value={v.webhooks} onChange={(webhooks) => onChange({ ...v, webhooks })} />;
      default:
        return null;
    }
  };

  return (
    <AdminPage
      title={title}
      subtitle={tr('admin.serverSettings.serverSettings')}
      loading={!value && !f.q.error}
      error={!value ? f.q.error : null}
      onRetry={() => void f.refresh()}
      refreshing={f.q.refreshing}
      onRefresh={() => void f.refresh()}
      footer={<SaveBar dirty={f.dirty} saving={f.saving} onSave={() => void f.save()} onDiscard={f.discard} />}
    >
      {value ? (
        <View style={{ gap: t.space.sm }}>
          {body(value)}
          {id === 'trickplay' ? (
            <Card>
              <T weight="700">{tr('admin.serverSettings.generateNow')}</T>
              <T variant="small" tone="muted">
                {`${tr('admin.serverSettings.runsTheGenerateScrub')}${f.dirty ? ` ${tr('admin.serverSettings.savesYourChangesFirst')}` : ''}.`}
              </T>
              <Button
                icon="play"
                label={tr('admin.serverSettings.runNow')}
                size="sm"
                variant="secondary"
                loading={runningTp}
                disabled={f.saving || !value.trickplay.enabled}
                onPress={() => void runTrickplay()}
                style={{ alignSelf: 'flex-start' }}
              />
              {!value.trickplay.enabled ? (
                <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                  {tr('admin.serverSettings.enableScrubPreviewsFirst')}
                </T>
              ) : null}
            </Card>
          ) : null}
        </View>
      ) : null}
    </AdminPage>
  );
}
