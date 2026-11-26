// Scheduled posts (round 2, feature 13), the pure part: what a scheduled thread is, when a
// publish time is fine, and whether the forum's scheduler (the montada_jobs plugin) runs.
// forum/scheduled.ts does the reads and writes.
import type { MontadaStatus } from '$lib/dmart/client';
import { parseDmartDate } from './mappers';
import { isShortname } from './paths';

/** "Publish later" offers times from this far ahead… */
export const SCHEDULE_MIN_MS = 5 * 60_000;
/** …to this far ahead. */
export const SCHEDULE_MAX_MS = 90 * 86_400_000;
/** The plugin runs at least once a minute: a last run older than this means it stopped. */
export const JOBS_FRESH_MS = 3 * 60_000;
const JOBS = 'montada_jobs';

/**
 * Whether scheduled posts work for `space`: montada_jobs is installed for it and on, its last run
 * worked, saw the forum updated (the run read "Update forum"'s marker), and is recent.
 */
export function jobsRunning(s: MontadaStatus | null, space: string): boolean {
	if (!s || s.space !== space) return false;
	const p = s.plugins[JOBS];
	return !!p?.active && !!p.run && p.run.ok && p.run.ready && p.run.ageMs < JOBS_FRESH_MS;
}

export type ScheduleError = 'invalid' | 'too_soon' | 'too_late';

/** Why `at` is no publish time: not a time, sooner than 5 minutes, later than 90 days. */
export function scheduleError(at: Date | null, now: Date = new Date()): ScheduleError | null {
	if (!at || Number.isNaN(at.getTime())) return 'invalid';
	const ahead = at.getTime() - now.getTime();
	if (ahead < SCHEDULE_MIN_MS) return 'too_soon';
	if (ahead > SCHEDULE_MAX_MS) return 'too_late';
	return null;
}

/** A `<input type="datetime-local">` value for `d` in the browser's zone (minutes). */
export function localInputValue(d: Date): string {
	const p = (n: number) => String(n).padStart(2, '0');
	return (
		`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` +
		`T${p(d.getHours())}:${p(d.getMinutes())}`
	);
}

/** A `<input type="datetime-local">` value as a time in the browser's zone; null when empty. */
export function fromLocalInput(v: string): Date | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
	if (!m) return null;
	const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
	return Number.isNaN(d.getTime()) ? null : d;
}

/** Why the plugin could not publish a scheduled thread (plugins/montada/lib/jobs.mjs). */
export type PublishRefusal =
	| 'malformed'
	| 'author_gone'
	| 'author_inactive'
	| 'suspended'
	| 'category_gone'
	| 'post_type'
	| 'not_allowed'
	| 'blocked'
	| 'failed';

const REFUSALS: readonly PublishRefusal[] = [
	'malformed',
	'author_gone',
	'author_inactive',
	'suspended',
	'category_gone',
	'post_type',
	'not_allowed',
	'blocked',
	'failed'
];

export interface ScheduledThread {
	ref: { subpath: string; shortname: string };
	/** Its author: the folder it waits in. */
	author: string;
	category: string;
	schema: string;
	title: string;
	body: string;
	tags: string[];
	publishAt: Date;
	/** Why the plugin could not publish it; null while it waits. */
	failed: PublishRefusal | null;
	createdAt: Date;
}

type Stored = Record<string, unknown>;
const isObject = (v: unknown): v is Stored =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A record under /scheduled/<author>/<category> as the Scheduled page shows it; null for anything
 * else (the jobs account's staging copies have no publish time).
 */
export function toScheduled(rec: {
	subpath: string;
	shortname: string;
	attributes?: unknown;
}): ScheduledThread | null {
	const parts = rec.subpath.split('/').filter(Boolean);
	if (parts.length !== 3 || parts[0] !== 'scheduled') return null;
	if (!isShortname(parts[1]) || !isShortname(parts[2])) return null;
	const a = (rec.attributes ?? {}) as Stored;
	const payload = isObject(a.payload) ? a.payload : {};
	const body = isObject(payload.body) ? payload.body : null;
	const schema = typeof payload.schema_shortname === 'string' ? payload.schema_shortname : '';
	if (!body || !schema.startsWith('thread_') || !Number.isInteger(body.publish_at)) return null;
	const err = body.publish_error;
	return {
		ref: { subpath: `/${parts.join('/')}`, shortname: rec.shortname },
		author: parts[1],
		category: parts[2],
		schema,
		title: typeof body.title === 'string' ? body.title : '',
		body: typeof body.body === 'string' ? body.body : '',
		tags: Array.isArray(body.tags)
			? body.tags.filter((t): t is string => typeof t === 'string')
			: [],
		publishAt: new Date(body.publish_at as number),
		failed:
			body.publish_failed === true
				? REFUSALS.includes(err as PublishRefusal)
					? (err as PublishRefusal)
					: 'failed'
				: null,
		createdAt: parseDmartDate(typeof a.created_at === 'string' ? a.created_at : '')
	};
}
