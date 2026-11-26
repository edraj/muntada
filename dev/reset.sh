#!/usr/bin/env bash
# DESTROYS the dev backend's data: stops dmart, drops and recreates its database, removes
# DEV_USER_PASSWORD from dev/.secrets (npm run dev:seed makes a new one), and starts dmart
# again, with the `dmart` admin's password set to DMART_ADMIN_PASSWORD.
# Never run it while others are using the shared dev dmart.
# Dev files are read from ${MONTADA_DEV_DIR:-<this script's dir>}.
# MONTADA_DMART_ENV=<file> resets the instance of another env file instead (e.g. the e2e
# suite's dev/dmart-e2e.env): only its database and its dmart are touched, and
# DEV_USER_PASSWORD is kept (it belongs to the default dev instance).
# MONTADA_DMART_UNIT=<unit> (e.g. dmart): dmart runs as that systemd service, not from
# dev/start-dmart.sh. It is stopped and started with `sudo systemctl`, and the admin's password
# is set with `sudo dmart passwd` against the service's config.env.
# MONTADA_DMART_HOME=<dir> is passed on to dev/start-dmart.sh: dmart then runs with that $HOME
# and loads only the plugins installed there (plugins/install.sh --home <dir>).
# The database is dropped with the `psql` on PATH, else in the Docker container
# ${MONTADA_PG_CONTAINER:-montada-pg}. Host, port and user come from the env file.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dev="${MONTADA_DEV_DIR:-$here}"
export MONTADA_DEV_DIR="$dev"
env_file="${MONTADA_DMART_ENV:-$dev/dmart.env}"
export MONTADA_DMART_ENV="$env_file"
unit="${MONTADA_DMART_UNIT:-}"
container="${MONTADA_PG_CONTAINER:-montada-pg}"
[ -f "$env_file" ] || {
	echo "missing $env_file (set MONTADA_DEV_DIR from a worktree)" >&2
	exit 1
}
setting() { sed -n "s/^$1=[\"]*\([^\"]*\).*/\1/p" "$env_file" | head -n1; }
db="$(setting DATABASE_NAME)"
db="${db:-montada}"
db_host="$(setting DATABASE_HOST)"
db_port="$(setting DATABASE_PORT)"
db_user="$(setting DATABASE_USERNAME)"
port="$(setting LISTENING_PORT)"
port="${port:-8383}"
# passed through to psql when the server asks for one (not on the command line)
PGPASSWORD="$(setting DATABASE_PASSWORD)"
export PGPASSWORD

answering() { curl -sf -o /dev/null --max-time 2 "http://127.0.0.1:$port/"; }

# how the database is dropped, decided before anything is stopped
if command -v psql >/dev/null; then
	drop_with=psql
elif command -v docker >/dev/null && docker start "$container" >/dev/null 2>&1; then
	drop_with=docker
else
	echo "no psql to drop the database with: install PostgreSQL's client (psql)," \
		"or set MONTADA_PG_CONTAINER to the Docker container that runs PostgreSQL" >&2
	exit 1
fi

if [ -n "$unit" ]; then
	echo "stopping $unit"
	sudo systemctl stop "$unit"
else
	"$here/start-dmart.sh" --stop
fi
if answering; then
	echo "something still answers on port $port: not dropping the database under it" >&2
	exit 1
fi

pg_args=(-h "${db_host:-127.0.0.1}" -p "${db_port:-5432}" -U "${db_user:-postgres}" -d postgres
	-v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$db\" WITH (FORCE)" -c "CREATE DATABASE \"$db\"")
echo "recreating database $db"
if [ "$drop_with" = psql ]; then
	psql "${pg_args[@]}"
else
	docker exec -e PGPASSWORD "$container" psql "${pg_args[@]}"
fi

if [ "$env_file" -ef "$dev/dmart.env" ] && [ -f "$dev/.secrets" ]; then
	sed -i '/^DEV_USER_PASSWORD=/d' "$dev/.secrets"
	echo "removed DEV_USER_PASSWORD from $dev/.secrets (npm run dev:seed regenerates it)"
fi

if [ -z "$unit" ]; then
	# start-dmart.sh hands dmart DMART_ADMIN_PASSWORD, which its first start gives the admin
	exec "$here/start-dmart.sh" --background
fi

echo "starting $unit"
sudo systemctl start "$unit"
for _ in $(seq 1 60); do
	answering && break
	sleep 0.5
done
answering || {
	echo "$unit did not answer on port $port within 30 s; see: journalctl -u $unit" >&2
	exit 1
}
# The service's first start on the empty database made the `dmart` admin without a password.
service_env="$(systemctl show -p Environment --value "$unit" | tr ' ' '\n' |
	sed -n 's/^BACKEND_ENV=//p' | head -n1)"
admin_password="$(sed -n 's/^DMART_ADMIN_PASSWORD=//p' "$dev/.secrets" | head -n1)"
printf '%s\n' "$admin_password" |
	sudo env BACKEND_ENV="${service_env:-/etc/dmart/config.env}" dmart passwd dmart >/dev/null
echo "$unit is running on port $port, and the dmart admin has DMART_ADMIN_PASSWORD again"
