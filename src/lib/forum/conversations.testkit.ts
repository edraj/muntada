/**
 * Shared fixtures for the side-conversation unit tests (not a test file: vitest's unit project
 * only collects `*.test.ts`). Import these instead of redefining them.
 */
import type { Reply, IndexedReply } from '$lib/model/types';

/** Minute `min` past 09:00 UTC on 2026-11-18: a fixed, ordered clock for fixtures. */
export const at = (min: number): Date => new Date(Date.UTC(2026, 10, 18, 9, min));

/** An index row: `parent` null is a main reply; `min` sets its time (see `at`). */
export const r = (
	shortname: string,
	parent: string | null,
	min: number,
	owner = 'carol',
	deleted = false
): IndexedReply => ({ shortname, parent, owner, createdAt: at(min), deleted });

/** A full `Reply` of thread `/c/pub/general/t1`, at minute `min` (see `at`). */
export const reply = (
	shortname: string,
	parent: string | null,
	min: number,
	owner = 'carol',
	deleted = false
): Reply => ({
	uuid: '',
	ref: { subpath: '/c/pub/general/t1', shortname },
	shortname,
	thread: { subpath: '/c/pub/general', shortname: 't1' },
	owner,
	createdAt: at(min),
	updatedAt: at(min),
	body: { body: `text of ${shortname}`, quote_of: null, parent, deleted, edited_at: null }
});

/** A dmart reply record (full form, as a query without `jq_filter` returns it). */
export const rec = (
	shortname: string,
	parent: string | null | undefined,
	created: string,
	owner = 'bob',
	deleted = false
) => ({
	resource_type: 'content',
	uuid: shortname,
	shortname,
	subpath: 'c/pub/qa/q1',
	attributes: {
		is_active: true,
		owner_shortname: owner,
		created_at: created,
		updated_at: created,
		payload: {
			content_type: 'json',
			schema_shortname: 'reply',
			body: { body: 'hi', ...(parent === undefined ? {} : { parent }), deleted }
		}
	}
});
