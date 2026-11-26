// The moderation log and moderator notes (2026-12-03 round, feature 9; moderation probe §6).
// - The log (/modlog/<auto>): every moderation action appends one entry, written by the acting
//   staff member's browser right after the action. dmart keeps it staff-only and append-only:
//   staff create, view and query; nobody but a dmart global admin updates or deletes; the author
//   is the entry's owner (dmart ignores an owner sent with a create). Built-in moderators read and
//   write only entries about non-private categories (`private: false`); forum admins all.
// - Notes (/modnotes/<member>/<auto>): staff read and add notes about a member; each deletes only
//   its own. Members never read either.
// A log write is best effort: the action it records is done, and a refused write (a forum not
// updated yet, or a custom role not re-applied since) never undoes or fails it.
import {
	DmartError,
	create,
	getEntry,
	query,
	remove,
	type ResponseRecord
} from '$lib/dmart/client';
import { MOD_LOG_ACTIONS } from '$lib/model/moderationSchemas';
import { MODLOG_READY, SUB, isShortname, modNotesPath, parsePostSubpath } from '$lib/model/paths';
import { parseDmartDate } from '$lib/model/mappers';
import type { PostRef, Reply, Thread } from '$lib/model/types';
import { cached, invalidate, type Cached } from '$lib/state/cache.svelte';
import { memberTagsState, type MemberTagsState } from './upgrade';

export type ModAction = (typeof MOD_LOG_ACTIONS)[number];
export const MOD_ACTIONS: readonly ModAction[] = MOD_LOG_ACTIONS;

/** The actions a member's moderation history shows (with the notes about them). */
export const HISTORY_ACTIONS: readonly ModAction[] = [
	'warn',
	'suspend',
	'unsuspend',
	'ban',
	'unban',
	'role',
	'approve',
	'reject',
	'trust',
	'delete'
];

export interface ModLogEntry {
	shortname: string;
	action: ModAction;
	/** Who did it: the entry's dmart owner. */
	actor: string;
	/** The account acted on, or the post's author. */
	member: string | null;
	target: PostRef | null;
	title: string;
	category: string | null;
	reason: string;
	detail: Record<string, unknown>;
	private: boolean;
	at: Date;
}

export interface NewLogEntry {
	action: ModAction;
	member?: string | null;
	target?: PostRef | null;
	title?: string;
	category?: string | null;
	reason?: string;
	detail?: Record<string, unknown>;
	/**
	 * The entry is about a private (`c/priv`) category. Taken from the target's place when there
	 * is a target; say it when there is none and the category is private.
	 */
	private?: boolean;
}

export interface ModNote {
	shortname: string;
	author: string;
	body: string;
	at: Date;
}

export const LOG_PAGE = 25;
/** A member's history reads at most this many log entries, and this many notes. */
export const HISTORY_MAX = 100;
export const NOTES_MAX = 100;
export const REASON_MAX = 1000;
export const NOTE_MAX = 2000;
const TITLE_MAX = 300;

type Stored = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * The body of a new entry, as stored (pure). Its category is the given one, else the target's;
 * it is private when said so or when the target is in `c/priv`.
 */
export function logBody(e: NewLogEntry): Stored {
	const at = e.target ? parsePostSubpath(e.target.subpath) : null;
	const place = {
		category: e.category ?? at?.category ?? null,
		private: e.private === true || at?.tier === 'priv'
	};
	return {
		action: e.action,
		member: e.member ?? null,
		target: e.target ? { subpath: e.target.subpath, shortname: e.target.shortname } : null,
		title: (e.title ?? '').slice(0, TITLE_MAX),
		category: place.category,
		reason: (e.reason ?? '').slice(0, REASON_MAX),
		detail: e.detail ?? {},
		private: place.private
	};
}

let warned = false;

/**
 * Whether the forum has the log, as logAction asks it: one read of the marker, kept for the
 * session once it is there, or for READY_RECHECK_MS when it is not (an update in another tab);
 * a failed read is asked again on the next action.
 */
let readiness: { state: Promise<MemberTagsState>; at: number } | null = null;
const READY_RECHECK_MS = 5 * 60_000;

async function logReady(): Promise<boolean> {
	const now = Date.now();
	if (!readiness || (readiness.at + READY_RECHECK_MS < now && (await readiness.state) !== 'ready'))
		readiness = { state: probeModLog(), at: now };
	const state = await readiness.state;
	if (state === 'unknown') readiness = null;
	return state === 'ready';
}

/** Forgets the log's readiness (tests; a session that just ran "Update forum"). */
export function forgetModLogState(): void {
	readiness = null;
}

/**
 * Appends one entry to the log. Never rejects: a refused or failed write is logged to the
 * console (once a session for a refusal, which means the person's custom role has not been
 * re-applied yet). Nothing is sent on a forum without the log yet (its marker missing).
 */
export async function logAction(e: NewLogEntry): Promise<void> {
	if (!(await logReady())) return;
	try {
		await create('content', SUB.modlog, 'auto', {
			is_active: true,
			payload: { content_type: 'json', schema_shortname: 'mod_log', body: logBody(e) }
		});
		invalidate(SUB.modlog);
	} catch (err) {
		const refused =
			err instanceof DmartError &&
			err.type !== 'jwtauth' &&
			(err.code === 401 || err.status === 401);
		if (refused && warned) return;
		if (refused) warned = true;
		console.warn('montada: could not add to the moderation log', e.action, err);
	}
}

/**
 * The title a log entry keeps of a post: a thread's title, a reply's opening words (its text with
 * the markdown marks dropped: plain enough for a log line, and no DOM needed).
 */
export function postTitle(p: Thread | Reply): string {
	if ('postType' in p) return p.body.title;
	const text = p.body.body
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/[#>*_`~|]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	return text.length > 120 ? `${text.slice(0, 119)}…` : text;
}

function toEntry(rec: ResponseRecord): ModLogEntry | null {
	const a = (rec.attributes ?? {}) as Stored;
	const b = ((a.payload as Stored | undefined)?.body ?? {}) as Stored;
	const action = str(b.action) as ModAction;
	if (!MOD_ACTIONS.includes(action)) return null;
	const t = b.target as Stored | null | undefined;
	return {
		shortname: rec.shortname,
		action,
		actor: str(a.owner_shortname),
		member: str(b.member) || null,
		target:
			t && typeof t.subpath === 'string' && typeof t.shortname === 'string'
				? { subpath: t.subpath, shortname: t.shortname }
				: null,
		title: str(b.title),
		category: str(b.category) || null,
		reason: str(b.reason),
		detail: b.detail && typeof b.detail === 'object' ? (b.detail as Stored) : {},
		private: b.private === true,
		at: parseDmartDate(str(a.created_at))
	};
}

export interface LogFilter {
	action?: ModAction | null;
	/** The moderator's shortname (anything that is not one is ignored). */
	moderator?: string;
	/** The member's shortname (the same). */
	member?: string;
}

/** The search string of a filter (pure): only known actions and real shortnames get in. */
export function logSearch(f: LogFilter): string {
	const terms: string[] = [];
	if (f.action && MOD_ACTIONS.includes(f.action)) terms.push(`@payload.body.action:${f.action}`);
	const mod = f.moderator?.trim().replace(/^@/, '') ?? '';
	if (mod && isShortname(mod)) terms.push(`@owner_shortname:${mod}`);
	const member = f.member?.trim().replace(/^@/, '') ?? '';
	if (member && isShortname(member)) terms.push(`@payload.body.member:${member}`);
	return terms.join(' ');
}

/** A page of the log, newest first, with how many entries match. */
export async function listLog(
	f: LogFilter,
	offset = 0
): Promise<{ items: ModLogEntry[]; total: number }> {
	const { records, total } = await query({
		type: 'search',
		subpath: SUB.modlog,
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: ['mod_log'],
		search: logSearch(f),
		sort_by: 'created_at',
		sort_type: 'descending',
		retrieve_json_payload: true,
		retrieve_total: true,
		offset,
		limit: LOG_PAGE
	});
	const items = records.map(toEntry).filter((x): x is ModLogEntry => x !== null);
	return { items, total: Math.max(total, offset + records.length) };
}

/** The entries about `user` a moderation history shows, newest first (at most 100). */
export async function memberLog(user: string): Promise<ModLogEntry[]> {
	if (!isShortname(user)) return [];
	const { records } = await query({
		type: 'search',
		subpath: SUB.modlog,
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: ['mod_log'],
		search: `@payload.body.member:${user} @payload.body.action:${HISTORY_ACTIONS.join('|')}`,
		sort_by: 'created_at',
		sort_type: 'descending',
		retrieve_json_payload: true,
		limit: HISTORY_MAX
	});
	return records.map(toEntry).filter((x): x is ModLogEntry => x !== null);
}

/** How many `action` entries name `user` (one query; a refused one throws). */
export async function countFor(user: string, action: ModAction): Promise<number> {
	if (!isShortname(user)) return 0;
	const { records, total } = await query({
		type: 'search',
		subpath: SUB.modlog,
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: ['mod_log'],
		search: `@payload.body.member:${user} @payload.body.action:${action}`,
		retrieve_total: true,
		limit: 1
	});
	return total >= 0 ? total : records.length;
}

/* ------------------------------------------------------------------ notes */

function toNote(rec: ResponseRecord): ModNote {
	const a = (rec.attributes ?? {}) as Stored;
	const b = ((a.payload as Stored | undefined)?.body ?? {}) as Stored;
	return {
		shortname: rec.shortname,
		author: str(a.owner_shortname),
		body: str(b.body),
		at: parseDmartDate(str(a.created_at))
	};
}

/** The notes about `user`, newest first (at most 100). */
export async function listNotes(user: string): Promise<ModNote[]> {
	if (!isShortname(user)) return [];
	const { records } = await query({
		type: 'search',
		subpath: modNotesPath(user),
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: ['mod_note'],
		sort_by: 'created_at',
		sort_type: 'descending',
		retrieve_json_payload: true,
		limit: NOTES_MAX
	});
	return records.map(toNote);
}

export async function addNote(user: string, body: string): Promise<void> {
	const text = body.trim().slice(0, NOTE_MAX);
	if (!text || !isShortname(user)) throw new Error('modlog.note_empty');
	await create('content', modNotesPath(user), 'auto', {
		is_active: true,
		payload: { content_type: 'json', schema_shortname: 'mod_note', body: { body: text } }
	});
	invalidate(modNotesPath(user));
}

/** Deletes one of my notes (dmart refuses anyone else's). */
export async function deleteNote(user: string, shortname: string): Promise<void> {
	await remove('content', modNotesPath(user), shortname);
	invalidate(modNotesPath(user));
}

/* ------------------------------------------------------------------ readiness */

/**
 * Whether the forum has the log and notes yet: one read of the marker the install and "Update
 * forum" write once their folders, schemas and grants are in place (as probeCustomRoles).
 */
export async function probeModLog(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, MODLOG_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeModLog through the shared cache (tagged with /settings, where the marker is written). */
export function cachedModLogState(): Cached<MemberTagsState> {
	return cached('modlog:state', [SUB.settings], probeModLog);
}
