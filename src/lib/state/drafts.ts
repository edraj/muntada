/*
 * Drafts: what a signed-in member is writing, kept in this browser so a reload (or leaving the
 * page and coming back) doesn't lose it. One localStorage entry per member and box,
 * `montada:draft:<member>:<box>` → `{"at": <saved at, epoch ms>, "data": {…}}`. The boxes
 * (draftBox), post keys as threadKey (the uuid, lowercase, without dashes):
 *   reply:<thread key>          the reply box under a thread
 *   side:<thread key>:<host>    the box under a side conversation (its host reply's shortname)
 *   thread:<category key>       the new-thread form, by the category it was opened for ('' none)
 *   edit:<post key>             editing a post (opening post or reply)
 * A draft older than DRAFT_MAX_AGE_MS, or one that can't be read, is dropped when read (and once
 * a page, for every member, on the first use). Signing out drops all of the member's drafts.
 * Every storage access is guarded: without storage (private mode, blocked site data) there are
 * simply no drafts. Nothing here knows who is signed in: the boxes save only for a member.
 * Queued images (`![name](pending:<id>)`, src/lib/forum/media.ts) can't outlive the page: a
 * restored text holds their names instead.
 */
import { normalizeEvent, type EventInput } from '$lib/model/event';
import { threadKey } from '$lib/model/paths';
import type { Poll } from '$lib/model/types';

export const DRAFT_PREFIX = 'montada:draft:';
/** Drafts older than this are dropped (30 days). */
export const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60_000;
/** Typing saves the draft once it pauses this long. */
export const DRAFT_SAVE_MS = 500;

/** A post's key, or null without a uuid (no draft then: every such post would share one). */
const keyOf = (post: { uuid: string }): string | null => threadKey(post) || null;

/** The box ids; null for a post without a uuid. */
export const draftBox = {
	reply: (thread: { uuid: string }): string | null => {
		const k = keyOf(thread);
		return k && `reply:${k}`;
	},
	side: (thread: { uuid: string }, host: string): string | null => {
		const k = keyOf(thread);
		return k && host ? `side:${k}:${host}` : null;
	},
	thread: (category: string): string => `thread:${category}`,
	edit: (post: { uuid: string }): string | null => {
		const k = keyOf(post);
		return k && `edit:${k}`;
	}
};

/** The storage key of `member`'s draft in `box` (shortnames have no `:`). */
export function draftKey(member: string, box: string): string {
	return `${DRAFT_PREFIX}${member}:${box}`;
}

function storage(): Storage | null {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null; // reading the property itself throws where site data is blocked
	}
}

function remove(key: string): void {
	try {
		storage()?.removeItem(key);
	} catch {
		// no storage
	}
}

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

/** A stored entry's data, or null when it is unreadable or older than DRAFT_MAX_AGE_MS. */
function parse(raw: string, now: number): Record<string, unknown> | null {
	try {
		const v: unknown = JSON.parse(raw);
		if (!isObject(v) || typeof v.at !== 'number' || !isObject(v.data)) return null;
		return now - v.at > DRAFT_MAX_AGE_MS ? null : v.data;
	} catch {
		return null;
	}
}

/** Every stored draft key (of any member). */
function draftKeys(): string[] {
	const s = storage();
	if (!s) return [];
	try {
		const out: string[] = [];
		for (let i = 0; i < s.length; i++) {
			const k = s.key(i);
			if (k?.startsWith(DRAFT_PREFIX)) out.push(k);
		}
		return out;
	} catch {
		return [];
	}
}

let swept = false;

/** Drops every expired or unreadable draft, of any member. */
export function sweepDrafts(now = Date.now()): void {
	swept = true;
	for (const key of draftKeys()) {
		let raw: string | null;
		try {
			raw = storage()?.getItem(key) ?? null;
		} catch {
			return;
		}
		if (raw !== null && parse(raw, now) === null) remove(key);
	}
}

/** The data of `member`'s draft in `box`, or null (none, unreadable or expired: dropped). */
export function loadDraft(
	member: string,
	box: string,
	now = Date.now()
): Record<string, unknown> | null {
	if (!swept) sweepDrafts(now);
	const key = draftKey(member, box);
	let raw: string | null;
	try {
		raw = storage()?.getItem(key) ?? null;
	} catch {
		return null;
	}
	if (raw === null) return null;
	const data = parse(raw, now);
	if (data === null) remove(key);
	return data;
}

/**
 * Saves `member`'s draft in `box`, or drops it when `data` is null (nothing worth keeping).
 * True when the storage now holds what was asked; false without storage (or when it is full).
 */
export function saveDraft(
	member: string,
	box: string,
	data: object | null,
	now = Date.now()
): boolean {
	if (!swept) sweepDrafts(now);
	const s = storage();
	if (!s) return false;
	const key = draftKey(member, box);
	try {
		if (data === null) s.removeItem(key);
		else s.setItem(key, JSON.stringify({ at: now, data }));
		return true;
	} catch {
		return false;
	}
}

/** Drops `member`'s draft in `box` (sent, cancelled or discarded). */
export function dropDraft(member: string, box: string): void {
	remove(draftKey(member, box));
}

/**
 * Every draft of `member` this browser keeps (an expired or unreadable one is left out), by box,
 * with when it was saved (epoch ms): "Download my data" lists them.
 */
export function memberDrafts(
	member: string,
	now = Date.now()
): { box: string; at: number; data: Record<string, unknown> }[] {
	const prefix = draftKey(member, '');
	const out: { box: string; at: number; data: Record<string, unknown> }[] = [];
	for (const key of draftKeys()) {
		if (!key.startsWith(prefix)) continue;
		let raw: string | null;
		try {
			raw = storage()?.getItem(key) ?? null;
		} catch {
			return out;
		}
		const data = raw === null ? null : parse(raw, now);
		if (data === null) continue;
		const at = (JSON.parse(raw as string) as { at: number }).at;
		out.push({ box: key.slice(prefix.length), at, data });
	}
	return out.sort((a, b) => a.at - b.at || (a.box < b.box ? -1 : 1));
}

/** Drops every draft of `member` (on sign-out); other members' stay. */
export function dropMemberDrafts(member: string): void {
	const prefix = draftKey(member, '');
	for (const key of draftKeys()) if (key.startsWith(prefix)) remove(key);
}

const PENDING = /!\[((?:\\.|[^\\\]])*)\]\(pending:[A-Za-z0-9_-]+\)/g;

/** The text with each queued image (`![name](pending:<id>)`) replaced by its name. */
export function withoutPending(md: string): string {
	return md.replace(PENDING, (_m, alt: string) => alt);
}

// ── What each box keeps ───────────────────────────────────────────────────────────────────────

/** A reply box: the text and the post it quotes (saved as the reply's `quote_of`). */
export interface ReplyDraft {
	body: string;
	quoteOf: string | null;
}

/** The new-thread form. `category` and `type` are keys ('' none chosen). */
export interface ThreadDraft {
	category: string;
	type: string;
	title: string;
	body: string;
	tags: string[];
	fields: Record<string, unknown>;
	poll: Poll | null;
	/** The event being set up (absent in a draft saved before events). */
	event?: EventInput | null;
}

/**
 * Editing a post: `title` and `fields` only for an opening post (null for a reply); `tags` too
 * (absent for a reply, and in a draft saved before tags could be edited).
 */
export interface EditDraft {
	title: string | null;
	body: string;
	fields: Record<string, unknown> | null;
	tags?: string[];
}

const str = (v: unknown, or = ''): string => (typeof v === 'string' ? v : or);

/** Custom field values (strings, numbers, booleans); anything else is left out. */
function fieldValues(v: unknown): Record<string, unknown> {
	if (!isObject(v)) return {};
	const out: Record<string, unknown> = {};
	for (const [k, x] of Object.entries(v))
		if (typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean') out[k] = x;
	return out;
}

function pollOf(v: unknown): Poll | null {
	if (!isObject(v) || typeof v.question !== 'string' || !Array.isArray(v.options)) return null;
	const options = v.options.filter(
		(o): o is { key: string; label: string } =>
			isObject(o) && typeof o.key === 'string' && typeof o.label === 'string'
	);
	return {
		question: v.question,
		options: options.map((o) => ({ key: o.key, label: o.label })),
		multiple: v.multiple === true,
		closes_at: typeof v.closes_at === 'string' ? v.closes_at : null
	};
}

export function loadReplyDraft(member: string, box: string, now?: number): ReplyDraft | null {
	const d = loadDraft(member, box, now);
	if (!d || typeof d.body !== 'string' || !d.body.trim()) return null;
	return {
		body: withoutPending(d.body),
		quoteOf: typeof d.quoteOf === 'string' ? d.quoteOf : null
	};
}

export function loadThreadDraft(member: string, box: string, now?: number): ThreadDraft | null {
	const d = loadDraft(member, box, now);
	if (!d) return null;
	const draft: ThreadDraft = {
		category: str(d.category),
		type: str(d.type),
		title: str(d.title),
		body: withoutPending(str(d.body)),
		tags: Array.isArray(d.tags) ? d.tags.filter((t): t is string => typeof t === 'string') : [],
		fields: fieldValues(d.fields),
		poll: pollOf(d.poll),
		event: eventInputOf(d.event)
	};
	return threadDraftEmpty(draft) ? null : draft;
}

export function loadEditDraft(member: string, box: string, now?: number): EditDraft | null {
	const d = loadDraft(member, box, now);
	if (!d || typeof d.body !== 'string') return null;
	return {
		title: typeof d.title === 'string' ? d.title : null,
		body: withoutPending(d.body),
		fields: isObject(d.fields) ? fieldValues(d.fields) : null,
		...(Array.isArray(d.tags)
			? { tags: d.tags.filter((t): t is string => typeof t === 'string') }
			: {})
	};
}

/** A field value a form starts with: nothing typed, nothing picked, a box not ticked. */
const blank = (v: unknown) => v === undefined || v === null || v === '' || v === false;

/** A kept event's fields as the form holds them, or null (none, or no start). */
function eventInputOf(v: unknown): EventInput | null {
	const e = normalizeEvent(v);
	return e ? { start: e.start, end: e.end, tz: e.tz, location: e.location, link: e.link } : null;
}

/** True when the new-thread form holds nothing worth keeping (an untouched poll included). */
export function threadDraftEmpty(d: Omit<ThreadDraft, 'category' | 'type'>): boolean {
	return (
		!d.title.trim() &&
		!d.body.trim() &&
		!d.tags.length &&
		Object.values(d.fields).every(blank) &&
		!(d.poll && (d.poll.question.trim() || d.poll.options.some((o) => o.label.trim())))
	);
}

/** True when two sets of custom field values say the same (a blank value is no value). */
export function sameFields(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
	for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
		const [x, y] = [a[k], b[k]];
		if (blank(x) && blank(y)) continue;
		if (JSON.stringify(x) !== JSON.stringify(y)) return false;
	}
	return true;
}

/** True when an edit's draft changes nothing of the post as it is (`post`: its current values). */
export function sameEdit(draft: EditDraft, post: EditDraft): boolean {
	return (
		draft.body === post.body &&
		(draft.title ?? '') === (post.title ?? '') &&
		sameFields(draft.fields ?? {}, post.fields ?? {}) &&
		// a draft without tags leaves them as they are
		(draft.tags === undefined || JSON.stringify(draft.tags) === JSON.stringify(post.tags ?? []))
	);
}

// ── Saving while typing ───────────────────────────────────────────────────────────────────────

export interface DraftTimer {
	/** Saves after DRAFT_SAVE_MS without another call. */
	schedule(): void;
	/** Saves now if a save is pending (on leaving the box). */
	flush(): void;
	/** Forgets a pending save (sent, cancelled or discarded). */
	cancel(): void;
}

/** The flush of every timer with a pending save. */
const pending = new Set<() => void>();
let listening = false;

/** Saves every pending draft now: the page is being hidden or closed. */
export function flushDrafts(): void {
	for (const flush of [...pending]) flush();
}

function onVisibility(): void {
	if (document.visibilityState === 'hidden') flushDrafts();
}

/** A reload or a closed tab saves the drafts typed in its last moments (pagehide; hidden on phones). */
function listen(): void {
	if (listening || typeof window === 'undefined') return;
	listening = true;
	window.addEventListener('pagehide', flushDrafts);
	document.addEventListener('visibilitychange', onVisibility);
}

/** Runs `save` once typing pauses (`ms`), and on flush() or the page being hidden meanwhile. */
export function draftTimer(save: () => void, ms = DRAFT_SAVE_MS): DraftTimer {
	let timer: ReturnType<typeof setTimeout> | null = null;
	const cancel = (): void => {
		if (timer !== null) clearTimeout(timer);
		timer = null;
		pending.delete(flush);
	};
	function flush(): void {
		if (timer === null) return;
		cancel();
		save();
	}
	return {
		schedule() {
			cancel();
			listen();
			timer = setTimeout(flush, ms);
			pending.add(flush);
		},
		flush,
		cancel
	};
}
