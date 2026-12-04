/** Pure helpers of the System admin screens (network, security, updates, backups). No React, no i18n. */

/** Copy-ready reverse-proxy configs (same as the web admin's networkSnippets.ts). `up` is how the proxy reaches Vibe. */
export function proxySnippets(domain: string, up: string): { id: string; label: string; code: string }[] {
  let host = up;
  let port = '8484';
  try {
    const address = new URL(`http://${up}`);
    host = address.hostname;
    port = address.port || '80';
  } catch {
    // Keep the examples editable while the address is part-way typed.
  }
  return [
    {
      id: 'nginx',
      label: 'Nginx',
      code: `server {
    listen 443 ssl;
    http2 on;
    server_name ${domain};
    # ssl_certificate / ssl_certificate_key …

    client_max_body_size 0;          # uploads, subtitle and artwork changes
    location / {
        proxy_pass http://${up};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;      # live updates, SyncPlay
        proxy_set_header Connection $connection_upgrade;
        proxy_buffering off;                          # smooth streaming
        proxy_read_timeout 1h;
    }
}
# in the http {} block:
map $http_upgrade $connection_upgrade { default upgrade; '' close; }`,
    },
    {
      id: 'caddy',
      label: 'Caddy',
      code: `${domain} {
    reverse_proxy ${up} {
        flush_interval -1
    }
}`,
    },
    {
      id: 'traefik',
      label: 'Traefik (Docker labels)',
      code: `labels:
  - traefik.enable=true
  - traefik.http.routers.vibe.rule=Host(\`${domain}\`)
  - traefik.http.routers.vibe.entrypoints=websecure
  - traefik.http.routers.vibe.tls.certresolver=letsencrypt
  - traefik.http.services.vibe.loadbalancer.server.port=8484`,
    },
    {
      id: 'npm',
      label: 'Nginx Proxy Manager',
      code: `Proxy Host → Details
  Domain:            ${domain}
  Scheme / host:     http  /  ${host}
  Port:              ${port}
  Websockets support: ON     Block common exploits: ON
SSL → Request a new certificate, Force SSL, HTTP/2
Advanced (optional):
  proxy_buffering off;
  client_max_body_size 0;`,
    },
    {
      id: 'apache',
      label: 'Apache',
      code: `<VirtualHost *:443>
    ServerName ${domain}
    ProxyPreserveHost On
    ProxyPass        / http://${up}/ upgrade=websocket
    ProxyPassReverse / http://${up}/
    RequestHeader set X-Forwarded-Proto "https"
</VirtualHost>`,
    },
    {
      id: 'haproxy',
      label: 'HAProxy',
      code: `frontend https
    bind :443 ssl crt /etc/haproxy/certs/
    http-request set-header X-Forwarded-Proto https
    option forwardfor
    use_backend vibe if { req.hdr(host) -i ${domain} }

backend vibe
    timeout tunnel 1h
    server vibe ${up}`,
    },
    {
      id: 'cloudflared',
      label: 'Cloudflare Tunnel',
      code: `# config.yml for cloudflared
ingress:
  - hostname: ${domain}
    service: http://${up}
  - service: http_status:404
# Note: Cloudflare's terms limit video through the free CDN/tunnel. Fine for the
# web UI and music; for heavy video use a direct port or Tailscale instead.`,
    },
  ];
}

/** Host part of a URL, or null when it doesn't parse. */
export function urlHost(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

/** Add addresses typed as "a, b c" to a list, without duplicates. */
export function addToList(list: readonly string[], text: string): string[] {
  const parts = text
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set([...list, ...parts])];
}

export type CheckKind = 'untrustedDirectMode' | 'trusted' | 'untrusted' | 'proxyButDirect' | 'direct';

/** The connection check of Admin → Network: how this request reached the server, against the chosen mode. */
export function connectionCheck(you: { forwardedFor: string | null; proxyTrusted: boolean }, mode: 'direct' | 'proxy' | 'builtin'): { kind: CheckKind; tone: 'success' | 'warning' | 'danger' } {
  if (you.forwardedFor) {
    if (mode !== 'proxy' && !you.proxyTrusted) return { kind: 'untrustedDirectMode', tone: 'warning' };
    return you.proxyTrusted ? { kind: 'trusted', tone: 'success' } : { kind: 'untrusted', tone: 'danger' };
  }
  return mode === 'proxy' ? { kind: 'proxyButDirect', tone: 'warning' } : { kind: 'direct', tone: 'success' };
}

/** Markdown shown as plain text (no Markdown renderer in the app): drop markup, keep the words and list bullets. */
export function plainMarkdown(md: string): string {
  return md
    .replace(/\r\n/g, '\n')
    .replace(/```[a-z]*\n?/gi, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,;:!?]|$)/gm, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^[ \t]*[-*+][ \t]+/gm, '• ')
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Typed confirmation word matches (case- and space-insensitive). */
export function confirmWordMatches(typed: string, word: string): boolean {
  return typed.trim().toLowerCase() === word.trim().toLowerCase() && word.trim() !== '';
}

/** Active bans across CrowdSec decisions and fail2ban jails; null when neither is connected. */
export function activeBanCount(o: { crowdsec: { decisions: unknown[] } | null; fail2ban: { jails: { currentlyBanned: number }[] } | null }): number | null {
  if (!o.crowdsec && !o.fail2ban) return null;
  return (o.crowdsec?.decisions.length ?? 0) + (o.fail2ban?.jails.reduce((n, j) => n + j.currentlyBanned, 0) ?? 0);
}

/** Share of 4xx + 5xx answers among the proxy's requests (0..1). */
export function errorRate(p: { requests24h: number; status: { s4xx: number; s5xx: number } } | null): number {
  return p && p.requests24h ? (p.status.s4xx + p.status.s5xx) / p.requests24h : 0;
}

/** "crowdsecurity/ssh-bf" → "ssh-bf"; Go durations "3h59m12.345s" → "3h59m12s". */
export const scenarioLabel = (s: string) => s.replace(/^crowdsecurity\//, '');
export const durationLabel = (s: string) => s.replace(/\.\d+s$/, 's');

/** CrowdSec ban lengths offered by Ban an address. */
export const BAN_DURATIONS = ['1h', '4h', '24h', '7d', '30d', '365d'] as const;

/** Parse "4h" / "7d" into a count and unit. */
export function parseBanDuration(d: string): { count: number; unit: 'hours' | 'days' } | null {
  const m = /^(\d+)([hd])$/.exec(d);
  return m ? { count: Number(m[1]), unit: m[2] === 'h' ? 'hours' : 'days' } : null;
}

/** Bar heights (0..1, at least a sliver) of an hourly series, relative to its highest bar. */
export function barHeights(data: readonly number[]): number[] {
  const max = Math.max(1, ...data);
  return data.map((v) => Math.max(0.02, v / max));
}
