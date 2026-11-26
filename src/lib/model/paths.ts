import { TIER_KEYS } from './tiers';
import type { PostRef, TierKey } from './types';

export const SUB = {
	settings: '/settings',
	categories: '/categories',
	c: '/c',
	profiles: '/profiles',
	notifications: '/notifications',
	reports: '/reports',
	reads: '/reads',
	follows: '/follows',
	saved: '/saved',
	prefs: '/prefs',
	badges: '/badges',
	groups: '/groups',
	people: '/people',
	// moderation (2026-12-03 round): the staff-only log and the notes about members
	modlog: '/modlog',
	modnotes: '/modnotes',
	// a member's standing: the suspension record (admins write; the member and staff read)
	standing: '/standing',
	// posts from new members waiting for review: /pending/<author>/<category>[/<thread>]
	pending: '/pending',
	// invite links (round 2): /invites/<code>, admins write; a visitor reads one by its exact name
	invites: '/invites',
	// threads waiting for their publish time: /scheduled/<author>/<category> (the author's own),
	// and the jobs account's staging folder /scheduled/<space>_jobs/<author>
	scheduled: '/scheduled',
	// thread series (round 3): /series/<author>/<series>, the author's own; everyone who reads
	// the forum reads them
	series: '/series',
	// saved replies for staff (round 3): /staff_replies/<auto>, staff only, every one edits all
	staffReplies: '/staff_replies',
	// auto-moderation (round 3): /automod/rules, which only staff and the plugins read
	automod: '/automod',
	schema: '/schema'
} as const;

const SHORTNAME_CH = '(?:[A-Za-z0-9_\\u0621-\\u064A\\u0660-\\u0669]|[\\u064B-\\u065F])';
const SHORTNAME = new RegExp(`^${SHORTNAME_CH}{1,64}$`);
/** dmart's shortname rule; the only names that may reach a search string. */
export function isShortname(s: string): boolean {
	return SHORTNAME.test(s);
}

export function tierPath(tier: TierKey): string {
	return `${SUB.c}/${tier}`;
}
export function categoryPath(tier: TierKey, key: string): string {
	return `${tierPath(tier)}/${key}`;
}
export function repliesSubpath(thread: PostRef): string {
	return `${thread.subpath}/${thread.shortname}`;
}
export function attachmentSubpath(post: PostRef): string {
	return repliesSubpath(post);
}

/** Accepts subpaths with or without a leading slash. */
export function parsePostSubpath(
	subpath: string
): { tier: TierKey; category: string; thread: string | null } | null {
	const parts = subpath.split('/').filter((p) => p !== '');
	if (parts[0] !== 'c' || parts.length < 3 || parts.length > 4) return null;
	if (!TIER_KEYS.includes(parts[1] as TierKey)) return null;
	return { tier: parts[1] as TierKey, category: parts[2], thread: parts[3] ?? null };
}

export function profilePath(user: string): string {
	return `${SUB.profiles}/${user}`;
}
export function inboxPath(user: string): string {
	return `${SUB.notifications}/${user}`;
}
export function readsPath(user: string): string {
	return `${SUB.reads}/${user}`;
}
export function followsPath(user: string): string {
	return `${SUB.follows}/${user}`;
}
export function savedPath(user: string): string {
	return `${SUB.saved}/${user}`;
}
export function prefsPath(user: string): string {
	return `${SUB.prefs}/${user}`;
}
/** Shortname of a member's one mute list in /prefs/<member>: who they ignore, what they mute. */
export const MUTES = 'mutes';
/**
 * The record key of a thread in /reads and /follows, and of any post (thread or reply) in
 * /saved: its dmart uuid, lowercase, no dashes.
 */
export function threadKey(t: { uuid: string }): string {
	return t.uuid.replace(/-/g, '').toLowerCase();
}
/** Shortname of the notifier's status entry under /settings. */
export const FOLLOW_STATUS = 'follow_status';
/** Shortname of the SEO plugin's status entry under /settings. */
export const SEO_STATUS = 'seo_status';
/** Shortname of the badge bookkeeping's status entry under /settings. */
export const BADGES_STATUS = 'badges_status';
/**
 * Shortname of the marker under /settings that "Update forum" writes at the end of its `roles`
 * step: the grants custom roles need (built-in moderators kept out of `c/priv` and of private
 * reports) are in place. The Roles pages and the private access level wait for it.
 */
export const ROLES_READY = 'custom_roles_ready';
/**
 * Shortname of the marker beside it, written right after it: the grants for the two reply
 * levels (`pubreply`, `memreply`: staff start threads, members reply) are in place. The
 * categories page offers those levels only once it exists.
 */
export const REPLY_LEVELS_READY = 'reply_levels_ready';
/**
 * Shortname of the marker under /settings that the install and "Update forum" write once the
 * moderation log and moderator notes are in place (folders, schemas, grants): the log and notes
 * appear for staff only once it exists.
 */
export const MODLOG_READY = 'modlog_ready';
/**
 * Shortname of the marker under /settings that the install and "Update forum" write once warnings
 * and suspensions are in place (the suspended role, its grants, /standing): the actions appear
 * once it exists.
 */
export const SUSPENSIONS_READY = 'suspensions_ready';
/** A member's standing folder: /standing/<member>, which holds its suspension record. */
export function standingPath(user: string): string {
	return `${SUB.standing}/${user}`;
}
/**
 * Shortname of the marker under /settings that the install and "Update forum" write once the
 * approval queue is in place (the trusted role, the waiting folder and their grants).
 */
export const QUEUE_READY = 'queue_ready';
/**
 * Shortname of the marker under /settings that the install and "Update forum" write once
 * scheduled posts are in place (/scheduled, its grants, the jobs account and role, the thread
 * schemas' publish fields). "Publish later" waits for it, and for the montada_jobs plugin.
 */
export const SCHEDULED_READY = 'scheduled_ready';
/**
 * Where a member's thread waits for its publish time: /scheduled/<author>/<category> (only it and
 * the jobs account read it). `/scheduled/<author>` alone is all of the author's.
 */
export function scheduledPath(user: string, category?: string): string {
	return `${SUB.scheduled}/${user}${category ? `/${category}` : ''}`;
}
/**
 * Where a new member's post waits for review: /pending/<author>/<category> for a thread,
 * /pending/<author>/<category>/<thread> for a reply.
 */
export function pendingPath(user: string, category: string, thread?: string | null): string {
	return `${SUB.pending}/${user}/${category}${thread ? `/${thread}` : ''}`;
}
/** Shortname of a member's suspension record in /standing/<member>. */
export const SUSPENSION = 'suspension';
/** The notes staff keep about a member: /modnotes/<member>/<note>. */
export function modNotesPath(user: string): string {
	return `${SUB.modnotes}/${user}`;
}
/**
 * Shortname of the marker the install and "Update forum" write once the settings schema takes
 * the announcement bar (their `announcement` step). The admin's Announcement card waits for it.
 */
export const ANNOUNCEMENT_READY = 'announcement_ready';
/**
 * Shortname of the marker the install and "Update forum" write once events are in place (their
 * `events` step: every thread schema takes an event, and events were switched on the first time).
 * The admin's Events switch waits for it.
 */
export const EVENTS_READY = 'events_ready';
/**
 * Shortname of the marker the install and "Update forum" write once the category schema takes a
 * starting text for new threads (their `templates` step). The admin's category form waits for it.
 */
export const TEMPLATES_READY = 'templates_ready';
/**
 * Shortname of the marker the install and "Update forum" write once categories take an auto-close
 * setting and thread schemas the auto-close mark (their `auto_close` step, model/autoClose.ts). The
 * category form and the montada_jobs plugin wait for it.
 */
export const AUTO_CLOSE_READY = 'auto_close_ready';
/** Shortname of the forum's Rules and About pages under /settings (model/forumPages.ts). */
export const FORUM_PAGES = 'pages';
/**
 * Shortname of the marker the install and "Update forum" write once the pages schema is in place
 * (their `pages` step). The admin's Pages card waits for it.
 */
export const PAGES_READY = 'pages_ready';
/**
 * Shortname of the marker the install and "Update forum" write once the settings schema takes
 * earned ranks (their `ranks` step). The admin's Ranks card waits for it.
 */
export const RANKS_READY = 'ranks_ready';
/**
 * Shortname of the marker the install and "Update forum" write once wiki posts are in place
 * (their `wiki` step: the wiki grants came with the permissions and roles steps, and every thread
 * schema takes the flag). Marking a thread wiki and editing someone else's wiki wait for it.
 */
export const WIKI_READY = 'wiki_ready';
/**
 * Shortname of the marker the install and "Update forum" write once follow records take a
 * category or a tag and notifications take `follow_thread` (their `follow_topics` step). The
 * Follow buttons of category and tag pages, and the follow plugin's new-thread alerts, wait for it.
 */
export const FOLLOW_TOPICS_READY = 'follow_topics_ready';
/**
 * Shortname of the marker the install and "Update forum" write once follow records take a saved
 * search and notifications take `follow_search` (their `search_alerts` step, round 3). The
 * search page's "Alert me" and the follow plugin's search alerts wait for it.
 */
export const SEARCH_ALERTS_READY = 'search_alerts_ready';
/** Shortname of a member's phone notification devices in /prefs/<member> (model/push.ts). */
export const PUSH = 'push';
/**
 * Shortname of the marker the install and "Update forum" write once the devices entry has its
 * schema (their `push` step). The notifications page offers phone notifications only after it.
 */
export const PUSH_READY = 'push_ready';
/** Shortname of a member's notification settings in /prefs/<member> (model/notifyPrefs.ts). */
export const NOTIFY = 'notify';
/**
 * Shortname of the marker the install and "Update forum" write once the settings entry has its
 * schema (their `notify_prefs` step). The notifications page offers its settings only after it,
 * and montada_push reads them only after it.
 */
export const NOTIFY_PREFS_READY = 'notify_prefs_ready';
/**
 * Shortname of the marker the install and "Update forum" write once invite links are in place
 * (their `invites` step: the /invites folder, its schema and grants, the notifier's grant). The
 * admin's Invites page and the montada_signup plugin wait for it.
 */
export const INVITES_READY = 'invites_ready';
/**
 * Shortname of the marker the install and "Update forum" write once the settings schema takes
 * file attachments (their `attachments` step). The admin's file settings wait for it.
 */
export const ATTACHMENTS_READY = 'attachments_ready';
/**
 * Shortname of the marker the install and "Update forum" write once thread series are in place
 * (their `series` step: the /series folder, its schema and grants came with the steps before it).
 * "Add to series" waits for it; readers need none (before it, the series query finds nothing).
 */
export const SERIES_READY = 'series_ready';
/** A member's series: /series/<member>/<series> (model/series.ts). */
export function seriesPath(user: string): string {
	return `${SUB.series}/${user}`;
}
/**
 * Shortname of the marker the install and "Update forum" write once duplicate questions are in
 * place (their `duplicates` step: the member grants refuse the mark, every thread schema takes it,
 * notifications take `duplicate` and the log its actions). "Duplicate of…" waits for it.
 */
export const DUPLICATES_READY = 'duplicates_ready';
/**
 * Shortname of the marker the install and "Update forum" write once saved replies for staff are
 * in place (their `staff_replies` step: the /staff_replies folder, its schema and the staff
 * grants). The Saved replies button waits for it.
 */
export const STAFF_REPLIES_READY = 'staff_replies_ready';
/**
 * Shortname of the marker the install and "Update forum" write once auto-moderation is in place
 * (their `automod` step: the /automod folder, its schema, the staff grants and the jobs account's
 * history read). The admin's card and the montada_automod plugin wait for it.
 */
export const AUTOMOD_READY = 'automod_ready';
/**
 * Shortname of the marker the install and "Update forum" write once categories and threads take
 * `slow_mode_seconds` (their `slow_mode` step: the schemas, and the member grants that refuse
 * the field). The category form, the thread's moderation menu and montada_guard wait for it.
 */
export const SLOW_MODE_READY = 'slow_mode_ready';
/**
 * Shortname of the marker the install and "Update forum" write once posts can keep link previews
 * (their `previews` step: every thread schema takes `previews`; the reply schema follows the
 * code). The composer asks for previews, and montada_api makes them, only after it.
 */
export const PREVIEWS_READY = 'previews_ready';
/**
 * Shortname of the marker the install and "Update forum" write once the settings schema takes
 * `seo` and `threads.replies_per_page` (their `seo` step). The admin's SEO cards and Replies per
 * page control wait for it.
 */
export const SEO_READY = 'seo_ready';
export function reactionShortname(user: string, kind: string): string {
	return `${user}_${kind}`;
}
export function voteShortname(user: string): string {
	return `vote_${user}`;
}
export function threadUrl(t: { category: string; shortname: string }): string {
	return `/t/${encodeURIComponent(t.category)}/${encodeURIComponent(t.shortname)}`;
}
export function userUrl(user: string): string {
	return `/u/${encodeURIComponent(user)}`;
}
