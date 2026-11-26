// The shapes of dev:seed's demo content (dev/seed.ts writes them; dev/seed-content/* holds them).
import type { AccountRole, Locale, Poll, TierKey } from '../../src/lib/model/types';

export interface SeedUser {
	name: string;
	role: AccountRole;
	displayname: string;
	bio?: string;
	locale?: Locale | null;
	/** An image in dev/seed-content/img (without `.jpg`), set as the profile's avatar. */
	avatar?: string;
}

/**
 * A reply: `[author, markdown]`, or an object that may quote an earlier post of its thread the
 * way the reply composer does (`quote`: 0 is the opening post, n is reply n).
 */
export type SeedReply = [by: string, text: string] | { by: string; body: string; quote?: number };

/**
 * A thread and its replies. Markdown may embed `{{img:<name>}}` (an image in
 * dev/seed-content/img): the seed uploads it as a `media` attachment of that post, named
 * `<name>`, and the token becomes the attachment's payload URL.
 */
export interface SeedThread {
	key: string;
	tier: TierKey;
	category: string;
	type: string;
	by: string;
	title: string;
	body: string;
	tags?: string[];
	/** Custom field values, as the new-thread form stores them (cleanFields). */
	fields?: Record<string, unknown>;
	pinned?: boolean;
	locked?: boolean;
	poll?: Poll;
	/** Poll votes: who chose which option keys. */
	votes?: [by: string, options: string[]][];
	/** The reply (1-based) the thread's author accepts as the answer. */
	accept?: number;
	replies: SeedReply[];
}

/** `reply` is 1-based; null reacts to the thread itself. */
export type SeedReaction = [by: string, thread: string, reply: number | null, kind: string];
