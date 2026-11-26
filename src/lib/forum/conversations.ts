import { FIRST_WINDOW, placeWindow, type ReplyWindow } from '$lib/forum/replyWindow';
import type { IndexedReply, ReadRecord, Reply } from '$lib/model/types';

/** How a thread's replies split into the main list and the side conversations under it. */
export interface ReplyLayout {
	/** Every reply, in index order. */
	order: readonly IndexedReply[];
	/** A reply's 0-based place in `order` (what `seen` counts). */
	position: ReadonlyMap<string, number>;
	/** Main-list replies (top-level ones and orphans), in index order. */
	main: readonly string[];
	/** A main reply's 0-based place in `main`. */
	mainIndex: ReadonlyMap<string, number>;
	/** A host's side replies, in index order. */
	sides: ReadonlyMap<string, readonly IndexedReply[]>;
	/** A side reply's host: the first main reply up its parent chain. */
	hostOf: ReadonlyMap<string, string>;
	/** Replies whose parent chain never reaches a main reply; they are main replies too. */
	orphans: readonly string[];
}

/**
 * Lay out the index (dmart's `created_at` order is kept). A null parent is a main reply. A reply
 * whose parent is a missing name, '' or itself, or that sits on a parent cycle, is an orphan and a
 * main reply. Every other reply is a side reply under the first main reply up its chain.
 */
export function layoutReplies(index: readonly IndexedReply[]): ReplyLayout {
	const byName = new Map(index.map((x) => [x.shortname, x]));
	// An orphan names a parent that isn't there ('' and a self-parent included) or sits on a parent
	// cycle. A reply under an orphan is a side reply of it, so it is not an orphan itself.
	const onCycle = (start: IndexedReply): boolean => {
		const seen = new Set<string>();
		let cur = byName.get(start.parent ?? '');
		while (cur && !seen.has(cur.shortname)) {
			if (cur === start) return true;
			seen.add(cur.shortname);
			cur = cur.parent === null ? undefined : byName.get(cur.parent);
		}
		return false;
	};
	const orphanSet = new Set<string>();
	for (const x of index) {
		if (x.parent === null) continue;
		if (x.parent === x.shortname || !byName.has(x.parent) || onCycle(x)) orphanSet.add(x.shortname);
	}
	const isMain = (x: IndexedReply) => x.parent === null || orphanSet.has(x.shortname);

	const position = new Map<string, number>();
	const main: string[] = [];
	const mainIndex = new Map<string, number>();
	index.forEach((x, i) => {
		position.set(x.shortname, i);
		if (isMain(x)) {
			mainIndex.set(x.shortname, main.length);
			main.push(x.shortname);
		}
	});

	const hostOf = new Map<string, string>();
	const sides = new Map<string, IndexedReply[]>();
	for (const x of index) {
		if (isMain(x)) continue;
		// a side reply's chain meets a main reply (a null parent, an orphan or a cycle node) first
		let host = byName.get(x.parent!)!;
		while (!isMain(host)) host = byName.get(host.parent!)!;
		hostOf.set(x.shortname, host.shortname);
		const list = sides.get(host.shortname);
		if (list) list.push(x);
		else sides.set(host.shortname, [x]);
	}

	return {
		order: index,
		position,
		main,
		mainIndex,
		sides,
		hostOf,
		orphans: index.filter((x) => orphanSet.has(x.shortname)).map((x) => x.shortname)
	};
}

/** Where a reply sits: its main-list number and, for a side reply, its host; null when unknown. */
export function placeOf(
	layout: ReplyLayout,
	shortname: string
): { main: number; host: string | null } | null {
	const own = layout.mainIndex.get(shortname);
	if (own !== undefined) return { main: own, host: null };
	const host = layout.hostOf.get(shortname);
	const main = host === undefined ? undefined : layout.mainIndex.get(host);
	return host === undefined || main === undefined ? null : { main, host };
}

/**
 * What `seen` becomes: the stored record covers `order[0 .. base-1]`, and the run grows over the
 * replies after it that the member has passed (`passed` holds shortnames: main replies scrolled
 * past, side replies read in an open conversation, and a closed line's replies when it scrolled
 * by). The replies of `me` (the signed-in member) count as passed: your own reply is never news
 * to you. It stops at the first reply not passed, and never goes below `base`, also when hard
 * deletes left the thread shorter than the record.
 */
export function seenRun(
	layout: ReplyLayout,
	passed: ReadonlySet<string>,
	base: number,
	me: string | null = null
): number {
	const order = layout.order;
	let n = Math.max(0, Math.floor(base));
	while (n < order.length && (passed.has(order[n].shortname) || order[n].owner === me)) n++;
	return n;
}

/**
 * What passing main reply `name` passes with it. Scrolling fast (End, a scrollbar drag, a fling)
 * shows the replies in between too briefly to count one by one, so every shown main reply from
 * where the visit landed (`landing`, a main index: the top, the opening point or a link's
 * target) down to `name` counts as passed. So do the closed lines this scroll went over: those
 * from where the previous main pass reached (`from`, a main index the page moves to each passed
 * main reply; omitted or null: none since the landing) down to `name`, each with its side
 * replies as of now (the conversations in `open` are read reply by reply). A line passed
 * earlier and left above stays as it was, so a side reply posted under it later stays unpassed
 * until the line is scrolled past again (or a later pass starts above it again). `name`'s own
 * line sits below it and waits. Nothing above the landing point passes this way, so what lies
 * above a deep link stays unread: `name` above it, a side reply, or a visit that hasn't landed
 * yet (`landing` null) passes only itself.
 */
export function passedThrough(
	layout: ReplyLayout,
	name: string,
	i: {
		shown: readonly string[];
		landing: number | null;
		from?: number | null;
		open: ReadonlySet<string>;
	}
): string[] {
	const to = layout.mainIndex.get(name);
	if (to === undefined || i.landing === null || to < i.landing) return [name];
	const lines = Math.max(i.landing, i.from ?? i.landing);
	const out: string[] = [];
	for (const m of i.shown) {
		const at = layout.mainIndex.get(m);
		if (at === undefined || at < i.landing || at > to) continue;
		out.push(m);
		if (at >= lines && at < to && !i.open.has(m))
			for (const x of layout.sides.get(m) ?? []) out.push(x.shortname);
	}
	if (!out.includes(name)) out.push(name);
	return out;
}

/** The first reply the member has not seen (`order[rec.seen]`) and where it sits; null if none. */
export function openingTarget(
	layout: ReplyLayout,
	rec: ReadRecord | undefined
): { reply: string; main: number; host: string | null } | null {
	if (!rec || rec.seen >= layout.order.length) return null;
	const reply = layout.order[rec.seen].shortname;
	const place = placeOf(layout, reply);
	return place ? { reply, ...place } : null;
}

/** Names shown on a closed line. */
export const LINE_NAMES = 3;

export interface LineSummary {
	/** Every side reply of the host, deleted ones included. */
	count: number;
	/** Distinct authors of non-deleted side replies, most recent first (at most LINE_NAMES). */
	names: string[];
	lastActive: Date;
	/** Side replies at or past `seen`, the member's own left out; 0 without a record. */
	fresh: number;
}

/** The closed line of `host` for member `me` (their own side replies are never new); null when it has no side replies. */
export function lineSummary(
	layout: ReplyLayout,
	host: string,
	seen: number | null,
	me: string | null = null
): LineSummary | null {
	const side = layout.sides.get(host);
	if (!side?.length) return null;
	const names: string[] = [];
	for (let i = side.length - 1; i >= 0 && names.length < LINE_NAMES; i--) {
		if (!side[i].deleted && !names.includes(side[i].owner)) names.push(side[i].owner);
	}
	let lastActive = side[0].createdAt;
	let fresh = 0;
	for (const x of side) {
		if (x.createdAt > lastActive) lastActive = x.createdAt;
		if (seen !== null && x.owner !== me && (layout.position.get(x.shortname) ?? -1) >= seen)
			fresh++;
	}
	return { count: side.length, names, lastActive, fresh };
}

/**
 * Where a Reply click goes: the host (the main-list reply whose conversation it joins, never a
 * side reply) and the `@author ` to prefill (null on a main reply and on your own).
 */
export function replyIntent(
	layout: ReplyLayout | null,
	reply: Reply,
	me: string | null
): { host: string; mention: string | null } {
	const stored = reply.body.parent;
	const placed = layout?.mainIndex.has(reply.shortname) ?? false;
	const known = layout?.hostOf.has(reply.shortname) ?? false;
	if (placed || (!known && (stored === null || stored === '')))
		return { host: reply.shortname, mention: null };
	return {
		host: layout?.hostOf.get(reply.shortname) ?? (stored as string),
		mention: reply.owner === me ? null : '@' + reply.owner + ' '
	};
}

/**
 * Who gets `side_reply`: the parent's author, then the conversation's authors in order. Deleted
 * posts add no one, each person appears once, the actor never does, and the thread's owner is
 * left out while `ownerAlerted` (they get the `reply` notice instead).
 */
export function sideReplyRecipients(i: {
	actor: string;
	threadOwner: string;
	ownerAlerted: boolean;
	parent: { owner: string; deleted: boolean } | null;
	conversation: readonly { owner: string; deleted: boolean }[];
}): string[] {
	const out: string[] = [];
	for (const p of [i.parent, ...i.conversation]) {
		if (!p || p.deleted || p.owner === i.actor || out.includes(p.owner)) continue;
		if (i.ownerAlerted && p.owner === i.threadOwner) continue;
		out.push(p.owner);
	}
	return out;
}

/** Side replies a conversation loads per page. */
export const SIDE_PAGE = 20;

/** The names on page `page` (0-based) of a conversation. */
export function sidePageNames(names: readonly string[], page: number, size = SIDE_PAGE): string[] {
	return names.slice(page * size, (page + 1) * size);
}

/** The window a conversation opens with: the first page, or the pages holding `target`. */
export function sideWindowFor(
	names: readonly string[],
	target: string | null,
	size = SIDE_PAGE
): ReplyWindow {
	const i = target === null ? -1 : names.indexOf(target);
	return i < 0 ? FIRST_WINDOW : placeWindow(FIRST_WINDOW, Math.floor(i / size));
}

/** Identifies the state of a closed line a member has passed: it changes when a side reply arrives. */
export function lineKey(s: LineSummary): string {
	return `${s.count}:${s.lastActive.getTime()}`;
}

export type SideArrival = 'wait' | 'found' | 'missing' | 'failed';

/**
 * Where a jump to `target` stands in an open conversation. `wait`: its page is outside the
 * window (which is about to follow it) or still loading; `found` / `missing`: its page is in,
 * with or without it (a name the conversation doesn't hold is `missing`); `failed`: a page up
 * to its own failed, so it can't come in. `failed[i]` is whether window page `start + i` failed.
 */
export function sideArrival(i: {
	names: readonly string[];
	target: string;
	win: ReplyWindow;
	loadedPages: number;
	loaded: ReadonlySet<string>;
	failed: readonly boolean[];
	size?: number;
}): SideArrival {
	const index = i.names.indexOf(i.target);
	if (index < 0) return 'missing';
	const page = Math.floor(index / (i.size ?? SIDE_PAGE));
	if (page < i.win.start || page >= i.win.end) return 'wait';
	const at = page - i.win.start;
	if (at < i.loadedPages) return i.loaded.has(i.target) ? 'found' : 'missing';
	return i.failed.slice(0, at + 1).some(Boolean) ? 'failed' : 'wait';
}
