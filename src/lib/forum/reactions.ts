import { create, DmartError, query, remove } from '$lib/dmart/client';
import type { ResponseRecord } from '$lib/dmart/client';
import { attachmentSubpath, parsePostSubpath, reactionShortname } from '$lib/model/paths';
import type { PostRef, Reaction } from '$lib/model/types';
import { cached, type Cached } from '$lib/state/cache.svelte';
import { session } from '$lib/state/session.svelte';

/** Reactions are `reaction` attachments on a post, one per user per kind, at `<user>_<kind>`. */
const LIMIT = 1000;
const MAX_PAGES = 20; // a thread's reactions are read at most LIMIT × MAX_PAGES at a time

const slash = (s: string) => '/' + s.replace(/^\/+/, '');

type Attrs = { owner_shortname?: unknown };

/**
 * The owner comes from dmart's `owner_shortname` (it cannot be forged) and the kind from the
 * address `<owner>_<kind>`. A record whose address does not start with its owner's name was
 * filed under someone else's name, and is dropped.
 */
function toReaction(rec: ResponseRecord): Reaction | null {
	if (rec.resource_type && rec.resource_type !== 'reaction') return null;
	const owner = (rec.attributes as Attrs | undefined)?.owner_shortname;
	if (typeof owner !== 'string' || !owner) return null;
	const prefix = reactionShortname(owner, '');
	if (!rec.shortname.startsWith(prefix) || rec.shortname.length === prefix.length) return null;
	return { owner, kind: rec.shortname.slice(prefix.length) };
}

/** Every reaction on exactly this post (not its replies'). Public: anyone who can read the post. */
export async function listReactions(post: PostRef): Promise<Reaction[]> {
	const { records } = await query({
		type: 'attachments',
		subpath: attachmentSubpath(post),
		exact_subpath: true,
		filter_types: ['reaction'],
		retrieve_json_payload: true,
		limit: LIMIT
	});
	return records.map(toReaction).filter((r): r is Reaction => r !== null);
}

/** The thread a post belongs to: itself for a thread, the parent thread for a reply. */
export function threadOf(post: PostRef): PostRef {
	const at = parsePostSubpath(post.subpath);
	if (!at || at.thread === null) return { subpath: slash(post.subpath), shortname: post.shortname };
	return { subpath: `/c/${at.tier}/${at.category}`, shortname: at.thread };
}

/**
 * Every reaction in a thread (on the thread and on each of its replies) from one paged query,
 * grouped by the attachment subpath of the post they are on. See `reactionsOf`.
 */
export async function listThreadReactions(thread: PostRef): Promise<Map<string, Reaction[]>> {
	const out = new Map<string, Reaction[]>();
	for (let page = 0; page < MAX_PAGES; page++) {
		const { records } = await query({
			type: 'attachments',
			subpath: attachmentSubpath(thread),
			exact_subpath: false,
			filter_types: ['reaction'],
			sort_by: 'created_at',
			sort_type: 'ascending',
			retrieve_json_payload: true,
			offset: page * LIMIT,
			limit: LIMIT
		});
		for (const rec of records) {
			const r = toReaction(rec);
			if (!r) continue;
			const key = slash(rec.subpath);
			const list = out.get(key);
			if (list) list.push(r);
			else out.set(key, [r]);
		}
		if (records.length < LIMIT) break;
	}
	return out;
}

/** The reactions on one post, out of a thread's `listThreadReactions` result. */
export function reactionsOf(all: Map<string, Reaction[]> | undefined, post: PostRef): Reaction[] {
	return all?.get(slash(attachmentSubpath(post))) ?? [];
}

/**
 * The shared cache entry for the reactions of the thread `post` belongs to: every ReactionBar
 * of a thread page reads this one entry, so N bars cost one query, and a live event in the
 * thread (tag: the thread's attachment subpath) refetches it once.
 */
export function threadReactions(post: PostRef): Cached<Map<string, Reaction[]>> {
	const thread = threadOf(post);
	const root = attachmentSubpath(thread);
	return cached(`reactions:${root}`, [root], () => listThreadReactions(thread));
}

/** One row per kind, in the order of `kinds`; reactions of other kinds are ignored. */
export function summarize(
	rs: Reaction[],
	me: string | null,
	kinds: string[]
): { kind: string; count: number; mine: boolean; users: string[] }[] {
	return [...new Set(kinds)].map((kind) => {
		const users = [...new Set(rs.filter((r) => r.kind === kind).map((r) => r.owner))];
		return { kind, count: users.length, mine: me !== null && users.includes(me), users };
	});
}

/**
 * dmart's SHORTNAME_ALREADY_EXIST (400, "… exists") on a create. csdmart re-creates an attachment
 * its owner may update in place, so this comes from a create racing another (another tab).
 */
const isTaken = (e: unknown) =>
	e instanceof DmartError && e.code === 400 && /exist/i.test(e.message);
/**
 * OBJECT_NOT_FOUND (220) or SHORTNAME_DOES_NOT_EXIST (404) on a delete: already gone (csdmart
 * answers that delete with a success; older dmart with one of these).
 */
const isGone = (e: unknown) =>
	e instanceof DmartError && (e.status === 404 || e.code === 404 || e.code === 220);

/**
 * Sets my reaction of `kind` on the post: `on` creates `<me>_<kind>`, else deletes it. The
 * caller knows which it wants, so nothing is read first; a create that finds it already there,
 * or a delete that finds it gone (another tab got there first), is a success.
 */
export async function setReaction(post: PostRef, kind: string, on: boolean): Promise<void> {
	const me = session.user?.shortname;
	if (!me) throw new Error('Sign in to react');
	if (!kind) throw new Error('A reaction needs a kind');
	const subpath = attachmentSubpath(post);
	const shortname = reactionShortname(me, kind);
	try {
		if (on)
			await create('reaction', subpath, shortname, {
				is_active: true,
				payload: { content_type: 'json', body: { kind } }
			});
		else await remove('reaction', subpath, shortname);
	} catch (e) {
		if (on ? isTaken(e) : isGone(e)) return;
		throw e;
	}
}
