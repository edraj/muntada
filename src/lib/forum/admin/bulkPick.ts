// Bulk moderation (round 3): which threads of a category, or replies of a thread, a moderator has
// ticked. Pure, and free of dmart code: the thread lists and the posts' footers, which visitors
// load too, use it; the actions themselves (bulk.ts) load only once a moderator selects.

/** The most items one run takes. */
export const MAX_BULK = 100;

export interface Picked {
	/** The ticked keys, in the order they were ticked. */
	picked: Set<string>;
	/** Where the next shift-click's range starts. */
	anchor: string;
	/** Some keys stayed unticked: the run would pass MAX_BULK. */
	capped: boolean;
}

/**
 * The selection after a click on `key`'s checkbox. Without shift (or without an anchor still on
 * the page), `key` alone flips. With shift, every key from the anchor to `key` (in `order`, the
 * rows or posts as shown) takes the state the click gives `key`, as in a mail client. Ticking
 * stops at `max` keys: the anchor's side of a range is ticked first, and `capped` says the rest
 * wasn't.
 */
export function pickAfterClick(
	order: readonly string[],
	picked: ReadonlySet<string> | ReadonlyMap<string, unknown>,
	anchor: string | null,
	key: string,
	shift: boolean,
	max = MAX_BULK
): Picked {
	const next = new Set(picked.keys());
	const on = !picked.has(key);
	const from = anchor === null ? -1 : order.indexOf(anchor);
	const to = order.indexOf(key);
	const range =
		shift && from >= 0 && to >= 0
			? from <= to
				? order.slice(from, to + 1)
				: order.slice(to, from + 1).reverse()
			: [key];
	let capped = false;
	for (const k of range) {
		if (!on) next.delete(k);
		else if (next.has(k)) continue;
		else if (next.size < max) next.add(k);
		else capped = true;
	}
	return { picked: next, anchor: key, capped };
}

/**
 * The first `max` keys of `order` (Select all: the rows loaded so far), and whether more were
 * left out.
 */
export function pickAll(order: readonly string[], max = MAX_BULK): Omit<Picked, 'anchor'> {
	const unique = [...new Set(order)];
	return { picked: new Set(unique.slice(0, max)), capped: unique.length > max };
}

/**
 * The selection of `keys`, each with its item: the one already picked (`picked`), else the one
 * `known` (its checkbox is on the page). A key with neither is left out.
 */
export function withItems<T>(
	keys: Iterable<string>,
	picked: ReadonlyMap<string, T>,
	known: ReadonlyMap<string, T>
): Map<string, T> {
	const out = new Map<string, T>();
	for (const k of keys) {
		const item = picked.get(k) ?? known.get(k);
		if (item !== undefined) out.set(k, item);
	}
	return out;
}

/** `picked` without `keys`. */
export function without<T>(picked: ReadonlyMap<string, T>, keys: Iterable<string>): Map<string, T> {
	const out = new Map(picked);
	for (const k of keys) out.delete(k);
	return out;
}

/**
 * `picked` as the page has it now (`rows`, by key): the items still there, with their latest
 * copy; null when nothing changed.
 */
export function synced<T>(
	picked: ReadonlyMap<string, T>,
	rows: ReadonlyMap<string, T>
): Map<string, T> | null {
	let changed = false;
	const out = new Map<string, T>();
	for (const [k, v] of picked) {
		const now = rows.get(k);
		if (now === undefined) {
			changed = true;
			continue;
		}
		if (now !== v) changed = true;
		out.set(k, now);
	}
	return changed ? out : null;
}

/** `picked` with the items of `updates` put in for the keys it has (others are ignored). */
export function updated<T>(
	picked: ReadonlyMap<string, T>,
	updates: Iterable<readonly [string, T]>
): Map<string, T> {
	const out = new Map(picked);
	for (const [k, v] of updates) if (out.has(k)) out.set(k, v);
	return out;
}
