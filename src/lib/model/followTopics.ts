import { CATEGORY_KEY } from '$lib/forum/admin/keys';
import { isSafeTag } from './tags';
import type { TopicFollow, TopicKind } from './types';

/*
 * Following a category or a tag (round 2): one `follow_record` in the member's own folder,
 * /follows/<member>/<key>, beside their thread follows. The body says what is followed
 * (`kind`, `target`) and since when; the shortname is only a stable name for it, so the same
 * follow is never written twice. A category key can be 64 characters long and a tag can hold
 * `-` or letters dmart refuses in a shortname, so the name is a hash of the target: readers
 * (the Following list, the follow plugin) go by the body, never by recomputing the name.
 */

const PREFIX: Record<TopicKind, string> = { category: 'fc_', tag: 'ft_' };

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK = 0xffffffffffffffffn;

/** FNV-1a, 64 bits, over the text's UTF-8 bytes, as 16 hex digits (no crypto.subtle: plain http). */
export function fnv64(text: string): string {
	let h = FNV_OFFSET;
	for (const b of new TextEncoder().encode(text)) h = ((h ^ BigInt(b)) * FNV_PRIME) & MASK;
	return h.toString(16).padStart(16, '0');
}

/** The shortname of a member's follow of a category or a tag. */
export function followTopicKey(kind: TopicKind, target: string): string {
	return `${PREFIX[kind]}${fnv64(`${kind}:${target}`)}`;
}

/** Whether `target` can be followed as `kind`: a category key, or a tag the tag rule allows. */
export function isTopicTarget(kind: TopicKind, target: string): boolean {
	return kind === 'category' ? CATEGORY_KEY.test(target) : isSafeTag(target);
}

/**
 * A stored follow record as a category or tag follow; null for a thread follow (no `kind`, or
 * `thread`), a muted one, or one whose target the rules don't allow.
 */
export function toTopicFollow(rec: unknown): TopicFollow | null {
	const r = rec as {
		shortname?: string;
		attributes?: { payload?: { body?: Record<string, unknown> } };
	} | null;
	const b = r?.attributes?.payload?.body;
	if (!r?.shortname || !b) return null;
	const kind = b.kind;
	if (kind !== 'category' && kind !== 'tag') return null;
	if (b.state !== 'following' || typeof b.target !== 'string') return null;
	if (!isTopicTarget(kind, b.target)) return null;
	const since = new Date(typeof b.since === 'string' ? b.since : 0);
	return {
		key: r.shortname,
		kind,
		target: b.target,
		since: Number.isNaN(since.getTime()) ? new Date(0) : since
	};
}

/** The body of a new category or tag follow. */
export function topicFollowBody(kind: TopicKind, target: string, now = new Date()) {
	return { kind, target, state: 'following' as const, since: now.toISOString() };
}
