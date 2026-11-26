# Montada

Montada (منتدى) is a forum in Arabic and English. It is a SvelteKit single-page app, and it
keeps all its data in [dmart](https://github.com/edraj/csdmart) (csdmart, the .NET version).
dmart stores the data in PostgreSQL.

To run it on your machine you need three things running at once. PostgreSQL and dmart can run
as systemd services, or without systemd as shown in steps 4 and 5:

| What       | Where                   | Runs as                                                  |
| ---------- | ----------------------- | -------------------------------------------------------- |
| PostgreSQL | `127.0.0.1:5432`        | the `postgresql` service (or the `montada-pg` container) |
| dmart      | `http://127.0.0.1:8383` | the `dmart` service (or `dev/start-dmart.sh`)            |
| Montada    | `http://localhost:5173` | `npm run dev`                                            |

## What you need first

- Linux. The dev scripts read `/proc`.
- `git`, `curl` and `openssl`.
- Node.js 22 and npm.
- `sudo`, to install and run PostgreSQL and dmart.
- Docker (or Podman with the `podman-docker` package) only if you run PostgreSQL in a container
  instead of as a service (step 4).

## Install, step by step

### 1. Install dmart

Montada is tested with dmart 1.8.2.

**On Fedora**, install the RPM from dmart's signed package repository. Add the repository's key:

```bash
sudo rpm --import https://packages.imx.sh/dmart.asc
```

Add the repository:

```bash
sudo tee /etc/yum.repos.d/dmart.repo >/dev/null <<'EOF'
[dmart]
name=dmart
baseurl=https://packages.imx.sh/rpm/fc44/x86_64
gpgcheck=1
gpgkey=https://packages.imx.sh/dmart.asc
EOF
```

Install dmart:

```bash
sudo dnf install dmart
```

On RHEL 9, AlmaLinux 9 or Rocky Linux 9, use `baseurl=https://packages.imx.sh/rpm/el9/x86_64`
instead. Those builds are not interchangeable with the Fedora ones.

**On another Linux**, download the package for your system from the
[dmart releases page](https://github.com/edraj/csdmart/releases): the `.deb` for Debian or
Ubuntu, or the `.apk` for Alpine. Install it with your package manager. There is no build for
other systems: build dmart from source (see its README), then point `DMART_BIN` at it in
step 5.

Every package also installs the plugins that come with dmart (see [Plugins](#plugins)).

Check that it runs:

```bash
dmart version
```

The RPM and the `.deb` also install the `dmart` systemd service. Step 5 gives it Montada's
settings and starts it. (Alpine's `.apk` installs an OpenRC service instead: there, use the dev
script in step 5.)

### 2. Get Montada and its packages

```bash
git clone https://github.com/edraj/montada.git
```

```bash
cd montada
```

```bash
npm ci
```

All the next steps run from the `montada` folder.

### 3. Make the dev settings and passwords

Montada keeps dmart's settings in `dev/dmart.env`, and its passwords in `dev/.secrets`. Git
ignores both files, so each machine makes its own.

Copy the template:

```bash
cp dev/dmart.env.example dev/dmart.env
```

Fill in its three placeholders: a database password, a JWT secret, and the sign-up code. The
sign-up code replaces the email code, because no email is sent in development. Run these lines
together in one terminal:

```bash
OTP=123456
sed -i \
  -e "s|<postgres password>|$(openssl rand -hex 16)|" \
  -e "s|<64 hex chars>|$(openssl rand -hex 32)|" \
  -e "s|<6 digits>|$OTP|" \
  dev/dmart.env
cat > dev/.secrets <<EOF
DMART_ADMIN_PASSWORD=Admin1$(openssl rand -hex 8)
DMART_MOCK_OTP=$OTP
EOF
chmod 600 dev/dmart.env dev/.secrets
```

`DMART_ADMIN_PASSWORD` becomes the password of dmart's built-in admin, `dmart` (step 5).
`DMART_MOCK_OTP` must match `MOCK_OTP_CODE` in `dev/dmart.env`.

### 4. Start PostgreSQL

Run it as a systemd service (A), or in a Docker container (B).

#### A. As a systemd service

On Fedora, install the server and its extensions. dmart needs the `hstore`, `pgcrypto` and
`pg_trgm` extensions, which come in `postgresql-contrib`:

```bash
sudo dnf install postgresql-server postgresql-contrib
```

Create the database cluster:

```bash
sudo postgresql-setup --initdb
```

Let dmart sign in with a password over `127.0.0.1`. Fedora sets those connections to `ident`,
which only lets in a system user of the same name:

```bash
sudo sed -i -E 's/^(host\s+all\s+all\s+\S+\s+)ident\s*$/\1scram-sha-256/' /var/lib/pgsql/data/pg_hba.conf
```

Start it, now and at every boot:

```bash
sudo systemctl enable --now postgresql
```

On Debian or Ubuntu, `sudo apt install postgresql postgresql-contrib` does all of the above: it
creates the cluster, allows password sign-in and starts the service.

Then, on any of them, create a `montada` user with the database password from
`dev/dmart.env`. It may create databases, which `dev/reset.sh` and the end-to-end tests need,
but it is not a superuser. `psql` may warn that it can't change to your home folder; that's
harmless:

```bash
sudo -u postgres psql -c "CREATE ROLE montada LOGIN CREATEDB PASSWORD '$(sed -n 's/^DATABASE_PASSWORD="\(.*\)"/\1/p' dev/dmart.env)'"
```

Create the `montada` database, owned by that user:

```bash
sudo -u postgres createdb -O montada montada
```

Point the settings at that user and at PostgreSQL's port, 5432 (the template has the Docker
container's user and port):

```bash
sed -i -e 's/^DATABASE_USERNAME=.*/DATABASE_USERNAME="montada"/' -e 's/^DATABASE_PORT=.*/DATABASE_PORT=5432/' dev/dmart.env
```

Check that it answers:

```bash
pg_isready -h 127.0.0.1 -p 5432
```

If a PostgreSQL already runs on this machine, you can use it instead of installing one: run
the last three commands against it, with its port in `DATABASE_PORT`. They only add a user and
a database.

#### B. In a Docker container

This creates the `montada-pg` container with the `montada` database. It uses the password you
wrote into `dev/dmart.env`, and keeps the port the template already has, 54330:

```bash
docker run -d --name montada-pg --network host --restart unless-stopped \
  -e POSTGRES_PASSWORD="$(sed -n 's/^DATABASE_PASSWORD="\(.*\)"/\1/p' dev/dmart.env)" \
  -e POSTGRES_DB=montada \
  -v montada-pgdata:/var/lib/postgresql \
  postgres:18 -c listen_addresses=127.0.0.1 -c port=54330
```

The container uses the host's network and listens only on `127.0.0.1:54330`. It starts again
by itself after a reboot. Check that it is ready (it can take a few seconds the first time):

```bash
docker exec montada-pg pg_isready -h 127.0.0.1 -p 54330
```

It should print `accepting connections`. If it prints `no response`, wait a moment and run it
again.

### 5. Start dmart

Run it as the systemd service the package installed (A), or from Montada's dev script (B).

#### A. As a systemd service

The service reads `/etc/dmart/config.env`. Keep the package's copy of that file:

```bash
sudo cp -n /etc/dmart/config.env /etc/dmart/config.env.orig
```

Put Montada's settings in its place, readable by the service only:

```bash
sudo install -m 0640 -o root -g dmart dev/dmart.env /etc/dmart/config.env
```

Start it, now and at every boot:

```bash
sudo systemctl enable --now dmart
```

The first start creates dmart's tables and its admin, `dmart`, without a password. Wait until
dmart answers:

```bash
curl -s http://127.0.0.1:8383/public/client-config
```

Then give the admin the password from `dev/.secrets`:

```bash
sed -n 's/^DMART_ADMIN_PASSWORD=//p' dev/.secrets | sudo env BACKEND_ENV=/etc/dmart/config.env dmart passwd dmart
```

It should print `Password updated for dmart`. The service logs to the journal
(`journalctl -u dmart -f`). When you change `dev/dmart.env` later, run the `install` command
again, then `sudo systemctl restart dmart`.

#### B. With the dev script

This runs dmart as you, in the background, until you stop it or restart the computer:

```bash
dev/start-dmart.sh --background
```

It runs the `dmart` on your `PATH` (the RPM's is `/usr/bin/dmart`). To run another one, give
its path:

```bash
DMART_BIN=/path/to/dmart dev/start-dmart.sh --background
```

The first start creates dmart's tables and the `dmart` admin, with the password from
`dev/.secrets`. It should print
`dmart started in the background (pid …, port 8383, log …/dev/dmart.log)`. Check that it
answers:

```bash
curl -s http://127.0.0.1:8383/public/client-config
```

### 6. Install the forum

This creates the `montada` space in dmart: its roles, permissions, settings and categories. It
also adds demo users and demo threads in English and Arabic, with pictures.

```bash
npm run dev:seed
```

The seed creates these users: `alice` and `bob` (members), `mod1` (moderator), `admin1` (forum
admin), and `salma`, `theo` and `rania`, who wrote the cooking threads. They all share one
password, which the seed adds to `dev/.secrets` as `DEV_USER_PASSWORD`. You can run the seed
again at any time. It only creates what is missing.

It ends with `done: … created`. Just before that it prints
`skipped: no user splimter (SEED_INBOX names whose inbox to fill)`, which is expected on a new
install. To fill one user's notifications with every kind of notification, name that user:

```bash
SEED_INBOX=alice npm run dev:seed
```

To start with an empty forum instead, skip this step. Step 7 then opens the setup wizard. Sign
in there as `dmart` with `DMART_ADMIN_PASSWORD`, and the wizard installs the forum.

### 7. Run Montada

```bash
npm run dev
```

Open <http://localhost:5173> and sign in as `admin1`. The password is `DEV_USER_PASSWORD`:

```bash
grep DEV_USER_PASSWORD dev/.secrets
```

To make a new account, use **Register**. When the app asks for the email code, type the
`DMART_MOCK_OTP` code from step 3 (`123456` if you kept it).

Montada is now running.

## Plugins

Montada has one plugin of its own, and it isn't built yet. It does rely on one of the plugins
that come with dmart.

### dmart's own plugins

Every dmart package puts the settings of dmart's built-in plugins in `/usr/lib/dmart/plugins`.
dmart loads them each time it starts, so there is nothing to install or turn on. Montada needs
one of them:

- **`realtime_updates_notifier`** sends each change over dmart's websocket. That is how the
  notification bell and its pop-ups update while the page is open. Without it, Montada still
  works, but new notifications appear only after a reload.

Montada doesn't use the other plugins that are on (`audit`, `resource_folders_creation`,
`semantic_indexer`, `mcp_sse_bridge`, `db_size_info`). They do no harm.

To see the plugins dmart loaded, look for `PLUGIN_LOADED` in its log. Each start adds one line
per plugin. For the systemd service:

```bash
journalctl -u dmart -b | grep -o 'PLUGIN_LOADED: [a-z_]*'
```

For the dev script:

```bash
grep -o 'PLUGIN_LOADED: [a-z_]*' dev/dmart.log
```

`realtime_updates_notifier` should be in the list. dmart looks for plugin settings in
`./plugins`, in a `plugins` folder beside its binary, in `/usr/lib/dmart/plugins` and in
`~/.dmart/plugins`. A dmart built from source has the folder beside its binary. A `dmart` binary
copied somewhere on its own has none of them.

The dev script runs dmart as you, so it also loads any plugins in your own `~/.dmart/plugins`,
such as another project's, and their hooks then run on Montada's data too. The systemd service
runs as the `dmart` user and doesn't see them.

### Montada's plugin: `montada_follow`

`montada_follow` will send a "new reply" alert to everyone who follows a thread. It is designed
([docs/access-model.md, §10](docs/access-model.md#10-plugins)) but not built yet, so there is
nothing to install. Until it exists:

- Following a thread adds it to your Following list, but sends no alerts.
- The thread's owner is still told of each reply. Montada sends that alert itself.
- **Update forum** at `/setup` checks whether dmart runs the plugin, and keeps follow alerts
  off while it doesn't. The forum's installer has already made the plugin's account,
  `montada_notifier`, without a password.

## Everyday use

With dmart as a systemd service (step 5A):

| To…                                  | Run                                                              |
| ------------------------------------ | ---------------------------------------------------------------- |
| start, stop or restart dmart         | `sudo systemctl start dmart` (`stop`, `restart`)                 |
| see dmart's log                      | `journalctl -u dmart -f`                                         |
| run the app                          | `npm run dev`                                                    |
| delete all forum data and start over | `MONTADA_DMART_UNIT=dmart dev/reset.sh`, then `npm run dev:seed` |

With the dev script (step 5B):

| To…                                  | Run                                     |
| ------------------------------------ | --------------------------------------- |
| start dmart in the background        | `dev/start-dmart.sh --background`       |
| start dmart in this terminal         | `dev/start-dmart.sh`                    |
| stop dmart                           | `dev/start-dmart.sh --stop`             |
| see dmart's log                      | `tail -f dev/dmart.log`                 |
| run the app                          | `npm run dev`                           |
| delete all forum data and start over | `dev/reset.sh`, then `npm run dev:seed` |

`dev/start-dmart.sh` is safe to run again. If dmart already answers, it says so and leaves it
alone. It also starts the `montada-pg` container if you use Docker and it is stopped.

`dev/reset.sh` deletes every user, post and setting in the dev database. It cannot be undone.
It stops dmart, drops and recreates the database, and starts dmart again with the admin
password from `dev/.secrets`. It drops the database with `psql` (installed with PostgreSQL), or,
when `psql` is missing, inside the `montada-pg` container. With `MONTADA_DMART_UNIT=dmart` it
stops and starts the service with `sudo systemctl`, so it asks for your password.

The app finds dmart through `static/config.json`.

## Search engines

Montada is a single-page app: a page's content comes from JavaScript. So that search engines
and link previews can read it anyway, there are two parts.

**The app's own head tags.** Every page sets its title ("Thread · Category · Forum"), its
description, its canonical URL, Open Graph and Twitter tags, and JSON-LD (a thread is a
`DiscussionForumPosting` with its `BreadcrumbList`, the home page a `WebSite` with its search).
Pages a visitor can't read are `noindex`: the back office, setup, signing in, Saved,
Notifications, Following, New thread, Search, Members, Drafts, profiles, members-only and staff
categories, and every page while the forum requires sign-in. `static/robots.txt` disallows the
private pages. Crawlers that run JavaScript need nothing more.

**Snapshots for the others.** `scripts/seo/generate.mjs` reads the forum as a visitor through
dmart's public API and writes, for every page a visitor can read (the home page, each public
category, each public thread), a copy of the built `index.html` with that page's head tags and
its text (title, author, date, the post, its first 20 replies, the links of its trail). It also
writes `sitemap.xml` and a `robots.txt` that names the sitemap. nginx serves a page's snapshot
when there is one, else the app as usual. The app removes the snapshot as soon as it starts, so
people and crawlers get the same page. When the forum requires sign-in, the generator writes a
`robots.txt` that disallows everything, and no snapshots.

The generator needs Node 22 and nothing else: no `npm ci`, only the `.mjs` files of
`scripts/seo`. Each run starts from nothing and replaces the previous one in one step, so
deleted, moved and no longer public threads drop out. A run that fails (dmart unreachable, too
many refusals) changes nothing. It waits half a second between its requests (at most 120 a
minute, where dmart allows 600 `/public` requests a minute per address).

To try it on your machine, build the app and run it once:

```bash
npm run build
```

```bash
npm run seo:snapshot -- --once --origin http://localhost:4173 --out ../montada-seo
```

It prints what it wrote, such as `5 categories, 17 threads, 23 URLs (19 requests, 9.8 s)`. The
pages are in `../montada-seo/current`. Its settings, as arguments or environment variables
(`--help` lists them):

| Argument         | Variable           | Default                                        |
| ---------------- | ------------------ | ---------------------------------------------- |
| `--origin`       | `SEO_ORIGIN`       | required: the site's origin, `https://…`       |
| `--out`          | `SEO_OUT_DIR`      | required: the output folder                    |
| `--web-root`     | `SEO_WEB_ROOT`     | `build`: the app's build, with `config.json`   |
| `--dmart-url`    | `SEO_DMART_URL`    | `config.json`'s `dmartUrl`, against the origin |
| `--space`        | `SEO_SPACE`        | `config.json`'s `space`                        |
| `--delay-ms`     | `SEO_DELAY_MS`     | `500` between two requests                     |
| `--interval-min` | `SEO_INTERVAL_MIN` | `10` minutes between runs                      |
| `--once`         | `SEO_ONCE=1`       | off: it runs again and again                   |
| `--max-threads`  | `SEO_MAX_THREADS`  | `10000`                                        |
| `--replies`      | `SEO_REPLIES`      | `20` replies per thread                        |

dmart's dates carry no time zone: run the generator with `TZ` set to the dmart host's zone.

### On a server with nginx in Docker

The output folder must be outside the web root: deploys replace the web root with
`rsync --delete`. The generator keeps its runs in that folder and points `current` (a relative
symlink) at the newest, so nginx serves `<folder>/current`.

Copy the `.mjs` files of `scripts/seo` to the server, for example to `./seo-gen` beside the
`web` folder nginx serves:

```bash
rsync -a --delete --include='*.mjs' --exclude='*' scripts/seo/ server:/path/to/app/seo-gen/
```

Add the generator to the Compose file, and give nginx the output folder, read-only. Here the
site is `https://forum.example`, nginx serves `./web`, and dmart listens on the host's port
`8383`. The generator reads dmart directly, on the host's network, rather than through nginx:

```yaml
services:
  seo:
    image: node:22-alpine
    restart: unless-stopped
    network_mode: host
    init: true
    working_dir: /seo
    command: ['node', 'generate.mjs']
    environment:
      SEO_ORIGIN: https://forum.example
      SEO_WEB_ROOT: /web
      SEO_OUT_DIR: /out
      SEO_DMART_URL: http://127.0.0.1:8383
      SEO_INTERVAL_MIN: '10'
      TZ: Etc/UTC # the dmart host's time zone
    volumes:
      - ./seo-gen:/seo:ro
      - ./web:/web:ro
      - ./seo:/out

  nginx:
    # … as it is, with one more volume:
    volumes:
      - ./web:/usr/share/nginx/html:ro
      - ./seo:/usr/share/nginx/seo:ro
```

In nginx's `server` block, the snapshot of a page comes first, then the app as before (this
`location /` replaces the one with `try_files $uri $uri/ /index.html`):

```nginx
location / {
    root /usr/share/nginx/seo/current;
    add_header Cache-Control "no-cache";
    try_files $uri/index.html @app;
}

location @app {
    root /usr/share/nginx/html;
    add_header Cache-Control "no-cache";
    try_files $uri $uri/ /index.html;
}

location = /sitemap.xml {
    root /usr/share/nginx/seo/current;
    try_files $uri =404;
}

location = /robots.txt {
    root /usr/share/nginx/seo/current;
    try_files $uri @app;
}
```

`no-cache` makes browsers ask again for a page each time, so none keeps a snapshot of an older
build. Until the first run, every page is the app and `robots.txt` is the app's own.

A snapshot is a copy of the build's `index.html`, which names that build's script and style
files, and the next deploy removes those files. So the generator checks the web root every 15
seconds, also while a run reads: when it holds a new build, it removes `current` at once (nginx
then serves the app alone), and makes new snapshots from the new build. A run that the new
build overtook publishes nothing and starts again.

To deploy a new build, remove `seo/current` first (nginx falls back to the app), then sync the
web root. The generator makes new snapshots of the new build within 15 seconds. While the
generator is stopped, the last snapshots stay served, deploys or not: remove `seo/current` to
stop serving them.

Watch the runs with `docker compose logs -f seo`. Each one ends with a line like
`5 categories, 17 threads, 23 URLs (19 requests, 9.8 s) in /out/site-…`, or with
`failed, nothing published: …`.

## Checks and tests

```bash
npm run check
```

```bash
npm run lint
```

```bash
npm test
```

The integration tests use the dev dmart from step 5, in their own `ittest` space:

```bash
npm run test:int
```

The end-to-end tests run their own dmart on port 8484 with its own database, `montada_e2e`, and
empty it before each run. They start it with the dev script, whichever way your own dmart runs,
on the same PostgreSQL. They need a second settings file, `dev/dmart-e2e.env`, made from yours:

```bash
sed -e 's/8383/8484/g' \
  -e 's/^DATABASE_NAME=.*/DATABASE_NAME="montada_e2e"/' \
  -e 's|^ALLOWED_CORS_ORIGINS=.*|ALLOWED_CORS_ORIGINS="http://localhost:4173,http://127.0.0.1:4173,http://localhost:4174,http://127.0.0.1:4174"|' \
  dev/dmart.env > dev/dmart-e2e.env && chmod 600 dev/dmart-e2e.env
```

```bash
npx playwright install chromium
```

```bash
npm run test:e2e
```

## When something goes wrong

- **`missing …/dev/dmart.env`**: do step 3.
- **`no dmart to run`**: dmart is not installed, or not on your `PATH`. Do step 1, or set
  `DMART_BIN` (step 5).
- **dmart doesn't start**: read its log, `journalctl -u dmart` for the service or the end of
  `dev/dmart.log` for the dev script. Most often PostgreSQL is not running (step 4), or the
  database password or port in the settings differs from PostgreSQL's. dmart also refuses to
  start when its settings have a key it doesn't know, which can happen with a dmart much older
  than 1.8.2.
- **`extension "hstore" is not available`**: install `postgresql-contrib` (step 4A), then
  restart dmart.
- **`Ident authentication failed` or `password authentication failed`**: check the `pg_hba.conf`
  step of 4A, and that the `montada` user's password is `DATABASE_PASSWORD` (to set it again:
  `sudo -u postgres psql -c "ALTER ROLE montada PASSWORD '…'"`), then restart dmart.
- **`user dmart` can't sign in after step 5A**: run the `dmart passwd` command of step 5A again
  (dmart has to be answering first).
- **The notification bell updates only when you reload**: dmart didn't load its
  `realtime_updates_notifier` plugin. Check its list of plugins (see [Plugins](#plugins)).
- **Sign-in fails with a server error**: libargon2 is missing. The packages install it; a dmart
  built from source may lack it. Install it (`libargon2` on Fedora, `libargon2-1` on Debian or
  Ubuntu) and restart dmart.
- **The browser shows CORS errors**: open the app at `http://localhost:5173`. That address is
  in `ALLOWED_CORS_ORIGINS` in `dev/dmart.env`.
- **`user … exists but DEV_USER_PASSWORD does not sign it in`**: the database has users from an
  older seed. Run `dev/reset.sh`, then `npm run dev:seed`.
- **In a git worktree**: a worktree has no `dev/dmart.env` or `dev/.secrets` of its own. The
  seed and the tests find `dev/.secrets` in the main checkout by themselves. Start and stop
  dmart from the main checkout, or point the scripts at its `dev` folder:
  `MONTADA_DEV_DIR=/path/to/montada/dev dev/start-dmart.sh --background`.
