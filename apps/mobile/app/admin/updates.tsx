import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, View } from 'react-native';
import type { UpdateStatus } from '@/api/types';
import { ApiError } from '@/api/client';
import { useAdminApi } from '@/api/admin';
import { invalidate, useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { ProgressBar } from '@/components/ProgressBar';
import { SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { relativeTime } from '@/admin/format';
import { useServerComeback } from '@/admin/RestartBanner';
import { plainMarkdown } from '@/admin/system';
import { Actions, AdminPage, Badge, Badges, Body, Card, confirmAction, Heading, KeyValue, notify, showError, SwitchField } from '@/admin/ui';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { formatDate } from '@/utils/format';
import { t as tr } from '@/i18n';

const INSTALL_LABEL = (k: UpdateStatus['install']): string =>
  ({
    'windows-setup': tr('admin.updates.windowsSetupProgram'),
    'windows-portable': tr('admin.updates.windowsPortableZip'),
    linux: tr('admin.updates.linuxBinary'),
    macos: tr('admin.updates.macosApp'),
    docker: tr('admin.updates.dockerContainer'),
    source: tr('admin.updates.sourceCheckout'),
  })[k] ?? k;

function manualSteps(s: UpdateStatus): string | null {
  switch (s.install) {
    case 'docker':
      return tr('admin.updates.steps.docker');
    case 'linux':
      return tr('admin.updates.steps.linux');
    case 'macos':
      return tr('admin.updates.steps.macos');
    case 'windows-portable':
      return tr('admin.updates.steps.windows-portable');
    case 'source':
      return tr('admin.updates.steps.source');
    default:
      return s.manualSteps;
  }
}

/** Admin → Updates: version, check now, update now (waits for the new version), automatic checks. */
export default function AdminUpdates() {
  const t = useTheme();
  const admin = useAdminApi();
  const { socket } = useSession();
  const status = useQuery('admin:updates', () => admin.updates(), { staleMs: 0 });
  const settings = useQuery('admin:settings', () => admin.settings(), { staleMs: 0 });
  const notes = useQuery('admin:whats-new', () => admin.whatsNew().catch(() => null), { staleMs: 600000 });
  const [busy, setBusy] = useState<'check' | 'install' | null>(null);
  const [waitFor, setWaitFor] = useState<string | null>(null);
  const checkedOnce = useRef(false);
  const [phase, retry] = useServerComeback(!!waitFor, {
    version: waitFor,
    timeoutMs: 10 * 60000,
    onBack: () => {
      setWaitFor(null);
      notify(tr('app.admin.serverBackOnline'));
      void status.refresh();
      void notes.refresh();
    },
  });

  useEffect(
    () =>
      socket?.subscribe((ev) => {
        if (ev.type === 'update.status') status.setData(() => ev.status);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [socket],
  );
  // An automatic update (or one started elsewhere) began: wait for the new version too.
  useEffect(() => {
    if (status.data?.state === 'installing' && status.data.latest && status.data.latest.version !== waitFor) setWaitFor(status.data.latest.version);
  }, [status.data, waitFor]);
  // No check yet (new install, or automatic checks off): look once.
  useEffect(() => {
    if (status.data && !status.data.checkedAt && !checkedOnce.current) {
      checkedOnce.current = true;
      void admin
        .checkUpdates()
        .then((s) => status.setData(() => s))
        .catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.data]);

  const check = async () => {
    setBusy('check');
    try {
      const s = await admin.checkUpdates();
      status.setData(() => s);
      if (s.lastError) showError(new Error(s.lastError));
      else notify(s.updateAvailable ? tr('admin.updates.vibeIsAvailable', { version: s.latest?.version ?? '' }) : tr('admin.updates.vibeIsUpTo'));
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  };

  const install = async () => {
    const s = status.data;
    if (!s?.latest) return;
    const known = s.latest.version;
    const ok = await confirmAction(
      tr('admin.updates.updateToVibeVersion', { version: s.latest.version }),
      tr('admin.updates.vibeDownloadsTheNew') + (s.canAutoInstall ? '' : ` ${tr('admin.updates.trayAppNote')}`),
      tr('admin.updates.updateNow'),
      false,
    );
    if (!ok) return;
    setBusy('install');
    try {
      const r = await admin.installUpdate();
      status.setData(() => r);
      setWaitFor((r.latest ?? s.latest).version); // a newer one when the last check was old
    } catch (e) {
      // Setup may stop the server before the answer arrives.
      if (e instanceof ApiError && e.status === 0) setWaitFor((v) => v ?? known);
      else showError(e);
    } finally {
      setBusy(null);
    }
  };

  const saveUpdates = async (p: Partial<NonNullable<typeof settings.data>['updates']>, local?: Partial<UpdateStatus>) => {
    if (!settings.data) return;
    try {
      const next = await admin.saveSettings({ updates: { ...settings.data.updates, ...p } });
      settings.setData(() => next);
      invalidate('admin:settings');
      if (local) status.setData((s) => (s ? { ...s, ...local } : s));
    } catch (e) {
      showError(e);
    }
  };

  const s = status.data;
  return (
    <AdminPage
      title={tr('admin.updates.updates')}
      subtitle={tr('admin.updates.newVersionsOfVibe')}
      right={<Button icon="refresh" size="sm" variant="ghost" loading={busy === 'check' || s?.state === 'checking'} disabled={!!busy || (!!s && s.state !== 'idle')} accessibilityLabel={tr('admin.updates.checkNow')} onPress={() => void check()} />}
      refreshing={status.refreshing}
      onRefresh={() => void Promise.all([status.refresh(), settings.refresh(), notes.refresh()])}
    >
      <Body q={status}>
        {(s) => (
          <>
            {waitFor || s.state === 'installing' ? (
              <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', gap: t.space.sm, alignItems: 'center', padding: t.space.md, borderRadius: t.radius, backgroundColor: t.alpha(phase === 'stuck' ? t.colors.warning : t.colors.primary, 0.12) }}>
                {phase === 'stuck' ? <Icon name="alert-circle-outline" color={t.colors.warning} /> : <ActivityIndicator color={t.colors.primary} />}
                <View style={{ flex: 1, gap: 2 }}>
                  <T weight="700">{phase === 'stuck' ? tr('admin.updates.vibeHasntComeBack') : tr('admin.updates.installingVibeVersion', { version: s.latest?.version ?? '' })}</T>
                  <T variant="small" tone="muted">
                    {phase === 'stuck' ? tr('admin.updates.checkTheWindowsSetup') : tr('app.admin.waitingForServer')}
                  </T>
                </View>
                {phase === 'stuck' ? <Button label={tr('app.admin.checkAgain')} size="sm" variant="secondary" onPress={retry} /> : null}
              </View>
            ) : null}

            <Heading>{tr('admin.updates.version')}</Heading>
            <Card>
              <KeyValue label={tr('admin.updates.thisServer')} value={`${s.currentVersion} · ${INSTALL_LABEL(s.install)}`} />
              <KeyValue label={tr('admin.updates.latestRelease')} value={s.latest ? s.latest.version : tr('admin.updates.notCheckedYet')} />
              {s.latest ? (
                <Badges>
                  {s.latest.prerelease ? <Badge label={tr('admin.updates.preRelease')} tone="warning" /> : null}
                  {s.updateAvailable ? <Badge label={tr('admin.plugins.updateAvailable')} tone="primary" /> : <Badge label={tr('admin.plugins.upToDate')} tone="success" />}
                </Badges>
              ) : null}
              <KeyValue label={tr('admin.updates.lastChecked')} value={s.checkedAt ? relativeTime(s.checkedAt) : tr('settings.never')} />
              {s.lastError ? (
                <T variant="small" tone="danger">
                  {s.lastError}
                </T>
              ) : null}
              {s.updateAvailable && s.latest ? (
                <Actions>
                  {s.canSelfUpdate ? (
                    <Button
                      icon="download-outline"
                      label={`${tr('admin.updates.updateNowTo')} ${s.latest.version}`}
                      size="sm"
                      loading={s.state === 'downloading' || busy === 'install'}
                      disabled={!!busy || s.state !== 'idle' || !!waitFor}
                      onPress={() => void install()}
                    />
                  ) : null}
                  <Button icon="open-outline" label={tr('admin.updates.releasePage')} size="sm" variant="secondary" onPress={() => void Linking.openURL(s.latest!.url).catch(() => undefined)} />
                </Actions>
              ) : null}
              {s.state === 'downloading' ? (
                <View style={{ gap: 4 }}>
                  <ProgressBar value={s.progress ?? 0} />
                  <T variant="caption" tone="muted">
                    {tr('admin.updates.downloading')} {Math.round((s.progress ?? 0) * 100)}%
                  </T>
                </View>
              ) : null}
              {s.updateAvailable && !s.canSelfUpdate && s.manualSteps ? (
                <>
                  <T weight="700">{tr('admin.updates.howToUpdateThis')}</T>
                  <T variant="small" selectable>
                    {plainMarkdown(manualSteps(s) ?? '')}
                  </T>
                </>
              ) : null}
            </Card>

            {s.updateAvailable && s.latest?.notes ? (
              <>
                <Heading>{tr('admin.updates.whatsNewInName', { name: s.latest.name })}</Heading>
                <Card>
                  {s.latest.publishedAt ? (
                    <T variant="small" tone="muted">
                      {tr('item.released')} {formatDate(s.latest.publishedAt)}
                    </T>
                  ) : null}
                  <T variant="small" selectable>
                    {plainMarkdown(s.latest.notes)}
                  </T>
                </Card>
              </>
            ) : null}

            {notes.data ? (
              <>
                <Heading>{notes.data.title}</Heading>
                <Card>
                  <T variant="small" tone="muted">
                    {tr('admin.updates.installedNotes', { version: s.currentVersion })}
                  </T>
                  <T variant="small" selectable>
                    {plainMarkdown(notes.data.markdown)}
                  </T>
                </Card>
              </>
            ) : null}

            <Heading>{tr('admin.updates.checkingForUpdates')}</Heading>
            <SettingSection>
              <SwitchField label={tr('admin.updates.checkForNewVersions')} hint={tr('admin.updates.every12Hours')} value={s.autoCheck} disabled={!settings.data} onChange={(v) => void saveUpdates({ autoCheck: v }, { autoCheck: v })} />
              {s.install === 'windows-setup' ? (
                <SwitchField
                  label={tr('admin.updates.installUpdatesAutomatically')}
                  hint={s.canAutoInstall ? tr('admin.updates.whenANewVersion') : tr('admin.updates.availableAfterTheNext')}
                  value={s.autoInstall}
                  disabled={!settings.data || !s.autoCheck}
                  onChange={(v) => void saveUpdates({ autoInstall: v }, { autoInstall: v })}
                />
              ) : null}
              <SwitchField label={tr('admin.updates.includePreReleases')} hint={tr('admin.updates.offerTestVersionsFor')} value={!!settings.data?.updates.includePrereleases} disabled={!settings.data} onChange={(v) => void saveUpdates({ includePrereleases: v })} />
            </SettingSection>
          </>
        )}
      </Body>
    </AdminPage>
  );
}
