#!/usr/bin/env bash
# Whether a computer that is to help finds its server on real network cards. Two Vibe servers and a computer with two cards stand in
# network namespaces of their own: both servers are found, one with a new address is found again by its id, and a server that looks
# finds itself.
#
#   npm run build && sudo env "PATH=$PATH" bash scripts/worker-search-check.sh
#
# Needs root, for the namespaces. Changes nothing outside them but a temporary folder. Takes a few seconds. Whatever goes wrong, it ends
# by itself within a minute, and says what it was waiting for.
set -euo pipefail

# After 45 s all that belongs to it is told to end, and after 10 s more nobody is asked.
if [ -z "${SEARCH_CHECK_LIMITED:-}" ]; then
  exec env SEARCH_CHECK_LIMITED=1 timeout -k 10 45 bash "$0" "$@"
fi
trap 'exit 124' TERM

ROOT=$(cd "$(dirname "$0")/.." && pwd)
[ "$(id -u)" = 0 ] || { echo "run as root: sudo env \"PATH=\$PATH\" bash $0" >&2; exit 1; }
[ -f "$ROOT/server/dist/worker/search.js" ] || { echo "nothing is built: npm run build" >&2; exit 1; }

WORK=$(mktemp -d)
HOME_NS=vibe-home-$$ OTHER_NS=vibe-other-$$ PC_NS=vibe-pc-$$
servers=()
# What it is waiting for.
step='the network'
finish() {
  code=$?
  trap '' TERM
  if [ "$code" != 0 ]; then echo "not ok after $SECONDS s, while waiting for: $step" >&2; fi
  for pid in "${servers[@]}"; do kill "$pid" 2>/dev/null || true; done
  # (One that doesn't end when it is told to.)
  for _ in $(seq 60); do
    kill -0 "${servers[@]}" 2>/dev/null || break
    sleep 0.1
  done
  kill -KILL "${servers[@]}" 2>/dev/null || true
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
  step="the server in $1 to start"
  local end=$((SECONDS + 20))
  until api "$1" "$2" system/info >"$WORK/info"; do
    [ "$SECONDS" -lt "$end" ] || return 1
    sleep 0.1
  done
}
serve "$HOME_NS" 9000
serve "$OTHER_NS" 8484
there "$OTHER_NS" 8484
there "$HOME_NS" 9000
step='the server to be set up'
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
// (Whoever stops a search has nothing left of it that would keep this program going.)
setTimeout(() => {
  console.error(`the search is stopped, but this is left of it: ${process.getActiveResourcesInfo().join(', ')}`);
  process.exit(1);
}, 3000).unref();
JS
# look <what is checked> <namespace> <page|paired> <what is to be found>...
look() {
  step=$1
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
