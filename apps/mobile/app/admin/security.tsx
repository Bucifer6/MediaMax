import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import type { SecurityCount, SecurityDashboardSettings, SecurityOverview } from '@/api/types';
import { useAdminApi } from '@/api/admin';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Icon, type IconName } from '@/components/Icon';
import { SettingSection } from '@/components/SettingRow';
import { Sheet } from '@/components/Sheet';
import { T } from '@/components/Text';
import { relativeTime } from '@/admin/format';
import { activeBanCount, BAN_DURATIONS, barHeights, durationLabel, errorRate, parseBanDuration, scenarioLabel } from '@/admin/system';
import { Actions, AdminPage, Badge, Badges, Body, Card, confirmAction, Heading, notify, SelectField, showError, TextField, type Tone } from '@/admin/ui';
import { useTheme } from '@/theme';
import { formatBytes } from '@/utils/format';
import { t as tr } from '@/i18n';

const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });
const REASON = (k: string | null | undefined): string | undefined =>
  ({ password: tr('admin.security.wrongPassword'), pin: tr('admin.security.wrongPin'), totp: tr('admin.security.wrong2faCode'), api_key: tr('admin.security.badApiKey'), subsonic: tr('admin.security.musicAppLogin') } as Record<string, string>)[k ?? ''];
type BanTool = 'crowdsec' | 'fail2ban';

function banDurationText(d: string) {
  const p = parseBanDuration(d);
  if (!p) return d;
  return p.unit === 'hours' ? tr('app.admin.hoursCount', { count: p.count }) : tr('admin.aiSettings.days', { count: p.count });
}

/** 24 hourly bars, oldest first. */
function Bars({ data, label, color }: { data: number[]; label: string; color: string }) {
  const t = useTheme();
  const h = barHeights(data);
  return (
    <View accessible accessibilityLabel={tr('admin.security.labelReduceInThe', { label, reduce: data.reduce((a, b) => a + b, 0) })} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 56 }}>
      {h.map((v, i) => (
        <View key={i} style={{ flex: 1, height: `${v * 100}%`, borderRadius: 2, backgroundColor: v > 0.02 ? color : t.alpha(color, 0.25) }} />
      ))}
    </View>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: string | number; sub?: string; tone?: Tone }) {
  const t = useTheme();
  const c = !tone || tone === 'muted' ? t.colors.text : tone === 'primary' ? t.colors.primary : t.colors[tone];
  return (
    <View style={{ flexGrow: 1, flexBasis: '45%', padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.surface, gap: 2 }}>
      <T variant="caption" tone="muted">
        {label}
      </T>
      <T variant="heading" weight="800" color={c}>
        {String(value)}
      </T>
      {sub ? (
        <T variant="caption" tone="muted" style={{ fontWeight: '400' }} numberOfLines={2}>
          {sub}
        </T>
      ) : null}
    </View>
  );
}

function IpRows({ rows, onBan, empty, extraLabel }: { rows: SecurityCount[]; onBan?: (ip: string) => void; empty: string; extraLabel?: string }) {
  const t = useTheme();
  if (!rows.length)
    return (
      <T variant="small" tone="muted">
        {empty}
      </T>
    );
  return (
    <View style={{ gap: 4 }}>
      {rows.map((r) => (
        <View key={r.key} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, minHeight: 36 }}>
          <View style={{ flex: 1 }}>
            <T variant="small" selectable style={{ fontFamily: MONO }} numberOfLines={1}>
              {r.key}
            </T>
            {extraLabel && r.extra ? (
              <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                {extraLabel}: {r.extra}
              </T>
            ) : null}
          </View>
          <T variant="small" weight="700">
            {r.count}
          </T>
          {onBan ? <Button icon="lock-closed-outline" label={tr('admin.security.ban')} size="sm" variant="ghost" onPress={() => onBan(r.key)} /> : null}
        </View>
      ))}
    </View>
  );
}

function SectionCard({ icon, title, children }: { icon: IconName; title: string; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
        <Icon name={icon} size={18} color={t.colors.primary} />
        <T weight="700" style={{ flex: 1 }}>
          {title}
        </T>
      </View>
      {children}
    </Card>
  );
}

function NotConnected({ what, hint }: { what: string; hint: string }) {
  return (
    <T variant="small" tone="muted">
      {what} {tr('admin.security.isntConnected')} {hint}
    </T>
  );
}

function Fold({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button icon={open ? 'chevron-up' : 'chevron-down'} label={label} size="sm" variant="ghost" onPress={() => setOpen((o) => !o)} />
      {open ? children : null}
    </>
  );
}

/** Admin → Security: sign-in failures, reverse-proxy traffic, CrowdSec and fail2ban bans. */
export default function AdminSecurity() {
  const t = useTheme();
  const admin = useAdminApi();
  const q = useQuery('admin:security', () => admin.security(), { staleMs: 0 });
  const [busy, setBusy] = useState(false);
  const [banIp, setBanIp] = useState<string | null>(null);
  const [connections, setConnections] = useState(false);

  const reload = async (refresh = false) => {
    setBusy(true);
    try {
      const d = await admin.security(refresh);
      q.setData(() => d);
    } catch (e) {
      if (refresh) showError(e);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    const id = setInterval(() => void reload(), 30000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const unban = async (ip: string, tool?: BanTool, jail?: string) => {
    const msg = tool ? tr('admin.security.removesThe', { value: tool === 'crowdsec' ? tr('admin.security.crowdsecDecision') : tr('admin.security.fail2banBanIn', { jail: jail ?? '' }) }) : tr('admin.security.removesItFromCrowdsec');
    if (!(await confirmAction(tr('admin.security.unbanIp', { ip }), msg, tr('admin.security.unban')))) return;
    try {
      const r = await admin.unban({ ip, tool, jail });
      notify(r.removedFrom.length ? tr('admin.security.unbannedFrom', { value: r.removedFrom.join(', ') }) : tr('admin.security.wasntBanned', { ip }));
      void reload(true);
    } catch (e) {
      showError(e);
    }
  };

  const canBan = !!(q.data?.crowdsec?.ok || q.data?.fail2ban?.ok);
  return (
    <AdminPage
      title={tr('settings.security')}
      subtitle={tr('admin.security.signInAttemptsYour')}
      right={<Button icon="settings-outline" size="sm" variant="ghost" accessibilityLabel={tr('admin.security.connections')} onPress={() => setConnections(true)} />}
      refreshing={busy}
      onRefresh={() => void reload(true)}
    >
      <Body q={q}>
        {(d: SecurityOverview) => {
          const bans = activeBanCount(d);
          const rate = errorRate(d.proxy);
          const onBan = canBan ? (ip: string) => setBanIp(ip) : undefined;
          return (
            <>
              {canBan ? (
                <Actions>
                  <Button icon="lock-closed-outline" label={tr('admin.security.banAnAddress')} size="sm" onPress={() => setBanIp('')} />
                </Actions>
              ) : null}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
                <Tile
                  label={tr('admin.security.failedSignIns24')}
                  value={d.signIns.failures24h}
                  sub={tr('admin.security.thisWeekSuccessful', { failures7d: d.signIns.failures7d, successes24h: d.signIns.successes24h })}
                  tone={d.signIns.failures24h > 50 ? 'danger' : d.signIns.failures24h > 10 ? 'warning' : 'success'}
                />
                <Tile label={tr('admin.security.accountsLocked24H')} value={d.signIns.lockouts24h} tone={d.signIns.lockouts24h ? 'warning' : 'success'} />
                <Tile label={tr('admin.security.activeBans')} value={bans ?? '—'} sub={[d.crowdsec && 'CrowdSec', d.fail2ban && 'fail2ban'].filter(Boolean).join(' + ') || tr('admin.security.noBanToolConnected')} />
                {d.proxy ? (
                  <Tile
                    label={tr('admin.security.requests24H', { value: d.proxy.kind === 'caddy' ? tr('admin.security.caddy') : tr('admin.security.nginx') })}
                    value={d.proxy.requests24h.toLocaleString()}
                    sub={tr('admin.security.errors', { value: (rate * 100).toFixed(1), value2: formatBytes(d.proxy.bytes24h) })}
                    tone={rate > 0.2 ? 'warning' : 'success'}
                  />
                ) : null}
                {d.certificate ? (
                  <Tile
                    label={tr('admin.security.httpsCertificate')}
                    value={d.certificate.daysLeft != null ? tr('admin.security.daysLeft', { count: d.certificate.daysLeft }) : tr('admin.security.error')}
                    sub={d.certificate.ok ? `${d.certificate.host} · ${d.certificate.issuer ?? ''}` : d.certificate.error ?? ''}
                    tone={!d.certificate.ok || (d.certificate.daysLeft ?? 0) < 7 ? 'danger' : (d.certificate.daysLeft ?? 0) < 20 ? 'warning' : 'success'}
                  />
                ) : null}
              </View>

              <SectionCard icon="shield-outline" title={tr('admin.security.signInAttempts')}>
                <Bars data={d.signIns.hourly} label={tr('admin.security.failedSignInsPer')} color={t.colors.danger} />
                <Badges>
                  {d.signIns.byReason.map((r) => (
                    <Badge key={r.key} label={`${REASON(r.key) ?? r.key}: ${r.count}`} />
                  ))}
                </Badges>
                <T weight="600">{tr('admin.security.topAddresses24H')}</T>
                <IpRows rows={d.signIns.topIps} onBan={onBan} empty={tr('admin.security.noFailedSignIns')} />
                {d.signIns.topUsers.length ? (
                  <>
                    <T weight="600">{tr('admin.security.targetedAccounts')}</T>
                    <T variant="small">{d.signIns.topUsers.map((u) => `${u.key} (${u.count})`).join(' · ')}</T>
                  </>
                ) : null}
                {d.signIns.recent.length ? (
                  <Fold label={tr('admin.security.recentEvents')}>
                    {d.signIns.recent.map((e, i) => (
                      <View key={i} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                        <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                          {relativeTime(e.at)}
                        </T>
                        <Badge label={e.event === 'AUTH_LOCKED' ? tr('web.itemModals.locked') : REASON(e.reason) ?? tr('admin.serverImport.failed')} tone={e.event === 'AUTH_LOCKED' ? 'warning' : 'danger'} />
                        <T variant="caption" selectable style={{ fontFamily: MONO, fontWeight: '400' }}>
                          {e.ip}
                          {e.user ? ` · ${e.user}` : ''}
                        </T>
                      </View>
                    ))}
                  </Fold>
                ) : null}
              </SectionCard>

              <SectionCard icon="globe-outline" title={tr('admin.security.reverseProxy')}>
                {!d.proxy ? (
                  <NotConnected what={tr('admin.security.theProxysAccessLog')} hint={tr('admin.security.installedWithDeployInstall')} />
                ) : !d.proxy.ok ? (
                  <T variant="small" tone="danger">
                    {d.proxy.error}
                  </T>
                ) : (
                  <>
                    <T variant="small" tone="muted">
                      {d.proxy.kind === 'caddy' ? tr('admin.security.caddy') : tr('admin.security.nginx')} {tr('admin.security.lastRequest')} {d.proxy.lastRequestAt ? relativeTime(d.proxy.lastRequestAt) : tr('admin.security.noneIn24H')} · {tr('admin.security.visitors', { count: d.proxy.uniqueIps24h })}
                    </T>
                    <Bars data={d.proxy.hourly} label={tr('admin.security.requestsPerHour')} color={t.colors.primary} />
                    <Badges>
                      <Badge label={`${tr('admin.security.2xx')} ${d.proxy.status.s2xx}`} tone="success" />
                      <Badge label={`${tr('admin.security.3xx')} ${d.proxy.status.s3xx}`} />
                      <Badge label={`${tr('admin.security.4xx')} ${d.proxy.status.s4xx}`} tone="warning" />
                      <Badge label={`${tr('admin.security.5xx')} ${d.proxy.status.s5xx}`} tone="danger" />
                    </Badges>
                    <T weight="600">{tr('admin.security.busiestAddresses')}</T>
                    <IpRows rows={d.proxy.topIps} extraLabel={tr('admin.security.errors2')} onBan={onBan} empty={tr('admin.security.noTraffic')} />
                    {d.proxy.topErrors.length ? (
                      <>
                        <T weight="600">{tr('admin.security.mostCommonErrors')}</T>
                        {d.proxy.topErrors.map((e) => (
                          <T key={e.key} variant="small" selectable>
                            <T variant="small" style={{ fontFamily: MONO }}>
                              {e.key}
                            </T>{' '}
                            ×{e.count}
                          </T>
                        ))}
                      </>
                    ) : null}
                  </>
                )}
              </SectionCard>

              <SectionCard icon="flash-outline" title={tr('admin.security.crowdsec')}>
                {!d.crowdsec ? (
                  <NotConnected what="CrowdSec" hint={tr('admin.security.deployInstallShConnects')} />
                ) : !d.crowdsec.ok ? (
                  <T variant="small" tone="danger">
                    {d.crowdsec.error}
                  </T>
                ) : (
                  <>
                    <T weight="600">{tr('admin.security.activeDecisionsLength', { length: d.crowdsec.decisions.length })}</T>
                    {!d.crowdsec.decisions.length ? (
                      <T variant="small" tone="muted">
                        {tr('admin.security.nobodyIsBannedRight')}
                      </T>
                    ) : (
                      d.crowdsec.decisions.slice(0, 100).map((x) => (
                        <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                          <View style={{ flex: 1 }}>
                            <T variant="small" selectable style={{ fontFamily: MONO }}>
                              {x.ip}
                              {x.country ? ` · ${x.country}` : ''}
                            </T>
                            <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                              {scenarioLabel(x.scenario)} ({x.origin}) · {tr('admin.security.expiresIn')} {durationLabel(x.duration)}
                            </T>
                          </View>
                          <Button label={tr('admin.security.unban')} size="sm" variant="ghost" onPress={() => void unban(x.ip, 'crowdsec')} />
                        </View>
                      ))
                    )}
                    {d.crowdsec.alerts.length ? (
                      <Fold label={tr('admin.security.recentAlertsLength', { length: d.crowdsec.alerts.length })}>
                        {d.crowdsec.alerts.map((a) => (
                          <T key={a.id} variant="caption" style={{ fontWeight: '400' }}>
                            {relativeTime(a.at)} · {a.ip ?? '—'} · {scenarioLabel(a.scenario)} ({a.events} {tr('admin.security.events')})
                          </T>
                        ))}
                      </Fold>
                    ) : null}
                  </>
                )}
              </SectionCard>

              <SectionCard icon="lock-closed-outline" title="fail2ban">
                {!d.fail2ban ? (
                  <NotConnected what="fail2ban" hint={tr('admin.security.deployInstallShConnects2')} />
                ) : !d.fail2ban.ok ? (
                  <T variant="small" tone="danger">
                    {d.fail2ban.error}
                  </T>
                ) : !d.fail2ban.jails.length ? (
                  <T variant="small" tone="muted">
                    {tr('admin.security.noJailsAreRunning')}
                  </T>
                ) : (
                  d.fail2ban.jails.map((j) => (
                    <View key={j.name} style={{ gap: 4 }}>
                      <T weight="600">{j.name}</T>
                      <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                        {tr('admin.security.currentlyfailedFailingNowTotalfailed', { currentlyFailed: j.currentlyFailed, totalFailed: j.totalFailed, totalBanned: j.totalBanned })}
                      </T>
                      {!j.bannedIps.length ? (
                        <T variant="small" tone="muted">
                          {tr('admin.security.nobodyIsBanned')}
                        </T>
                      ) : (
                        j.bannedIps.map((ip) => (
                          <View key={ip} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
                            <T variant="small" selectable style={{ flex: 1, fontFamily: MONO }}>
                              {ip}
                            </T>
                            <Button label={tr('admin.security.unban')} size="sm" variant="ghost" onPress={() => void unban(ip, 'fail2ban', j.name)} />
                          </View>
                        ))
                      )}
                    </View>
                  ))
                )}
              </SectionCard>
              <T variant="caption" tone="muted" style={{ fontWeight: '400' }}>
                {tr('admin.security.updatedRefreshesEvery30Seconds', { time: relativeTime(d.generatedAt) })}
              </T>
              {banIp !== null ? (
                <BanSheet
                  initialIp={banIp}
                  data={d}
                  onClose={() => setBanIp(null)}
                  onDone={() => {
                    setBanIp(null);
                    void reload(true);
                  }}
                />
              ) : null}
            </>
          );
        }}
      </Body>
      {connections ? (
        <ConnectionsSheet
          onClose={() => setConnections(false)}
          onSaved={() => {
            setConnections(false);
            void reload(true);
          }}
        />
      ) : null}
    </AdminPage>
  );
}

function BanSheet({ initialIp, data, onClose, onDone }: { initialIp: string; data: SecurityOverview; onClose: () => void; onDone: () => void }) {
  const admin = useAdminApi();
  const [ip, setIp] = useState(initialIp);
  const [tool, setTool] = useState<BanTool>(data.crowdsec?.ok ? 'crowdsec' : 'fail2ban');
  const [jail, setJail] = useState(data.fail2ban?.jails[0]?.name ?? 'mediamax');
  const [duration, setDuration] = useState('4h');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const tools: { value: BanTool; label: string }[] = [
    ...(data.crowdsec?.ok ? [{ value: 'crowdsec' as const, label: tr('admin.security.crowdsecBlocksAtThe') }] : []),
    ...(data.fail2ban?.ok ? [{ value: 'fail2ban' as const, label: tr('admin.security.fail2banFirewall') }] : []),
  ];
  const submit = async () => {
    setBusy(true);
    try {
      await admin.ban({ ip: ip.trim(), tool, jail: tool === 'fail2ban' ? jail : undefined, duration: tool === 'crowdsec' ? duration : undefined, reason: reason.trim() || undefined });
      notify(tr('admin.security.ipBanned', { ip: ip.trim() }));
      onDone();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible onClose={onClose} title={tr('admin.security.banAnAddress')}>
      <View style={{ marginHorizontal: -16 }}>
        <SettingSection>
          <TextField label={tr('admin.security.ipAddressOrRange')} value={ip} onChange={setIp} placeholder="203.0.113.9 / 203.0.113.0/24" mono keyboardType="numbers-and-punctuation" />
          <SelectField label={tr('admin.security.banWith')} value={tool} options={tools} onChange={setTool} />
          {tool === 'crowdsec' ? (
            <SelectField label={tr('admin.security.for')} value={duration} options={BAN_DURATIONS.map((d) => ({ value: d, label: banDurationText(d) }))} onChange={setDuration} />
          ) : (
            <SelectField label={tr('admin.security.jail')} hint={tr('admin.security.usesTheJailsOwn')} value={jail} options={(data.fail2ban?.jails ?? []).map((j) => ({ value: j.name, label: j.name }))} onChange={setJail} />
          )}
          <TextField label={tr('admin.security.reasonOptional')} value={reason} onChange={setReason} maxLength={120} autoCapitalize="sentences" />
        </SettingSection>
      </View>
      <Button label={tr('admin.security.ban')} variant="danger" onPress={() => void submit()} loading={busy} disabled={!ip.trim()} block />
    </Sheet>
  );
}

function ConnectionsSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const admin = useAdminApi();
  const q = useQuery('admin:security:settings', () => admin.securitySettings(), { staleMs: 0 });
  const [s, setS] = useState<SecurityDashboardSettings | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (q.data && !s) setS(q.data);
  }, [q.data, s]);
  const save = async () => {
    if (!s) return;
    setBusy(true);
    try {
      await admin.saveSecuritySettings(s);
      notify(tr('settings.profiles.saved'));
      onSaved();
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible onClose={onClose} title={tr('admin.security.connections')}>
      {!s ? (
        q.error ? (
          <T tone="danger">{q.error.message}</T>
        ) : (
          <T tone="muted">…</T>
        )
      ) : (
        <>
          <T variant="small" tone="muted">
            {tr('admin.security.theOneCommandInstaller')}deploy/install.sh{tr('admin.security.fillsTheseInFor')}
          </T>
          <View style={{ marginHorizontal: -16 }}>
            <SettingSection>
              <SelectField
                label={tr('admin.security.reverseProxy')}
                value={s.proxy.kind}
                options={[
                  { value: 'none', label: tr('settings.subtitles.off') },
                  { value: 'caddy', label: tr('admin.security.caddyJsonLog') },
                  { value: 'nginx', label: tr('admin.security.nginxCombinedLog') },
                ]}
                onChange={(kind) => setS({ ...s, proxy: { ...s.proxy, kind } })}
              />
              <TextField label={tr('admin.security.accessLogPath')} value={s.proxy.accessLog ?? ''} placeholder="/var/log/proxy/caddy/access.log" mono onChange={(v) => setS({ ...s, proxy: { ...s.proxy, accessLog: v || null } })} />
              <TextField label={tr('admin.security.publicHostNameHttps')} value={s.publicHost ?? ''} placeholder="media.example.com" mono onChange={(v) => setS({ ...s, publicHost: v || null })} />
              <TextField label={tr('admin.security.crowdsecLocalApi')} value={s.crowdsec.url ?? ''} placeholder="http://crowdsec:8080" mono keyboardType="url" onChange={(v) => setS({ ...s, crowdsec: { ...s.crowdsec, url: v || null } })} />
              <TextField label={tr('admin.security.machineId')} value={s.crowdsec.machineId ?? ''} placeholder="mediamax-dashboard" mono onChange={(v) => setS({ ...s, crowdsec: { ...s.crowdsec, machineId: v || null } })} />
              <TextField label={tr('admin.security.machinePassword')} hint="cscli machines add mediamax-dashboard --password …" value={s.crowdsec.password ?? ''} secure mono onChange={(v) => setS({ ...s, crowdsec: { ...s.crowdsec, password: v || null } })} />
              <TextField label={tr('admin.security.fail2banBridgeSocket')} hint={tr('admin.security.fail2bansOwnSocketIs')} value={s.fail2banSocket ?? ''} placeholder="/run/mediamax-f2b/bridge.sock" mono onChange={(v) => setS({ ...s, fail2banSocket: v || null })} />
            </SettingSection>
          </View>
          <Button label={tr('settings.audio.save')} onPress={() => void save()} loading={busy} block />
        </>
      )}
    </Sheet>
  );
}
