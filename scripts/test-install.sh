#!/usr/bin/env bash
# Dry run of deploy/install.sh: installs with each kind of proxy, then upgrades, and checks that both finish and
# keep their settings. A stand-in for docker answers the installer's checks, and nothing is pulled or started.
#
#   sudo bash scripts/test-install.sh [path/to/install.sh]
#
# Needs root, like the installer. Writes only to a temporary folder; the one file the installer manages outside
# it (/etc/cron.d/mediamax-upgrade, removed when auto-upgrade is off) must not exist, so a real install is safe.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
INSTALLER=${1:-$ROOT/deploy/install.sh}
[ "$(id -u)" = 0 ] || { echo "run as root: sudo bash $0" >&2; exit 1; }
if [ -e /etc/cron.d/mediamax-upgrade ]; then
  echo "Vibe's weekly upgrade is set up on this machine (/etc/cron.d/mediamax-upgrade); run this test elsewhere." >&2
  exit 1
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/bin"
cat >"$WORK/bin/docker" <<'EOF'
#!/bin/sh
# Stand-in for docker: a recent Compose for the version check; every other command succeeds and does nothing.
[ "$1 $2 $3" = "compose version --short" ] && { echo 2.29.0; exit 0; }
exit 0
EOF
chmod 755 "$WORK/bin/docker"
export PATH="$WORK/bin:$PATH"

FAILED=0
fail() { echo "  FAIL: $*"; FAILED=1; }
has() { grep -qF -- "$2" "$1" || fail "${1##*/} has no line: $2"; }
lacks() { ! grep -qF -- "$2" "$1" || fail "${1##*/} still has: $2"; }
leftovers() {
  local f
  for f in "$1"/.compose.* "$1"/.env.*; do [ -e "$f" ] && fail "left behind: ${f##*/}"; done
  return 0
}
# run NAME ARGS...: the installer into $WORK/NAME, output kept in $WORK/NAME.log.
run() {
  local name="$1"; shift
  if ! bash "$INSTALLER" --dir "$WORK/$name" --no-start --no-pull "$@" >>"$WORK/$name.log" 2>&1; then
    fail "install.sh $* exited with an error:"
    tail -n 5 "$WORK/$name.log" | sed 's/^/    /'
  fi
  leftovers "$WORK/$name"
}

echo "▸ no proxy, built-in HTTPS"
run none -y --proxy none --security fail2ban --no-domain --builtin-https
run none --upgrade --yes
has "$WORK/none/.env" "MEDIAMAX_BUILTIN_HTTPS=yes"
has "$WORK/none/docker-compose.yml" '"443:443"'
has "$WORK/none/docker-compose.yml" "net.ipv4.ip_unprivileged_port_start"

echo "▸ no proxy, built-in HTTPS from the environment"
KINORA_BUILTIN_HTTPS=yes run env -y --proxy none --security none --no-domain
has "$WORK/env/.env" "MEDIAMAX_BUILTIN_HTTPS=yes"
has "$WORK/env/docker-compose.yml" '"443:443"'

echo "▸ no proxy, built-in HTTPS blanked by an older upgrade"
run blanked -y --proxy none --security none --no-domain --builtin-https
sed -i 's/^MEDIAMAX_BUILTIN_HTTPS=.*/MEDIAMAX_BUILTIN_HTTPS=/' "$WORK/blanked/.env"
run blanked --upgrade --yes
has "$WORK/blanked/.env" "MEDIAMAX_BUILTIN_HTTPS=yes"
has "$WORK/blanked/docker-compose.yml" '"443:443"'

echo "▸ no proxy, plain"
run plain -y --proxy none --security none --no-domain
run plain --upgrade --yes
has "$WORK/plain/.env" "MEDIAMAX_BUILTIN_HTTPS="
lacks "$WORK/plain/docker-compose.yml" '"443:443"'

echo "▸ Caddy with a domain and CrowdSec"
run caddy -y --proxy caddy --security crowdsec --domain media.example.com --email admin@example.com
run caddy --upgrade --yes
has "$WORK/caddy/.env" "MEDIAMAX_PROXY=caddy"
has "$WORK/caddy/.env" "MEDIAMAX_BIND=127.0.0.1"

echo "▸ Caddy without a domain"
run caddy-ip -y --proxy caddy --security none --no-domain
run caddy-ip --upgrade --yes

echo "▸ Nginx with a domain and both security tools"
run nginx -y --proxy nginx --security both --domain media.example.com --email admin@example.com
run nginx --upgrade --yes
has "$WORK/nginx/.env" "MEDIAMAX_PROXY=nginx"

echo "▸ Caddy with a domain, IPv6 on the network"
run caddy6 -y --proxy caddy --security fail2ban --domain media.example.com --email admin@example.com --ipv6
run caddy6 --upgrade --yes
has "$WORK/caddy6/.env" "MEDIAMAX_IPV6=yes"
has "$WORK/caddy6/.env" "MEDIAMAX_TRUSTED_PROXIES=loopback,172.30.84.250,fd4d:7669:6265::fffa"
has "$WORK/caddy6/docker-compose.yml" "enable_ipv6: true"
has "$WORK/caddy6/docker-compose.yml" '- subnet: ${MEDIAMAX_SUBNET6:-fd4d:7669:6265::/64}'
has "$WORK/caddy6/docker-compose.yml" "ipv6_address: fd4d:7669:6265::fffa"
has "$WORK/caddy6/fail2ban/jail.d/mediamax.network.local" "ignoreip = 127.0.0.1/8 ::1 172.30.84.0/24 fd4d:7669:6265::/64"
# Without IPv6 on the host (the stand-in reports no Docker version), the network stays IPv4-only.
has "$WORK/caddy/.env" "MEDIAMAX_IPV6=no"
lacks "$WORK/caddy/docker-compose.yml" "enable_ipv6"
lacks "$WORK/caddy/docker-compose.yml" "ipv6_address"
run caddy6 --no-ipv6 --upgrade --yes
has "$WORK/caddy6/.env" "MEDIAMAX_IPV6=no"
lacks "$WORK/caddy6/docker-compose.yml" "enable_ipv6"

echo "▸ Cloudflare Tunnel"
run tunnel -y --proxy tunnel --security none --no-domain --tunnel-token test-token
run tunnel --upgrade --yes
has "$WORK/tunnel/.env" "CLOUDFLARE_TUNNEL_TOKEN=test-token"

echo "▸ an existing proxy"
run existing -y --proxy existing --security fail2ban --domain media.example.com --proxy-ip 192.168.1.5
run existing --upgrade --yes
has "$WORK/existing/.env" "MEDIAMAX_EXISTING_PROXY_IP=192.168.1.5"

[ ! -e /etc/cron.d/mediamax-upgrade ] || fail "the test left /etc/cron.d/mediamax-upgrade behind"
if [ "$FAILED" = 0 ]; then echo "✓ install.sh dry run passed"; else echo "✗ install.sh dry run failed"; exit 1; fi
