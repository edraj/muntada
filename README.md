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

Montada relies on one of the plugins that come with dmart, and has eight of its own. The forum
works without its own: they add follow alerts, phone notifications, scheduled posts and instant
search-engine updates (IndexNow + cache invalidation), lift suspensions when they end, and make
dmart itself refuse replies to locked threads and hold sign-ups to the forum's sign-up rules.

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

dmart runs other programs as plugins only from `~/.dmart/plugins`, in the home folder of the
account it runs as. The dev script runs dmart as you, so it also runs any plugins in your own
`~/.dmart/plugins`, such as another project's, and their hooks then run on Montada's data too.
To keep them out, give dmart a home folder of its own with `MONTADA_DMART_HOME` (below). The
systemd service runs as the `dmart` user and doesn't see your plugins.

### Montada's plugins

They are in `plugins/montada`: one Node script (Node 22 or later, nothing to `npm install`),
which dmart starts once per plugin when it starts.

- **`montada_follow`** sends follow alerts. After each new reply, also one approved from the
  approval queue, it follows the thread for the person who replied, and tells everyone who
  follows the thread, and the thread's owner unless they muted it. It doesn't tell the person
  who replied, members who ignore them or muted the category, or, in a category visitors can't
  read, followers who can no longer read it. After each new thread, also one approved from the
  approval queue, it tells the members who follow its category or one of its tags (from the
  category's or the tag's page), with the same exceptions for its author; this waits for
  **Update the forum** to have brought category and tag follows. It also tells the members a
  saved search of theirs matches (**Alert me about new matches** on the search page: every
  word, written the way search reads it, in the title, the text or the tags, and the search's
  category and tag), once **Update the forum** has brought search alerts. A member hears of a
  new thread once, whatever led to it.
- **`montada_guard`** refuses a reply to a locked or deleted thread unless its writer moderates
  that category, even when the reply is sent straight to dmart's API. It also enforces **slow
  mode**: in a category set to it (its admin page), or a thread staff set it on (its moderation
  menu), each member who is not staff posts once per that interval, and the reply box counts
  down to the next one. Without it (or with a guard older than 1.1), slow mode limits nobody, and
  the category's page says so.
- **`montada_push`** sends phone notifications (Web Push). A member turns them on for a
  device from their notifications page; from then on each new alert in their inbox also shows
  up on that phone or computer, even with the forum closed. The words of a post in a staff
  category never travel, as in the inbox. It follows the member's notification settings
  (**Settings** on the notifications page): nothing for a kind of alert they switched off, and
  nothing during their quiet hours (the alert stays in the inbox; nothing is sent later).
- **`montada_signup`** holds every sign-up to the forum's sign-up setting (Admin › Settings),
  even one sent straight to dmart's API. While sign-up is **closed**, and while it is **invite
  only** for a sign-up without a valid invite link (wrong, expired, revoked or used up), it locks
  the new account as soon as dmart makes it: its sign-in answers "locked". The account keeps its
  email, so the person asks an admin, who sees why on the Users page and can **Activate** it. It
  counts each sign-up an invite link let in. Accounts admins make are never touched. Without it,
  only the sign-up page checks, and the Invite links page says so.
- **`montada_api`** tells the forum which of Montada's plugins are installed
  (`GET /montada_api/status`, for signed-in members), and gives browsers the forum's key for
  phone notifications (`GET /montada_api/push-key`). The admin dashboard's **Server plugins**
  card shows them. It also makes **link previews** (`GET /montada_api/preview?url=`): while a
  member writes, each link alone on its line gets a card with the site's name, the page's title
  and description and its picture, fetched by the server. The post keeps the card as text and
  the picture as its own attachment, so readers, visitors included, load nothing from the other
  site. Admin › Settings › **Link previews** turns them off.
- **`montada_automod`** applies the forum's auto-moderation rules (Admin › Settings ›
  **Auto-moderation**) to every post, also one sent straight to dmart's API. A new thread or
  reply by a member with a **blocked word** is removed before dmart answers, and the page says
  why and keeps what was written; an edit that brings a blocked word gets its earlier title and
  text back. A new post with a **held word**, or with a link from a member with fewer published
  posts than the forum asks, goes to the approval queue, where staff see why it waits. Staff
  aren't checked, and members never see the lists. It acts as the forum's jobs account (a
  short-lived token dmart gives it, no password). Without it, the rules check nothing, and the
  Settings card says so.
- **`montada_jobs`** does the forum's timed work, at least once a minute: it publishes the
  threads members scheduled with **Publish later** (into their category, or into the approval
  queue while the author's posts wait for review), dated when they appear, lifts
  suspensions whose end has passed, and closes the threads that had no new posts for as long as
  their category's **Close threads after** setting says (pinned threads and events not over yet
  stay open; moderators reopen one from its menu). The new-thread form offers **Publish later**
  only while it runs. It works as the forum's jobs account, `montada_jobs`, which holds the forum's admin role:
  the only Montada plugin with a password of its own, which `plugins/install.sh` sets and keeps
  in the plugin's folder (`credentials.json`, readable by dmart's account only).
- **`montada_seo`** keeps search engines and `montada-serve` up to date whenever public content
  changes: on public thread or reply creates, edits, moves and deletes it sends targeted cache
  invalidation to `montada-serve` (`/_seo/invalidate`, when configured) and batches the changed
  public URLs to [IndexNow](https://www.indexnow.org/) (Bing, Yandex, DuckDuckGo, Seznam, Naver)
  when enabled in **Admin › Settings**. Private tiers, approval-queue entries, scheduled drafts,
  and closed forums are never pinged, and post text is never sent externally.

Link previews need **Update the forum** once (it lets posts keep them). Phone notifications
need it too (it makes where a member's devices are kept), and so do notification settings
(where a member's settings are kept), and the site served over HTTPS (browsers offer push only
to secure pages). On an iPhone
or iPad they work once the forum is added to the home screen; the page says so there.

`montada_follow` and `montada_guard` do nothing until **Update the forum** (at `/setup`, as
dmart's admin) has found `montada_follow` running and turned follow alerts on, and
`montada_signup` nothing until **Update the forum** has brought invite links. From then on, the browser of the person
who replies no longer sends the thread's owner a notice itself: the plugin does, so nobody gets
two. The alerts are written as the forum's bot account, `montada_notifier`, which the forum's
installer made without a password. The plugin asks dmart for a short-lived token for it, so no
password is stored anywhere.

#### Install them

1. Find the home folder of the account dmart runs as. For the systemd service:

   ```bash
   getent passwd dmart | cut -d: -f6
   ```

   If the service sets `HOME` itself (`systemctl show -p Environment dmart`), use that.

2. Install the plugins there, for your forum's space and the address where dmart answers on
   that machine. With `/var/lib/dmart` as the home folder:

   ```bash
   sudo plugins/install.sh --home /var/lib/dmart --space montada --dmart-url http://127.0.0.1:8383 \
     --origin https://forum.example.com
   sudo chown -R dmart: /var/lib/dmart/.dmart
   ```

   They go to `/var/lib/dmart/.dmart/plugins/montada_*`. `--origin` is your forum's address:
   phone notifications name it to the push services (Apple's refuse a sender without one). The
   first run also makes the forum's key pair for phone notifications (`vapid.json`, readable by
   dmart's account only); later runs keep it, since browsers subscribed with it. `--node` names
   another Node than the one on your `PATH` (dmart runs the plugins with the one install used).
   `plugins/install.sh --help` lists the other options.

   `montada_jobs` also needs dmart's binary and its `config.env`, to set its account's password
   with `dmart passwd`: add `--dmart-bin /usr/bin/dmart --backend-env /etc/dmart/config.env`
   (your paths). The account is made by **Update the forum** (step 4): on a forum that hasn't had
   it yet, the install skips `montada_jobs` and says so. Run step 4, then this step again, then
   restart dmart.

3. Restart dmart. It loads plugins only when it starts:

   ```bash
   sudo systemctl restart dmart
   journalctl -u dmart -b | grep -o 'PLUGIN_LOADED: montada_[a-z]*'
   ```

   The second command should print the plugins.

4. Sign in at `/setup` with dmart's admin and choose **Update the forum**. Its last step finds
   `montada_follow` and says follow alerts are on. The admin dashboard's **Server plugins**
   card lists the plugins and when `montada_jobs` last ran, and Users › **Invite links** says
   the server checks sign-ups.

With the dev script, give dmart a home folder of its own, so it runs Montada's plugins and no
others:

```bash
plugins/install.sh --home ~/.local/share/montada-dmart --space montada --dmart-url http://127.0.0.1:8383
dev/start-dmart.sh --stop
MONTADA_DMART_HOME=~/.local/share/montada-dmart dev/start-dmart.sh --background
```

Run `plugins/install.sh` again after you update Montada, then restart dmart. It rewrites the
plugins' folders, and keeps anything it made once. Each folder is written whole beside the live
one and then swapped in, so it is safe to run while dmart runs. To turn the plugins off, remove the
`montada_*` folders, restart dmart, and run **Update the forum** again: follow alerts go off,
and browsers send the owner's reply notices again.

#### What to expect

- A new reply's alerts arrive a moment after the reply, at least once. dmart may deliver an
  event twice; the second delivery finds the same alerts already written and adds none.
- One delivery checks at most 100 followers. A reply with more followers is finished by the
  next deliveries, which dmart makes after 30 s, 1 min, 2 min and so on, for up to about 1,200
  followers per reply.
- When `montada_guard` can't tell (a lookup failed, or its own error), it lets the reply through:
  while a check like it fails, dmart refuses every write it covers.
- `montada_signup` locks an account only when it has found the sign-up against the rules. When
  it can't read what it needs (the forum's settings, an invite's uses), it lets the sign-up
  through, and the new member's own record counts the use, as without the plugin. It handles one
  sign-up at a time, so two people can't both take an invite link's last use.
- A plugin process that stops comes back with the next write it watches.
- `montada_automod` runs while dmart answers each new post and edit, so a post it removes was
  briefly in its category: someone with that page open may see it appear and go. When it can't
  tell (a lookup failed, or its own error), it lets the post stand.
- The dashboard's **Follow alerts** tile shows when the last alert went out.
- A phone notification is sent once, a moment after its alert: if the push service doesn't
  answer, it is not tried again (the alert is still in the bell). A device its push service says
  is gone (the browser dropped the subscription) is removed from the member's list.
- `montada_push` keeps a member's notification settings for 15 seconds: a change reaches their
  phone a moment after they make it. Quiet hours are read in the time zone of the browser that
  saved them.
- `montada_push` sends only to the browsers' own push services (Google's, Mozilla's, Apple's and
  Microsoft's), since a member writes the address. `--push-hosts` adds others, for tests.
- A link preview is fetched only from a public address: plain http or https on ports 80 and
  443, never the server itself, your network, a cloud's metadata address or anything else that
  isn't public (each address the name resolves to is checked, and so is every redirect, at most
  3). It takes at most 5 seconds, reads at most 1 MB of the page and keeps a picture only when it
  is a PNG, JPEG, WebP or GIF of at most 2 MB. A member may ask for 30 previews a minute, one at
  a time; an answer is kept for an hour, so asking again costs nothing. When there is no preview,
  the member just sees none: why (refused, timed out, nothing to show) is in dmart's log only.
  `--preview-hosts` allows other hosts, for tests only.
- `montada_api` runs 3 processes, so a slow site holds up one of them only. Each keeps its own
  previews for the hour; the 30 a minute are counted across them, in its folder's `rate/`.
- A scheduled thread appears within a second or two of its time (and at once with **Publish
  now**), dated then, with its pictures. One that can't be published (its category is gone, its
  author was suspended…) stays on its author's **Scheduled posts** page with the reason, until
  they pick a new time. While dmart is stopped nothing is published; the next start catches up.
  In a category with slow mode, a member's scheduled threads come out no closer together than it
  lets them post: one due too soon waits for its turn.
- The jobs' notices and log entries (a suspension that ended, a published thread that mentions
  you) name "The forum", not an account.

The details, for developers, are in
[docs/access-model.md, §10](docs/access-model.md#10-plugins).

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

### File attachments

Members can attach files and voice notes to their posts once an admin turns them on in Settings ›
Features (after "Update forum" on a forum installed before them): PDF, Office and OpenDocument
files, plain text, ZIP archives and audio, up to five per post, as large as the admin allows and
never larger than dmart's own `MAX_UPLOAD_SIZE_MB` (50 by default). A reverse proxy in front of
dmart must accept bodies that large too (nginx: `client_max_body_size`).

The app refuses web pages, SVG pictures, scripts and programs, and checks each file's first bytes
against its name. dmart's grants refuse the riskiest kinds too, once "Update forum" has run: a
member's posts may only be JSON, and its uploads only pictures, PDF, plain text, audio, video or
other binary files, never HTML, Markdown or SVG, even through a direct API call (anything else, a
script included, is stored as an opaque binary file and only ever served as a download). What
keeps a stored file from running on the forum's origin is how dmart serves it (verified with
dmart 1.8.2): every upload goes out under its stored type with `X-Content-Type-Options: nosniff`,
an HTML or SVG file as a download, and everything but a PDF with a sandboxing
`Content-Security-Policy`. A proxy that serves dmart under the forum's own origin must pass those
headers through unchanged, and should sandbox PDFs too, so that a PDF opened from its direct link
can't act as a page of the forum (browsers may then decline to show it; the forum's Download
buttons are unaffected). With nginx proxying dmart at `/api/`:

```nginx
# in the http block
map $uri $dmart_payload_csp {
    ~^/api/(public|managed)/payload/ "sandbox";
    default "";
}

# in the location that proxies dmart
location /api/ {
    # … as it is, plus:
    add_header Content-Security-Policy $dmart_payload_csp always;
}
```

nginx sends no header when the value is empty, so only file downloads get it.

## Search engines

Montada is a SvelteKit single-page app paired with full search-engine publishing so Google, Bing,
Yandex, DuckDuckGo, and social link previews can index every public thread, reply, side reply,
category, tag, event, and forum page — no matter how you host your forum.

### What Montada publishes

- **Full semantic HTML & structured data:** Every public thread publishes its opening post, verified
  uploaded images, top-level replies, and nested side replies across numbered pages (`?page=2`,
  `?page=3`, …), with `DiscussionForumPosting` (plus `QAPage` / `acceptedAnswer` for Q&A threads
  and `Event` for event threads), `BreadcrumbList`, `CollectionPage` / `ItemList` on categories,
  events, and tags, `WebSite` on the home page, Open Graph, and Twitter Cards.
- **Unified reply pagination (`10 | 25 | 50`):** Admins choose how many top-level replies appear per
  page in **Admin › Settings › Replies per page** (default `50`). Every layout (Default, Classic,
  Saha, Jawab, Halqa), the crawler HTML, and the XML sitemaps use the same page size and
  self-referencing canonicals (`/t/<cat>/<id>` for page 1, `/t/<cat>/<id>?page=N` for page N).
- **Sitemaps, RSS feeds & discovery:** Automatically emits `/sitemap.xml` (splitting into a Sitemap
  Index under `/sitemaps/<part>.xml` above 5,000 URLs), dynamic `/robots.txt` (with AI crawler
  presets and custom rules), RSS 2.0 feeds (`/feed.xml` and `/c/<cat>/feed.xml`), site verification
  meta tags (Google Search Console, Bing, Yandex), and IndexNow key verification (`/<key>.txt`).
- **Strict privacy boundary:** Private routes (`/admin`, `/setup`, `/login`, `/register`, `/saved`,
  `/notifications`, `/following`, `/new`, `/search`, `/members`, `/drafts`, `/missed`, `/scheduled`,
  `/u/*`), members-only/staff/private tiers, approval-queue items, scheduled posts, and forums with
  `require_login_to_read` or **Allow search engines** switched off are never indexed (`noindex` /
  `Disallow: /`).

### Configuring SEO in Admin › Settings

After setup (or **Update forum** on an existing install), open **Admin › Settings**:

1. **Replies per page** (inside the Language card) — pick `10`, `25`, or `50` top-level replies per
   page.
2. **Search engine health check** — probes your live site from your browser for HTTPS/canonical
   match, public visibility, `robots.txt`, `sitemap.xml`, raw non-JS thread HTML + JSON-LD, real
   `404` status (no soft-404s), RSS feeds, and IndexNow key file.
3. **Site address & indexing** — set your canonical public URL, toggle indexing on/off, control tag
   indexing & minimum thread threshold, choose an AI crawler policy, upload a default `1200×630`
   social share card, and add custom `robots.txt` rules with live preview.
4. **Search engine verification & instant discovery** — paste Google / Bing / Yandex verification
   codes, toggle IndexNow with 1-click key generation, and follow the **Get listed** checklist.
5. **Hosting config generator** — copy ready-to-paste configs pre-filled with your forum's exact
   origin, DMART URL, and space (also available via CLI: `npm run seo:config -- --target docker`).

### Hosting modes

Pick whichever mode matches how you host Montada:

#### Mode 1 (Recommended): `montada-serve` (Docker or Node 22)

`scripts/seo/server.mjs` is a zero-dependency Node 22 HTTP server that serves the built SPA,
renders crawler-complete HTML on demand with bounded stale-while-revalidate caching, returns real
HTTP `404` on missing/non-public paths and `301` on `?page=1` or out-of-range pages, and serves
dynamic `/robots.txt`, `/sitemap.xml`, `/feed.xml`, `/<key>.txt`, and `/config.json`.

**With Docker Compose:**

```bash
PUBLIC_URL=https://forum.example.com \
DMART_URL=http://host.docker.internal:8383 \
PUBLIC_DMART_URL=/api \
SPACE=montada \
docker compose -f docker-compose.seo.yml up -d --build
```

**Or directly with Node 22:**

```bash
npm run build
PUBLIC_URL=https://forum.example.com DMART_URL=http://127.0.0.1:8383 SPACE=montada npm run seo:serve
```

Put Caddy, nginx, or Apache in front for HTTPS termination — run `npm run seo:config -- --target caddy`
(or `nginx` / `apache`) or copy from **Admin › Settings › Hosting config generator**.

To enable instant cache busting when posts change, pass `SEO_INVALIDATE_SECRET` to `montada-serve`
and install the DMART plugins with `--seo-invalidate-url http://127.0.0.1:3000/_seo/invalidate`
and `--seo-invalidate-secret <same-secret>`. Without a secret, `montada-serve` takes an invalidation
only from a request made on its own machine straight to it, never one a reverse proxy passed on
(in Docker the plugin's requests don't count as local, so set the secret there), and the generated
nginx, Caddy and Apache configs refuse `/_seo/invalidate` from outside either way.

#### Mode 2: Static Snapshots (`scripts/seo/generate.mjs` + nginx)

Prefer zero Node runtime on the web edge? `scripts/seo/generate.mjs` pre-renders every public page
(including paginated `t/<cat>/<id>/page-N/index.html` and `c/<cat>/page-N/index.html`), sitemaps,
RSS feeds, `robots.txt`, and `/<key>.txt` to disk:

```bash
npm run build
npm run seo:snapshot -- --once --origin https://forum.example.com --out ../montada-seo
```

| Argument         | Variable           | Default                                        |
| ---------------- | ------------------ | ---------------------------------------------- |
| `--origin`       | `SEO_ORIGIN`       | required: the site's origin, `https://…`       |
| `--out`          | `SEO_OUT_DIR`      | required: the output folder                    |
| `--web-root`     | `SEO_WEB_ROOT`     | `build`: the app's build, with `config.json`   |
| `--dmart-url`    | `SEO_DMART_URL`    | `config.json`'s `dmartUrl`, against the origin |
| `--space`        | `SEO_SPACE`        | `config.json`'s `space`                        |
| `--delay-ms`     | `SEO_DELAY_MS`     | `500` between two requests                     |
| `--interval-min` | `SEO_INTERVAL_MIN` | `10` minutes between runs                      |
| `--once`         | `SEO_ONCE=1`       | off: runs periodically                         |
| `--max-threads`  | `SEO_MAX_THREADS`  | `10000` (up to `500000`)                       |
| `--replies`      | `SEO_REPLIES`      | `1000` top-level replies per thread            |

dmart's dates carry no time zone: run the generator with `TZ` set to the dmart host's zone.

Run `npm run seo:config -- --target nginx` (Option B at the bottom of the output) for the complete
nginx `map $arg_page $seo_page` snippet that serves `?page=N` snapshots, `/sitemaps/*.xml`,
`/<key>.txt`, and RSS feeds cleanly.

#### Mode 3: Edge / Serverless Platforms (Cloudflare Pages, Vercel, Netlify)

Thin adapters reusing `scripts/seo/runtime.mjs` live in:

- [`deploy/cloudflare/`](deploy/cloudflare/README.md) — Cloudflare Pages Functions
- [`deploy/vercel/`](deploy/vercel/README.md) — Vercel Node 22 Function
- [`deploy/netlify/`](deploy/netlify/README.md) — Netlify Edge Functions

Set `PUBLIC_URL`, `DMART_URL`, `PUBLIC_DMART_URL`, and `SPACE` in your platform's environment
variables (your DMART server must be reachable over HTTPS from the edge host).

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
on the same PostgreSQL, and with an empty home folder of its own, so it runs none of the plugins
in your `~/.dmart/plugins`. They need a second settings file, `dev/dmart-e2e.env`, made from yours:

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

Montada's own plugins have their unit tests in `npm test`. The rest of their tests need a dmart
that runs them (see [Plugins](#plugins)), so the runs above leave them out. The end-to-end
run with them installs the plugins in a home folder of its own, then runs the setup spec and
the specs that need the plugins:

```bash
E2E_PLUGINS=1 npm run test:e2e
```

For the integration tests, install the plugins for the `ittest` space, restart your dmart with
them, and run the plugin suite. Without the plugins, it skips itself:

```bash
plugins/install.sh --home ~/.local/share/montada-dmart-it --space ittest --dmart-url http://127.0.0.1:8383
dev/start-dmart.sh --stop
MONTADA_DMART_HOME=~/.local/share/montada-dmart-it dev/start-dmart.sh --background
ITTEST_PLUGINS=1 MONTADA_DMART_HOME=~/.local/share/montada-dmart-it npm run test:int -- tests/integration/plugins.int.test.ts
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
