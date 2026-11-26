// A post's edit history (quick wins §4). dmart's own history can't be opened to readers (only the
// global admin reads it, and it keeps the text of soft-deleted posts), so the forum keeps the
// earlier versions itself, in the post's body: `revisions`, oldest first, at most MAX_REVISIONS.
// Only the title (a thread's) and the text are versioned: tags, custom fields and the poll are
// not. The body is member-written (an author can rewrite their own revisions through the API),
// so what is read is checked here and nothing in it is trusted. Pure.
import { hasChanges, lineDiff, splitLines, type DiffLine } from '$lib/lineDiff';
import type { PostRevision, Reply, Thread } from './types';
import type { WikiEdit } from './wiki';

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

/**
 * The post's `edited_at` exactly as stored, when it is a valid date; else null (never edited). A
 * wiki edit's is dmart's local time without a zone (model/wiki.ts wikiStamp): kept as written,
 * every reader reads it the way it reads the record that wrote it.
 */
export function editedAtAsStored(post: Thread | Reply): string | null {
	const raw = post.body.edited_at;
	return typeof raw === 'string' && isoInstant(raw) ? raw : null;
}

/** When the post's current version was written: its last edit, else its creation. */
export function currentAt(post: Thread | Reply): string | null {
	return isoInstant(post.body.edited_at) ?? isoInstant(post.createdAt);
}

/**
 * The `revisions` an edit of the title or text writes, in the same patch: the kept ones with the
 * post's current version appended (`at` its last edit, else its creation; `title` on a thread's),
 * the oldest dropped past MAX_REVISIONS. `now` stands in for a post without a valid date.
 */
export function withPreviousVersion(post: Thread | Reply, now: Date = new Date()): PostRevision[] {
	const thread = isThread(post);
	const at = editedAtAsStored(post) ?? currentAt(post) ?? now.toISOString();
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
	/**
	 * Who wrote it, on a post that is or was a wiki: the editor whose wiki edit record vouches for
	 * it (the author's own edits are recorded too), the author for the original; else null (an
	 * edit made before the records, or without one). Always null on any other post (its versions
	 * are all its author's).
	 */
	by: string | null;
	/** A wiki edit's record vouches for it (`by` is that record's owner). */
	wiki: boolean;
}

export interface EditHistory {
	/** The current version, then each kept earlier one, newest first. */
	versions: HistoryVersion[];
	/** MAX_REVISIONS earlier versions are kept, so any older ones are gone. */
	capped: boolean;
}

/** A version as editHistory merges them: from the post's body, or a wiki edit's record. */
interface Merged extends PostRevision {
	/** The record that vouches for it (it wrote this version), if any. */
	by?: WikiEdit;
	/** The post as first written, as a record that replaced it says. */
	original?: true;
}

/** Dates within this many milliseconds are one (dmart's microseconds, read to the millisecond). */
const SAME_MS = 2;
const near = (a: number, b: number) => Math.abs(a - b) <= SAME_MS;

/**
 * The post's versions (`versions`, oldest first, as its body keeps them) with the wiki edit records
 * (model/wiki.ts) that match a version the post really had. A record matches when the version it
 * wrote is one of them: dated by the record's own creation (a wiki edit's `edited_at` is dmart's
 * stamp of its record), with the same text; or the version another matching record replaced: the
 * chain runs back from the post as it is. A record that matches nothing (made without its edit, or
 * by someone who never edited) is left out. A matching record brings back the version it replaced,
 * just before the one it wrote, unless the version there already has that text (the post's own
 * versions win); the post as first written goes first. Of several records claiming one version,
 * dmart's earliest wins. Without records: the versions as they are.
 */
function mergeWikiEdits(
	post: Thread | Reply,
	versions: readonly PostRevision[],
	edits: readonly WikiEdit[]
): { merged: Merged[]; vouched: WikiEdit[] } {
	const merged: Merged[] = versions.map((v) => ({ ...v }));
	const pending = [...edits].sort((a, b) => a.created.getTime() - b.created.getTime());
	const vouched: WikiEdit[] = [];
	for (let found = pending.length > 0; found;) {
		found = false;
		for (const e of pending) {
			if (vouched.includes(e)) continue;
			const t = e.created.getTime();
			const j = merged.findIndex((x) => near(Date.parse(x.at), t) && x.body === e.body);
			if (j < 0) continue;
			const v = merged[j];
			vouched.push(e);
			found = true;
			if (v.by) continue; // an earlier record claimed this version
			v.by = e;
			// the version it replaced: the post as first written, or the one of that date
			const original = e.prevAt === null;
			const before = j > 0 ? merged[j - 1] : null;
			if (before && before.body === e.prev) {
				if (original) before.original = true;
				continue;
			}
			if (original && merged.some((x) => x.original)) continue;
			const at = original ? post.createdAt.toISOString() : isoInstant(e.prevAt);
			if (!at) continue;
			const prev: Merged = { at, body: e.prev, ...(original ? { original: true as const } : {}) };
			// a wiki edit changes the text only: the version it replaced had the same title
			if (v.title !== undefined) prev.title = v.title;
			merged.splice(original ? 0 : j, 0, prev);
		}
	}
	return { merged, vouched };
}

/**
 * What the "Edit history" dialog shows of `post`. `wiki`: the records of its wiki edits
 * (forum/wiki.ts listWikiEdits), on a thread that is or was a wiki: their versions join the kept
 * ones, and each version says who wrote it (HistoryVersion.by).
 */
export function editHistory(post: Thread | Reply, wiki: readonly WikiEdit[] = []): EditHistory {
	const thread = isThread(post);
	const kept = revisionsOf(post.body.revisions, thread);
	const current: PostRevision = {
		at: currentAt(post) ?? new Date(0).toISOString(),
		body: post.body.body,
		...(thread ? { title: post.body.title } : {})
	};
	// oldest first
	const { merged: all, vouched } = mergeWikiEdits(post, [...kept, current], wiki);
	// the oldest kept version is the post as first written unless MAX_REVISIONS were kept, or a
	// wiki edit's record says which one it is
	const capped = kept.length >= MAX_REVISIONS && !all[0]?.original;
	// names only on a post that is or was a wiki (a thread's `wiki` flag is stored once set)
	const named = vouched.length > 0 || (thread && typeof post.body.wiki === 'boolean');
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
		const original = (i === 0 && !capped) || v.original === true;
		return {
			kind: i === all.length - 1 ? 'current' : original ? 'original' : 'earlier',
			// a wiki edit is dated by dmart's record, never by what its writer sent
			at: v.by ? v.by.created : new Date(v.at),
			title,
			titleBefore,
			lines,
			compared: before !== null,
			changed: titleBefore !== null || (before !== null && hasChanges(lines)),
			// a version no record vouches for has no name (it may be an edit made without one), but
			// the original, which only the author wrote
			by: !named ? null : v.by ? v.by.editor : original ? post.owner : null,
			wiki: !!v.by
		};
	});
	return { versions: versions.reverse(), capped };
}
