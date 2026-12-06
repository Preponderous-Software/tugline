#!/usr/bin/env bash
# Local dev server with a leased port. Usage: tools/dev.sh start|stop|status
#   start  leases a port (lane $LANE, default tugline-<folder>), serves this checkout, prints the URL
#   stop   kills only the PID this script started (checked against its cwd), releases the lease
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
lane="${LANE:-tugline-$(basename "$root")}"
st="$root/.dev"
mkdir -p "$st"
case "${1:-status}" in
  start)
    if [ -f "$st/pid" ] && kill -0 "$(cat "$st/pid")" 2>/dev/null; then
      echo "http://127.0.0.1:$(cat "$st/port")/"; exit 0
    fi
    port=$(port-lease "$lane" --count 1 --ttl 8)
    if ss -ltn | grep -q ":$port "; then echo "port $port is busy" >&2; exit 1; fi
    (cd "$root" && exec python3 -m http.server "$port" --bind 127.0.0.1 >"$st/server.log" 2>&1) &
    echo $! >"$st/pid"
    echo "$port" >"$st/port"
    for _ in $(seq 50); do curl -sf "http://127.0.0.1:$port/" >/dev/null && break; sleep 0.1; done
    echo "http://127.0.0.1:$port/"
    ;;
  stop)
    if [ -f "$st/pid" ]; then
      pid=$(cat "$st/pid")
      if [ "$(readlink "/proc/$pid/cwd" 2>/dev/null)" = "$root" ]; then kill "$pid"; fi
      rm -f "$st/pid"
    fi
    port-release "$lane" >/dev/null 2>&1 || true
    ;;
  status)
    if [ -f "$st/pid" ] && kill -0 "$(cat "$st/pid")" 2>/dev/null; then
      echo "up http://127.0.0.1:$(cat "$st/port")/ pid $(cat "$st/pid")"
    else
      echo down
    fi
    ;;
  *) echo "usage: tools/dev.sh start|stop|status" >&2; exit 64 ;;
esac
