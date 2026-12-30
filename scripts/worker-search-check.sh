#!/usr/bin/env bash
# Whether a computer that is to help finds its server on real network cards. Two Vibe servers and a computer with two cards stand in
# network namespaces of their own: both servers are found, one with a new address is found again by its id, and a server that looks
# finds itself.
#
#   npm run build && sudo env "PATH=$PATH" bash scripts/worker-search-check.sh
#
# Needs root, for the namespaces. Changes nothing outside them but a temporary folder. Takes a few seconds.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
[ "$(id -u)" = 0 ] || { echo "run as root: sudo env \"PATH=\$PATH\" bash $0" >&2; exit 1; }
[ -f "$ROOT/server/dist/worker/search.js" ] || { echo "nothing is built: npm run build" >&2; exit 1; }

WORK=$(mktemp -d)
HOME_NS=vibe-home-$$ OTHER_NS=vibe-other-$$ PC_NS=vibe-pc-$$
servers=()
finish() {
  code=$?
  for pid in "${servers[@]}"; do kill "$pid" 2>/dev/null || true; done
  for pid in "${servers[@]}"; do wait "$pid" 2>/dev/null || true; done
  if [ "$code" != 0 ]; then tail -n 30 "$WORK"/*.log >&2 || true; fi
  for ns in "$HOME_NS" "$OTHER_NS" "$PC_NS"; do ip netns del "$ns" 2>/dev/null || true; done
  rm -rf "$WORK"
}
trap finish EXIT

for ns in "$HOME_NS" "$OTHER_NS" "$PC_NS"; do
  ip netns add "$ns"
  ip -n "$ns" link set lo up
done
# connect <card of the computer> <its address> <namespace of the server> <its address>
connect() {
  ip link add "$1" netns "$PC_NS" type veth peer name eth0 netns "$3"
  ip -n "$PC_NS" addr add "$2/24" brd + dev "$1"
  ip -n "$PC_NS" link set "$1" up
  ip -n "$3" addr add "$4/24" brd + dev eth0
  ip -n "$3" link set eth0 up
}
connect cable 192.168.77.31 "$HOME_NS" 192.168.77.20
connect wifi 10.9.8.31 "$OTHER_NS" 10.9.8.5

# serve <namespace> <web port>
serve() {
  MEDIAMAX_DATA="$WORK/$1" MEDIAMAX_PORT=$2 ip netns exec "$1" node --disable-warning=ExperimentalWarning "$ROOT/server/dist/index.js" >"$WORK/$1.log" 2>&1 &
  servers+=($!)
}
# api <namespace> <web port> <path> [more for curl]
api() { ip netns exec "$1" curl -sf --noproxy '*' --max-time 10 "http://127.0.0.1:$2/api/v1/$3" "${@:4}"; }
there() {
  for _ in $(seq 1 150); do
    if api "$1" "$2" system/info >"$WORK/info"; then return; fi
    sleep 0.1
  done
  echo "the server in $1 doesn't start" >&2
  return 1
}
serve "$HOME_NS" 9000
serve "$OTHER_NS" 8484
there "$OTHER_NS" 8484
there "$HOME_NS" 9000
ID=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).id' "$WORK/info")
api "$HOME_NS" 9000 setup -o /dev/null -H 'content-type: application/json' -d '{"username":"admin","password":"for-this-check-only"}'

cat >"$WORK/look.mjs" <<'JS'
// look.mjs <search.js> <page|paired> <server id> <what is to be found, as "url state">...
const [module, how, serverId, ...wanted] = process.argv.slice(2);
const { searchServers } = await import(module);
const search = searchServers({ how, name: 'Garage PC', serverId });
const found = () => search.found().map(({ url, state }) => `${url} ${state}`).sort().join(', ');
for (const begun = Date.now(); found() !== wanted.sort().join(', '); await new Promise((r) => setTimeout(r, 20))) {
  if (Date.now() - begun < 6000) continue;
  console.error(`found: ${found() || 'nothing'}\nwanted: ${wanted.join(', ')}`);
  process.exit(1);
}
search.stop();
JS
# look <what is checked> <namespace> <page|paired> <what is to be found>...
look() {
  ip netns exec "$2" node "$WORK/look.mjs" "$ROOT/server/dist/worker/search.js" "$3" "$ID" "${@:4}"
  echo "ok: $1"
}
look 'both servers, each by its own card' "$PC_NS" page 'http://192.168.77.20:9000 ready' 'http://10.9.8.5:8484 not-set-up'
look 'one of them by its id' "$PC_NS" paired 'http://192.168.77.20:9000 ready'
ip -n "$HOME_NS" addr del 192.168.77.20/24 dev eth0
ip -n "$HOME_NS" addr add 192.168.77.99/24 brd + dev eth0
look 'the same one at its new address' "$PC_NS" paired 'http://192.168.77.99:9000 ready'
look 'a server that looks finds itself' "$HOME_NS" page 'http://192.168.77.99:9000 this-pc'
echo "$SECONDS s"
