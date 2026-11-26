import { create, DmartError, query, remove } from '$lib/dmart/client';
import type { ResponseRecord } from '$lib/dmart/client';
import { attachmentSubpath, voteShortname } from '$lib/model/paths';
import type { Poll, PollVote, Thread } from '$lib/model/types';
import { session } from '$lib/state/session.svelte';

/**
 * A vote is the `json` attachment `vote_<user>` on the thread, body `{options: [...]}`.
 * Votes are public: anyone who can read the thread can read them (spec §9, §13 gap 3).
 */
const LIMIT = 1000;

/** Why `vote()` refused before any request: the poll is closed, or the choice is not valid. */
export class PollError extends Error {
	readonly reason: 'closed' | 'invalid';
	constructor(reason: 'closed' | 'invalid', message: string) {
		super(message);
		this.name = 'PollError';
		this.reason = reason;
	}
}

/** `closes_at` as a Date: a wall-clock string is local time, a date alone is local midnight. */
export function pollClosesAt(poll: Poll): Date | null {
	const s = poll.closes_at?.trim();
	if (!s) return null;
	const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s);
	return Number.isNaN(d.getTime()) ? null : d;
}

export function pollClosed(poll: Poll, now: Date = new Date()): boolean {
	const at = pollClosesAt(poll);
	return at !== null && at.getTime() <= now.getTime();
}

type Attrs = { owner_shortname?: unknown; payload?: { body?: { options?: unknown } } };

/** Kept only at the voter's own address `vote_<owner>` (the owner is dmart's, so unforgeable). */
function toVote(rec: ResponseRecord): PollVote | null {
	if (rec.resource_type && rec.resource_type !== 'json') return null;
	const a = rec.attributes as Attrs | undefined;
	const owner = a?.owner_shortname;
	if (typeof owner !== 'string' || !owner || rec.shortname !== voteShortname(owner)) return null;
	const options = a?.payload?.body?.options;
	if (!Array.isArray(options)) return null;
	return { owner, options: options.filter((o): o is string => typeof o === 'string') };
}

export async function listVotes(thread: Thread): Promise<PollVote[]> {
	const { records } = await query({
		type: 'attachments',
		subpath: attachmentSubpath(thread.ref),
		exact_subpath: true,
		filter_types: ['json'],
		retrieve_json_payload: true,
		limit: LIMIT
	});
	return records.map(toVote).filter((v): v is PollVote => v !== null);
}

/** Known option keys of one vote, deduplicated; a single-choice poll counts only the first. */
function counted(poll: Poll, v: PollVote): string[] {
	const keys = poll.options.map((o) => o.key);
	const known = [...new Set(v.options.filter((k) => keys.includes(k)))];
	return poll.multiple ? known : known.slice(0, 1);
}

/** One row per option, in poll order, with who voted for it. Unknown option keys are ignored. */
export function tally(
	poll: Poll,
	votes: PollVote[]
): { key: string; label: string; count: number; voters: string[] }[] {
	const picks = votes.map((v) => ({ owner: v.owner, keys: counted(poll, v) }));
	return poll.options.map((o) => {
		const voters = picks.filter((p) => p.keys.includes(o.key)).map((p) => p.owner);
		return { key: o.key, label: o.label, count: voters.length, voters };
	});
}

/**
 * Casts my vote, or replaces the one I had (`replacing`): removes `vote_<me>`, then writes it
 * again. Not a rewrite in place: dmart judges a create over an attachment that exists as its
 * update, and where a grant with a row filter reaches the thread (the wiki grant, member_wiki, on
 * every tier where members reply) it holds that to the thread's own update grants, so a member
 * could not change a vote on someone else's poll. Refuses after `closes_at`.
 */
export async function vote(thread: Thread, options: string[], replacing = false): Promise<void> {
	const poll = thread.body.poll;
	if (!poll) throw new PollError('invalid', 'This thread has no poll');
	if (pollClosed(poll)) throw new PollError('closed', 'This poll is closed');
	const keys = poll.options.map((o) => o.key);
	const chosen = [...new Set(options)];
	if (
		chosen.length === 0 ||
		chosen.some((k) => !keys.includes(k)) ||
		(!poll.multiple && chosen.length > 1)
	) {
		throw new PollError('invalid', 'Choose one of the poll options');
	}
	const me = session.user?.shortname;
	if (!me) throw new Error('Sign in to vote');
	const at = attachmentSubpath(thread.ref);
	if (replacing) {
		try {
			await remove('json', at, voteShortname(me));
		} catch (e) {
			if (!isGone(e)) throw e;
		}
	}
	await create('json', at, voteShortname(me), {
		is_active: true,
		payload: { content_type: 'json', body: { options: chosen } }
	});
}

/** A delete that finds the vote gone already (another tab): 404 or OBJECT_NOT_FOUND (220). */
const isGone = (e: unknown) =>
	e instanceof DmartError && (e.status === 404 || e.code === 404 || e.code === 220);

/** Removes my vote (members may delete their own attachments). Refuses after `closes_at`. */
export async function retractVote(thread: Thread): Promise<void> {
	const poll = thread.body.poll;
	if (poll && pollClosed(poll)) throw new PollError('closed', 'This poll is closed');
	const me = session.user?.shortname;
	if (!me) throw new Error('Sign in to vote');
	await remove('json', attachmentSubpath(thread.ref), voteShortname(me));
}
