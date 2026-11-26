// Wiki posts (round 2, feature 10): a thread's author or staff mark its opening post "Wiki", and
// then any member who may reply in its category edits its text (body only). Pure: what dmart's
// grant for those edits limits, and what a wiki edit's history record holds.
//
// dmart (1.8.2) enforces it with one member grant, `member_wiki` (permissions.ts): `update` on
// content in the tiers where members reply, held to a row filter (the stored record and the
// result must be a wiki thread that is neither locked nor deleted), with every thread key but the
// text and its edit date refused (field limits are a blacklist on what a request sends, so the
// list is derived from the schemas: a key added to them later is refused too).
//
// A wiki editor cannot send `revisions` (the author's kept versions), so each wiki edit is also
// recorded as a `comment` attachment on the thread (`member_wiki_log`): dmart sets its owner and
// creation time, it holds the text the edit replaced and the text it wrote, and no member grant
// updates or deletes a `comment` (staff do, mod_all), so its writer can't take it back.
//
// Accepted residual risks (dmart can't stop them with grants):
// - a wiki editor may add keys the schemas don't name to the body (the app ignores them) and set
//   `edited_at` to any date;
// - the edit and its record are two requests: one sent through the API without its record shows
//   in the history without a name, and a record's `prev` (the text replaced) is its writer's word;
// - dmart applies no row filter to an attachment's create, so a member may add a record to any
//   thread in those tiers: the history keeps only records that match a version the thread really
//   had (revisions.ts editHistory), and staff can delete one;
// - records outlive a soft delete (the app shows no history for a deleted post; staff delete the
//   thread, which takes its attachments with it);
// - dmart's lock takes `update` as `lock` (csdmart LockService): a member who may edit a wiki can
//   lock it for dmart's lock period (300 s), blocking the author's writes; staff break it;
// - a record with a thread schema made under a thread (no folder policy binds below a category)
//   passes the row filter: its maker's own, never listed by the app;
// - a body key another feature adds must be in buildThreadSchema, or wiki editors may write it.
import { buildThreadSchema, replySchema } from './schemas';
import { SHARED_TIERS, TIERS } from './tiers';
import type { ForumRole, TierKey } from './types';

/**
 * The tiers whose threads members may edit when they are wikis: those where members reply (the
 * public and members-only tiers and their members-reply levels). Never `c` as a whole (a grant on
 * `c` with a row filter ignores whether the member can read the tier), never `priv` (categories
 * open only to chosen custom roles get no wiki editing by members) nor the staff-reply tiers.
 */
export const WIKI_TIERS: readonly TierKey[] = SHARED_TIERS.filter(
	(t) => TIERS[t].reply === 'members'
);

/**
 * What a record must be for a member's wiki edit (dmart judges the stored record and the result):
 * a wiki thread (thread schema, so a reply with `wiki: true` gets no editors) that is neither
 * locked nor deleted (a missing `locked` or `deleted` reads as not set).
 */
export const WIKI_ROW_FILTER =
	'@payload.body.wiki:true -@payload.body.locked:true -@payload.body.deleted:true ' +
	'@payload.schema_shortname:thread_*';

/** The body keys a wiki edit writes: the text and the date of its last edit. */
export const WIKI_EDIT_KEYS: readonly string[] = ['body', 'edited_at'];

/**
 * Every top-level key dmart 1.8.2's update writes from a request (EntryService.ApplyPatch), the
 * payload aside: refused to a wiki editor, whatever its value. `acl` and the owner keys are
 * ignored by a plain update; listed all the same.
 */
const ENTRY_KEYS: readonly string[] = [
	'acl',
	'collaborators',
	'description',
	'displayname',
	'is_active',
	'is_open',
	'owner_group_shortname',
	'owner_shortname',
	'relationships',
	'resolution_reason',
	'slug',
	'state',
	'tags',
	'workflow_shortname'
];

/**
 * The fields `member_wiki` refuses: every key of the thread and reply schemas but the text and
 * its edit date (title, type, tags, the wiki flag, pins, locks, `revisions`, …), the schema, and
 * every top-level key an update writes. Sorted, so the stored permission compares stably.
 */
export function wikiRestrictedFields(): string[] {
	const thread = buildThreadSchema({ key: 'x', label: {}, icon: '', qa: false, fields: [] }) as {
		properties: Record<string, unknown>;
	};
	const keys = new Set([
		...Object.keys(thread.properties),
		...Object.keys(replySchema.properties),
		// the wiki flag itself, should a schema ever lose it
		'wiki'
	]);
	const body = [...keys].filter((k) => !WIKI_EDIT_KEYS.includes(k)).map((k) => `payload.body.${k}`);
	return [...body, 'payload.schema_shortname', ...ENTRY_KEYS].sort();
}

/**
 * Whether a thread in `tier` can be a wiki: never in `priv` (categories open only to chosen custom
 * roles get no wiki editing); in a staff-reply tier only staff edit it.
 */
export function wikiTier(tier: TierKey): boolean {
	return tier !== 'priv';
}

/** Who asks, as the wiki rules need them. */
export interface WikiWho {
	role: ForumRole;
	/** The account's dmart roles. */
	roles: readonly string[];
	space: string;
	suspended: boolean;
	/** The approval queue is on (queueSetting(settings).on): the member role then holds no wiki grant. */
	queue: boolean;
}

/**
 * Whether `who` may edit the text of someone else's wiki thread in `tier`, as dmart's grants have
 * it: built-in staff in every shared tier (mod_all, which also takes their record), a member in
 * the tiers where members reply while it holds member_wiki (the member role, or with the queue
 * on, the trusted role). Custom roles give no wiki editing (their grants hold no `comment`), and
 * nobody edits in `priv` through this. A suspended account edits nothing.
 */
export function mayEditWiki(who: WikiWho, tier: TierKey): boolean {
	if (who.suspended || !wikiTier(tier)) return false;
	if (who.role === 'moderator' || who.role === 'admin') return true;
	if (who.role !== 'member' || !WIKI_TIERS.includes(tier)) return false;
	return !who.queue || who.roles.includes(`${who.space}_trusted`);
}

/* ------------------------------------------------------------------ the history records */

// Dates. dmart stamps a record with its host's local time and returns it without a zone
// ("2026-12-09T02:59:30.267314"), which the app reads in the browser's zone everywhere
// (mappers.ts parseDmartDate). A wiki edit's date is dmart's own stamp of its record (wikiStamp),
// never the editor's clock, written as such to the thread's `edited_at`: a version and the record
// that wrote it then carry one date in one form, which every reader, in any zone, reads the same
// way. So a record can claim only a version written the moment it was made, never an older one.

/** A wiki edit's record, as the history reads it (wikiEditOf). */
export interface WikiEdit {
	/** Who made the edit: the record's owner, set by dmart. */
	editor: string;
	/** When dmart made the record, read as the app reads dmart's dates: the version's date. */
	created: Date;
	/** The text the edit wrote. */
	body: string;
	/**
	 * The `edited_at` of the version the edit replaced, as stored; null when it was the post as
	 * first written (never edited).
	 */
	prevAt: string | null;
	/** The text the edit replaced (its writer's word: there may be no other copy of it). */
	prev: string;
}

/** What a record's payload holds (recordWikiEdit in forum/wiki.ts). */
export interface WikiEditBody {
	body: string;
	/** The replaced version's `edited_at` as stored, or '' for the post as first written. */
	prev_at: string;
	prev: string;
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,7})?)?(?:Z|[+-]\d{2}:\d{2})?$/;
const SUB_MS = /(\.\d{3})\d+/;
const ZONE = /(?:Z|[+-]\d{2}:\d{2})$/;

/** A date as dmart or the app writes one (any precision, a zone or none), as the app reads it. */
export function storedDate(s: unknown): Date | null {
	if (typeof s !== 'string' || !ISO.test(s)) return null;
	const d = new Date(s.replace(SUB_MS, '$1'));
	return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * The date a wiki edit gives the thread's `edited_at`: dmart's creation time of its record, as a
 * read of the record returns it (dmart's local time, no zone), to the millisecond. A create's
 * answer carries the zone too ("…30.2673142+00:00"), which a read leaves out: it is dropped.
 * Null when the answer holds no date.
 */
export function wikiStamp(createdAt: unknown): string | null {
	if (!storedDate(createdAt)) return null;
	return (createdAt as string).replace(ZONE, '').replace(SUB_MS, '$1');
}

/**
 * A record read from dmart (a `comment` attachment on the thread, with its payload) as a
 * WikiEdit, or null when it isn't a well-formed one: an owner and a creation time from dmart,
 * and the three payload keys.
 */
export function wikiEditOf(rec: {
	resource_type?: string;
	attributes?: Record<string, unknown>;
}): WikiEdit | null {
	if (rec.resource_type && rec.resource_type !== 'comment') return null;
	const a = rec.attributes ?? {};
	const editor = a.owner_shortname;
	const created = storedDate(a.created_at);
	if (typeof editor !== 'string' || !editor || !created) return null;
	const body = ((a.payload as Record<string, unknown> | undefined)?.body ?? null) as Record<
		string,
		unknown
	> | null;
	if (!body || typeof body !== 'object') return null;
	// dmart leaves "" out of what it returns: a missing text or date reads as ''
	const text = body.body === undefined ? '' : body.body;
	const prev = body.prev === undefined ? '' : body.prev;
	const prevAt = body.prev_at === undefined || body.prev_at === '' ? null : body.prev_at;
	if (typeof text !== 'string' || typeof prev !== 'string') return null;
	if (prevAt !== null && !storedDate(prevAt)) return null;
	return { editor, created, body: text, prevAt: prevAt as string | null, prev };
}
