import { DEFAULT_POST_TYPES } from './defaults';
import { MEMBER_PAYLOAD_TYPES } from './payloadTypes';
import { SERIES_SCHEMA } from './series';
import { AUTO_CLOSE_FIELDS } from './autoClose';
import { DUPLICATE_FIELDS } from './duplicates';
import { REPLY_TIERS, SHARED_TIERS, TIERS } from './tiers';
import type { ForumRole } from './types';
import { WIKI_ROW_FILTER, WIKI_TIERS, wikiRestrictedFields } from './wiki';

export interface PermissionDef {
	shortname: string;
	subpaths: Record<string, string[]>;
	resource_types: string[];
	actions: string[];
	conditions: string[];
	restricted_fields: string[];
	filter_fields_values?: string;
	/** Each named (flattened) field, when a write sets it, must hold one of these values. */
	allowed_fields_values?: Record<string, string[]>;
}
export interface RoleDef {
	shortname: string;
	permissions: string[];
	grantable_by: string[];
}

// What the back office writes in the forum space: settings, categories and posts (content),
// category folders, post-type schemas, and the attachments a thread tree carries. Never
// `space`: dmart gates writes to the space record itself by the grant at its subpath `/`.
const ADMIN_TYPES = ['content', 'folder', 'schema', 'media', 'reaction', 'json'];
export { MEMBER_PAYLOAD_TYPES };
/**
 * The folders a forum admin manages, in place of `__all_subpaths__`. They leave out `reads`,
 * `follows`, `saved`, `prefs` and `notifications`: a member's read marks, follows, saved posts
 * and mutes are private from the forum's staff too (Daftar spec §7), and its inbox would give
 * its follows away (each reply alert names the thread). Admins hold the member role, so they
 * still read their own inbox (member_inbox) and send notices (member_notify). Never add those
 * five, `__all_subpaths__` or `/` (a root grant reads the whole space).
 */
export const ADMIN_SUBPATHS: readonly string[] = [
	'settings',
	'categories',
	'c',
	'profiles',
	'reports',
	'schema',
	// member tags: badges are public to read, groups and people are staff-only data
	'badges',
	'groups',
	'people',
	// members' standing: their suspension records (moderation round)
	'standing',
	// invite links and the sign-ups that used them (round 2)
	'invites',
	// auto-moderation's rules (round 3): staff-only data, members never read them
	'automod'
];
// `comment`: a wiki edit's history record (model/wiki.ts), read like the thread it hangs off
const READ_TYPES = ['content', 'folder', 'reaction', 'media', 'json', 'comment'];
const SIGN_IN_FIELDS = [
	'mailbox',
	'mail_aliases',
	'services',
	'device_id',
	'locked_to_device',
	'force_password_change'
];

/**
 * The forum's base permissions. `threadSchemas`: the thread schemas of the forum's post types
 * (default: the default post types'), which a newcomer's waiting post may use (member_pending).
 */
export function buildPermissions(
	space: string,
	o: { threadSchemas?: readonly string[] } = {}
): PermissionDef[] {
	const threadSchemas = o.threadSchemas ?? DEFAULT_POST_TYPES.map((pt) => `thread_${pt.key}`);
	const p = `${space}_`;
	const def = (
		name: string,
		subpaths: Record<string, string[]>,
		resource_types: string[],
		actions: string[],
		extra: Partial<
			Pick<
				PermissionDef,
				'conditions' | 'restricted_fields' | 'filter_fields_values' | 'allowed_fields_values'
			>
		> = {}
	): PermissionDef => ({
		shortname: p + name,
		subpaths,
		resource_types,
		actions,
		conditions: extra.conditions ?? [],
		restricted_fields: extra.restricted_fields ?? [],
		...(extra.filter_fields_values ? { filter_fields_values: extra.filter_fields_values } : {}),
		...(extra.allowed_fields_values ? { allowed_fields_values: extra.allowed_fields_values } : {})
	});
	const VQ = ['view', 'query'];
	// dmart's update_acl is an `update` of `acl`, and a create may carry one: a member could hide
	// a post from staff, or open it to anonymous. No member code path sends `acl`.
	const NO_ACL = ['acl'];
	// dmart judges a move's destination as a create of the stored record, whose attributes always
	// hold a top-level `tags` (csdmart EntryService.EntryToAttributesDict); member creates never
	// send one. A move's source is any post a member owns under `c` or any notification in its
	// inbox, and its destination may be anything a member can create, so EVERY member create
	// grant carries `tags`: a single one without it is a way out (into profiles/<me>/… it
	// becomes public; into reports/… it vanishes, orphaning every reply).
	const NO_MOVE_IN = ['tags'];
	// A series entry is JSON of the `series` schema: never a payload dmart would serve as a page
	// (an HTML or text body on the forum's origin), never another schema.
	const SERIES_VALUES = {
		'payload.content_type': ['json'],
		'payload.schema_shortname': [SERIES_SCHEMA]
	};
	// What a member's records and uploads may be (MEMBER_PAYLOAD_TYPES): posts JSON only, files
	// only the kinds the app itself uploads, never a page, SVG, Markdown or script.
	const POST_PAYLOAD = { 'payload.content_type': ['json'] };
	const FILE_PAYLOAD = { 'payload.content_type': [...MEMBER_PAYLOAD_TYPES] };
	// What only staff set on a thread: pins, locks, a duplicate's mark with the lock it made
	// (model/duplicates.ts) and a thread's own slow mode (model/slowMode.ts). A create, an own
	// update, a waiting or a scheduled post may carry none (judged by presence: a member's create
	// or edit never sends these keys).
	const STAFF_FLAGS = [
		'payload.body.pinned',
		'payload.body.locked',
		...DUPLICATE_FIELDS,
		'payload.body.slow_mode_seconds',
		// auto-close's mark (model/autoClose.ts): only the jobs account sets it, staff clear it
		...AUTO_CLOSE_FIELDS
	];
	// The shared tiers a read level covers, in TIER_KEYS order (the reply tiers read like their
	// base tier: `pubreply` is public to read, `memreply` is members-only).
	const readBy = (level: 'public' | 'members') =>
		SHARED_TIERS.filter((t) => TIERS[t].read === level).map((t) => `c/${t}`);
	return [
		def(
			'branding_read',
			{ [space]: ['settings', 'categories', 'schema'] },
			['content', 'schema', 'folder', 'media'],
			VQ
		),
		// `series`: thread series (round 3) are read by everyone who reads the forum (the public
		// role while the forum is open to visitors; members and suspended members hold it too).
		def(
			'public_read',
			{ [space]: ['profiles', 'badges', 'series', ...readBy('public')] },
			READ_TYPES,
			VQ
		),
		// Invite links (round 2): a visitor reads one invite, and the sign-ups that used it (its
		// `json` attachments), by its exact name, the code from the link. `view` alone: dmart lists a
		// folder's rows only through a `query` grant (its query policies), so /invites can't be
		// listed or searched. On the branding role, which visitors keep on a forum that requires
		// sign-in, where sign-up still checks codes.
		def('invite_view', { [space]: ['invites'] }, ['content', 'json'], ['view']),
		def('member_read', { [space]: readBy('members') }, READ_TYPES, VQ),
		// A create may not set the staff-only flags either (verified: without this a member
		// could post a thread that is already pinned or locked).
		def('member_post', { [space]: ['c/pub', 'c/mem'] }, ['content'], ['create'], {
			restricted_fields: [...STAFF_FLAGS, ...NO_MOVE_IN, ...NO_ACL],
			allowed_fields_values: POST_PAYLOAD
		}),
		// Where staff start threads and members reply: a member creates replies there. dmart
		// judges a limited field only when the request carries it, so a schema-less record gets
		// through; that is harmless, since no own-update can give it a thread schema (see
		// member_own). Same restrictions as member_post.
		def('member_reply', { [space]: REPLY_TIERS.map((t) => `c/${t}`) }, ['content'], ['create'], {
			restricted_fields: [...STAFF_FLAGS, ...NO_MOVE_IN, ...NO_ACL],
			allowed_fields_values: { 'payload.schema_shortname': ['reply'], ...POST_PAYLOAD }
		}),
		// dmart refuses every attachment move through /managed/request (not an entry type);
		// `tags` here is for uniformity, should that ever change.
		def(
			'member_interact',
			{ [space]: [...readBy('public'), ...readBy('members')] },
			['reaction', 'media', 'json'],
			['create'],
			{ restricted_fields: [...NO_MOVE_IN, ...NO_ACL], allowed_fields_values: FILE_PAYLOAD }
		),
		// `update` also lets a member lock its own post (csdmart LockService: lock OR update);
		// staff break such a lock with `unlock` (mod_all, admin_space).
		// A member's own update may set no schema but `reply`, anywhere under `c`. Without the
		// limit: create a schema-less record where the member may only reply (member_reply in a
		// reply level, or a custom role's Reply power in any level: dmart judges a limited field
		// only when the request carries it), then update it to a thread schema, and the member
		// has started a thread where they may not. Turning a record into a thread needs that
		// schema sent, which this refuses. The app's own edits are body-only patches (posting.ts
		// patchBody: dmart keeps the stored schema), so authors still edit, delete, accept an
		// answer on and add images to their own threads. Staff, and custom roles with Moderate,
		// set pins, locks and side replies through their own grants (any one grant allows).
		def('member_own', { [space]: ['c'] }, ['content', 'reaction', 'media', 'json'], ['update'], {
			conditions: ['own'],
			allowed_fields_values: { 'payload.schema_shortname': ['reply'], ...FILE_PAYLOAD },
			restricted_fields: [...STAFF_FLAGS, ...NO_ACL]
		}),
		def('member_detach', { [space]: ['c'] }, ['reaction', 'media', 'json'], ['delete'], {
			conditions: ['own']
		}),
		// Wiki posts (model/wiki.ts): any member who may reply in a tier edits the text of its wiki
		// threads (the row filter: a wiki thread, not locked or deleted; judged on the stored record
		// and on the result), and nothing else of them (every other key refused). Per tier where
		// members reply, never `c`: a filtered grant on `c` ignores read access. Held with
		// member_post and member_reply (the approval queue moves all three to the trusted role).
		def('member_wiki', { [space]: WIKI_TIERS.map((t) => `c/${t}`) }, ['content'], ['update'], {
			filter_fields_values: WIKI_ROW_FILTER,
			restricted_fields: wikiRestrictedFields(),
			allowed_fields_values: { 'payload.content_type': ['json'] }
		}),
		// A wiki edit's record: a `comment` on the thread, owned by the editor (dmart sets it), which
		// no member grant updates or deletes (member_own and member_detach leave `comment` out), so
		// its writer can't take it back. dmart applies no row filter to an attachment's create: the
		// history keeps only records that match the thread's versions (revisions.ts).
		def('member_wiki_log', { [space]: WIKI_TIERS.map((t) => `c/${t}`) }, ['comment'], ['create'], {
			restricted_fields: [...NO_MOVE_IN, ...NO_ACL],
			allowed_fields_values: { 'payload.content_type': ['json'] }
		}),
		def(
			'member_profile',
			{ [space]: ['profiles/__current_user__'] },
			['content', 'media'],
			['create', 'update', 'delete'],
			{ restricted_fields: [...NO_MOVE_IN, ...NO_ACL], allowed_fields_values: FILE_PAYLOAD }
		),
		// With member_inbox's update, a create grant on every inbox would let a member move a
		// notification it received into someone else's inbox, still showing its real sender.
		def('member_notify', { [space]: ['notifications'] }, ['content'], ['create'], {
			restricted_fields: [...NO_MOVE_IN, ...NO_ACL]
		}),
		def(
			'member_inbox',
			{ [space]: ['notifications/__current_user__'] },
			['content'],
			['view', 'query', 'update', 'delete'],
			{ restricted_fields: NO_ACL }
		),
		def('member_report', { [space]: ['reports'] }, ['content'], ['create'], {
			restricted_fields: [...NO_MOVE_IN, ...NO_ACL]
		}),
		// A new member records that it signed up with an invite: a `json` attachment on the invite
		// (model/invites.ts). It counts for its owner, set by dmart, so a member counts one use (its
		// own) of an invite whose code it knows, never one for someone else; no update or delete (a
		// use can't be taken back).
		def('member_redeem', { [space]: ['invites'] }, ['json'], ['create'], {
			restricted_fields: [...NO_MOVE_IN, ...NO_ACL]
		}),
		// A member's read marks and follows, one record per thread, its saved posts, one record
		// per post, and its mute list, one record, each in a folder only it reaches (no staff
		// grant covers `reads`, `follows`, `saved` or `prefs`).
		def(
			'member_reads',
			{ [space]: ['reads/__current_user__'] },
			['content'],
			['view', 'query', 'create', 'update', 'delete'],
			{ restricted_fields: [...NO_MOVE_IN, ...NO_ACL] }
		),
		def(
			'member_follows',
			{ [space]: ['follows/__current_user__'] },
			['content'],
			['view', 'query', 'create', 'update', 'delete'],
			{ restricted_fields: [...NO_MOVE_IN, ...NO_ACL] }
		),
		def(
			'member_saved',
			{ [space]: ['saved/__current_user__'] },
			['content'],
			['view', 'query', 'create', 'update', 'delete'],
			{ restricted_fields: [...NO_MOVE_IN, ...NO_ACL] }
		),
		def(
			'member_prefs',
			{ [space]: ['prefs/__current_user__'] },
			['content'],
			['view', 'query', 'create', 'update', 'delete'],
			{ restricted_fields: [...NO_MOVE_IN, ...NO_ACL] }
		),
		// Moderators act on posts in the seven shared tiers, never `c/priv` (pin, lock, move, hard delete, reports). `unlock` breaks a lock a
		// member holds on its own post, which would otherwise block every staff write to it.
		// `comment`: a wiki edit's record (staff record their own wiki edits in every shared tier,
		// and may delete a record).
		def(
			'mod_all',
			{ [space]: SHARED_TIERS.map((t) => `c/${t}`) },
			['content', 'reaction', 'media', 'json', 'comment'],
			['view', 'query', 'create', 'update', 'delete', 'unlock']
		),
		// A built-in moderator sees only reports about non-private categories. A report without
		// the field never matches the row filter, so it fails closed until the installer's
		// `reports` step backfills it.
		def(
			'mod_reports',
			{ [space]: ['reports'] },
			['content', 'reaction', 'media', 'json'],
			['view', 'query', 'create', 'update', 'delete', 'unlock'],
			{ filter_fields_values: '@payload.body.private:false' }
		),
		// Folders are the forum's structure (tiers, categories): moderators only read them. A
		// folder move or delete would publish or wipe a whole tier in one request.
		def('mod_folders', { [space]: SHARED_TIERS.map((t) => `c/${t}`) }, ['folder'], VQ),
		// The moderation log (2026-12-03 round): staff append, nobody but a dmart global admin
		// changes or deletes (no update, delete or move anywhere; `modlog` is never an admin
		// subpath). Built-in moderators see and write only entries about non-private categories
		// (`c/priv` is out of their reach: a row filter, like mod_reports'); forum admins see all.
		// `tags` keeps posts from being moved in, `acl` hiding an entry from the other staff.
		def('mod_log', { [space]: ['modlog'] }, ['content'], ['view', 'query', 'create'], {
			restricted_fields: [...NO_MOVE_IN, ...NO_ACL],
			filter_fields_values: '@payload.body.private:false'
		}),
		def('admin_log', { [space]: ['modlog'] }, ['content'], ['view', 'query', 'create'], {
			restricted_fields: [...NO_MOVE_IN, ...NO_ACL]
		}),
		// Notes staff keep about a member (/modnotes/<member>): staff read and add; each deletes
		// only its own; nobody edits one.
		def('mod_notes', { [space]: ['modnotes'] }, ['content'], ['view', 'query', 'create'], {
			restricted_fields: [...NO_MOVE_IN, ...NO_ACL]
		}),
		def('mod_notes_own', { [space]: ['modnotes'] }, ['content'], ['delete'], {
			conditions: ['own']
		}),
		// Saved replies for staff (round 3, model/staffReplies.ts): the library staff share,
		// /staff_replies/<auto>. Staff read, add, edit and delete every entry (no `own`: each edits
		// all); nobody else reads one. `tags` keeps posts from being moved in, `acl` an entry from
		// being hidden from the other staff or opened to anyone else. Forum admins hold it through
		// the moderator role; custom roles with Moderate through their own `replies` grant.
		def(
			'mod_replies',
			{ [space]: ['staff_replies'] },
			['content'],
			['view', 'query', 'create', 'update', 'delete'],
			{ restricted_fields: [...NO_MOVE_IN, ...NO_ACL] }
		),
		// A suspended member (moderation probe §3): what it keeps besides reading. Its own
		// presence heartbeat (an entry with no payload, so no profile, bio, signature or avatar
		// change) and its own suspension record (its banner says until when, and why).
		def(
			'suspended_presence',
			{ [space]: ['profiles/__current_user__'] },
			['content'],
			['create', 'update', 'delete'],
			{ restricted_fields: ['payload', 'displayname', 'description', ...NO_MOVE_IN, ...NO_ACL] }
		),
		def('suspended_standing', { [space]: ['standing/__current_user__'] }, ['content'], VQ),
		// The approval queue (feature 8): a member's own waiting folder, where its posts go while
		// the queue holds them (only it and staff read it). It may add pictures and edit or withdraw
		// a waiting post; never pin, lock, tag or set an ACL (a trusted member can't move its own
		// backlog out either: `tags` again). Held always: with the queue off the app never writes
		// there, and a post put there by hand only lands in the staff queue.
		def(
			'member_pending',
			{ [space]: ['pending/__current_user__'] },
			['content', 'media', 'json'],
			['view', 'query', 'create', 'update', 'delete'],
			{
				restricted_fields: [...STAFF_FLAGS, ...NO_MOVE_IN, ...NO_ACL],
				// only what the queue can publish: no other record lands in the staff's queue (a post
				// type added since the last "Update forum" waits for the next one)
				allowed_fields_values: {
					'payload.schema_shortname': [...threadSchemas, 'reply'],
					...FILE_PAYLOAD
				}
			}
		),
		// Staff review the queue: read it, approve (a move: update here, create in the category
		// through mod_all) and reject (delete); `unlock` breaks a lock the author holds on its post.
		def(
			'mod_pending',
			{ [space]: ['pending'] },
			['content', 'media', 'json'],
			['view', 'query', 'update', 'delete', 'unlock']
		),
		// Scheduled posts (round 2, feature 13): a member's own folder of threads waiting for their
		// publish time, /scheduled/<me>/<category>, which only it and the jobs account read (staff
		// neither: they are drafts). It may add pictures, change the time, edit and delete; never
		// pin, lock, tag or set an ACL (`tags` keeps its live threads from being moved in, and its
		// scheduled ones from being moved out: only the jobs account publishes), and only thread
		// schemas. Held always: a newcomer schedules too (its post goes to the queue when due).
		def(
			'member_scheduled',
			{ [space]: ['scheduled/__current_user__'] },
			['content', 'media', 'json'],
			['view', 'query', 'create', 'update', 'delete'],
			{
				restricted_fields: [...STAFF_FLAGS, ...NO_MOVE_IN, ...NO_ACL],
				allowed_fields_values: { 'payload.schema_shortname': [...threadSchemas], ...FILE_PAYLOAD }
			}
		),
		// Thread series (round 3, model/series.ts): a member's own folder /series/<me>, public to
		// read (public_read). It creates and deletes there, JSON entries of the `series` schema only.
		// Like every member create grant, the create may not carry `tags` (nothing moved in: dmart
		// judges a move's destination as a create of the stored record, which holds `tags`, and the
		// folder is public) or an ACL; so a new series is made untagged, and its own updates write
		// the parts' tags (member_series_edit: an update moves nothing in). Held always, the approval
		// queue on or off (a series shows only on its author's published threads); a suspended
		// member writes none.
		def(
			'member_series',
			{ [space]: ['series/__current_user__'] },
			['content'],
			['create', 'delete'],
			{
				restricted_fields: [...NO_MOVE_IN, ...NO_ACL],
				allowed_fields_values: SERIES_VALUES
			}
		),
		def('member_series_edit', { [space]: ['series/__current_user__'] }, ['content'], ['update'], {
			restricted_fields: NO_ACL,
			allowed_fields_values: SERIES_VALUES
		}),
		// Forum admins remove any member's series (an abusive title, say); they never edit one.
		def('admin_series', { [space]: ['series'] }, ['content'], ['view', 'query', 'delete']),
		// Staff see who is suspended until when; only forum admins write it (admin_space).
		def('mod_standing', { [space]: ['standing'] }, ['content'], VQ),
		// Auto-moderation's rules (round 3): moderators read them (the queue says why a post waits);
		// forum admins write them (admin_space). Members and visitors never read them.
		def('mod_automod', { [space]: ['automod'] }, ['content'], VQ),
		def('admin_space', { [space]: [...ADMIN_SUBPATHS] }, ADMIN_TYPES, [
			'view',
			'query',
			'create',
			'update',
			'delete',
			'move',
			'attach',
			'unlock'
		]),
		// Accounts: the back office writes only `roles` and `is_active`. The rest is sign-in and
		// mail identity a manager could otherwise rewrite on any account it may fully grant.
		// A suspended account holds the suspended role in place of the member role: the row filter
		// keeps it in the forum admin's reach, or no admin could lift it (dmart judges an update's
		// after-image by the filter too: moderation probe §4).
		def('admin_users', { management: ['users'] }, ['user'], ['view', 'query', 'update'], {
			restricted_fields: ['email', 'msisdn', 'password', 'type', 'groups', ...SIGN_IN_FIELDS],
			filter_fields_values: `@roles:${space}_member|${space}_suspended`
		}),
		// The row filter is defense in depth: an invited account must arrive as a forum member.
		def('admin_invite', { management: ['users'] }, ['user'], ['create'], {
			restricted_fields: ['type', 'groups', ...SIGN_IN_FIELDS],
			filter_fields_values: `@roles:${space}_member`
		}),
		def('admin_public_toggle', { management: ['roles'] }, ['role'], ['view', 'query', 'update'], {
			restricted_fields: ['permissions', 'grantable_by', 'roles'],
			filter_fields_values: `@shortname:${space}_public`
		}),
		// The follow plugin's bot account (Daftar spec §8): it finds a thread's followers, follows
		// on a replier's behalf, writes reply alerts into inboxes, and reads tiers to check that a
		// follower may still see the thread. It never updates or deletes.
		def('notifier_follows', { [space]: ['follows'] }, ['content'], ['view', 'query', 'create']),
		def('notifier_notify', { [space]: ['notifications'] }, ['content'], ['create']),
		def('notifier_read', { [space]: ['c'] }, ['content', 'folder'], VQ),
		// The sign-up plugin (montada_signup) as the same bot: it reads an invite and its uses by
		// name, and records the use of a sign-up it accepted. It never lists, updates or deletes.
		def('notifier_invites', { [space]: ['invites'] }, ['content', 'json'], ['view', 'create'], {
			restricted_fields: [...NO_MOVE_IN, ...NO_ACL]
		}),
		// The scheduled-jobs account (round 2, feature 13; probe §6), beside the forum admin role it
		// holds (posts into every category, suspensions, the log): it reads the members' scheduled
		// threads, stages each due one in its own folder /scheduled/<space>_jobs/<author> (a copy
		// made now, so it is dated when it is published, with the pictures copied over), gives it
		// back to its author (`assign`) and moves it into its category (or into the approval queue:
		// a move's destination is judged as a create there), then deletes the scheduled one.
		def(
			'jobs_scheduled',
			{ [space]: ['scheduled'] },
			['content', 'media', 'json'],
			['view', 'query', 'create', 'update', 'delete', 'unlock', 'assign', 'attach']
		),
		def('jobs_pending', { [space]: ['pending'] }, ['content', 'media', 'json'], ['create']),
		// Auto-moderation (round 3): the montada_automod plugin acts as the jobs account and reads a
		// post's history to undo an edit that brought a blocked word (dmart shows a history only
		// through a `history` grant at the post's folder).
		def('jobs_history', { [space]: ['c'] }, ['history'], VQ),
		// what the admin role lacks: notices (a lifted suspension, a published post's mentions)
		def('jobs_notify', { [space]: ['notifications'] }, ['content'], ['create'])
	];
}

/**
 * The forum's roles. `queue`: the approval queue is on (the stored `features.review_new`): the
 * member role then creates no thread or reply in the categories, the trusted role does.
 */
export function buildRoles(space: string, o: { queue?: boolean } = {}): RoleDef[] {
	const p = `${space}_`;
	const grantable_by = [`${p}admin`];
	// What a member posts with in the categories: threads, replies, and wiki edits (a member who
	// may reply edits wiki threads), which the approval queue takes off the member role.
	const POSTING = ['member_post', 'member_reply', 'member_wiki', 'member_wiki_log'];
	const role = (name: string, perms: string[]): RoleDef => ({
		shortname: p + name,
		permissions: perms.map((n) => p + n),
		grantable_by
	});
	return [
		role('branding', ['branding_read', 'invite_view']),
		role('public', ['public_read']),
		role('member', [
			// a signed-in caller holds its own roles (+ logged_in), never anonymous's
			// <space>_branding, so members need the branding grant themselves
			'branding_read',
			'public_read',
			'member_read',
			...(o.queue ? [] : POSTING),
			'member_interact',
			'member_own',
			'member_detach',
			'member_profile',
			'member_notify',
			'member_inbox',
			'member_report',
			'member_redeem',
			'member_reads',
			'member_follows',
			'member_saved',
			'member_prefs',
			'member_pending',
			'member_scheduled',
			'member_series',
			'member_series_edit'
		]),
		// Members past the approval queue (feature 8): what it takes off the member role.
		role('trusted', [...POSTING]),
		role('moderator', [
			'mod_all',
			'mod_folders',
			'mod_reports',
			'mod_log',
			'mod_notes',
			'mod_notes_own',
			'mod_standing',
			'mod_pending',
			'mod_replies',
			'mod_automod'
		]),
		role('admin', [
			'admin_space',
			'admin_users',
			'admin_invite',
			'admin_public_toggle',
			'admin_log',
			'admin_series'
		]),
		// A suspended account's only forum role (feature 7): reads, its own private folders, its
		// inbox and presence, its suspension record; no write anywhere else. A forum admin swaps
		// it for the account's forum roles and back.
		role('suspended', [
			'branding_read',
			'public_read',
			'member_read',
			'member_inbox',
			'member_reads',
			'member_follows',
			'member_saved',
			'member_prefs',
			'suspended_presence',
			'suspended_standing'
		]),
		// No forum role may grant it: only a dmart global admin (the installer) gives it out.
		{
			...role('notifier', [
				'notifier_follows',
				'notifier_notify',
				'notifier_read',
				'notifier_invites'
			]),
			grantable_by: []
		},
		// The scheduled-jobs account's own grants, beside the forum admin role it holds (feature
		// 13). Like the notifier's, only a dmart global admin (the installer) gives it out.
		{
			...role('jobs', ['jobs_scheduled', 'jobs_pending', 'jobs_notify', 'jobs_history']),
			grantable_by: []
		}
	];
}

type Stored = Record<string, unknown>;

/** Order-insensitive for object keys, order-sensitive for arrays. */
export function same(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
		return a.every((x, i) => same(x, b[i]));
	}
	if (a && b && typeof a === 'object' && typeof b === 'object') {
		const ka = Object.keys(a).filter((k) => (a as Stored)[k] !== undefined);
		const kb = Object.keys(b).filter((k) => (b as Stored)[k] !== undefined);
		if (ka.length !== kb.length) return false;
		return ka.every((k) => same((a as Stored)[k], (b as Stored)[k]));
	}
	return false;
}

/** dmart strips empty lists/objects/strings from responses: treat missing as empty. */
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const dict = (v: unknown): Stored =>
	v && typeof v === 'object' && !Array.isArray(v) ? (v as Stored) : {};

/** A permission's attributes as written on create: the row filter and value limits only when set. */
export function permissionAttrs(p: PermissionDef): Stored {
	return {
		subpaths: p.subpaths,
		resource_types: p.resource_types,
		actions: p.actions,
		conditions: p.conditions,
		restricted_fields: p.restricted_fields,
		...(p.filter_fields_values ? { filter_fields_values: p.filter_fields_values } : {}),
		...(p.allowed_fields_values ? { allowed_fields_values: p.allowed_fields_values } : {})
	};
}

/**
 * The update that brings the stored permission `e` back to `p`, or null when it already matches.
 * A row filter or value limits `p` no longer has are cleared ('' and {}), never left behind.
 */
export function permissionDrift(p: PermissionDef, e: Stored): Stored | null {
	const fine =
		e.is_active !== false &&
		same(e.subpaths ?? {}, p.subpaths) &&
		same(list(e.resource_types), p.resource_types) &&
		same(list(e.actions), p.actions) &&
		same(list(e.conditions), p.conditions) &&
		same(list(e.restricted_fields), p.restricted_fields) &&
		text(e.filter_fields_values) === (p.filter_fields_values ?? '') &&
		same(dict(e.allowed_fields_values), p.allowed_fields_values ?? {});
	if (fine) return null;
	return {
		is_active: true,
		...permissionAttrs(p),
		filter_fields_values: p.filter_fields_values ?? '',
		allowed_fields_values: p.allowed_fields_values ?? {}
	};
}

export function rolesForForumRole(space: string, r: Exclude<ForumRole, 'anonymous'>): string[] {
	const all = ['member', 'moderator', 'admin'] as const;
	return all.slice(0, all.indexOf(r) + 1).map((n) => `${space}_${n}`);
}
