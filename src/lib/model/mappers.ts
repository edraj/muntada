import type { ResponseRecord } from '@edraj/tsdmart';
import { isLayoutKey } from '$lib/layouts/keys';
import { normalizeEvent } from './event';
import { notifierAccount } from './names';
import { parsePostSubpath } from './paths';
import { revisionsOf } from './revisions';
import type {
	Category,
	ForumNotification,
	IndexedReply,
	Locale,
	Poll,
	PostRef,
	Profile,
	Reply,
	Report,
	Thread,
	ThreadBody
} from './types';

/** dmart timestamps are local wall-clock strings; `new Date('YYYY-MM-DDTHH:mm:ss')` parses them as local. */
export function parseDmartDate(s: string): Date {
	// Keep ms precision only (JS Date truncates beyond 3 digits anyway).
	return new Date(s.replace(/(\.\d{3})\d+/, '$1'));
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Attrs = Record<string, any>;
const attrsOf = (rec: ResponseRecord): Attrs => (rec.attributes ?? {}) as Attrs;
const bodyOf = (rec: ResponseRecord): Attrs => attrsOf(rec).payload?.body ?? {};
const schemaOf = (rec: ResponseRecord): string => attrsOf(rec).payload?.schema_shortname ?? '';
const slash = (s: string) => (s.startsWith('/') ? s : '/' + s);
const date = (s: unknown): Date => (typeof s === 'string' && s ? parseDmartDate(s) : new Date(0));
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const refOf = (v: any): PostRef => ({
	subpath: slash(str(v?.subpath)),
	shortname: str(v?.shortname)
});

/*
 * Thread bodies come from members (and schema-less content skips the folder schema), so every
 * collection a page renders with a keyed {#each} is checked here: one hostile body must never
 * stop Latest, a category or a thread from rendering for everyone (B-I1).
 */
const MAX_TAGS = 20;
const isObject = (v: unknown): v is Attrs =>
	typeof v === 'object' && v !== null && !Array.isArray(v);
const isPrimitive = (v: unknown): boolean =>
	typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));

/** Unique, non-empty strings, at most MAX_TAGS. */
function tagsOf(v: unknown): string[] {
	if (!Array.isArray(v)) return [];
	const out = [...new Set(v.filter((t): t is string => typeof t === 'string' && t !== ''))];
	return out.slice(0, MAX_TAGS);
}

/** A poll with a string question and at least two {key, label} options with unique keys; else null. */
function pollOf(v: unknown): Poll | null {
	if (!isObject(v) || typeof v.question !== 'string' || !Array.isArray(v.options)) return null;
	const options: Poll['options'] = [];
	const keys = new Set<string>();
	for (const o of v.options as unknown[]) {
		if (!isObject(o) || typeof o.key !== 'string' || !o.key || typeof o.label !== 'string')
			return null;
		if (keys.has(o.key)) return null;
		keys.add(o.key);
		options.push({ key: o.key, label: o.label });
	}
	if (options.length < 2) return null;
	return {
		question: v.question,
		options,
		multiple: v.multiple === true,
		closes_at: typeof v.closes_at === 'string' && v.closes_at ? v.closes_at : null
	};
}

/** A plain object of the primitive values (custom fields are text, numbers, dates, booleans). */
function fieldsOf(v: unknown): Record<string, unknown> {
	if (!isObject(v)) return {};
	// fromEntries defines own keys, so a "__proto__" key cannot replace the prototype.
	return Object.fromEntries(Object.entries(v).filter(([, x]) => isPrimitive(x)));
}

/** R21: the posting track stamps `edited_at` (an ISO instant) on content edits only. */
const editedAt = (b: Attrs): string | null =>
	typeof b.edited_at === 'string' && b.edited_at ? b.edited_at : null;

export function toThread(rec: ResponseRecord): Thread {
	const b = bodyOf(rec);
	const subpath = slash(rec.subpath);
	const parsed = parsePostSubpath(subpath);
	const body: ThreadBody = {
		title: str(b.title),
		body: str(b.body),
		tags: tagsOf(b.tags),
		pinned: b.pinned === true,
		locked: b.locked === true,
		deleted: b.deleted === true,
		accepted_reply: typeof b.accepted_reply === 'string' ? b.accepted_reply : null,
		poll: pollOf(b.poll),
		event: normalizeEvent(b.event),
		fields: fieldsOf(b.fields),
		edited_at: editedAt(b),
		// a deleted post keeps no versions, whatever its body still holds
		revisions: b.deleted === true ? [] : revisionsOf(b.revisions, true)
	};
	const a = attrsOf(rec);
	return {
		uuid: str(rec.uuid),
		ref: { subpath, shortname: rec.shortname },
		shortname: rec.shortname,
		tier: parsed?.tier ?? 'pub',
		category: parsed?.category ?? '',
		postType: schemaOf(rec).replace(/^thread_/, ''),
		owner: str(a.owner_shortname),
		createdAt: date(a.created_at),
		updatedAt: date(a.updated_at),
		body
	};
}

export function toReply(rec: ResponseRecord): Reply {
	const b = bodyOf(rec);
	const a = attrsOf(rec);
	const subpath = slash(rec.subpath);
	const i = subpath.lastIndexOf('/');
	return {
		uuid: str(rec.uuid),
		ref: { subpath, shortname: rec.shortname },
		shortname: rec.shortname,
		thread: { subpath: subpath.slice(0, i), shortname: subpath.slice(i + 1) },
		owner: str(a.owner_shortname),
		createdAt: date(a.created_at),
		updatedAt: date(a.updated_at),
		body: {
			body: str(b.body),
			quote_of: typeof b.quote_of === 'string' ? b.quote_of : null,
			// a stored string as is; missing or null is top level; anything else names nothing
			parent: b.parent === undefined || b.parent === null ? null : str(b.parent),
			deleted: b.deleted === true,
			edited_at: editedAt(b),
			revisions: b.deleted === true ? [] : revisionsOf(b.revisions, false)
		}
	};
}

/**
 * One row of the reply index: a trimmed `jq_filter` row `{ shortname, owner, created_at, parent,
 * deleted }` or a full record. `parent` follows `toReply`; null without a shortname or created_at.
 */
export function toIndexedReply(raw: unknown): IndexedReply | null {
	if (!isObject(raw) || typeof raw.shortname !== 'string' || !raw.shortname) return null;
	const full = isObject(raw.attributes);
	const a: Attrs = full ? raw.attributes : raw;
	const b: Attrs = full ? (a.payload?.body ?? {}) : raw;
	if (typeof a.created_at !== 'string' || !a.created_at) return null;
	return {
		shortname: raw.shortname,
		parent: b.parent === undefined || b.parent === null ? null : str(b.parent),
		owner: str(full ? a.owner_shortname : raw.owner),
		createdAt: parseDmartDate(a.created_at),
		deleted: b.deleted === true
	};
}

export function toCategory(rec: ResponseRecord): Category {
	const b = bodyOf(rec);
	return {
		key: rec.shortname,
		name: b.name ?? {},
		description: b.description ?? {},
		icon: str(b.icon),
		color: str(b.color),
		order: typeof b.order === 'number' ? b.order : 0,
		parent: typeof b.parent === 'string' ? b.parent : null,
		post_types: Array.isArray(b.post_types) ? b.post_types : [],
		tier: b.tier ?? 'pub',
		section: typeof b.section === 'string' ? b.section : null,
		layout: isLayoutKey(b.layout) ? b.layout : null
	};
}

export function toProfile(rec: ResponseRecord): Profile {
	const b = bodyOf(rec);
	// /profiles/<user>/profile → the user is the last segment of the subpath.
	const user = slash(rec.subpath).split('/').filter(Boolean).pop() ?? rec.shortname;
	return {
		shortname: user,
		displayname: str(b.displayname),
		bio: str(b.bio),
		locale: b.locale === 'en' || b.locale === 'ar' ? (b.locale as Locale) : null,
		avatar: typeof b.avatar === 'string' ? b.avatar : null,
		show_online: b.show_online !== false,
		signature: str(b.signature)
	};
}

/**
 * `followAlerts`: the forum's `features.follow_alerts`. Until the follow plugin is installed the
 * notifier name may belong to anyone who signed up under it before the upgrade.
 */
export function toNotification(
	rec: ResponseRecord,
	space: string,
	o: { followAlerts: boolean } = { followAlerts: false }
): ForumNotification {
	const b = bodyOf(rec);
	const kind: ForumNotification['kind'] = b.kind ?? 'reply';
	const owner = str(attrsOf(rec).owner_shortname);
	// owner_shortname is set by dmart and cannot be forged, so it is the actor. The one exception
	// is the notifier bot's follow_reply: it writes on behalf of the replier and names them in
	// body.actor, which is trusted only because the bot owns the record, and only while follow
	// alerts are on (the plugin, hence the real bot, is installed).
	const trusted = o.followAlerts && kind === 'follow_reply' && owner === notifierAccount(space);
	const actor = trusted ? str(b.actor, owner) : owner;
	return {
		shortname: rec.shortname,
		kind,
		actor,
		target: refOf(b.target),
		excerpt: str(b.excerpt),
		read: b.read === true,
		createdAt: date(attrsOf(rec).created_at)
	};
}

export function toReport(rec: ResponseRecord): Report {
	const b = bodyOf(rec);
	const a = attrsOf(rec);
	return {
		shortname: rec.shortname,
		target: refOf(b.target),
		reason: str(b.reason),
		note: str(b.note),
		category: str(b.category),
		private: typeof b.private === 'boolean' ? b.private : true,
		status: b.status === 'resolved' ? 'resolved' : 'open',
		resolution: typeof b.resolution === 'string' ? b.resolution : null,
		reporter: str(a.owner_shortname),
		createdAt: date(a.created_at)
	};
}
