# How Montada sets up spaces, roles, permissions, schemas and plugins

Montada is a static SvelteKit front end. It has no server code of its own: every record and
every access rule lives in **csdmart**. This page explains what Montada creates in dmart, where
it lives, who creates it, and which file defines it.

## The one rule that shapes everything

**Only a dmart global admin can write permissions and roles.** A forum admin can't, even with
`MANAGEMENT_EXEMPT_ROLES`. So Montada works like this:

- **The base permissions and roles are fixed at install.** The installer runs as a global admin
  and creates them from code.
- **Forum admins control access in two other ways.** They assign roles to accounts, and they
  move categories between **access tiers**: folders whose grants never change.
- **The one exception is custom roles.** Their permissions are written at runtime, but only after
  a one-time sign-in by a global admin (see [§7](#7-custom-roles)).

---

## 1. Which space, and the server settings

[`static/config.json`](../static/config.json) chooses the space:

```json
{ "dmartUrl": "http://localhost:8383", "space": "montada" }
```

Every dmart name is built from the space: `<space>_member`, `<space>_mod_all`, and so on
([`src/lib/model/names.ts`](../src/lib/model/names.ts)). In the rest of this page `montada`
stands for "the space". The dev forum is `montada`. The integration and e2e tests use a
separate space, `ittest` ([`tests/integration/env.ts`](../tests/integration/env.ts)).

Montada also needs these lines in dmart's config. The template is
[`dev/dmart.env.example`](../dev/dmart.env.example), and the setup wizard shows them as a
checklist:

| Setting | Why |
|---|---|
| `USER_CREATE_DEFAULT_ROLE="montada_member"` | People who sign up become forum members. |
| `MANAGEMENT_EXEMPT_ROLES="montada_admin"` | Since dmart 1.7.9, a grant on `management/users` counts only for admin accounts or exempt roles. Without this line, forum admins can't manage users. Custom roles are never added here. |
| `IS_REGISTRABLE=true` and `IS_OTP_FOR_CREATE_REQUIRED=true` | Open sign-up, which needs an emailed code. Set `IS_REGISTRABLE=false` for invite-only or closed forums. |
| `ALLOWED_CORS_ORIGINS` | The forum's origin. |
| `ENFORCE_FOLDER_CONTENT_POLICY` stays `true` (dmart's default) | The folder rules in [§3](#3-the-space-layout) depend on it. The custom roles repair checks it. |

---

## 2. The installer: the only thing that writes the structure

[`src/lib/setup/installer.ts`](../src/lib/setup/installer.ts) runs in three places:

- the **setup wizard** at `/setup`, where you sign in as a dmart global admin such as `dmart`;
- **`npm run dev:seed`** ([`dev/seed.ts`](../dev/seed.ts)), which installs `montada` and adds
  demo content;
- the **e2e and integration setup**, which installs `ittest`.

It is **idempotent**. Each step uses one of two helpers:

- **`ensure`** creates the record when it's missing and never touches an existing one. Content
  the admin owns uses it: categories, thread schemas, the profile.
- **`converge`** creates the record, or rewrites it to match the code when it has drifted.
  Everything Montada owns uses it: tier folders, fixed schemas, permissions, roles, the bot
  account.

> **Manual edits to `montada_*` permissions or roles in dmart's own admin are overwritten** the
> next time the installer runs.

The steps, in order. They run by category, the categories the wizard shows
([`src/lib/setup/checklist.ts`](../src/lib/setup/checklist.ts)), so each category runs as one
block. Within that order every step follows what it needs: `reports` comes before the narrowed
grants, the grants and roles before every feature marker, and the bot accounts before the
features that act as them. `settings` comes after every step that can refuse, because
`/settings/forum` is what marks the forum installed, and before `events`, which reads it.

**Forum basics**

| # | Step | What it does |
|---|---|---|
| 1 | `space` | Creates the `montada` space. |
| 2 | `folders` | Creates the top folders (`settings`, `categories`, `c`, `profiles`, `notifications`, `reports`, `reads`, `follows`, `saved`, `prefs`, `badges`, `groups`, `people`, `modlog`, `modnotes`, `standing`, `pending`, `invites`, `scheduled`, `series`, `staff_replies`, `automod`, `schema`) and the eight tier folders `c/<tier>`. |
| 3 | `schemas` | Converges the 26 fixed schemas. Creates `thread_<type>` for each post type if it's missing. |
| 4 | `reports` | Backfills `category` and `private` on old reports. It runs **before** permissions, because the moderators' row filter depends on those fields. |

**Roles and access**

| # | Step | What it does |
|---|---|---|
| 5 | `permissions` | Converges the 50 base permissions in `management/permissions`. |
| 6 | `roles` | Converges the 9 base roles in `management/roles` (the member role following the stored approval queue setting). Then writes `/settings/custom_roles_ready`, the marker the Roles pages wait for. |
| 7 | `anonymous_roles` | Adds `montada_branding` and `montada_public` to dmart's `anonymous` user. Turns `montada_public` on or off to match "require login to read". |
| 8 | `notifier` | Converges the bot account `montada_notifier` (type `bot`, role `montada_notifier`). If a non-bot account already has that name, the step refuses. |
| 9 | `jobs` | Converges the bot account `montada_jobs` (type `bot`, roles `montada_admin` and `montada_jobs`), made without a password: the `montada_jobs` plugin's install sets one on the host (`dmart passwd`). If a non-bot account already has that name, the step refuses. |

**Settings and pages**

| # | Step | What it does |
|---|---|---|
| 10 | `settings` | Creates `/settings/forum`. On an existing forum it only adds the built-in member tags and migrates an untouched v1 theme. |
| 11 | `announcement` | Writes `/settings/announcement_ready`: the settings schema (step 3) now takes the announcement bar. The admin's Announcement card waits for it. |
| 12 | `pages` | Writes `/settings/pages_ready`: the `forum_pages` schema (step 3) is in place. The admin's Pages card (Rules and About) waits for it; the card's first save makes `/settings/pages`. |
| 13 | `ranks` | Writes `/settings/ranks_ready`: the settings schema (step 3) now takes the earned-ranks ladder. The admin's Ranks card waits for it. |
| 14 | `seo` | Writes `/settings/seo_ready`: the settings schema (step 3) now takes the search-engine settings (`seo`) and `threads.replies_per_page`, and the `seo_status` schema is in place. The admin's search-engine cards and Replies per page control wait for it. |

**Moderation**

| # | Step | What it does |
|---|---|---|
| 15 | `modlog` | Writes `/settings/modlog_ready`: the moderation log and moderator notes are in place (their folders, schemas and grants came with the steps above). Staff see the log and notes once it exists. |
| 16 | `suspensions` | Writes `/settings/suspensions_ready`: the suspended role, its grants, `/standing` and the forum admin's widened row filter are in place. Warn, Suspend and Lift appear once it exists. |
| 17 | `queue` | Writes `/settings/queue_ready`: the trusted role, `/pending` and their grants are in place. The approval queue's card and tab appear once it exists. |
| 18 | `duplicates` | Once (until its marker exists): adds `duplicate_of` and `duplicate_locked` to every post type's `thread_<type>` schema, gives the custom roles' grants already on the server (`<space>_crp_*`) the field limits their power has now (only `restricted_fields`), takes both keys, in any shape, off every entry of the space that holds one (before the marker no grant refused them: a mark found is a member's), then writes `/settings/duplicates_ready` (the member grants refusing them, the `duplicate` notification kind and the log's `duplicate`/`not_duplicate` actions came with the steps above). "Duplicate of…" waits for it, and so do the banner and the lists' Duplicate chip. Moving a thread keeps the marks it touches true: its own goes when its readers can't read the original from where it went, and its duplicates follow it or lose the mark. |
| 19 | `staff_replies` | Once (until its marker exists): the custom roles with Moderate already on the server (`<space>_cr_*` listing their `_mod` permission) get their `replies` grant (made, then listed on the role), then it writes `/settings/staff_replies_ready`: `/staff_replies`, the `staff_reply` schema and the staff grants (`mod_replies` on the moderator role) came with the steps above. The Saved replies button waits for it. The custom roles step that follows converges the rest. |
| 20 | `automod` | Writes `/settings/automod_ready`: `/automod`, the `automod` schema, the staff's read grant and the jobs account's history read (steps above) are in place. The admin's Auto-moderation card and the `montada_automod` plugin wait for it. |
| 21 | `slow_mode` | Once (until its marker exists): adds `slow_mode_seconds` (a thread's own slow mode) to every post type's `thread_<type>` schema (the category schema took it in step 3, and the member grants refuse it), then writes `/settings/slow_mode_ready`. The category form, the moderation menu and `montada_guard` wait for it. |
| 22 | `auto_close` | Once (until its marker exists): adds `closed_reason` and `closed_days` (the auto-close mark; `closed_days` one of the offered days, and the member grants refuse both) to every post type's `thread_<type>` schema, then writes `/settings/auto_close_ready` (step 3 made the category schema take `auto_close_days`). The category form's **Close threads after** setting and the `montada_jobs` plugin's auto-close wait for it. |

**Threads and posts**

| # | Step | What it does |
|---|---|---|
| 23 | `events` | Once (until its marker exists): adds `event` to every post type's `thread_<type>` schema, switches `features.events` on in the stored settings, then writes `/settings/events_ready` (the admin's Events switch waits for it). A later run leaves an admin's "off" alone. |
| 24 | `templates` | Writes `/settings/templates_ready`: the category schema (step 3) now takes a starting text for new threads. The admin's category form waits for it. |
| 25 | `wiki` | Once (until its marker exists): adds the `wiki` flag to every post type's `thread_<type>` schema, then writes `/settings/wiki_ready` (the wiki grants came with steps 5 and 6). Marking a thread a wiki and editing someone else's wiki wait for it. |
| 26 | `scheduled` | Once (until its marker exists): adds `publish_at`, `publish_failed` and `publish_error` to every post type's `thread_<type>` schema, then writes `/settings/scheduled_ready` (`/scheduled`, its grants and the jobs account came with the steps above). "Publish later" and the `montada_jobs` plugin wait for it. |
| 27 | `attachments` | Writes `/settings/attachments_ready`: the settings schema (step 3) now takes file attachments and voice notes. The admin's file settings wait for it; members attach nothing until an admin turns files on there. |
| 28 | `series` | Writes `/settings/series_ready`: `/series`, the `series` schema and their grants (steps above) are in place. "Add to series" waits for it; readers need nothing (before it the series query finds nothing). |
| 29 | `previews` | Once (until its marker exists): adds `previews` (a post's link preview cards) to every post type's `thread_<type>` schema (the reply schema follows the code in step 3), then writes `/settings/previews_ready`. The composer asks for previews, and `montada_api` makes them, only after it. |

**Notifications and invites**

| # | Step | What it does |
|---|---|---|
| 30 | `follow_topics` | Writes `/settings/follow_topics_ready`: follow records (step 3) now take a category or a tag and notifications `follow_thread`. The Follow buttons of category and tag pages, and `montada_follow`'s new-thread alerts, wait for it. |
| 31 | `search_alerts` | Writes `/settings/search_alerts_ready`: follow records (step 3) now take a saved search (`kind: search`, `query`, `category`, `tag`) and notifications `follow_search` (with `query`). The search page's "Alert me about new matches", the Following page's Search alerts and `montada_follow`'s search alerts wait for it. |
| 32 | `notify_prefs` | Writes `/settings/notify_prefs_ready`: the `notify_prefs` schema (step 3) of a member's `/prefs/<member>/notify` is in place. The notifications page offers its Settings, and `montada_push` reads them, only after it. |
| 33 | `push` | Writes `/settings/push_ready`: the `push_devices` schema (step 3) of a member's `/prefs/<member>/push` is in place. The notifications page offers phone notifications, and `montada_push` sends, only after it. |
| 34 | `invites` | Writes `/settings/invites_ready`: `/invites`, the `invite` schema, their grants and the notifier (steps above) are in place. The admin's Invite links page and the `montada_signup` plugin wait for it. |

**Categories and members**

| # | Step | What it does |
|---|---|---|
| 35 | `categories` | For each new category: the folder first, then its `/categories/<key>` entry. A category that already has an entry is never touched again. |
| 36 | `profile` | Creates the installing admin's profile. |
| 37 | `directory` | Gives the `unlisted` tag to the profile of an account that is gone, banned or holds no forum role (the global admin's, made in step 36), and takes it off a member's that has it wrongly, so the members directory lists forum members only. |

**"Update forum"** (the wizard on an installed forum) runs the same steps with the stored
settings and no categories. Then it runs three more
([`src/lib/setup/wizard.svelte.ts`](../src/lib/setup/wizard.svelte.ts)):

1. **converge custom roles** (`repairRoles`);
2. **re-apply member tags** to everyone (`reapplyAll`);
3. **check the follow plugin** (`checkPlugin`, see [§10](#10-plugins)).

The wizard's checklist shows one row per category, with its steps listed when the row is opened.
Converging custom roles and re-applying member tags are listed under **Categories and members**,
and an install's logo upload gets a row of its own.

---

## 3. The space layout

Paths come from [`src/lib/model/paths.ts`](../src/lib/model/paths.ts).

```
montada (space)
├── settings/
│   ├── forum                   content · forum_settings   name, theme, features, access, post types,
│   │                                                       member tags, custom role definitions
│   ├── custom_roles_ready      content                    installer marker (§7)
│   ├── announcement_ready      content                    installer marker: the announcement bar
│   ├── events_ready            content                    installer marker: events
│   ├── pages                   content · forum_pages      the Rules and About pages (public to read)
│   ├── pages_ready             content                    installer marker: the Rules and About pages
│   ├── follow_status           content · follow_status    the follow plugin's last delivery
│   ├── badges_status           content · badges_status    member tags "out of date" flag
│   ├── modlog_ready            content                    installer marker: the moderation log is there
│   ├── suspensions_ready       content                    installer marker: suspensions are there
│   └── queue_ready             content                    installer marker: the approval queue is there
├── categories/<key>            content · category         name, tier, post types… (public)
├── c/                                                     every post, by access tier (§4)
│   └── <tier>/                 folder   accepts folders only (nothing can be posted at a tier)
│       └── <category>/         folder   accepts content with a thread_<type> schema only
│           └── <thread>        content · thread_<type>
│               └── <reply>     content · reply            (subpath …/<category>/<thread>)
│                   attachments on a thread or reply:
│                     reaction  <user>_<kind>    one per person per kind
│                     media     images and files
│                     json      vote_<user>      poll vote (threads only)
│                     json      rsvp_<random>    an event's RSVP (threads only; one per member, by owner)
├── profiles/<user>/profile     content · profile          public profile (avatar = media attachment)
├── notifications/<user>/<id>   content · notification     each member's inbox
├── reports/<id>                content · report
├── reads/<user>/<thread uuid>  content · read_record      private to the member
├── follows/<user>/<thread uuid> content · follow_record   private to the member (also fc_/ft_<hash>: a category or a tag; fs_0 … fs_9: a saved search)
├── saved/<user>/<post uuid>    content · saved_record     private to the member (threads and replies)
├── prefs/<user>/mutes          content · mute_list        private to the member (who they ignore, what they mute)
├── prefs/<user>/push           content · push_devices     private to the member (their phone notification devices)
├── prefs/<user>/notify         content · notify_prefs     private to the member (alert groups switched off, quiet hours)
├── badges/<user>               content · badge            public tag list per person
├── groups/<key>                content · member_group     admins only
├── people/<user>               content · person           admins only (own role, applied and pending)
├── modlog/<id>                 content · mod_log          the moderation log: staff append, nobody edits
├── modnotes/<member>/<id>      content · mod_note         staff notes about a member
├── staff_replies/<id>          content · staff_reply      saved replies staff share: every one of them edits all
├── standing/<member>/suspension content · suspension      admins write; staff and the member read
├── pending/<author>/<category>[/<thread>]/<post>          a new member's post waiting for review
├── invites/<code>              content · invite           an invite link (code = 120 random bits); admins write,
│                                                          a visitor reads one by its exact name, never a list
│                   attachments: json <any name>  one sign-up that used it; counts for its owner (the
│                                                 notifier's, written by montada_signup, for the member it names)
├── scheduled/<author>/<category>/<thread>  content · thread_<type>  a thread waiting for its publish time;
│                                                          only its author and the jobs account read it
│   └── montada_jobs/<author>/<thread>                    the jobs plugin's staging copy, moved into its category
├── series/<author>/<series>    content · series           a thread series: title and parts, tagged s_<thread uuid>
│                                                          per part; everyone who reads the forum reads it, its
│                                                          author writes it, forum admins may delete it
└── schema/                     every schema above
```

What enforces this layout:

- **Tier folders** have `content_resource_types: ['folder']`.
- **Category folders** have `content_resource_types: ['content']` and
  `content_schema_shortnames: ['thread_<type>', …]`, one for each post type the category
  accepts. That is how a category limits its post types.
- dmart enforces both rules for every account, the global admin included.

In the `management` space (dmart's own), Montada owns these records:

```
management
├── permissions/montada_*                     50 base permissions (installer)
├── permissions/montada_crp_<key>_<power>     custom role permissions (§7)
├── roles/montada_{branding,public,member,trusted,moderator,admin,suspended,notifier,jobs}
├── roles/montada_cr_<key>                    custom roles (§7)
└── users/
    ├── anonymous            + montada_branding, montada_public
    ├── montada_notifier     bot account of the follow plugin
    ├── montada_jobs         bot account of the jobs plugin, + montada_admin
    └── <person>             montada_member [+ montada_moderator [+ montada_admin]] + montada_cr_<key>…
                             (or, while suspended, montada_suspended alone)
```

---

## 4. Access tiers: how a category's access works

Forum admins can't edit grants. So each category sits in one of eight tier folders, and each
tier has fixed grants ([`src/lib/model/tiers.ts`](../src/lib/model/tiers.ts)):

| Tier folder | Who reads | Who starts threads | Who replies | Typical use |
|---|---|---|---|---|
| `c/pub` | everyone | members | members | general discussion |
| `c/pubreply` | everyone | staff | members | news members answer |
| `c/pubstaff` | everyone | staff | staff | announcements |
| `c/mem` | members | members | members | members-only discussion |
| `c/memreply` | members | staff | members | members-only news members answer |
| `c/memstaff` | members | staff | staff | members-only announcements |
| `c/staff` | staff | staff | staff | the staff room |
| `c/priv` | admins plus chosen custom roles | the same | the same | private categories |

- **Staff** means moderators and admins.
- **A grant on a folder covers everything below it**: categories, threads, replies and
  attachments.
- **To change a category's access, the admin moves it** with all its content to another tier
  folder. The grants themselves never change.
- **`c/priv` is special.** Built-in moderators can't reach it. Only admins can, plus anyone a
  custom role gives access.
- **The two "members reply" tiers** (`c/pubreply`, `c/memreply`) are offered once "Update the
  forum" has written `/settings/reply_levels_ready`. dmart can't tell a reply from a thread by
  place, so `member_reply` allows only records with the `reply` schema there.

---

## 5. Schemas

They are defined in [`src/lib/model/schemas.ts`](../src/lib/model/schemas.ts) and stored in
`/schema` as `meta_schema` entries.

**Fixed schemas** follow the code. The installer rewrites them when they drift.

| Schema | Validates |
|---|---|
| `forum_settings` | `/settings/forum`: name, tagline, locale, theme, features (reactions, polls, attachments, `follow_alerts`, `events`, `review_new`, `review_posts`…), access (`require_login_to_read`, `signup`), auth, `post_types[]`, home, auth page, `member_tags[]`, `custom_roles[]`, `announcement` (the bar above every page: `on`, `text` of at most 280 characters, `tone`, `audience`, `ends_at` in epoch ms), `pages` (which of Rules and About are written: the links and the sign-up agreement read it here) |
| `forum_pages` | `/settings/pages`: `rules` and `about`, Markdown of at most 20 000 characters each, nothing else. Readable by everyone (the settings folder's branding grant), written by forum admins only |
| `category` | `name`, `description`, `icon`, `color`, `order`, `parent`, `post_types[]`, `tier` |
| `reply` | `body`, `quote_of`, `parent` (side replies), `deleted`, `edited_at`, `revisions` (the kept earlier versions, read by whoever reads the post) |
| `profile` | `displayname`, `bio`, `locale`, `signature` |
| `notification` | `kind` (reply, mention, accepted, moderation, follow_reply, side_reply, quote, follow_thread, duplicate, follow_search), `actor`, `target`, `excerpt`, `read`, `via` (a follow_thread's: category or tag), `query` (a follow_search's: the saved words) |
| `report` | `target`, `reason`, `note`, `category` (required), `private` (required), `status`, `resolution` |
| `read_record` / `follow_record` | a member's read position, and follow state, for one thread; a `follow_record` with `kind` `category` or `tag` and a `target` (the key or the tag) follows that instead, and one with `kind` `search` is a saved search (`query`, and its `category` and `tag` when it had them) |
| `saved_record` | a member's saved post: where it was when saved (`post_subpath`, `post_shortname`), `kind` (`thread` or `reply`), `saved_at` |
| `mute_list` | a member's one mute list: the `members` they ignore (shortnames) and the `categories` they mute (keys) |
| `notify_prefs` | a member's notification settings: `off` (the alert groups switched off, at most 32 names) and `quiet` (`on`, `from` and `to` as `HH:MM`, `tz` an IANA time zone). dmart stores no empty list or text, so `off` and `tz` may be missing (none) |
| `follow_status` / `badges_status` | status entries under `/settings` |
| `badge` / `member_group` / `person` | member tags, groups, and the per-person admin record |
| `mod_log` | one moderation log entry: `action`, `member`, `target`, `title`, `category`, `reason`, `detail`, `private` (required: built-in moderators' row filter reads it). Who did it is the entry's owner. |
| `mod_note` | a staff note about a member: `body` (its author is the owner) |
| `staff_reply` | a saved reply staff share: `title` (1 to 120 characters) and `body` (Markdown, 1 to 5,000 characters), nothing else; `{author}` and `{thread}` in it are filled in where it is inserted |
| `suspension` | a member's suspension: `until` and `since` (epoch ms), `reason`, and `roles` (what it took off the account, which lifting it gives back) |
| `series` | a thread series (round 3): `title` (1 to 120 characters) and `parts`, at most 50, each a thread's `category`, `shortname` and `uuid`; nothing else. The entry's tags repeat each part as `s_<thread uuid, no dashes>`, so a thread page finds its series with one query (`@tags:` in the folder of the thread's author) |

**Generated schemas.** There is one `thread_<post type>` per post type, built by
`buildThreadSchema`:

- **Fixed part:** `title`, `body`, `tags`, `pinned`, `locked`, `deleted`, `edited_at`,
  `revisions` (the kept earlier versions, read by whoever reads the thread), `accepted_reply`,
  `poll`, `event` (start and end in epoch ms, the author's zone, location, online link, and
  `until`, the end or an hour after the start, which `/events` queries; the `events` install step
  adds it to an older forum's thread schemas), `duplicate_of` (a duplicate's original: category,
  shortname and title) and `duplicate_locked` (the mark locked it; the `duplicates` install step
  adds both to an older forum's thread schemas).
- **Per post type:** `fields`, generated from the post type's custom fields.
- **Who writes it:** the installer creates it only if it's missing. After that it belongs to the
  admin's **Post types** page
  ([`src/lib/forum/admin/postTypesAdmin.ts`](../src/lib/forum/admin/postTypesAdmin.ts)), which
  rewrites it when the type changes.
- **The default post types** are `discussion`, `question` (Q&A) and `announcement`.

---

## 6. Base roles and permissions

Everything is defined in one pure, unit-tested module:
[`src/lib/model/permissions.ts`](../src/lib/model/permissions.ts) (`buildPermissions`,
`buildRoles`).

### Roles

| Role | Who holds it | Permissions |
|---|---|---|
| `montada_branding` | the `anonymous` user, always | `branding_read`, `invite_view` |
| `montada_public` | the `anonymous` user; **switched off (`is_active: false`) while "require login to read" is on** | `public_read` |
| `montada_member` | everyone who signs up (`USER_CREATE_DEFAULT_ROLE`) and everyone invited | `branding_read`, `public_read`, `member_read`, `member_post`, `member_reply`, `member_interact`, `member_own`, `member_detach`, `member_profile`, `member_notify`, `member_inbox`, `member_report`, `member_redeem`, `member_reads`, `member_follows`, `member_saved`, `member_prefs`, `member_pending`, `member_wiki`, `member_wiki_log`, `member_scheduled`, `member_series`, `member_series_edit` (while the approval queue is on: without `member_post`, `member_reply`, `member_wiki` and `member_wiki_log`) |
| `montada_trusted` | every member when the approval queue is turned on, and a new member once enough of its posts were approved | `member_post`, `member_reply`, `member_wiki`, `member_wiki_log` |
| `montada_moderator` | assigned by an admin | `mod_all`, `mod_folders`, `mod_reports`, `mod_log`, `mod_notes`, `mod_notes_own`, `mod_standing`, `mod_pending`, `mod_replies`, `mod_automod` |
| `montada_admin` | assigned by an admin, or made in the wizard | `admin_space`, `admin_users`, `admin_invite`, `admin_public_toggle`, `admin_log`, `admin_series` |
| `montada_suspended` | a suspended account, in place of its forum roles (an admin swaps them) | `branding_read`, `public_read`, `member_read`, `member_inbox`, `member_reads`, `member_follows`, `member_saved`, `member_prefs`, `suspended_presence`, `suspended_standing` |
| `montada_notifier` | only the bot account `montada_notifier` | `notifier_follows`, `notifier_notify`, `notifier_read`, `notifier_invites` |
| `montada_jobs` | only the bot account `montada_jobs` (which also holds `montada_admin`) | `jobs_scheduled`, `jobs_pending`, `jobs_notify`, `jobs_history` |

**Roles stack like a ladder.** A moderator holds `member` and `moderator`. An admin holds all
three (`rolesForForumRole`). Every forum role has `grantable_by: ['montada_admin']`, so a forum
admin can promote, demote and ban. The notifier and jobs roles have `grantable_by: []`, so only a
global admin can give them.

### Permissions

| Permission | Where (`montada` subpaths) | Types | Actions | Limits |
|---|---|---|---|---|
| `branding_read` | `settings`, `categories`, `schema` | content, schema, folder, media | view, query | none |
| `invite_view` | `invites` | content, json | view | **no `query`**: dmart lists rows only through a grant with `query` (its query policies), so an invite and its uses are read by exact code, and every listing or search of `/invites` is empty (tested: search, by name, text, attachments, aggregations, counters, random, tags, history, the live socket; dmart's semantic search answers only signed-in accounts, which hold no grant there) |
| `public_read` | `profiles`, `badges`, `series`, `c/pub`, `c/pubreply`, `c/pubstaff` | content, folder, reaction, media, json, comment | view, query | none |
| `member_read` | `c/mem`, `c/memreply`, `c/memstaff` | same | view, query | none |
| `member_post` | `c/pub`, `c/mem` | content | create | can't set `pinned`, `locked`, `duplicate_of`, `duplicate_locked`, `tags`, `acl` |
| `member_reply` | `c/pubreply`, `c/memreply` | content | create | schema `reply` only; can't set `pinned`, `locked`, `duplicate_of`, `duplicate_locked`, `tags`, `acl` |
| `member_interact` | the six non-staff tiers | reaction, media, json | create | can't set `tags`, `acl` |
| `member_own` | `c` | content, reaction, media, json | update | **own records only**; may set no schema but `reply`; can't set `pinned`, `locked`, `duplicate_of`, `duplicate_locked`, `acl` |
| `member_detach` | `c` | reaction, media, json | delete | own records only (un-react, un-vote) |
| `member_wiki` | `c/pub`, `c/pubreply`, `c/mem`, `c/memreply` | content | update | row filter `@payload.body.wiki:true -@payload.body.locked:true -@payload.body.deleted:true @payload.schema_shortname:thread_*`; can't send any thread or reply key but `body` and `edited_at` (the list is derived from the schemas), `payload.schema_shortname`, or any top-level key an update writes; content type `json` only |
| `member_wiki_log` | the same four tiers | comment | create | can't set `tags`, `acl` |
| `member_profile` | `profiles/__current_user__` | content, media | create, update, delete | can't set `tags`, `acl` |
| `member_notify` | `notifications` | content | create | can't set `tags`, `acl` |
| `member_inbox` | `notifications/__current_user__` | content | view, query, update, delete | can't set `acl` |
| `member_report` | `reports` | content | create | can't set `tags`, `acl` |
| `member_redeem` | `invites` | json | create | can't set `tags`, `acl`; a use counts for its owner, so a member counts only its own |
| `member_reads`, `member_follows`, `member_saved`, `member_prefs` | `reads/__current_user__`, `follows/__current_user__`, `saved/__current_user__`, `prefs/__current_user__` | content | view, query, create, update, delete | can't set `tags`, `acl` |
| `mod_all` | the seven shared tiers (not `c/priv`) | content, reaction, media, json, comment | view, query, create, update, delete, unlock | none |
| `mod_folders` | the seven shared tiers | folder | view, query | read only |
| `mod_reports` | `reports` | content, reaction, media, json | everything above | row filter `@payload.body.private:false` |
| `mod_log` | `modlog` | content | view, query, create | row filter `@payload.body.private:false`; can't set `tags`, `acl` |
| `admin_log` | `modlog` | content | view, query, create | can't set `tags`, `acl` |
| `mod_notes` | `modnotes` | content | view, query, create | can't set `tags`, `acl` |
| `mod_notes_own` | `modnotes` | content | delete | own records only |
| `mod_replies` | `staff_replies` | content | view, query, create, update, delete | can't set `tags`, `acl`; no `own`: every staff member edits and deletes every entry (forum admins hold it through the moderator role) |
| `mod_standing` | `standing` | content | view, query | none |
| `mod_automod` | `automod` | content | view, query | none (moderators read auto-moderation's rules; forum admins write them through `admin_space`) |
| `member_pending` | `pending/__current_user__` | content, media, json | view, query, create, update, delete | can't set `pinned`, `locked`, `duplicate_of`, `duplicate_locked`, `tags`, `acl`; `payload.schema_shortname` only the post types' `thread_<type>` and `reply` (converged by "Update forum") |
| `mod_pending` | `pending` | content, media, json | view, query, update, delete, unlock | none |
| `member_scheduled` | `scheduled/__current_user__` | content, media, json | view, query, create, update, delete | can't set `pinned`, `locked`, `duplicate_of`, `duplicate_locked`, `tags`, `acl`; `payload.schema_shortname` only the post types' `thread_<type>` (no staff grant reaches `scheduled`: they are drafts) |
| `member_series` | `series/__current_user__` | content | create, delete | can't set `tags`, `acl`; content type `json` and schema `series` only. A new series is made untagged; its own update writes the tags |
| `member_series_edit` | `series/__current_user__` | content | update | can't set `acl`; content type `json` and schema `series` only (an update moves nothing in, so it may write `tags`) |
| `admin_series` | `series` | content | view, query, delete | none (forum admins delete any member's series, never edit one) |
| `suspended_presence` | `profiles/__current_user__` | content | create, update, delete | can't set `payload`, `displayname`, `description`, `tags`, `acl` (the presence heartbeat only) |
| `suspended_standing` | `standing/__current_user__` | content | view, query | none |
| `admin_space` | `settings`, `categories`, `c`, `profiles`, `reports`, `schema`, `badges`, `groups`, `people`, `standing`, `invites`, `automod` | content, folder, schema, media, reaction, json | view, query, create, update, delete, move, attach, unlock | none |
| `admin_users` | `management/users` | user | view, query, update | row filter `@roles:montada_member\|montada_suspended`; can't touch email, phone, password, type, groups or sign-in fields |
| `admin_invite` | `management/users` | user | create | the same, and the new account must hold `montada_member` |
| `admin_public_toggle` | `management/roles` | role | view, query, update | row filter `@shortname:montada_public`; can't touch permissions, `grantable_by` or roles |
| `notifier_follows` | `follows` | content | view, query, create | none |
| `notifier_notify` | `notifications` | content | create | none |
| `notifier_read` | `c` | content, folder | view, query | none |
| `notifier_invites` | `invites` | content, json | view, create | can't set `tags`, `acl` |
| `jobs_scheduled` | `scheduled` | content, media, json | view, query, create, update, delete, unlock, assign, attach | none |
| `jobs_pending` | `pending` | content, media, json | create | none (a move's destination is judged as a create) |
| `jobs_notify` | `notifications` | content | create | none |
| `jobs_history` | `c` | history | view, query | none (`montada_automod` reads a post's history to undo an edit with a blocked word) |

### Why the limits look the way they do

Each limit closes a hole that was verified against a running dmart:

- **`tags` is restricted on every member create grant.** dmart treats a move's destination as a
  create of the stored record, and a stored record always carries `tags`. Restricting `tags`
  blocks every move a member could make: a thread into `profiles/<me>/`, where anyone could read
  it, or a notification into someone else's inbox.
- **A thread series is the one place a member writes `tags`, and only by an update.** Its create
  grant (`member_series`) restricts `tags` like every other, so nothing is moved into the public
  `/series/<me>` (tested: a member's move of its own thread there is refused); its update grant
  (`member_series_edit`) leaves `tags` open, as an update moves nothing in. dmart can't check
  which threads a series names, so readers do: a thread page looks only in the folder of the
  thread's author, and shows only the parts that author wrote.
- **`acl` is restricted on every member write.** Otherwise a member could hide a post from staff,
  or open a members-only post to anonymous visitors.
- **`pinned` and `locked` can't be set by members.** Only staff may set them. This is also why
  member edits must be `patch` requests carrying only the changed fields.
- **Nor a duplicate's mark.** `duplicate_of` and `duplicate_locked` are refused on every member
  grant that writes threads (creates, own updates, the waiting and scheduled folders), on a custom
  role's Reply and Start, and on wiki edits (their list is derived from the thread schemas), so
  an author can neither mark its own thread nor take a mark off. Staff (`mod_all`, `admin_space`)
  and Moderate (`crp_<key>_mod`) write them, as one full-body update with the lock.
- **A member's own update may set no schema but `reply` (`member_own`).** dmart judges a limited
  field only when a request sends it, so a member could create a record with no schema where they
  may only reply (`member_reply`, or a custom role's Reply power), then edit it into a thread.
  The limit refuses that edit. The app's own edits are body-only patches (no `schema_shortname`;
  dmart keeps the stored one), so authors still edit, delete and accept answers on their own
  threads.
- **Moderators can only read folders.** One folder move could otherwise publish or wipe a whole
  tier.
- **The moderation log is append-only.** No grant updates, deletes or moves anything in `modlog`
  (it is never one of `admin_space`'s folders), so an entry changes only through a dmart global
  admin. dmart ignores an `owner_shortname` sent with a create, so an entry's author can't be
  forged. Built-in moderators read and write only `private: false` entries (`c/priv` is out of
  their reach); forum admins all. The log is written by the acting staff member's browser after
  each action, so it is complete only as far as staff use the app (dmart's own history is the
  server-side trail).
- **A suspension is a role swap.** Only the forum admin role may change an account's roles (dmart
  cuts every other grant on `management/users`), so only admins suspend and lift; moderators warn.
  The account's forum roles (the ladder, the forum's custom roles, the trusted role) are written
  to `/standing/<user>/suspension` first, then swapped for `montada_suspended`; dmart applies a
  role change on the next request, with the same token. `admin_users`' row filter names the
  suspended role too, or the account would leave the forum admin's reach (dmart judges an
  update's after-image by the filter). Lifting puts back only forum roles from the record. dmart
  has no timer: an admin's browser lifts expired suspensions (on its next page load, throttled,
  and on the users page). The member-tags bookkeeping leaves a suspended account alone.
- **The approval queue moves the create grants, not the people.** dmart gives every sign-up the
  member role (`USER_CREATE_DEFAULT_ROLE`, unchanged), so while the queue is on the member role
  holds no `member_post`/`member_reply`: the trusted role does. Turning it on first gives every
  member the trusted role (and adds it to the roles each suspension gives back), then rewrites the
  member role; both need a dmart global admin (the settings card's server-admin prompt). The
  setting is saved first (newcomers' posts then go to `/pending`, which members may always
  write); turning it off gives the member role its grants back first, then saves the setting.
  `features.review_applying` marks a run until it finishes, so an interrupted one shows on the
  card as unfinished, and "Update forum" keeps the grants on meanwhile. The installer builds the member role from the
  stored setting, so "Update forum" never turns a queue off. A newcomer's post waits in
  `/pending/<author>/…`, which only it and staff read; staff approve by moving it into place
  (`update` there, `create` in the category through `mod_all`; uuid, owner and date kept) or
  reject by deleting it. A member can't move its own waiting post (no create grant of its own
  allows a record carrying `tags`). Promotion is a role change, decided on the member's live
  posts under `/c` (the posts staff published for it), never on log entries, which any staff
  member can append: an admin's approval trusts at once; a moderator's logs `trust_due`, a hint
  an admin's browser checks on its next page load. A `trust_due` counts only when its dmart owner
  holds the built-in moderator or admin role at that moment and isn't the member it names (a
  custom role's holder posts directly and may append to the log). Records under `/pending` that
  the queue can't publish (another depth, no or another schema, a non-JSON payload: dmart can't
  refuse those, since a grant covers every depth under its subpath and a field limit applies only
  when the field is sent) are listed to staff apart, never offered for approval, and deleted
  there; they never take a place among the posts listed for review.
- **Wiki posts are a filtered, blacklisted `update`.** `member_wiki` lets a member edit a thread
  it doesn't own only where the stored record and the result are a wiki thread (thread schema, so
  a reply marked wiki gets no editors) that is neither locked nor deleted. dmart's field limits
  refuse a listed key whenever a request sends it, so the grant lists every thread and reply key
  but the text and its edit date (`revisions`, the title, the flag itself among them), derived
  from the schemas so a key added later is refused too. It is granted per tier where members
  reply, never on `c` (a filtered grant on `c` ignores read access); `c/priv` gets none, so
  categories open only to custom roles have no wiki editing by members, and custom roles give
  none. Each wiki edit is also recorded as a `comment` on the thread (`member_wiki_log`; dmart
  sets its owner and date), which no member grant updates or deletes; staff can (`mod_all`).
  Residual risks: a wiki editor can add body keys the schemas don't name and set `edited_at`;
  an edit sent through the API without its record shows without a name, and a record's replaced
  text is its writer's word; dmart applies no row filter to an attachment's create, so a member
  can add a record to any thread in those tiers (the history keeps only records that match a
  version the thread really had); dmart's `update` implies `lock`, so a member who may edit a
  wiki can lock it for the lock period (staff break it); records outlive a soft delete.
- **`admin_space` lists folders explicitly** instead of `__all_subpaths__`. Forum admins don't
  reach `reads`, `follows`, `saved`, `prefs` or `notifications` (a member's privacy holds
  against admins too), and they can't write the space record itself.
- **Require-login is the `montada_public` role switched off.** A forum admin can switch it off.
  Switching it back on is a "reactivation", which dmart allows only to a global admin, so the
  admin's Settings page asks for a one-time server-admin sign-in.

---

## 7. Custom roles

Custom roles are per-category roles an admin builds on `/admin/roles`, for example "Founders:
read the Founders' lounge, moderate Announcements". The pieces live in three places:

- **the definition:** [`src/lib/model/customRoles.ts`](../src/lib/model/customRoles.ts);
- **the server writes:** [`src/lib/forum/admin/roleServer.ts`](../src/lib/forum/admin/roleServer.ts);
- **the flow:** [`src/lib/forum/admin/customRoles.ts`](../src/lib/forum/admin/customRoles.ts).

A role's powers are edited only on its own page. A category's admin page lists the roles that
reach it, read-only, each linking to its role page, so saving a category never needs a
global admin sign-in.

**The definition lives in settings**, in `/settings/forum` → `custom_roles[]`:

```ts
{
  key: 'rk3j9x2ab',                 // 'r' + 8 random characters, never reused
  name: { en, ar }, description: { en, ar },
  powers:  { lounge: 'read', news: 'moderate' },  // what the admin wants
  applied: { lounge: 'read' } | null,             // what the server grants now
  ceiling?: {...},                                // only while an apply is unfinished
  retired?: true                                  // being deleted
}
```

**The powers are a ladder:** `read` < `reply` < `start` < `moderate`. Each one includes the ones
before it.

**What the definition becomes in dmart** (`buildRolePermissions`):

- **The role:** `montada_cr_<key>` with `grantable_by: ['montada_admin']`.
- **One permission per power that names at least one category:**
  `montada_crp_<key>_{read|interact|reply|start|mod|reports|log|replies}`.
- **Each category is listed under all eight tiers** (`c/pub/<cat>` … `c/priv/<cat>`), so moving a
  category to another tier never needs a rewrite.
- **`reply` is told apart from starting a thread by schema:**
  `allowed_fields_values: { payload.schema_shortname: ['reply'] }`. A record created with no
  schema gets through, but `member_own`'s own-update limit keeps the holder from editing it into
  a thread.
- **`reports`** uses the row filter `@payload.body.category:<cat1>|<cat2>…`.
- **`log`** (Moderate): create only on `modlog`, row filter
  `@payload.body.private:false @payload.body.category:<cat1>|<cat2>… @payload.body.action:pin|unpin|lock|unlock|move|delete|report_resolved|duplicate|not_duplicate`.
  The holder's moderation actions are logged, about its own categories and never as private
  entries (an action in a private category goes unlogged rather than shown to built-in
  moderators), and only the actions Moderate takes: never `trust_due`, `approve`, `warn` or the
  like, which built-in staff write and an admin's browser may act on. It reads no entry.
  "Update forum"'s custom roles step adds it to roles applied before it existed, and narrows an
  older one to these actions.
- **`reply` and `start` can't set `pinned`, `locked`, `duplicate_of` or `duplicate_locked`.**
  "Update forum"'s custom roles step re-applies every role, so older ones get these limits too.
- **`replies`** (Moderate): view, query, create, update and delete on `staff_replies`, as the
  built-in `mod_replies` (the staff's saved replies are about no category: anyone who moderates
  somewhere shares the whole library). Can't set `tags` or `acl`. "Update forum"'s custom roles
  step adds it to roles applied before it existed; until then the holder sees the Saved replies
  button, an empty list, and a refusal when it saves.
- **No custom permission writes folders**, and every one restricts `acl`.

### Applying a role

Changing a role's powers needs a **global admin sign-in**, because dmart allows nothing else.
The prompt opens a short-lived elevated session. It is skipped when the current session already
is a global admin. Then three writes follow, in order:

1. Save the definition to settings.
2. As the server admin: create or update the permissions, then the role, then delete the
   permissions the role no longer lists.
3. Save `applied = powers`.

If anything fails, the role shows **Not applied**, and **Apply now** runs the writes again; they
are idempotent.

**Giving a role to a person or a group needs no sign-in.** The forum admin writes the account's
roles, which `grantable_by` allows.

**On the client,** [`src/lib/model/access.ts`](../src/lib/model/access.ts) (`accessFor`)
combines the base role's tiers with the held roles' `applied` powers. It works out what each
screen offers (read, reply, start, react, moderate) and which folders the lists query. dmart
enforces the same rules in any case; this only keeps the UI honest.

---

## 8. Who gets which role

| How | Roles written | Code |
|---|---|---|
| Signs up | `montada_member` (dmart's `USER_CREATE_DEFAULT_ROLE`) | dmart |
| Invited by an admin | `montada_member` (`admin_invite` refuses an account without it) | [`src/lib/forum/admin/users.ts`](../src/lib/forum/admin/users.ts) |
| Made forum admin in the wizard | `member` + `moderator` + `admin` | `makeAdmin` in `wizard.svelte.ts` |
| Admin changes someone's role on the Users page, or through a **group** | the role ladder and `montada_cr_<key>…`, in one write (`nextRoles` / `setForumRoles`) | [`src/lib/forum/admin/bookkeeping.ts`](../src/lib/forum/admin/bookkeeping.ts), `users.ts` |

The **bookkeeping** works out each person's effective role:

- **effective role** = the higher of the person's own role (kept in `/people/<user>`) and the
  roles of their groups;
- **effective custom roles** = their direct custom roles plus those of their groups.

It writes the account and the public tag list `/badges/<user>`. It never changes roles on the
admin's own account, or on an account that holds roles from outside the forum. Those accounts
still get their tags.

---

## 9. How the client reads all this

- **`forumRoleOf(roles, space)`** maps the account's dmart roles to `anonymous`, `member`,
  `moderator` or `admin`.
- **`readableTiers`, `canStart`, `canReply`, `canInteract`** in `tiers.ts` mirror the base grants.
- **`accessFor`** in `access.ts` adds custom roles on top.

The client never decides access. dmart refuses whatever the grants don't allow. The client
mirrors the grants so the screens show only what will work.

---

## 10. Plugins

Montada has seven dmart plugins of its own, in `plugins/montada`. Nothing else depends on them:
custom roles, member tags and moderation are dmart permissions plus client-side bookkeeping, and
the forum works without the plugins (follow alerts off, locks and sign-up rules enforced by the
app only, no phone notifications, no "Publish later", suspensions lifted by an admin's browser).

**How they run.**

- **External csdmart plugins** (JSON lines on stdin/stdout), one Node 22 script with no
  dependencies. `plugins/install.sh` copies `montada.mjs` into each plugin's folder,
  `<HOME>/.dmart/plugins/<name>/<name>`, beside `lib/` (the modules), a `package.json` that
  makes it an ES module, `config.json` (from `plugins/montada/config/<name>.json`, the space
  filled in) and `montada.json` (space, dmart URL, bot account). The script finds out which
  plugin it is from its folder's name (`lib/registry.mjs`).
- **Installing while dmart runs:** each folder is written whole in a staging folder inside the
  plugins folder (`.montada-install-*`, one level down, where dmart's scan never looks), then
  swapped in by two renames; the old folder's other files (`state.json`), mode and owner are
  kept. A run that stopped midway leaves the old folder in place, and the next run puts back one
  it had moved aside before it reads the VAPID pair or a password.
- **A folder it can't load** (`lib/` missing or half written, no `montada.json`): the script
  imports `lib/` only inside a try, so it still answers dmart from a loop of its own, as its
  `config.json` says it is: a before-hook (`montada_guard`) `ok`, never a veto; an after-hook
  dmart redelivers (`montada_follow`) an error, so the outbox delivers the event again once the
  folder is whole and dmart restarted; `montada_push` and `montada_signup` (at most once) and
  `montada_jobs` (its hook only wakes its timer) `ok`; `montada_api` a 503.
- **Loading:** dmart loads plugins only at its start, with the `$HOME` of the account it runs
  as. `dev/start-dmart.sh` takes `MONTADA_DMART_HOME` so a dev dmart loads only these.
- **A dead process** comes back with the next event or request that needs it.
- **Adding one:** a module in `lib/` exporting `plugin` (its info plus `hook` or `request`), a
  config template, and one row in `lib/registry.mjs`. A row may also ask install for a password
  account (`password`, set with `dmart passwd`, kept in the folder's `credentials.json`, 0600)
  or the forum's VAPID key pair (`vapid`).

**How they write.** Through dmart's REST API as the bot account `<space>_notifier`, so schemas,
permissions and live updates apply. The bot has no password. Its plugin's config names it
(`"bot"`), and the plugin asks dmart for a 600 s token with the `get_token` callback, which
dmart answers only inside an exchange. A token dmart no longer takes (a 401: the account's
`dmart passwd`, as each `plugins/install.sh` run does for `<space>_jobs`, or the account made
again) is dropped, a new one asked for and the call made once more; the exchange's later calls
use the new one. Reads that no grant should give the bot use callbacks
(`load_entry`, `load_user`, no permission check; listed in each config's `capabilities`).

**They do nothing until the forum says so.** `montada_follow` and `montada_guard` read
`/settings/forum` (a `load_entry`, trusted for 5 s) and answer `ok` without acting while
`features.follow_alerts` is off
(`montada_follow` also while `features.notifications` is `false`; `montada_guard` keeps
refusing then, since locks are not notifications; `montada_push` has its own gate, below). **Update forum** turns `follow_alerts` on (`checkPlugin`)
when dmart's manifest, which only a global admin can read, lists `montada_follow`, unless
`montada_api` says the plugins serve another space. **While it's on,** the client stops sending
the thread owner's `reply` notice and the owner's `published_reply` notice for a reply approved
from the queue: the plugin tells them. The admin dashboard's **Server plugins** card lists what
`/montada_api/status` (or, for a global admin, the manifest) reports, and the **Follow alerts**
tile reads `/settings/follow_status`.

### `montada_follow`

- **When:** an after-hook (`concurrent: true`) on `content` `create` and `move` under `c` in the
  forum space, any schema.
- **What counts as new:** a reply or a thread created there, or moved in from outside `/c`, as
  the approval queue publishes. A move inside `/c` (a thread moved to another category takes its
  replies along) is not a new post.
- **What it does for a new reply:**
  - **Reads** the reply and its thread with `load_entry`. The replier is the reply's
    `owner_shortname`, not the event's user, who is the approver for a queued reply. Nothing is
    sent for a deleted reply.
  - **Reads the follow records** of the thread: a REST query at `/follows` with
    `filter_shortnames: [<thread uuid, no dashes>]` (grant `notifier_follows`).
  - **Follows for the replier:** creates `/follows/<replier>/<key>` (`following`) unless they
    have a record. A mute stays a mute.
  - **Picks who to tell:** every `following` record's member, plus the thread's owner unless
    they have a record (a `muted` one), minus the replier.
  - **Skips mutes:** each candidate's `/prefs/<member>/mutes` is read with `load_entry`. Anyone
    who ignores the replier or muted the category is skipped.
  - **Checks read access** outside the public tiers (`pub`, `pubreply`, `pubstaff`): a `query`
    callback run as the follower (`as_actor`, which needs `allow_impersonation: true`) at the
    category's folder, `filter_shortnames: [<thread>]`. Total 0 means they can't read it any more,
    or the account is gone or deactivated.
  - **Writes** `/notifications/<member>/fr_<reply uuid, no dashes>` (`notification`, kind
    `follow_reply`, `actor` = the replier, target = the reply, the excerpt as the client makes it
    with spoilers masked, none for `staff`/`priv`; grant `notifier_notify`), 8 at a time. Readers
    trust `body.actor` only on a `follow_reply` the bot owns, while follow alerts are on
    (`toNotification`).
  - **Stamps** `/settings/follow_status` (`last_sent_at`) when the stored time is 10 min old,
    with `save_entry` (no grant reaches `/settings` for the bot).
- **At least once:** dmart's outbox may deliver an event again. The alert's shortname comes from
  the reply alone (inboxes are per member), so dmart refuses a second write as `entry exists`,
  which counts as done.
- **Bounded:** at most 100 recipients per delivery (two callbacks each, under dmart's 256 per
  exchange), and no new recipient after 20 s. A reply with more followers answers an error, so
  the outbox delivers it again (after 30 s, then doubling), and the next delivery continues after
  the last follower it checked (a cursor in memory, by name: the list is read afresh, so a member
  who unfollowed meanwhile shifts nothing; a new process starts over, and what was written reads
  as done). dmart parks an event after its 12th failure, so a reply reaches about 1,200
  followers at most. A failed write also answers an error, and the redelivery tries again; so
  does a delivery whose bot gets no token (the client leaves the owner's notice to the plugin).
- **Overlap left as it is:** a follower who is also @mentioned, quoted or in the side conversation
  also gets that notice from the client.
- **What it does for a new thread** (following a category or a tag): only once the forum has
  `/settings/follow_topics_ready` (read with `load_entry`, trusted as long as the settings), which
  the install and **Update forum** write once follow records take `kind`/`target` and
  notifications take `follow_thread` (before it the schema would refuse the alert).
  - **Reads** the thread with `load_entry`: it must have a thread schema (`thread_<type>`) and not
    be deleted. The author is its `owner_shortname`.
  - **Reads the follow records** of its category and of its tags that pass the tag rule: one REST
    query at `/follows`, `@payload.body.state:following @payload.body.kind:category|tag
    @payload.body.target:<category>|<tag>|…`, paged by 500, then matched exactly on kind and
    target. A member's follow records are in their own folder, `/follows/<member>/<fc_|ft_ + a
    hash of the target>`; the plugin goes by the body, never by the name.
  - **Picks who to tell:** each member following the category or one of the tags, once (the
    category wins, as `via`), minus the author; then the same mute and read-access checks as for
    a reply, with the author in the replier's place.
  - **Writes** `/notifications/<member>/ft_<thread uuid, no dashes>` (kind `follow_thread`,
    `actor` = the author, target = the thread, the excerpt its title, none for `staff`/`priv`,
    `via`: `category` or `tag`). Readers trust `body.actor` on a `follow_thread` the bot owns too.
  - **At least once and bounded** as for replies: the same shortname per thread and member, 100
    recipients per delivery, the redelivery continues after them.
- **Saved searches** (round 3, search alerts), for the same new thread, only once the forum has
  `/settings/search_alerts_ready` (each kind waits for its own marker):
  - **Reads every member's saved searches** as the bot: one REST query at `/follows`,
    `@payload.body.kind:search @payload.body.state:following`, of the slot names `fs_0` … `fs_9`
    only (`filter_shortnames`: a member's search takes the first free one, so records under other
    names, written straight to dmart, crowd out no one), paged by 500 by uuid, 5,000 records at
    most (past them nobody is alerted, and the plugin logs it). The list is kept 60 s and read
    again sooner when a one-record look of the same names (how many there are, and the newest)
    has changed. A saved search is written by its member, so nothing in it is trusted: one whose
    words, category key or tag breaks its rule is skipped whole. "Delete my account" removes the
    member's saved searches first.
  - **Matches** each one: its category and tag when it has them, and every one of its words in
    the thread's tags, title or text, normalized as dmart's plain-word search normalizes
    (`TextSearch.Normalize`: case, accents and Arabic diacritics dropped, أ إ آ ٱ → ا, ى ی → ي,
    ة → ه, digits as ASCII) and found as part of a word, or by the same Arabic light stem
    (Light10). dmart's spelling corrections and English stems are left out.
  - **Picks who to tell** in the same list as the category and tag followers: one alert per
    member and thread, under the same `ft_<thread uuid>` shortname, a follow winning over a
    search; the same mute and read-access checks.
  - **Writes** kind `follow_search`, as `follow_thread` but with `query` (the matched search's
    words, the one the member saved first) in place of `via`.

### `montada_guard`

- **When:** a before-hook on `content` `create` and `move` under `c` (every schema: thread schemas
  are per post type; it judges threads and replies only).
- **What it refuses:** a reply under a thread whose body has `locked: true` (or `deleted: true`),
  unless its writer may moderate that category, as `access.canModerate` decides:
  - a forum admin (`<space>_admin`) anywhere;
  - a moderator (`<space>_moderator`) outside `priv`;
  - a held custom role (`<space>_cr_<key>`) whose stored definition is not retired and was
    applied with Moderate on that category.
- **How it decides:** the thread comes from `load_entry`, the writer's roles from `load_user`, and
  the custom roles from the settings. For a move, the writer is the one who moves (an approver).
  A move inside `/c` is never judged.
- **The refusal:** dmart answers the client HTTP 400, `plugin rejected create: thread is locked`
  (error_code 402).
- **Slow mode** (round 3, after `/settings/slow_mode_ready`): a category's `slow_mode_seconds`
  (10, 30, 60, 300, 900 or 3600), or a thread's own (it wins; staff set it, every member grant
  refuses the key), lets a writer who may not moderate there post once per interval: a new
  thread or reply in the category, or a reply in the thread. One `query` callback as the writer:
  its newest `content` in the category's folder (or the thread's, exactly) whose `created_at`
  falls within the interval, as an epoch-ms range (dmart stamps posts with the host's clock),
  newest first, limit 1. The refusal is `montada:slow:<seconds left>`, which the app reads (it
  counts down). Moves are not judged (an approver's, or the jobs account's). A category's entry
  is trusted as the settings are.
- **Fails open:** a before-hook that throws, errs or hangs vetoes the write, so the guard answers
  `ok` unless it has established the refusal. That includes an unreadable thread, account or
  settings, a failed callback, its own error, or a plugin that can't start (it then serves dmart
  and lets everything through).

### `montada_automod`

Auto-moderation (round 3). The rules are `/automod/rules` (schema `automod`: `blocked` and
`held` word lists, `links_min_posts`), which forum admins write (`admin_space`) and moderators
read (`mod_automod`); no member or visitor grant reaches `/automod`.

- **Why an after-hook:** dmart 1.8.2 gives a before-hook no post text (on a create the post isn't
  stored yet, `load_entry` answers nothing; on an update it answers the old text). So this is an
  after-hook on `content` `create` and `update` under `c` with `concurrent: false` and a lower
  ordinal than `montada_follow`: dmart runs it to its end before it answers the write, and
  before `montada_follow` sees the event.
- **What it does:** for a thread or reply written by someone who may not moderate its category
  (the guard's rule), with its title or text holding a blocked word (whole words, dmart's search
  normalization, a trailing `*` for prefixes): a new post is deleted; an edit gets back the title
  and text it changed, from dmart's history of the post (`jobs_history`, a `history` read on `c`).
  A new post with a held word, or with a link from a member with fewer than `links_min_posts`
  posts under `c`, is moved to `/pending/<author>/<category>[/<thread>]` with `held: "words"` or
  `"links"` in its body (only with the queue's marker). A post's `deleted` flag (its writer sets
  and clears it) changes none of this, and an update that clears it (the event's `history_diff`)
  is judged as a new post, holds included. Nothing before `/settings/automod_ready`.
- **As whom:** deletes and moves over REST as `<space>_jobs` (`"bot"`, `get_token`: the forum
  admin role covers `c`, `jobs_pending` the queue); the queue's reason and an undone edit with
  `save_entry`, which fires no hook, so it never judges its own writes. A scheduled thread is
  judged by `montada_jobs` when it is due (a blocked word: `publish_error: blocked`; a held one:
  the queue).
- **What the app sees:** the create answers success; while `features.automod` is on, the app reads
  the post back (gone: blocked, it keeps the draft; in the queue: held) and an edit's title and
  text (changed back: refused).
- **Fails open:** anything it can't establish lets the post stand; a delete or move dmart refuses
  answers an error, so dmart's outbox delivers the event again.

### `montada_push`

Phone notifications (Web Push). A member's devices are one member-private entry,
`/prefs/<member>/push` (schema `push_devices`: up to 10 `{endpoint, keys: {p256dh, auth}, label,
created}`), written by the member under `member_prefs`; no other account's grant reaches it.

- **When:** an after-hook (`concurrent: true`, `at_most_once: true`, 2 workers) on `content`
  `create` with schema `notification` under `notifications` in the forum space.
- **What it does for a new alert in `/notifications/<member>`:**
  - **Reads** the member's devices with `load_entry`; no devices, nothing more (one callback).
  - **Gates:** nothing while `features.notifications` is `false` or before "Update forum" wrote
    `/settings/push_ready` (its `push` step, after the schema; trusted for 60 s).
  - **Reads** the alert (`load_entry`; skipped when already read), the member's notification
    settings (below), the member's mutes (an
    ignored actor or a muted category sends nothing, moderation notices aside, as on the bell),
    and both profiles: the actor's display name and the member's language (else the forum's).
    The actor is the alert's `owner_shortname`, or `body.actor` on the notifier bot's
    `follow_reply`.
  - **The message** (JSON): `title` "<actor> <phrase>" (the inbox's phrase for the kind and
    action, en/ar, copied into `lib/pushtext.mjs`, a unit test holds them to the i18n files),
    `body` the stored excerpt cut to 120 characters (none for a post in `staff`/`priv`,
    moderation notices aside), `url` the thread anchored at the reply (else `/notifications`),
    `tag` the thread (a newer alert replaces the older one), `lang`.
  - **Sends** to each device at most 5 at a time, 5 s each: RFC 8291 `aes128gcm` (a new salt and
    sender key per message), VAPID (RFC 8292: an ES256 JWT for the push service's origin, 12 h,
    `sub` = the forum's https origin from `montada.json`), `TTL: 86400`, redirects refused.
    Node's own crypto, no dependencies (`lib/webpush.mjs`, tested against RFC 8291's example).
  - **Drops** devices answered 404 or 410 (or whose keys can't be used): the entry is read again
    and saved without them with `save_entry` (no account of the forum may write in another
    member's `/prefs`).
- **Notification settings:** once "Update forum" wrote `/settings/notify_prefs_ready` (trusted
  for 60 s), the member's `/prefs/<member>/notify` is read with `load_entry` (no account of the
  forum may read another member's `/prefs`) and kept 15 s, for 1,000 members at most; a read
  that fails is no settings. Nothing is sent for an alert whose group the member switched off
  (`lib/notifyprefs.mjs` maps each kind, or a moderation notice's action, to a group, as
  `src/lib/model/notifyPrefs.ts` does; a unit test holds the two together; a kind neither names
  is `other`; moderation notices are in none, whatever the entry says), nor during the member's
  quiet hours (from `from`, inclusive, to `to`, across midnight when `to` comes first, on the
  wall clock of `tz`; off, malformed, equal times or a zone Node doesn't know are no quiet
  hours). Nothing is sent later: the alert stays in the inbox. The bell, the inbox and the
  pop-ups leave the switched-off groups out (`state/notifications.svelte.ts`): the inbox's and
  the count's queries carry search clauses that leave their kinds out in dmart
  (`-@payload.body.kind:…`, `-@payload.body.action:…`, with Other off `@payload.body.kind:` the
  mapped kinds; `inboxClauses`), so however many hidden alerts stay unread, the count is right;
  writers never read others' settings.
- **Only push services:** an endpoint is member-written, so it is POSTed to only over https on
  `fcm.googleapis.com`, `android.googleapis.com`, `jmt17.google.com`,
  `*.push.services.mozilla.com`, `*.push.apple.com` or `*.notify.windows.com` (default port; the
  production hosts of pushpad/known-push-services), or on a host the install names
  (`--push-hosts`, written to `montada.json` as `push_hosts`; any scheme and port, for tests). A
  device on any other host is skipped with a line in dmart's log.
- **At most once:** a failed or slow push service is logged and answered `ok`, so a device never
  buzzes twice for one alert.
- **Keys:** `plugins/install.sh` makes the P-256 pair once (`vapid.json`, 0600, in the folders of
  `montada_push` and `montada_api`) and keeps it on later runs: subscriptions are bound to it.

**In the browser** (`$lib/forum/push.ts`): the notifications page's switch is shown to a
signed-in member when `GET /montada_api/push-key` answers, the browser has Push and the marker is
there (an admin of a forum not updated sees the "Update forum" line; an iPhone or iPad outside
its home screen a hint). On: the permission is asked, `src/service-worker.ts` (only `push` and
`notificationclick`; no fetch handler, no cache) is registered (SvelteKit's own registration is
off), the browser subscribes with the key and the device is added to the entry. Off, and at
sign-out: unsubscribed, unregistered, removed. A sign-in that finds another member's
subscription on the browser drops it; deleting the account removes the entry.

### `montada_signup`

- **When:** an after-hook on `user` `create` in `management` (`users`), with `concurrent: false`
  (dmart waits for it before `/user/create` answers), `at_most_once: true` (account events are
  never redelivered anyway) and one worker, so sign-ups are judged one at a time.
- **Which:** self-registrations only: the event's user is the new account. dmart fires no
  before-hook for a self-registration (only the after-hook), so this is the lever. An account an
  admin makes (the event names the admin) is never touched.
- **What it reads, each time fresh:** `/settings/invites_ready` (nothing happens before "Update
  forum" wrote it) and `/settings/forum` `access.signup` with `load_entry`; the account with
  `load_user` (the sign-up form sends the invite's code in `payload.body.invite`; a top-level
  attribute would be dropped by dmart); the invite with `load_entry`; its uses over REST as the
  bot (`GET /managed/entry/content/<space>/invites/<code>` with attachments; grant
  `notifier_invites`).
- **What it does:** `open`: nothing. `closed`: locks. `invite`: locks when the code is missing or
  malformed, names no `invite` entry, or the invite is revoked, expired (`expires_at`, epoch ms)
  or used up (`max_uses` members counted); otherwise records the use, a `json` attachment named
  after the new member, as the bot (deterministic, so a second write is refused as existing).
- **The lock:** `update_user` (a trusted write) with `is_active: false` and
  `payload.body.signup_lock: {reason, at}` (`closed`, `no_code`, `unknown_code`, `revoked`,
  `expired`, `used_up`). The token `/user/create` hands back is dead at once and sign-in answers
  code 110 "Account has been locked.", which the sign-up page turns into "ask an admin to activate
  it". The account keeps its email (dmart keeps it reserved). The Users page reads the mark, says
  why, and **Activate** sets `is_active: true` and clears the mark (a null in the merged body);
  the password works again as it was.
- **Who makes the account:** a forum admin's Invite (Users page) and the global admin are never
  judged. The setup wizard's "new account" is a self-registration, so on a forum whose sign-up is
  closed or invite only the plugin locks it; naming it the forum admin in the wizard lets it in
  (`makeAdmin` sets it active and takes the mark off). A ban takes the mark off too (a sign-up can
  plant one in its own payload), so a banned account never reads as locked at sign-up. dmart's
  sign-up by emailed code (`ENABLE_OTP_IMPLICIT_REGISTRATION`) is off in Montada's settings and
  untested here.
- **Locks only on a finding.** When it can't read the settings, the account or the uses (a failed
  callback or REST call, no bot token), it lets the sign-up through and logs why; the member's own
  record then counts the use.
- **Counting uses:** each `json` attachment of the invite counts for its owner, except the bot's,
  which counts for the member it is named after; each member once. The sign-up page writes the new
  member's own (an `auto` name, `member_redeem`) once it is signed in, with or without the plugin,
  so the count is the same either way. Without the plugin the page is the only gate: it checks the
  code before it shows the form and again before it sends the sign-up.

### `montada_api`

- `GET /montada_api/status` answers
  `{space, plugins: {<name>: {active, version, run?}}}`: the Montada plugins installed beside it (an
  executable, `config.json` and `montada.json` naming this space), as on disk.
- `GET /montada_api/push-key` answers `{public_key}`, the forum's VAPID public key, while
  `montada_push` is installed and on for this space; else 404.
- `GET /montada_api/preview?url=<address>` (link previews, round 3; `lib/previews.mjs`) answers
  `{url, site, title, description, image: {type, data} | null}`: the page's Open Graph / Twitter
  meta and `<title>` as plain text (entities decoded, tags, control and bidi-override characters
  dropped; title 200, description 300 characters) and its picture's bytes (base64), only while
  `/settings/previews_ready` exists and `features.link_previews` isn't `false` (else 403).
  - **Fetching** (`lib/netguard.mjs`): http/https, ports 80/443, no credentials in the URL; every
    address `dns.lookup` gives must be public unicast (no private, loopback, link-local, CGNAT,
    multicast, unique-local, unspecified, documentation, 6to4/Teredo/NAT64 address; IPv4-mapped
    IPv6 judged by its IPv4 address; an address in the URL judged the same); the request then
    connects to a checked address through a `lookup` override, with the URL's host as Host and
    TLS name; ≤ 3 redirects, each checked again from the start; one 5 s deadline for DNS, every
    hop and the picture; ≤ 1 MB of HTML (read up to it), a picture ≤ 2 MB, PNG/JPEG/WebP/GIF by
    its bytes (an SVG or HTML named `image/png` is dropped); decompressed sizes count. A plain
    User-Agent, no cookies, nothing of the member's request.
  - **One answer for every failure** (404 "no preview"): the reason goes to dmart's log only, so
    the route tells a member nothing about what the server can reach.
  - **Limits:** 30 fetches a minute per member, one at a time, counted across the plugin's 3
    workers in files made with `O_EXCL` under its folder's `rate/`; a cached answer is free.
    Answers are kept in memory an hour (failures 10 minutes), per worker, 500 or 48 MB at most.
  - `montada.json` `preview_hosts` (install's `--preview-hosts`, for tests only) names hosts
    exempt from the address and port rules.
  - The composer (`$lib/forum/previews`) asks for the links alone on their lines
    (`model/previews.ts`), and creates the post with `previews` (text only, ≤ 3); then it uploads
    each picture as the post's own `media` attachment (`uploadMedia`, as pictures) and patches
    `previews` to name its file (`<shortname>.<ext>`, never an address). Readers draw a card only
    for a stored preview whose link still stands alone on a line, as text, the picture built from
    the post's own attachments. The thread and reply schemas cap `previews` (Update forum's
    `previews` step adds it to the thread schemas; the reply schema follows the code), and it is
    closed to wiki editors (derived from `buildThreadSchema`).
- Like every plugin route, they answer only a signed-in account (401 to visitors).
- The client reads them with `montadaStatus()`, `montadaPushKey()` and `montadaPreview()`
  (`$lib/dmart/client`), which answer null (or a refusal code) on any failure and never end the
  session.

### `montada_jobs`

- **When:** a timer in its process (dmart starts it with dmart and keeps it while idle), once
  a minute at least, and sooner when something is due before then (the next publish time or
  suspension end) or a write wakes it. Its after-hook watches `content` and `reaction`
  `create`, `update`, `delete` and `move` under `c`, `scheduled`, `standing` and `categories`:
  the forum's frequent writes, so a dead process comes back with the next one, and a member's
  scheduled thread, a suspension record or a category change wakes the timer within a second.
  The hook does nothing else.
- **As whom:** the bot account `<space>_jobs`, signing in over REST with a password: a
  `get_token` token works only inside an exchange, and a quiet forum has none. Update forum's
  `jobs` step makes the account without a password (`type: bot`, roles `<space>_admin` and
  `<space>_jobs`; a `web` account of that name is never adopted); `plugins/install.sh` sets one
  with `dmart passwd` (it needs `--dmart-bin` and `--backend-env`) and keeps it in the folder's
  `credentials.json` (0600). Before that, the install skips the plugin and says why. It needs
  the admin role: roles change only by a role in `MANAGEMENT_EXEMPT_ROLES`, and it posts into
  every category. The admin role reaches neither `scheduled` nor `notifications`, hence its own
  three grants. It is out of a forum admin's sight (no `<space>_member`: the `admin_users` row
  filter), has no profile, and the app names it "The forum" in notices and the log.
- **Nothing until Update forum:** each run reads `/settings/scheduled_ready` first.
- **Scheduled threads:** a member's "Publish later" thread waits in
  `/scheduled/<author>/<category>` with `payload.body.publish_at` (epoch ms). A run reads the
  due ones (`@payload.body.publish_at:[0 now] -@payload.body.publish_failed:true`, oldest
  first, 20 a page: it publishes 20 a run at most and reads 100 at most, the next run reading
  on from there) and, for each, checks what dmart would have checked for the author: its
  account (visible, active, not suspended), the category (`/categories/<key>`, its tier and
  post types), and the power to start there (tier rule or an applied custom role with
  Start). Then it **stages a copy** in `/scheduled/<space>_jobs/<author>` under the same
  shortname, without the schedule keys (its `created_at` is now: a move keeps `created_at`
  and dmart lets no one change it, so this is how the thread is dated, listed and fed by its
  publish time), copies its pictures (same attachment shortnames, so the links in its text
  follow it), gives the copy to the author (`assign`), **moves** it into `c/<tier>/<category>`
  (or `/pending/<author>/<category>` while the approval queue holds the author: a plain
  member, not trusted, without a custom role's Start there), tells the people it @mentions
  (`published_mention`, as the queue's approver does), then deletes the scheduled one. The move
  in from outside `/c` is a new post for `montada_follow`. The copy is staged afresh each time,
  from the thread as the author left it (read again, and still due), so it holds their last
  edit and the time it appears; an attempt that fails deletes its copy, and each run first
  clears what a stopped one left in the staging folder. A thread already in place as the
  author's (moved by a run that stopped before the rest, or whose move's answer was lost) has
  its mentions told and loses its scheduled original. A mention notice is named after the
  scheduled thread (`sm_<its uuid, no dashes>`), so telling again never tells twice. One that
  can't be published gets `publish_failed: true` and `publish_error` (`category_gone`,
  `suspended`, …; `failed` after 5 failed tries) and waits for its author to pick a new time.
  So does what a member's grant lets them write in their folder that is no scheduled thread
  (`malformed`): a record above `/scheduled/<me>/<category>` or deeper, or one without a schema
  whose time is no whole number (the search finds it due). A record it can't mark stays due,
  and the run reads on past it, so no one's records hold up the others'.
- **Suspensions:** the records in `/standing/*/suspension` whose `until` has passed are lifted
  as `liftSuspension(…, { expired: true })` does: read again, the forum roles the record names
  given back (`restoredRoles`), the record deleted, `unsuspend` logged with `expired` (when the
  log is there), the member told. An account holding roles from outside the forum is left, and
  the run reads on past it (and past a lift that fails), up to 1,000 records.
  An admin's browser still sweeps (`maybeSweep`); both are idempotent.
- **Auto-close** (after the two above, on its own marker `/settings/auto_close_ready`; its
  failures are logged and never fail the run): in each category whose `/categories/<key>` sets
  `auto_close_days` (7, 14, 30, 60, 90, 180 or 365), an open thread nothing was written in for
  that many days is locked with a patch of `locked: true`, `closed_reason: "auto"` and
  `closed_days`, and logged as `lock` with `detail: {auto: true, days}` by the jobs account. Per
  category one query lists the candidates (`exact_subpath`, `@updated_at:[0 <now − N days>]`,
  not locked, pinned or deleted, oldest change first, 50 a page); each costs one more query at
  most (any `reply` under it with `@updated_at` since then). The thread's own `updated_at` counts
  as activity, so an edit, an approval from the queue or a moderator's reopen restarts its days.
  Pinned threads and events not over yet are kept open without a query. A run looks at 200
  threads at most, shared between the categories, and locks 50 at most; what it keeps open (or
  can't lock) stays in the list and is read past, each category going on from where it stopped
  in the next run until all are read to their end (a cycle). The next cycle starts 15 minutes
  later, or at once when a category changes. A moderator's lock or reopen (`setFlag`) takes the
  mark away.
- **What the forum sees:** every run writes `state.json` in the folder (when, signed in,
  ready, counts). `montada_api`'s status passes `{at, age_ms, ok, ready}` on as
  `plugins.montada_jobs.run`; the new-thread form shows "Publish later" (and the account
  menu "Scheduled posts") only while a run less than 3 minutes old worked and found the forum
  updated.

**In the installer:** the bot account `<space>_notifier` (type `bot`, no password, its role alone,
which no forum role may grant) and its 4 grants: `notifier_follows` (view, query and create in
`follows`), `notifier_notify` (create in `notifications`), `notifier_read` (view and query in
`c`) and `notifier_invites` (view and create in `invites`, for `montada_signup`). The bot has no profile, so it is in neither the members directory nor
the mention picker, and it can't sign in with a password.

---

## 11. Cheat sheet: changing things

| I want to… | Do this |
|---|---|
| Change a base grant or role | Edit `buildPermissions` / `buildRoles` in `permissions.ts`. Run **Update forum** at `/setup` as a global admin, or `npm run dev:seed` on dev. Add a case to [`tests/integration/permissions.int.test.ts`](../tests/integration/permissions.int.test.ts). |
| Add a fixed schema | Add it to `schemas.ts` and to `fixedSchemas()` in `installer.ts`. |
| Add a top-level folder | Add it to `TOP_FOLDERS` (`installer.ts`) and `SUB` (`paths.ts`), and grant it: `ADMIN_SUBPATHS` and/or a member grant. |
| Change a post type's fields | The admin's **Post types** page rewrites `thread_<type>` and the category folders' schema lists. |
| Change who can read a category | Change its access level on its admin page. That moves its content to another tier folder. |
| Give a few people extra access to some categories | Create a **custom role** (needs a global admin sign-in), then give it to people or to a group. |
| Start over on dev | Run `dev/reset.sh` (drops the database), then `npm run dev:seed`. |
