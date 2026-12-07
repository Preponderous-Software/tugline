#!/usr/bin/env bash
# Local dev server. Usage: tools/dev.sh start|stop|status
#   start  picks a port ($PORT, or a lease from `port-lease` when that tool is installed, else a free one),
#          serves this checkout and prints the URL
#   stop   kills only the PID this script started, and releases the lease if there was one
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
    if [ -n "${PORT:-}" ]; then port=$PORT
    elif command -v port-lease >/dev/null; then port=$(port-lease "$lane" --count 1 --ttl 8)
    else port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
    fi
    if python3 -c 'import socket,sys; s=socket.socket(); sys.exit(s.connect_ex(("127.0.0.1", int(sys.argv[1]))) != 0)' "$port"; then echo "port $port is busy" >&2; exit 1; fi
    (cd "$root" && exec python3 -m http.server "$port" --bind 127.0.0.1 >"$st/server.log" 2>&1) &
    echo $! >"$st/pid"
    echo "$port" >"$st/port"
    up=
    for _ in $(seq 50); do curl -sf "http://127.0.0.1:$port/" >/dev/null && { up=1; break; }; sleep 0.1; done
    if [ -z "$up" ]; then
      echo "the server did not start; see $st/server.log" >&2
      "$0" stop
      exit 1
    fi
    echo "http://127.0.0.1:$port/"
    ;;
  stop)
    if [ -f "$st/pid" ]; then
      pid=$(cat "$st/pid")
      # Only kill our own server: on Linux, check the PID still runs in this checkout.
      if [ ! -d /proc ] || [ "$(readlink "/proc/$pid/cwd" 2>/dev/null)" = "$root" ]; then kill "$pid" 2>/dev/null || true; fi
      rm -f "$st/pid"
    fi
    command -v port-release >/dev/null && port-release "$lane" >/dev/null 2>&1 || true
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
