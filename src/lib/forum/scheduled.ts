// Scheduled posts (round 2, feature 13). "Publish later" in the new-thread form keeps the thread
// in its author's own folder, /scheduled/<author>/<category> (only it and the forum's jobs
// account read it), with its publish time in the body (`publish_at`, epoch ms). Montada's
// montada_jobs dmart plugin publishes it once due (plugins/montada/lib/jobs.mjs): a fresh copy,
// pictures included, given to its author and moved into the category (into the approval queue
// while the author's posts wait for review), so it is dated, listed and fed by its publish time.
// The author's Scheduled page lists them: change the time, edit, publish now (the time set to
// now: the plugin wakes on the write), delete. One the plugin could not publish shows why.
// All of it only while the plugin runs for this forum (its last run, as montada_api's status
// reports it) and "Update forum" has added scheduled posts (the run says so: it read the marker).
import { getConfig } from '$lib/config';
import { montadaStatus, patch, query, remove } from '$lib/dmart/client';
import { SUB, isShortname, scheduledPath } from '$lib/model/paths';
import { jobsRunning, toScheduled, type ScheduledThread } from '$lib/model/schedule';
import { cached, invalidate, type Cached } from '$lib/state/cache.svelte';
import { replacePlaceholders, uploadPending } from './media';
import { normalizeTags } from './posting';

export {
	SCHEDULE_MAX_MS,
	SCHEDULE_MIN_MS,
	fromLocalInput,
	jobsRunning,
	localInputValue,
	scheduleError,
	toScheduled,
	type PublishRefusal,
	type ScheduleError,
	type ScheduledThread
} from '$lib/model/schedule';

/** A member's scheduled threads read at once. */
export const SCHEDULED_MAX = 100;

/** jobsRunning for this forum, from montada_api's status (members only; false on any failure). */
export async function probeJobs(): Promise<boolean> {
	return jobsRunning(await montadaStatus(), getConfig().space);
}

/** probeJobs through the shared cache (a minute old at most). */
export function cachedJobs(): Cached<boolean> {
	return cached('scheduled:jobs', [], probeJobs, { maxAgeMs: 60_000 });
}

/** `user`'s scheduled threads, soonest first. */
export async function listScheduled(user: string): Promise<ScheduledThread[]> {
	if (!isShortname(user)) return [];
	const { records } = await query({
		type: 'search',
		subpath: scheduledPath(user),
		filter_types: ['content'],
		sort_by: 'payload.body.publish_at',
		sort_type: 'ascending',
		retrieve_json_payload: true,
		limit: SCHEDULED_MAX
	});
	return records
		.map(toScheduled)
		.filter((s): s is ScheduledThread => s !== null && s.author === user);
}

/** listScheduled through the shared cache (tagged with the member's /scheduled folder). */
export function cachedScheduled(user: string): Cached<ScheduledThread[]> {
	return cached(`scheduled:${user}`, [scheduledPath(user)], () => listScheduled(user));
}

async function patchSchedule(s: ScheduledThread, body: Record<string, unknown>): Promise<void> {
	await patch('content', s.ref.subpath, s.ref.shortname, {
		payload: { content_type: 'json', body }
	});
	invalidate(s.ref.subpath);
}

/** Sets a new publish time (one that failed waits again). */
export async function reschedule(s: ScheduledThread, at: Date): Promise<void> {
	await patchSchedule(s, { publish_at: at.getTime(), publish_failed: null, publish_error: null });
}

/**
 * Publishes it as soon as the plugin can: its time set to a minute ago (a browser clock a little
 * ahead of the server's must not keep it waiting), a write that wakes the plugin.
 */
export async function publishNow(s: ScheduledThread, now: Date = new Date()): Promise<void> {
	await patchSchedule(s, {
		publish_at: Math.max(0, now.getTime() - 60_000),
		publish_failed: null,
		publish_error: null
	});
}

/**
 * Edits a scheduled thread's title, text and tags: pictures added in the editor are uploaded to
 * it first (as a new post's are). Not a published post's edit: no kept version, no edited mark.
 * Resolves with the file names that could not be uploaded.
 */
export async function editScheduled(
	s: ScheduledThread,
	changes: { title: string; body: string; tags: readonly string[] },
	files: readonly File[] = []
): Promise<string[]> {
	const up = await uploadPending(s.ref, changes.body, files);
	await patchSchedule(s, {
		title: changes.title.trim(),
		body: replacePlaceholders(changes.body, up.urls),
		tags: normalizeTags(changes.tags)
	});
	return up.failed;
}

/** Deletes it (its pictures go with it). */
export async function deleteScheduled(s: ScheduledThread): Promise<void> {
	await remove('content', s.ref.subpath, s.ref.shortname);
	invalidate(s.ref.subpath);
	invalidate(SUB.scheduled);
}
