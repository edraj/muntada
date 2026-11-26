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

The steps, in order:

| # | Step | What it does |
|---|---|---|
| 1 | `space` | Creates the `montada` space. |
| 2 | `folders` | Creates the top folders (`settings`, `categories`, `c`, `profiles`, `notifications`, `reports`, `reads`, `follows`, `saved`, `prefs`, `badges`, `groups`, `people`, `modlog`, `modnotes`, `standing`, `pending`, `schema`) and the eight tier folders `c/<tier>`. |
| 3 | `schemas` | Converges the 18 fixed schemas. Creates `thread_<type>` for each post type if it's missing. |
| 4 | `reports` | Backfills `category` and `private` on old reports. It runs **before** permissions, because the moderators' row filter depends on those fields. |
| 5 | `permissions` | Converges the 35 base permissions in `management/permissions`. |
| 6 | `roles` | Converges the 8 base roles in `management/roles` (the member role following the stored approval queue setting). Then writes `/settings/custom_roles_ready`, the marker the Roles pages wait for. |
| 6a | `modlog` | Writes `/settings/modlog_ready`: the moderation log and moderator notes are in place (their folders, schemas and grants came with the steps above). Staff see the log and notes once it exists. |
| 6b | `suspensions` | Writes `/settings/suspensions_ready`: the suspended role, its grants, `/standing` and the forum admin's widened row filter are in place. Warn, Suspend and Lift appear once it exists. |
| 6c | `queue` | Writes `/settings/queue_ready`: the trusted role, `/pending` and their grants are in place. The approval queue's card and tab appear once it exists. |
| 7 | `notifier` | Converges the bot account `montada_notifier` (type `bot`, role `montada_notifier`). If a non-bot account already has that name, the step refuses. |
| 8 | `anonymous_roles` | Adds `montada_branding` and `montada_public` to dmart's `anonymous` user. Turns `montada_public` on or off to match "require login to read". |
| 9 | `settings` | Creates `/settings/forum`. On an existing forum it only adds the built-in member tags and migrates an untouched v1 theme. |
| 10 | `announcement` | Writes `/settings/announcement_ready`: the settings schema (step 3) now takes the announcement bar. The admin's Announcement card waits for it. |
| 11 | `events` | Once (until its marker exists): adds `event` to every post type's `thread_<type>` schema, switches `features.events` on in the stored settings, then writes `/settings/events_ready` (the admin's Events switch waits for it). A later run leaves an admin's "off" alone. |
| 12 | `categories` | For each new category: the folder first, then its `/categories/<key>` entry. A category that already has an entry is never touched again. |
| 13 | `profile` | Creates the installing admin's profile. |

**"Update forum"** (the wizard on an installed forum) runs the same steps with the stored
settings and no categories. Then it runs three more
([`src/lib/setup/wizard.svelte.ts`](../src/lib/setup/wizard.svelte.ts)):

1. **converge custom roles** (`repairRoles`);
2. **re-apply member tags** to everyone (`reapplyAll`);
3. **check the follow plugin** (`checkPlugin`, see [§10](#10-plugins)).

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
├── follows/<user>/<thread uuid> content · follow_record   private to the member
├── saved/<user>/<post uuid>    content · saved_record     private to the member (threads and replies)
├── prefs/<user>/mutes          content · mute_list        private to the member (who they ignore, what they mute)
├── badges/<user>               content · badge            public tag list per person
├── groups/<key>                content · member_group     admins only
├── people/<user>               content · person           admins only (own role, applied and pending)
├── modlog/<id>                 content · mod_log          the moderation log: staff append, nobody edits
├── modnotes/<member>/<id>      content · mod_note         staff notes about a member
├── standing/<member>/suspension content · suspension      admins write; staff and the member read
├── pending/<author>/<category>[/<thread>]/<post>          a new member's post waiting for review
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
├── permissions/montada_*                     26 base permissions (installer)
├── permissions/montada_crp_<key>_<power>     custom role permissions (§7)
├── roles/montada_{branding,public,member,trusted,moderator,admin,suspended,notifier}
├── roles/montada_cr_<key>                    custom roles (§7)
└── users/
    ├── anonymous            + montada_branding, montada_public
    ├── montada_notifier     bot account of the follow plugin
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
| `forum_settings` | `/settings/forum`: name, tagline, locale, theme, features (reactions, polls, attachments, `follow_alerts`, `events`, `review_new`, `review_posts`…), access (`require_login_to_read`, `signup`), auth, `post_types[]`, home, auth page, `member_tags[]`, `custom_roles[]`, `announcement` (the bar above every page: `on`, `text` of at most 280 characters, `tone`, `audience`, `ends_at` in epoch ms) |
| `category` | `name`, `description`, `icon`, `color`, `order`, `parent`, `post_types[]`, `tier` |
| `reply` | `body`, `quote_of`, `parent` (side replies), `deleted`, `edited_at`, `revisions` (the kept earlier versions, read by whoever reads the post) |
| `profile` | `displayname`, `bio`, `locale`, `signature` |
| `notification` | `kind` (reply, mention, accepted, moderation, follow_reply, side_reply, quote), `actor`, `target`, `excerpt`, `read` |
| `report` | `target`, `reason`, `note`, `category` (required), `private` (required), `status`, `resolution` |
| `read_record` / `follow_record` | a member's read position, and follow state, for one thread |
| `saved_record` | a member's saved post: where it was when saved (`post_subpath`, `post_shortname`), `kind` (`thread` or `reply`), `saved_at` |
| `mute_list` | a member's one mute list: the `members` they ignore (shortnames) and the `categories` they mute (keys) |
| `follow_status` / `badges_status` | status entries under `/settings` |
| `badge` / `member_group` / `person` | member tags, groups, and the per-person admin record |
| `mod_log` | one moderation log entry: `action`, `member`, `target`, `title`, `category`, `reason`, `detail`, `private` (required: built-in moderators' row filter reads it). Who did it is the entry's owner. |
| `mod_note` | a staff note about a member: `body` (its author is the owner) |
| `suspension` | a member's suspension: `until` and `since` (epoch ms), `reason`, and `roles` (what it took off the account, which lifting it gives back) |

**Generated schemas.** There is one `thread_<post type>` per post type, built by
`buildThreadSchema`:

- **Fixed part:** `title`, `body`, `tags`, `pinned`, `locked`, `deleted`, `edited_at`,
  `revisions` (the kept earlier versions, read by whoever reads the thread), `accepted_reply`,
  `poll`, `event` (start and end in epoch ms, the author's zone, location, online link, and
  `until`, the end or an hour after the start, which `/events` queries; the `events` install step
  adds it to an older forum's thread schemas).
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
| `montada_branding` | the `anonymous` user, always | `branding_read` |
| `montada_public` | the `anonymous` user; **switched off (`is_active: false`) while "require login to read" is on** | `public_read` |
| `montada_member` | everyone who signs up (`USER_CREATE_DEFAULT_ROLE`) and everyone invited | `branding_read`, `public_read`, `member_read`, `member_post`, `member_reply`, `member_interact`, `member_own`, `member_detach`, `member_profile`, `member_notify`, `member_inbox`, `member_report`, `member_reads`, `member_follows`, `member_saved`, `member_prefs`, `member_pending` (while the approval queue is on: without `member_post` and `member_reply`) |
| `montada_trusted` | every member when the approval queue is turned on, and a new member once enough of its posts were approved | `member_post`, `member_reply` |
| `montada_moderator` | assigned by an admin | `mod_all`, `mod_folders`, `mod_reports`, `mod_log`, `mod_notes`, `mod_notes_own`, `mod_standing`, `mod_pending` |
| `montada_admin` | assigned by an admin, or made in the wizard | `admin_space`, `admin_users`, `admin_invite`, `admin_public_toggle`, `admin_log` |
| `montada_suspended` | a suspended account, in place of its forum roles (an admin swaps them) | `branding_read`, `public_read`, `member_read`, `member_inbox`, `member_reads`, `member_follows`, `member_saved`, `member_prefs`, `suspended_presence`, `suspended_standing` |
| `montada_notifier` | only the bot account `montada_notifier` | `notifier_follows`, `notifier_notify`, `notifier_read` |

**Roles stack like a ladder.** A moderator holds `member` and `moderator`. An admin holds all
three (`rolesForForumRole`). Every forum role has `grantable_by: ['montada_admin']`, so a forum
admin can promote, demote and ban. The notifier role has `grantable_by: []`, so only a global
admin can give it.

### Permissions

| Permission | Where (`montada` subpaths) | Types | Actions | Limits |
|---|---|---|---|---|
| `branding_read` | `settings`, `categories`, `schema` | content, schema, folder, media | view, query | none |
| `public_read` | `profiles`, `badges`, `c/pub`, `c/pubreply`, `c/pubstaff` | content, folder, reaction, media, json | view, query | none |
| `member_read` | `c/mem`, `c/memreply`, `c/memstaff` | same | view, query | none |
| `member_post` | `c/pub`, `c/mem` | content | create | can't set `pinned`, `locked`, `tags`, `acl` |
| `member_reply` | `c/pubreply`, `c/memreply` | content | create | schema `reply` only; can't set `pinned`, `locked`, `tags`, `acl` |
| `member_interact` | the six non-staff tiers | reaction, media, json | create | can't set `tags`, `acl` |
| `member_own` | `c` | content, reaction, media, json | update | **own records only**; may set no schema but `reply`; can't set `pinned`, `locked`, `acl` |
| `member_detach` | `c` | reaction, media, json | delete | own records only (un-react, un-vote) |
| `member_profile` | `profiles/__current_user__` | content, media | create, update, delete | can't set `tags`, `acl` |
| `member_notify` | `notifications` | content | create | can't set `tags`, `acl` |
| `member_inbox` | `notifications/__current_user__` | content | view, query, update, delete | can't set `acl` |
| `member_report` | `reports` | content | create | can't set `tags`, `acl` |
| `member_reads`, `member_follows`, `member_saved`, `member_prefs` | `reads/__current_user__`, `follows/__current_user__`, `saved/__current_user__`, `prefs/__current_user__` | content | view, query, create, update, delete | can't set `tags`, `acl` |
| `mod_all` | the seven shared tiers (not `c/priv`) | content, reaction, media, json | view, query, create, update, delete, unlock | none |
| `mod_folders` | the seven shared tiers | folder | view, query | read only |
| `mod_reports` | `reports` | content, reaction, media, json | everything above | row filter `@payload.body.private:false` |
| `mod_log` | `modlog` | content | view, query, create | row filter `@payload.body.private:false`; can't set `tags`, `acl` |
| `admin_log` | `modlog` | content | view, query, create | can't set `tags`, `acl` |
| `mod_notes` | `modnotes` | content | view, query, create | can't set `tags`, `acl` |
| `mod_notes_own` | `modnotes` | content | delete | own records only |
| `mod_standing` | `standing` | content | view, query | none |
| `member_pending` | `pending/__current_user__` | content, media, json | view, query, create, update, delete | can't set `pinned`, `locked`, `tags`, `acl`; `payload.schema_shortname` only the post types' `thread_<type>` and `reply` (converged by "Update forum") |
| `mod_pending` | `pending` | content, media, json | view, query, update, delete, unlock | none |
| `suspended_presence` | `profiles/__current_user__` | content | create, update, delete | can't set `payload`, `displayname`, `description`, `tags`, `acl` (the presence heartbeat only) |
| `suspended_standing` | `standing/__current_user__` | content | view, query | none |
| `admin_space` | `settings`, `categories`, `c`, `profiles`, `reports`, `schema`, `badges`, `groups`, `people`, `standing` | content, folder, schema, media, reaction, json | view, query, create, update, delete, move, attach, unlock | none |
| `admin_users` | `management/users` | user | view, query, update | row filter `@roles:montada_member\|montada_suspended`; can't touch email, phone, password, type, groups or sign-in fields |
| `admin_invite` | `management/users` | user | create | the same, and the new account must hold `montada_member` |
| `admin_public_toggle` | `management/roles` | role | view, query, update | row filter `@shortname:montada_public`; can't touch permissions, `grantable_by` or roles |
| `notifier_follows` | `follows` | content | view, query, create | none |
| `notifier_notify` | `notifications` | content | create | none |
| `notifier_read` | `c` | content, folder | view, query | none |

### Why the limits look the way they do

Each limit closes a hole that was verified against a running dmart:

- **`tags` is restricted on every member create grant.** dmart treats a move's destination as a
  create of the stored record, and a stored record always carries `tags`. Restricting `tags`
  blocks every move a member could make: a thread into `profiles/<me>/`, where anyone could read
  it, or a notification into someone else's inbox.
- **`acl` is restricted on every member write.** Otherwise a member could hide a post from staff,
  or open a members-only post to anonymous visitors.
- **`pinned` and `locked` can't be set by members.** Only staff may set them. This is also why
  member edits must be `patch` requests carrying only the changed fields.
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
  `montada_crp_<key>_{read|interact|reply|start|mod|reports|log}`.
- **Each category is listed under all eight tiers** (`c/pub/<cat>` … `c/priv/<cat>`), so moving a
  category to another tier never needs a rewrite.
- **`reply` is told apart from starting a thread by schema:**
  `allowed_fields_values: { payload.schema_shortname: ['reply'] }`. A record created with no
  schema gets through, but `member_own`'s own-update limit keeps the holder from editing it into
  a thread.
- **`reports`** uses the row filter `@payload.body.category:<cat1>|<cat2>…`.
- **`log`** (Moderate): create only on `modlog`, row filter
  `@payload.body.private:false @payload.body.category:<cat1>|<cat2>… @payload.body.action:pin|unpin|lock|unlock|move|delete|report_resolved`.
  The holder's moderation actions are logged, about its own categories and never as private
  entries (an action in a private category goes unlogged rather than shown to built-in
  moderators), and only the actions Moderate takes: never `trust_due`, `approve`, `warn` or the
  like, which built-in staff write and an admin's browser may act on. It reads no entry.
  "Update forum"'s custom roles step adds it to roles applied before it existed, and narrows an
  older one to these actions.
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

Montada relies on **one** dmart plugin, and it **isn't built yet**.

**`montada_follow`**, as designed:

- **What it is:** an external csdmart hook plugin, written in Go, installed in
  `~/.dmart/plugins/montada_follow/`. dmart loads plugins only at startup.
- **When it fires:** after a content create under `c` in the forum space.
  - On a new reply, it auto-follows the replier and writes a `follow_reply` notification to each
    follower who can still read the thread.
  - On a new thread, it only auto-follows.
- **How it writes:** through dmart's REST API as the bot account `montada_notifier`, so schemas
  are checked and live updates fire.

**Already in this repo:**

- The installer creates the bot account `montada_notifier`, its role and its 3 permissions. The
  account has no password: the plugin's install sets it on the host with `dmart passwd`.
- **Update forum** checks the plugin (`checkPlugin`): it reads `/info/manifest`, which only a
  global admin can, and stores the result in settings as `features.follow_alerts`.
- **While `follow_alerts` is off,** the client keeps sending the thread owner's reply
  notification itself. **When it's on,** only the plugin sends them, so there are no duplicates.
- The admin dashboard reads `/settings/follow_status` to show when the plugin last delivered an
  alert.

**Not built yet:** the Go plugin itself and `dev/install-plugin.sh`. Until they exist, `follow_alerts` stays off. Following a thread adds it to the Following list
but sends no alerts.

Nothing else depends on a plugin. Custom roles, member tags and moderation are all done with
dmart permissions plus client-side bookkeeping.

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
