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
