import type { Poll, PollVote, PostRef, Reaction } from '$lib/model/types';
import { rowView, type RowView, type TableItem } from '$lib/components/lists/rowView';
import { marked, type Tokens } from 'marked';
import { tally } from '$lib/forum/polls';
import { excerpt, mediaSrc } from '$lib/markdown';

export interface CardView extends RowView {
	excerpt: string;
	picture: string | null;
	extra: 'poll' | 'answer' | null;
}

/** What a Saha card shows for one thread; `qa` is whether its post type is a Q&A type. */
export function cardView(
	item: TableItem,
	ctx: { now: Date; joinedAt: Date | null; qa: boolean; duplicates?: boolean }
): CardView {
	const row = rowView(item, ctx);
	const body = item.thread.body;
	return {
		...row,
		excerpt: excerpt(body.body ?? '', 220),
		picture: firstPicture(body.body ?? '', item.thread.ref),
		extra: row.solved ? 'answer' : body.poll ? 'poll' : null
	};
}

const IMG_TAG = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi;

/**
 * The first image (markdown or `<img>`) the post view would show, as `mediaSrc` returns it; `at`
 * is the post, so its own files load from where it is now.
 */
export function firstPicture(md: string, at?: PostRef): string | null {
	// The renderer's own parser: code blocks and spans are never image tokens.
	const tokens = marked.lexer(md ?? '', { gfm: true });
	let found: string | null = null;
	marked.walkTokens(tokens, (t) => {
		if (found) return;
		const urls: string[] = [];
		if (t.type === 'image') urls.push((t as Tokens.Image).href);
		else if (t.type === 'html')
			for (const m of (t as Tokens.HTML).raw.matchAll(IMG_TAG)) urls.push(m[1] ?? m[2] ?? m[3]);
		for (const u of urls) {
			const src = u ? mediaSrc(u.trim(), at) : null;
			if (src) {
				found = src;
				return;
			}
		}
	});
	return found;
}

/** The kind (among `kinds`) with the most distinct users; ties go to the earlier kind. */
export function topReaction(
	rs: Reaction[],
	me: string | null,
	kinds: string[]
): { kind: string; count: number; mine: boolean } | null {
	let best: { kind: string; count: number; mine: boolean } | null = null;
	for (const kind of kinds) {
		const users = new Set(rs.filter((r) => r.kind === kind).map((r) => r.owner));
		if (users.size > 0 && (!best || users.size > best.count))
			best = { kind, count: users.size, mine: me !== null && users.has(me) };
	}
	return best;
}

/** Whole percent of voters per option, in poll order. */
export function pollShares(
	poll: Poll,
	votes: PollVote[],
	me: string | null
): { key: string; label: string; share: number; mine: boolean }[] {
	const rows = tally(poll, votes);
	const voters = new Set(rows.flatMap((r) => r.voters)).size;
	const picks = rows.reduce((n, r) => n + r.count, 0);
	const exact = rows.map((r) => (voters ? (r.count * 100) / voters : 0));
	let shares: number[];
	if (voters && picks === voters) {
		// Everyone picked exactly one option: hand the leftover points to the largest remainders.
		shares = exact.map(Math.floor);
		let left = 100 - shares.reduce((a, b) => a + b, 0);
		const order = exact
			.map((e, i) => ({ i, rem: e - Math.floor(e) }))
			.sort((a, b) => b.rem - a.rem || a.i - b.i);
		for (const { i } of order) {
			if (left-- <= 0) break;
			shares[i]++;
		}
	} else {
		// Multi-choice: a voter counts under each pick, so the total can pass 100.
		shares = exact.map(Math.round);
	}
	return rows.map((r, i) => ({
		key: r.key,
		label: r.label,
		share: shares[i],
		mine: me !== null && r.voters.includes(me)
	}));
}
