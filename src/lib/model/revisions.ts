// A post's edit history (quick wins §4). dmart's own history can't be opened to readers (only the
// global admin reads it, and it keeps the text of soft-deleted posts), so the forum keeps the
// earlier versions itself, in the post's body: `revisions`, oldest first, at most MAX_REVISIONS.
// Only the title (a thread's) and the text are versioned: tags, custom fields and the poll are
// not. The body is member-written (an author can rewrite their own revisions through the API),
// so what is read is checked here and nothing in it is trusted. Pure.
import { hasChanges, lineDiff, splitLines, type DiffLine } from '$lib/lineDiff';
import type { PostRevision, Reply, Thread } from './types';

/** How many earlier versions a post keeps: past it, the oldest goes. */
export const MAX_REVISIONS = 10;

// A date and time as toISOString writes them (seconds, milliseconds and the zone optional):
// nothing looser, since Date reads a string like "1" as a year.
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?$/;

/** `v` (such a string, or a Date) as an ISO instant; null when it is not a valid one. */
export function isoInstant(v: unknown): string | null {
	const d = v instanceof Date ? v : typeof v === 'string' && ISO.test(v) ? new Date(v) : null;
	return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

const isThread = (post: Thread | Reply): post is Thread => !('thread' in post);

/**
 * The kept versions of a stored body's `revisions`: objects with a valid `at` and a string `body`
 * (missing reads as '': dmart leaves "" out of what it returns), and `title` a string or missing
 * on a thread's (`withTitle`; a reply's title is ignored). Anything else is skipped. Only the
 * newest MAX_REVISIONS are read, from the end, whatever the stored length.
 */
export function revisionsOf(v: unknown, withTitle: boolean): PostRevision[] {
	if (!Array.isArray(v)) return [];
	const out: PostRevision[] = [];
	for (let i = v.length - 1; i >= 0 && out.length < MAX_REVISIONS; i--) {
		const r: unknown = v[i];
		if (!isObject(r)) continue;
		const at = isoInstant(r.at);
		if (!at) continue;
		if (r.body !== undefined && typeof r.body !== 'string') continue;
		if (withTitle && r.title !== undefined && typeof r.title !== 'string') continue;
		const rev: PostRevision = { at, body: typeof r.body === 'string' ? r.body : '' };
		if (withTitle && typeof r.title === 'string') rev.title = r.title;
		out.push(rev);
	}
	return out.reverse();
}

/** When the post's current version was written: its last edit, else its creation. */
function currentAt(post: Thread | Reply): string | null {
	return isoInstant(post.body.edited_at) ?? isoInstant(post.createdAt);
}

/**
 * The `revisions` an edit of the title or text writes, in the same patch: the kept ones with the
 * post's current version appended (`at` its last edit, else its creation; `title` on a thread's),
 * the oldest dropped past MAX_REVISIONS. `now` stands in for a post without a valid date.
 */
export function withPreviousVersion(post: Thread | Reply, now: Date = new Date()): PostRevision[] {
	const thread = isThread(post);
	const at = currentAt(post) ?? now.toISOString();
	const prev: PostRevision = thread
		? { at, title: post.body.title, body: post.body.body }
		: { at, body: post.body.body };
	return [...revisionsOf(post.body.revisions, thread), prev].slice(-MAX_REVISIONS);
}

/** `current`: the post as it is; `original`: as first posted; `earlier`: any other kept one. */
export type VersionKind = 'current' | 'earlier' | 'original';

export interface HistoryVersion {
	kind: VersionKind;
	at: Date;
	/** A thread's title in this version; null on a reply's, or when it was not kept. */
	title: string | null;
	/** The title of the version before, when this one changed it; else null. */
	titleBefore: string | null;
	/** This version's lines, marked against the version before when `compared`. */
	lines: DiffLine[];
	/** Whether there is a version before to compare with (not for the oldest kept). */
	compared: boolean;
	/** Whether it changed the title or text of the version before. */
	changed: boolean;
}

export interface EditHistory {
	/** The current version, then each kept earlier one, newest first. */
	versions: HistoryVersion[];
	/** MAX_REVISIONS earlier versions are kept, so any older ones are gone. */
	capped: boolean;
}

/** What the "Edit history" dialog shows of `post`. */
export function editHistory(post: Thread | Reply): EditHistory {
	const thread = isThread(post);
	const kept = revisionsOf(post.body.revisions, thread);
	const current: PostRevision = {
		at: currentAt(post) ?? new Date(0).toISOString(),
		body: post.body.body,
		...(thread ? { title: post.body.title } : {})
	};
	const all = [...kept, current]; // oldest first
	const capped = kept.length >= MAX_REVISIONS;
	const versions = all.map((v, i): HistoryVersion => {
		const before = i > 0 ? all[i - 1] : null;
		const lines = before
			? lineDiff(before.body, v.body)
			: splitLines(v.body).map((text) => ({ kind: 'same' as const, text }));
		const title = thread ? (v.title ?? null) : null;
		const titleBefore =
			title !== null && typeof before?.title === 'string' && before.title !== title
				? before.title
				: null;
		return {
			kind: i === all.length - 1 ? 'current' : i === 0 && !capped ? 'original' : 'earlier',
			at: new Date(v.at),
			title,
			titleBefore,
			lines,
			compared: before !== null,
			changed: titleBefore !== null || (before !== null && hasChanges(lines))
		};
	});
	return { versions: versions.reverse(), capped };
}
