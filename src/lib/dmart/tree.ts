// Staff tree operations: move or delete a whole thread, move a category to another access
// tier. dmart moves an entry with its attachments (and its descendants' attachments), but not
// the entries under a thread's subpath (replies, and anything a member posted deeper: dmart's
// folder policy does not reach below a category folder), so those move one by one, at any
// depth. Every operation is resumable: it works from what is still at the source, so running
// it again after a partial failure finishes the job (Review Focus 4).
//
// These are staff writes: a member may hold a dmart lock on their own post (dmart lets the
// owner's `update` grant lock it), which blocks everyone else's update, delete and move. Every
// entry move and delete here is therefore sent with `force: true`: on a lock, the client
// unlocks and retries once (final review A-C1).
import {
	DmartError,
	create,
	getEntry,
	move,
	patch,
	query,
	remove,
	update
} from '$lib/dmart/client';
import { threadSchemaName } from '$lib/model/names';
import { SUB, categoryPath, tierPath } from '$lib/model/paths';
import { TIER_KEYS } from '$lib/model/tiers';
import type { Category, TierKey } from '$lib/model/types';

export interface ThreadLoc {
	tier: TierKey;
	category: string;
	thread: string;
}

const PAGE = 500;
/** dmart's shortname rule (global constraints): ASCII/Arabic letters and digits, Arabic marks, `_`. */
const SHORTNAME = /^[\u064B-\u065Fa-zA-Z\u0621-\u064A0-9\u0660-\u0669_]{1,64}$/;

/** Staff writes go through a member's lock (see the header). */
const FORCE = { force: true } as const;

const slash = (s: string) => (s.startsWith('/') ? s : '/' + s);
const depth = (subpath: string) => subpath.split('/').filter(Boolean).length;

/**
 * These operations delete and move whole subtrees, so a bad location is refused before any
 * call: an empty thread would make the "replies" path the category itself.
 */
function checkTier(tier: unknown, what = 'tier'): asserts tier is TierKey {
	if (typeof tier !== 'string' || !(TIER_KEYS as readonly string[]).includes(tier))
		throw new Error(`${what}: not an access tier: ${JSON.stringify(tier)}`);
}
function checkName(value: unknown, what: 'category' | 'thread'): asserts value is string {
	if (typeof value !== 'string' || !SHORTNAME.test(value))
		throw new Error(`${what}: not a valid shortname: ${JSON.stringify(value)}`);
}

interface Rec {
	resource_type: string;
	subpath: string;
	shortname: string;
}

/** Entries (any type) at or below `subpath`, at most one page. */
async function entriesUnder(subpath: string): Promise<Rec[]> {
	const { records } = await query({ type: 'search', subpath, limit: PAGE });
	return records.map((r) => ({
		resource_type: r.resource_type,
		subpath: slash(r.subpath),
		shortname: r.shortname
	}));
}

async function countUnder(subpath: string): Promise<number> {
	const { total } = await query({ type: 'search', subpath, limit: 1, retrieve_total: true });
	return total;
}

/**
 * Empty `base` (everything below it, at any depth), a level at a time: each round handles the
 * shallowest (or deepest) records the next page shows, and `each` must take them away from
 * there (move or delete). Shallowest-first lets a moved folder carry its subtree; deepest-first
 * deletes children before their parents.
 */
async function drain(
	base: string,
	order: 'shallowest' | 'deepest',
	each: (r: Rec) => Promise<void>
): Promise<void> {
	const handled = new Set<string>();
	for (;;) {
		const page = await entriesUnder(base);
		if (page.length === 0) return;
		const depths = page.map((r) => depth(r.subpath));
		const level = order === 'shallowest' ? Math.min(...depths) : Math.max(...depths);
		const round = page.filter((r) => depth(r.subpath) === level);
		const fresh = round.filter((r) => !handled.has(`${r.subpath}/${r.shortname}`));
		if (fresh.length === 0)
			throw new DmartError(
				`${base}: records do not leave (${round.map((r) => r.shortname).join(', ')})`,
				0,
				'tree'
			);
		for (const r of fresh) {
			await each(r);
			handled.add(`${r.subpath}/${r.shortname}`);
		}
	}
}

/** Move the thread entry (if still at the source), then everything still under its old subpath. */
export async function moveThreadTree(
	from: ThreadLoc,
	to: { tier: TierKey; category: string },
	onProgress?: (done: number, total: number) => void
): Promise<void> {
	checkTier(from.tier);
	checkName(from.category, 'category');
	checkName(from.thread, 'thread');
	checkTier(to.tier);
	checkName(to.category, 'category');

	const src = categoryPath(from.tier, from.category);
	const dst = categoryPath(to.tier, to.category);
	if (src === dst) return;
	const oldUnder = `${src}/${from.thread}`;
	const newUnder = `${dst}/${from.thread}`;

	const threadAtSource = (await getEntry('content', src, from.thread)) !== null;
	const below = await countUnder(oldUnder);
	if (!threadAtSource && below === 0 && !(await getEntry('content', dst, from.thread))) {
		throw new DmartError(`thread ${from.thread} is neither in ${src} nor in ${dst}`, 404, 'tree');
	}
	let total = (threadAtSource ? 1 : 0) + below;
	let done = 0;
	const tick = () => onProgress?.(++done, (total = Math.max(total, done)));
	onProgress?.(0, total);

	if (threadAtSource) {
		// dmart moves the thread's attachments, and those of everything under it, along with it
		await move(
			'content',
			{ subpath: src, shortname: from.thread },
			{ subpath: dst, shortname: from.thread },
			FORCE
		);
		tick();
	}
	await drain(oldUnder, 'shallowest', async (r) => {
		await move(
			r.resource_type,
			{ subpath: r.subpath, shortname: r.shortname },
			{ subpath: newUnder + r.subpath.slice(oldUnder.length), shortname: r.shortname },
			FORCE
		);
		tick();
	});
}

/** Hard-delete a thread: everything under it first (deepest first), then the thread. */
export async function deleteThreadTree(t: ThreadLoc): Promise<void> {
	checkTier(t.tier);
	checkName(t.category, 'category');
	checkName(t.thread, 'thread');
	const cat = categoryPath(t.tier, t.category);
	await drain(`${cat}/${t.thread}`, 'deepest', (r) =>
		remove(r.resource_type, r.subpath, r.shortname, FORCE)
	);
	// the thread's delete also takes every attachment left under its subpath
	if (await getEntry('content', cat, t.thread)) await remove('content', cat, t.thread, FORCE);
}

/** Threads with anything left in `src`: those there, and those with anything below them. */
async function threadsLeftIn(src: string): Promise<string[]> {
	const found = new Set<string>();
	for (let offset = 0; ; offset += PAGE) {
		const { records } = await query({ type: 'search', subpath: src, limit: PAGE, offset });
		for (const r of records) {
			const sp = slash(r.subpath);
			if (sp === src) found.add(r.shortname);
			else if (sp.startsWith(src + '/')) found.add(sp.slice(src.length + 1).split('/')[0]);
		}
		if (records.length < PAGE) break;
	}
	return [...found].filter((t) => SHORTNAME.test(t));
}

type Folder = { payload?: { body?: unknown } };
interface Policy {
	content_resource_types?: string[];
	content_schema_shortnames?: string[];
	[k: string]: unknown;
}

const strings = (v: unknown): string[] | undefined =>
	Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;

function policyOf(folder: Folder | null): Policy {
	const b = folder?.payload?.body;
	if (!b || typeof b !== 'object' || Array.isArray(b)) return {};
	const p = { ...(b as Policy) };
	const types = strings(p.content_resource_types);
	const schemas = strings(p.content_schema_shortnames);
	if (types) p.content_resource_types = types;
	if (schemas) p.content_schema_shortnames = schemas;
	return p;
}

/** The schemas of the entries directly in `subpath` (the category's threads). */
async function schemasIn(subpath: string): Promise<string[]> {
	const found = new Set<string>();
	for (let offset = 0; ; offset += PAGE) {
		const { records } = await query({
			type: 'search',
			subpath,
			exact_subpath: true,
			filter_types: ['content'],
			limit: PAGE,
			offset
		});
		for (const r of records) {
			const s = (r.attributes as { payload?: { schema_shortname?: unknown } } | undefined)?.payload
				?.schema_shortname;
			if (typeof s === 'string' && s) found.add(s);
		}
		if (records.length < PAGE) break;
	}
	return [...found];
}

/**
 * The content policy the target folder needs. dmart checks the DESTINATION folder's
 * `content_schema_shortnames` on every move (and the parent folder's on every update), so a
 * target that refuses one thread's schema would stop the move there for good (review C-I1:
 * a narrowed source policy is not enough when older threads of an unticked type remain).
 * The target therefore accepts the union of the source policy, the entry's post types and the
 * schemas of the threads actually there; updateCategory narrows it to the entry's types once
 * the move is done. An empty or absent source list (no restriction) stays unrestricted.
 */
function targetPolicy(source: Folder | null, cat: Category, present: string[]): Policy {
	const src = policyOf(source);
	const base: Policy = {
		...src,
		content_resource_types: src.content_resource_types ?? ['content']
	};
	if (source && !src.content_schema_shortnames?.length) {
		delete base.content_schema_shortnames;
		return base;
	}
	const all = [
		...(src.content_schema_shortnames ?? []),
		...cat.post_types.map(threadSchemaName),
		...present
	];
	return { ...base, content_schema_shortnames: [...new Set(all)] };
}

/** Create target folder → moveThreadTree each → delete old folder → patch category.tier. */
export async function moveCategoryTier(
	cat: Category,
	to: TierKey,
	onProgress?: (done: number, total: number) => void
): Promise<void> {
	checkName(cat.key, 'category');
	checkTier(cat.tier, 'category tier');
	checkTier(to, 'target tier');
	// the stored category is the truth: a stale `cat` must not move from the wrong tier
	const stored = (await getEntry('content', SUB.categories, cat.key)) as {
		payload?: { body?: { tier?: unknown } };
	} | null;
	const storedTier = stored?.payload?.body?.tier;
	const from: TierKey =
		typeof storedTier === 'string' && (TIER_KEYS as readonly string[]).includes(storedTier)
			? (storedTier as TierKey)
			: cat.tier;
	if (from === to) return;
	const src = categoryPath(from, cat.key);

	// 1. the target folder, accepting every thread it is about to receive (see targetPolicy)
	const source = (await getEntry('folder', tierPath(from), cat.key)) as Folder | null;
	const target = (await getEntry('folder', tierPath(to), cat.key)) as Folder | null;
	const want = targetPolicy(source, cat, await schemasIn(src));
	if (!target) {
		await create('folder', tierPath(to), cat.key, {
			is_active: true,
			payload: { content_type: 'json', body: want }
		});
	} else {
		const have = policyOf(target);
		const missing = (want.content_schema_shortnames ?? []).filter(
			(s) => !(have.content_schema_shortnames ?? []).includes(s)
		);
		// an empty or absent list already accepts every schema
		if (
			have.content_schema_shortnames?.length &&
			(missing.length || !want.content_schema_shortnames)
		)
			await update('folder', tierPath(to), cat.key, {
				payload: {
					content_type: 'json',
					body: {
						...have,
						content_schema_shortnames: want.content_schema_shortnames
							? [...have.content_schema_shortnames, ...missing]
							: []
					}
				}
			});
	}

	// 2. every thread, then 3. the old folder. dmart refuses to delete a folder that is not
	//    empty (no `force`), so a thread posted mid-move is never lost: it is moved by the
	//    next pass instead.
	let done = 0;
	for (let pass = 0; ; pass++) {
		const threads = await threadsLeftIn(src);
		const total = done + threads.length;
		onProgress?.(done, total);
		for (const thread of threads) {
			await moveThreadTree(
				{ tier: from, category: cat.key, thread },
				{ tier: to, category: cat.key }
			);
			onProgress?.(++done, total);
		}
		if (!source || !(await getEntry('folder', tierPath(from), cat.key))) break;
		try {
			await remove('folder', tierPath(from), cat.key);
			break;
		} catch (e) {
			if (pass >= 2 || (await countUnder(src)) === 0) throw e;
		}
	}

	// 4. the category now says where it lives
	await patch('content', SUB.categories, cat.key, {
		payload: { content_type: 'json', schema_shortname: 'category', body: { tier: to } }
	});
}
