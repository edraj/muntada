#!/usr/bin/env bash
# Runs the local csdmart for montada development against dev/dmart.env.
#
#   dev/start-dmart.sh               run in the foreground (Ctrl-C stops it)
#   dev/start-dmart.sh --background  run detached: log to dev/dmart.log, pid in dev/dmart.pid
#   dev/start-dmart.sh --stop        stop the dmart serving dev/dmart.env (pidfile first)
#
# Safe to re-run: if a dmart already answers on LISTENING_PORT it says so and exits 0;
# it never kills or restarts a running server. Restarting is an explicit --stop, then start.
# Dev files are read from ${MONTADA_DEV_DIR:-<this script's dir>} (worktrees point it at the
# main checkout's dev/, which holds the gitignored dmart.env and .secrets).
# MONTADA_DMART_ENV=<file> serves another env file (e.g. dev/dmart-e2e.env for the e2e suite);
# its pid and log sit next to it as <file without .env>.pid/.log, so instances never mix.
# The dmart run is $DMART_BIN, else a source build at ~/projects/open-source/csdmart/bin/dmart,
# else the `dmart` on PATH (the RPM's /usr/bin/dmart).
# MONTADA_DMART_HOME=<dir> runs dmart with that $HOME (made if missing): dmart loads external
# plugins only from $HOME/.dmart/plugins, so it then loads only the ones plugins/install.sh put
# there (`--home <dir>`), never your own ~/.dmart/plugins (another project's). Unset: your $HOME.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dev="${MONTADA_DEV_DIR:-$here}"
if [ -z "${DMART_BIN:-}" ]; then
	DMART_BIN="$HOME/projects/open-source/csdmart/bin/dmart"
	[ -x "$DMART_BIN" ] || DMART_BIN="$(command -v dmart || true)"
fi
env_file="${MONTADA_DMART_ENV:-$dev/dmart.env}"
# absolute, so BACKEND_ENV (matched below to find our server) is one canonical string
env_file="$(cd "$(dirname "$env_file")" 2>/dev/null && pwd)/$(basename "$env_file")"
pid_file="${env_file%.env}.pid"
log_file="${env_file%.env}.log"

mode="foreground"
case "${1:-}" in
	"") ;;
	--background) mode="background" ;;
	--stop) mode="stop" ;;
	-h | --help)
		sed -n '2,18p' "$0"
		exit 0
		;;
	*)
		echo "unknown option: $1 (try --help)" >&2
		exit 2
		;;
esac

[ -f "$env_file" ] || {
	echo "missing $env_file (copy dmart.env.example; set MONTADA_DEV_DIR from a worktree)" >&2
	exit 1
}
port="$(sed -n 's/^LISTENING_PORT=["]*\([0-9]*\).*/\1/p' "$env_file" | head -n1)"
port="${port:-8383}"

# The pid of the dmart serving $env_file: the pidfile's, else a `dmart serve` whose
# BACKEND_ENV is this env file (a server started by hand, before pidfiles existed).
serves_our_env() { tr '\0' '\n' <"/proc/$1/environ" 2>/dev/null | grep -qx "BACKEND_ENV=$env_file"; }
our_pid() {
	local pid
	if [ -f "$pid_file" ]; then
		pid="$(cat "$pid_file")"
		# a recycled pid is not ours unless it is a dmart serving this env file
		if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && grep -qa 'dmart' "/proc/$pid/cmdline" 2>/dev/null &&
			serves_our_env "$pid"; then
			echo "$pid"
			return 0
		fi
	fi
	for pid in $(pgrep -f 'dmart serve' || true); do
		if serves_our_env "$pid"; then
			echo "$pid"
			return 0
		fi
	done
	return 1
}

answering() { curl -sf -o /dev/null --max-time 2 "http://127.0.0.1:$port/"; }

if [ "$mode" = "stop" ]; then
	if pid="$(our_pid)"; then
		echo "stopping dmart (pid $pid)"
		kill "$pid"
		for _ in $(seq 1 50); do
			kill -0 "$pid" 2>/dev/null || break
			sleep 0.2
		done
		if kill -0 "$pid" 2>/dev/null; then
			echo "dmart (pid $pid) did not stop" >&2
			exit 1
		fi
	else
		echo "no dmart is serving $env_file"
	fi
	rm -f "$pid_file"
	exit 0
fi

if answering; then
	if pid="$(our_pid)"; then
		echo "$pid" >"$pid_file"
		echo "dmart already answers on port $port (pid $pid); not starting another"
	else
		echo "something already answers on port $port (not a dmart serving $env_file); not starting"
	fi
	exit 0
fi

[ -n "$DMART_BIN" ] && [ -x "$DMART_BIN" ] || {
	echo "no dmart to run${DMART_BIN:+ at $DMART_BIN}: install it (README step 1) or set DMART_BIN" >&2
	exit 1
}

# a Docker PostgreSQL (README step 4) may be stopped; a systemd one starts by itself
if command -v docker >/dev/null; then docker start montada-pg >/dev/null 2>&1 || true; fi
set -a
# shellcheck source=/dev/null
. "$dev/.secrets"
set +a
export BACKEND_ENV="$env_file"
# Seeds the `dmart` admin password only on first boot (ignored once set).
export Dmart__AdminPassword="$DMART_ADMIN_PASSWORD"

# `env` execs dmart in place, so the pid stays dmart's (our_pid reads its cmdline)
serve=("$DMART_BIN" serve)
if [ -n "${MONTADA_DMART_HOME:-}" ]; then
	mkdir -p "$MONTADA_DMART_HOME"
	dmart_home="$(cd "$MONTADA_DMART_HOME" && pwd)"
	serve=(env HOME="$dmart_home" "${serve[@]}")
	echo "dmart's HOME: $dmart_home (plugins from $dmart_home/.dmart/plugins)"
fi

if [ "$mode" = "foreground" ]; then
	echo $$ >"$pid_file" # exec keeps this pid
	exec "${serve[@]}"
fi

nohup "${serve[@]}" >>"$log_file" 2>&1 &
echo $! >"$pid_file"
for _ in $(seq 1 60); do
	if answering; then
		echo "dmart started in the background (pid $(cat "$pid_file"), port $port, log $log_file)"
		exit 0
	fi
	if ! kill -0 "$(cat "$pid_file")" 2>/dev/null; then
		echo "dmart exited during startup; see $log_file" >&2
		rm -f "$pid_file"
		exit 1
	fi
	sleep 0.5
done
echo "dmart did not answer on port $port within 30 s; see $log_file" >&2
exit 1
