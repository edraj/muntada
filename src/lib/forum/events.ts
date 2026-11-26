/*
 * Events (model/event.ts): the RSVPs of a thread's event, and the /events lists.
 *
 * An RSVP is a `json` attachment on the thread, as a poll vote is: body `{rsvp}` (going, maybe or
 * no), made under a random `rsvp_…` name and owned by its member (dmart sets the owner, so nobody
 * answers for someone else, and nobody can take a member's name first). Members change or remove
 * only their own (the own-record grants); anyone who can read the thread reads them. A member's
 * answer is their newest record (two tabs could make two: a change keeps one). A change makes a
 * new record and removes the old ones, never rewrites one: where a grant with a row filter reaches
 * the thread (the wiki grant, member_wiki, on every tier where members reply), dmart holds an
 * attachment's update to the thread's own update grants, so a member could not change an answer
 * on someone else's thread.
 *
 * The lists read the threads with an event, one query per scope (Access.scopes): upcoming ones
 * (`until` from now on) soonest first, past ones latest first, merged across the scopes.
 */
import { create, getEntry, query, remove } from '$lib/dmart/client';
import type { ResponseRecord } from '$lib/dmart/client';
import { FAR_FUTURE_MS } from '$lib/dmart/dates';
import { eventStatus } from '$lib/model/event';
import { parseDmartDate, toThread } from '$lib/model/mappers';
import { attachmentSubpath, EVENTS_READY, repliesSubpath, SUB } from '$lib/model/paths';
import type { PostRef, Thread } from '$lib/model/types';
import { cached, type Cached } from '$lib/state/cache.svelte';
import { NOT_DELETED, THREAD_ONLY } from './threads';
import { memberTagsState, type MemberTagsState } from './upgrade';

export type RsvpAnswer = 'going' | 'maybe' | 'no';
export const RSVP_ANSWERS: readonly RsvpAnswer[] = ['going', 'maybe', 'no'];
/** Every RSVP record's name starts so (then random characters). */
export const RSVP_PREFIX = 'rsvp_';

export interface Rsvp {
	shortname: string;
	owner: string;
	answer: RsvpAnswer;
	/** When it was last written, epoch ms. */
	at: number;
}

const LIMIT = 1000;
const isAnswer = (v: unknown): v is RsvpAnswer =>
	typeof v === 'string' && (RSVP_ANSWERS as readonly string[]).includes(v);

type Attrs = {
	owner_shortname?: unknown;
	updated_at?: unknown;
	created_at?: unknown;
	payload?: { body?: { rsvp?: unknown } };
};

/** An RSVP record, or null for any other attachment (a poll vote, a reaction, junk). */
export function toRsvp(rec: ResponseRecord): Rsvp | null {
	if (rec.resource_type && rec.resource_type !== 'json') return null;
	if (!rec.shortname?.startsWith(RSVP_PREFIX)) return null;
	const a = rec.attributes as Attrs | undefined;
	const owner = a?.owner_shortname;
	const answer = a?.payload?.body?.rsvp;
	if (typeof owner !== 'string' || !owner || !isAnswer(answer)) return null;
	const when = typeof a?.updated_at === 'string' ? a.updated_at : a?.created_at;
	const at = typeof when === 'string' && when ? parseDmartDate(when).getTime() : 0;
	return { shortname: rec.shortname, owner, answer, at: Number.isFinite(at) ? at : 0 };
}

/** Every RSVP record on the thread (a member may have more than one: see answers()). */
export async function listRsvps(ref: PostRef): Promise<Rsvp[]> {
	const { records } = await query({
		type: 'attachments',
		subpath: attachmentSubpath(ref),
		exact_subpath: true,
		filter_types: ['json'],
		retrieve_json_payload: true,
		limit: LIMIT
	});
	return records.map(toRsvp).filter((r): r is Rsvp => r !== null);
}

/** Each member's answer: their newest record (by time, then name), in the order answered. */
export function answers(all: readonly Rsvp[]): Rsvp[] {
	const best = new Map<string, Rsvp>();
	for (const r of all) {
		const had = best.get(r.owner);
		if (!had || r.at > had.at || (r.at === had.at && r.shortname > had.shortname))
			best.set(r.owner, r);
	}
	return [...best.values()].sort((a, b) => a.at - b.at || a.owner.localeCompare(b.owner));
}

/** How many members answered each way. */
export function rsvpCounts(list: readonly Rsvp[]): Record<RsvpAnswer, number> {
	const out: Record<RsvpAnswer, number> = { going: 0, maybe: 0, no: 0 };
	for (const r of answers(list)) out[r.answer]++;
	return out;
}

/** A new record name: the prefix and 16 random letters and digits. */
export function rsvpShortname(): string {
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);
	return RSVP_PREFIX + Array.from(bytes, (b) => (b % 36).toString(36)).join('');
}

/** Whether RSVPs are closed: the thread is locked or deleted, or the event has ended. */
export function rsvpClosed(t: Thread, now: number = Date.now()): boolean {
	const e = t.body.event;
	return !e || t.body.locked || t.body.deleted || eventStatus(e, now) === 'ended';
}

/**
 * Sets the member's answer: makes a new record, then removes every older record of theirs (a
 * leftover one loses to the new, as their newest). `all` is the thread's RSVPs as last read.
 */
export async function setRsvp(
	t: Thread,
	me: string,
	answer: RsvpAnswer,
	all: readonly Rsvp[]
): Promise<void> {
	if (rsvpClosed(t)) throw new Error('RSVPs are closed');
	const at = attachmentSubpath(t.ref);
	const payload = { content_type: 'json', body: { rsvp: answer } };
	await create('json', at, rsvpShortname(), { is_active: true, payload });
	for (const r of all) if (r.owner === me) await remove('json', at, r.shortname).catch(() => {});
}

/** Removes the member's answer (every record of theirs). */
export async function clearRsvp(t: Thread, me: string, all: readonly Rsvp[]): Promise<void> {
	const at = attachmentSubpath(t.ref);
	for (const r of all.filter((x) => x.owner === me)) await remove('json', at, r.shortname);
}

/* ------------------------------------------------------------------ the lists */

export type EventsTab = 'upcoming' | 'past';
export const EVENTS_PAGE = 20;

/** The search for a tab's threads at `now` (epoch-ms bounds, as dmart's dates want them). */
export function eventsSearch(tab: EventsTab, now: number): string {
	const range =
		tab === 'upcoming'
			? `@payload.body.event.until:[${now} ${FAR_FUTURE_MS}]`
			: `@payload.body.event.until:[0 ${now - 1}]`;
	return `${range} ${THREAD_ONLY} ${NOT_DELETED}`;
}

/** Upcoming: soonest first; past: latest first. */
function order(tab: EventsTab): (a: Thread, b: Thread) => number {
	const s = (t: Thread) => t.body.event?.start ?? 0;
	return tab === 'upcoming' ? (a, b) => s(a) - s(b) : (a, b) => s(b) - s(a);
}

export interface EventsPage {
	items: Thread[];
	/** The offset of the next page, or null at the end. */
	next: number | null;
}

/**
 * One page of a tab: the threads with an event in every scope, one query each (the first
 * offset + limit + 1 of each, merged, then sliced: as search pages across scopes).
 */
export async function eventsPage(
	scopes: readonly string[],
	o: { tab: EventsTab; offset?: number; limit?: number; now?: number }
): Promise<EventsPage> {
	const offset = Math.max(0, o.offset ?? 0);
	const limit = o.limit ?? EVENTS_PAGE;
	if (!scopes.length) return { items: [], next: null };
	const now = o.now ?? Date.now();
	const search = eventsSearch(o.tab, now);
	const pages = await Promise.all(
		scopes.map((subpath) =>
			query({
				subpath,
				filter_types: ['content'],
				search,
				retrieve_json_payload: true,
				sort_by: 'payload.body.event.start',
				sort_type: o.tab === 'upcoming' ? 'ascending' : 'descending',
				limit: offset + limit + 1,
				offset: 0
			})
		)
	);
	const seen = new Set<string>();
	const all = pages
		.flatMap((p) => p.records.map(toThread))
		.filter((t) => {
			const key = repliesSubpath(t.ref);
			const e = t.body.event;
			if (!e || t.body.deleted || seen.has(key)) return false;
			// as the event reads (a stored `until` that disagrees with its times is not trusted)
			if ((eventStatus(e, now) === 'ended') !== (o.tab === 'past')) return false;
			seen.add(key);
			return true;
		})
		.sort(order(o.tab));
	return {
		items: all.slice(offset, offset + limit),
		next: all.length > offset + limit ? offset + limit : null
	};
}

/* ------------------------------------------------------------------ readiness */

/** Whether "Update forum" brought events (its marker): the admin's Events switch waits for it. */
export async function probeEvents(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, EVENTS_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeEvents through the shared cache (the settings folder holds the marker). */
export function cachedEventsState(): Cached<MemberTagsState> {
	return cached('admin:events-state', [SUB.settings], probeEvents);
}
