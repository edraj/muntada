// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';
import {
	DUE_PAGE,
	DUE_SCAN,
	MAX_ATTEMPTS,
	RETRY_MS,
	SUSPENSIONS_PAGE,
	TICK_MS,
	concernsJobs,
	createJobs,
	createRest,
	holdsForeign,
	isDue,
	mayStart,
	mentionShortname,
	mentionsIn,
	nextRunIn,
	planPublish,
	plugin,
	publishedBody,
	restoredRoles,
	scheduledPlace,
	unsuspendLog,
	waitsForReview
} from './jobs.mjs';

const S = 'montada';
const NOW = Date.parse('2026-12-09T10:00:00Z');
const ROLE = 'rabcd1234';

describe('what is due', () => {
	it('a scheduled thread sits in /scheduled/<author>/<category>, never the jobs folder', () => {
		expect(scheduledPlace('/scheduled/alice/general', S)).toEqual({
			author: 'alice',
			category: 'general'
		});
		expect(scheduledPlace('scheduled/alice/general/', S)).toEqual({
			author: 'alice',
			category: 'general'
		});
		expect(scheduledPlace('/scheduled/montada_jobs/alice', S)).toBeNull();
		expect(scheduledPlace('/scheduled/alice', S)).toBeNull();
		expect(scheduledPlace('/scheduled/alice/general/t1', S)).toBeNull();
		expect(scheduledPlace('/pending/alice/general', S)).toBeNull();
		expect(scheduledPlace('/scheduled/a b/general', S)).toBeNull();
	});

	it('is due once its time has come, unless marked failed (the clock is injected)', () => {
		expect(isDue({ publish_at: NOW }, NOW)).toBe(true);
		expect(isDue({ publish_at: NOW - 1 }, NOW)).toBe(true);
		expect(isDue({ publish_at: NOW + 1 }, NOW)).toBe(false);
		expect(isDue({ publish_at: NOW - 1, publish_failed: true }, NOW)).toBe(false);
		expect(isDue({ publish_at: String(NOW - 1) }, NOW)).toBe(false);
		expect(isDue({}, NOW)).toBe(false);
		expect(isDue(null, NOW)).toBe(false);
	});

	it('the published copy carries no schedule', () => {
		expect(
			publishedBody({
				title: 'T',
				body: 'B',
				publish_at: NOW,
				publish_failed: true,
				publish_error: 'x',
				poll: null
			})
		).toEqual({ title: 'T', body: 'B', poll: null, fields: {} });
		// what the schema requires and dmart left out of its answer (an empty `fields`) is put back
		expect(publishedBody({ title: 'T', body: 'B', fields: { a: 1 } })).toEqual({
			title: 'T',
			body: 'B',
			fields: { a: 1 }
		});
		expect(publishedBody({ publish_at: 1 })).toEqual({ title: '', body: '', fields: {} });
	});

	it('the next run: at the tick, or just after something due before it', () => {
		expect(nextRunIn(NOW, [])).toBe(TICK_MS);
		expect(nextRunIn(NOW, [null, undefined])).toBe(TICK_MS);
		expect(nextRunIn(NOW, [NOW + 10_000])).toBe(10_250);
		expect(nextRunIn(NOW, [NOW + 10_000, NOW + 5_000, null])).toBe(5_250);
		expect(nextRunIn(NOW, [NOW - 5_000])).toBe(250);
		expect(nextRunIn(NOW, [NOW + 10 * TICK_MS])).toBe(TICK_MS);
	});
});

describe('who may publish where', () => {
	const cat = { tier: 'pub', post_types: ['discussion', 'question'] };
	const member = { is_active: true, roles: ['montada_member'] };
	const plan = (o: Record<string, unknown> = {}) =>
		planPublish({
			space: S,
			author: 'alice',
			categoryKey: 'general',
			schema: 'thread_discussion',
			account: member,
			category: cat,
			settings: { features: {} },
			...o
		} as any);

	it('a member’s thread goes into its category', () => {
		expect(plan()).toEqual({ dest: '/c/pub/general', queued: false });
	});

	it('refuses, saying why: the account, the category, the post type, the power to start', () => {
		expect(plan({ account: null })).toEqual({ refused: 'author_gone' });
		expect(plan({ account: { ...member, is_active: false } })).toEqual({
			refused: 'author_inactive'
		});
		expect(plan({ account: { is_active: true, roles: ['montada_suspended'] } })).toEqual({
			refused: 'suspended'
		});
		expect(plan({ category: null })).toEqual({ refused: 'category_gone' });
		expect(plan({ category: { tier: 'nope' } })).toEqual({ refused: 'category_gone' });
		expect(plan({ schema: 'thread_event' })).toEqual({ refused: 'post_type' });
		expect(plan({ schema: 'reply' })).toEqual({ refused: 'malformed' });
		// staff start threads in pubreply; a member no longer may
		expect(plan({ category: { tier: 'pubreply', post_types: [] } })).toEqual({
			refused: 'not_allowed'
		});
		// a category with no post types listed takes any
		expect(plan({ category: { tier: 'mem', post_types: [] } })).toEqual({
			dest: '/c/mem/general',
			queued: false
		});
	});

	it('auto-moderation: a blocked word refuses it, a held one sends it to the queue with why', () => {
		expect(plan({ automod: 'blocked' })).toEqual({ refused: 'blocked' });
		expect(plan({ automod: 'words' })).toEqual({
			dest: '/pending/alice/general',
			queued: true,
			held: 'words'
		});
		expect(plan({ automod: 'links' })).toMatchObject({ queued: true, held: 'links' });
		expect(plan({ automod: null })).toEqual({ dest: '/c/pub/general', queued: false });
		// what refuses first still does
		expect(plan({ automod: 'blocked', account: null })).toEqual({ refused: 'author_gone' });
	});

	it('slow mode: a thread going straight into its category waits; the queue and refusals come first', () => {
		expect(plan({ slowLeft: 42 })).toEqual({ dest: '/c/pub/general', queued: false, wait: 42 });
		expect(plan({ slowLeft: 0 })).toEqual({ dest: '/c/pub/general', queued: false });
		expect(plan({ slowLeft: 42, automod: 'words' })).toMatchObject({ queued: true });
		expect(plan({ slowLeft: 42, settings: { features: { review_new: true } } })).toEqual({
			dest: '/pending/alice/general',
			queued: true
		});
		expect(plan({ slowLeft: 42, account: null })).toEqual({ refused: 'author_gone' });
	});

	it('the approval queue: a plain, untrusted member’s thread goes to /pending', () => {
		const queue = { features: { review_new: true } };
		expect(plan({ settings: queue })).toEqual({ dest: '/pending/alice/general', queued: true });
		expect(
			plan({ settings: queue, account: { roles: ['montada_member', 'montada_trusted'] } })
		).toEqual({ dest: '/c/pub/general', queued: false });
		expect(
			plan({ settings: queue, account: { roles: ['montada_member', 'montada_moderator'] } })
		).toEqual({ dest: '/c/pub/general', queued: false });
	});

	it('a custom role with Start lets a member start (and skip the queue) where the tier would not', () => {
		const settings = {
			features: { review_new: true },
			custom_roles: [{ key: ROLE, applied: { general: 'start' } }]
		};
		const account = { roles: ['montada_member', `montada_cr_${ROLE}`] };
		const staffOnly = { tier: 'pubstaff', post_types: [] };
		expect(plan({ settings, account, category: staffOnly })).toEqual({
			dest: '/c/pubstaff/general',
			queued: false
		});
		// retired, or only Reply: no
		const retired = {
			...settings,
			custom_roles: [{ key: ROLE, applied: { general: 'start' }, retired: true }]
		};
		expect(plan({ settings: retired, account, category: staffOnly })).toEqual({
			refused: 'not_allowed'
		});
		expect(
			mayStart({
				roles: account.roles,
				space: S,
				tier: 'pubstaff',
				category: 'general',
				customRoles: [{ key: ROLE, retired: false, applied: { general: 'reply' } }]
			})
		).toBe(false);
		// the private tier: admins and held roles only
		expect(
			mayStart({
				roles: ['montada_moderator'],
				space: S,
				tier: 'priv',
				category: 'x',
				customRoles: []
			})
		).toBe(false);
		expect(
			mayStart({ roles: ['montada_admin'], space: S, tier: 'priv', category: 'x', customRoles: [] })
		).toBe(true);
	});

	it('waitsForReview mirrors the app’s', () => {
		const base = { space: S, category: 'general', customRoles: [] };
		const on = { features: { review_new: true } };
		expect(waitsForReview({ ...base, settings: on, roles: ['montada_member'] })).toBe(true);
		expect(waitsForReview({ ...base, settings: {}, roles: ['montada_member'] })).toBe(false);
		expect(waitsForReview({ ...base, settings: on, roles: ['montada_admin'] })).toBe(false);
	});
});

describe('lifting a suspension', () => {
	it('gives the forum roles back (suspensions.ts restoredRoles), nothing else', () => {
		expect(
			restoredRoles(
				['montada_suspended', 'logged_in'],
				[
					'montada_member',
					'montada_moderator',
					`montada_cr_${ROLE}`,
					'other_admin',
					'montada_cr_rgone0000'
				],
				S,
				[ROLE]
			)
		).toEqual(['logged_in', 'montada_member', 'montada_moderator', `montada_cr_${ROLE}`]);
		expect(restoredRoles(['montada_suspended'], [], S, [])).toEqual(['montada_member']);
	});

	it('leaves an account holding roles from outside the forum alone', () => {
		expect(holdsForeign({ roles: ['montada_suspended'], groups: [] }, S, [])).toBe(false);
		expect(holdsForeign({ roles: ['montada_suspended', 'other_admin'], groups: [] }, S, [])).toBe(
			true
		);
		expect(holdsForeign({ roles: [`montada_cr_${ROLE}`], groups: [] }, S, [])).toBe(true);
		expect(holdsForeign({ roles: [`montada_cr_${ROLE}`], groups: [] }, S, [ROLE])).toBe(false);
		expect(holdsForeign({ roles: [], groups: ['g'] }, S, [])).toBe(true);
	});

	it('logs it as an admin’s lift with `expired`', () => {
		expect(unsuspendLog('bob')).toEqual({
			action: 'unsuspend',
			member: 'bob',
			target: null,
			title: '',
			category: null,
			reason: '',
			detail: { expired: true },
			private: false
		});
	});
});

describe('mentions', () => {
	it('names the people a post mentions, outside code', () => {
		expect(mentionsIn('hi @bob and @carol_2, `@code` and a@b.co\n```\n@fenced\n```\n@bob')).toEqual(
			['bob', 'carol_2']
		);
		expect(mentionsIn(null)).toEqual([]);
	});
});

describe('the hook', () => {
	it('wakes the jobs for a member’s scheduled thread or a suspension record, never their own writes', () => {
		const e = (o: Record<string, unknown>) => ({
			space_name: S,
			user_shortname: 'alice',
			subpath: '/scheduled/alice/general',
			...o
		});
		expect(concernsJobs(e({}), S)).toBe(true);
		expect(concernsJobs(e({ subpath: '/standing/bob' }), S)).toBe(true);
		expect(concernsJobs(e({ subpath: '/c/pub/general' }), S)).toBe(false);
		expect(concernsJobs(e({ user_shortname: 'montada_jobs' }), S)).toBe(false);
		expect(concernsJobs(e({ subpath: '/scheduled/montada_jobs/alice' }), S)).toBe(false);
		expect(concernsJobs(e({ space_name: 'other' }), S)).toBe(false);
	});

	it('always answers ok (an after-hook that never fails a delivery)', async () => {
		expect(await plugin.hook!({ space_name: S }, { space: S })).toEqual({ status: 'ok' });
		expect(plugin.failed!(new Error('x'), 'hook')).toEqual({ status: 'ok' });
	});
});

/* ------------------------------------------------------------------ the runs */

type Call = { op: string; args: any[] };

/**
 * A fake of createRest's client over an in-memory forum. `entries` by `<subpath>/<shortname>`;
 * `due` answers the due query, `upcoming` the next-publish query, `standing` the suspensions'
 * (both paged by offset and limit, without what was deleted since, nor a due record marked
 * failed since). A create of a name that exists is refused as dmart does.
 */
function fakeRest(o: {
	entries?: Record<string, any>;
	due?: any[];
	upcoming?: any[];
	standing?: any[];
	account?: (u: string) => any;
	fail?: (op: string, rec: any) => any;
	/** the author's newest post in a category (slow mode's query) */
	recent?: (q: any) => any[];
}) {
	const calls: Call[] = [];
	const entries = { ...(o.entries ?? {}) };
	const deleted = new Set<string>();
	const ok = (extra: Record<string, unknown> = {}) => ({ status: 'success', http: 200, ...extra });
	const at = (r: any, shortname = r.shortname) =>
		`/${String(r.subpath).replace(/^\/+/, '')}/${shortname}`;
	const paged = (list: any[], q: any) =>
		list.slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? list.length));
	const rest = {
		signedIn: true,
		calls,
		entries,
		async query(q: any, space?: string) {
			calls.push({ op: 'query', args: [q, space] });
			if (space === 'management') {
				const a = o.account?.(q.filter_shortnames[0]);
				return ok({ records: a ? [{ shortname: q.filter_shortnames[0], attributes: a }] : [] });
			}
			if (q.subpath === '/standing')
				return ok({
					records: paged(
						(o.standing ?? []).filter((r) => !deleted.has(at(r, 'suspension'))),
						q
					)
				});
			if (q.subpath === '/scheduled/montada_jobs') {
				// the staging folder: what is in it now
				const records = Object.keys(entries)
					.filter((k) => k.startsWith('/scheduled/montada_jobs/'))
					.map((k) => {
						const i = k.lastIndexOf('/');
						return { subpath: k.slice(1, i), shortname: k.slice(i + 1) };
					});
				return ok({ records });
			}
			if (String(q.search).startsWith(`@payload.body.publish_at:[0 `))
				return ok({
					records: paged(
						(o.due ?? []).filter(
							(r) => !deleted.has(at(r)) && entries[at(r)]?.payload?.body?.publish_failed !== true
						),
						q
					)
				});
			if (q.sort_by === 'created_at' && String(q.search).startsWith('@owner_shortname:'))
				return ok({ records: o.recent?.(q) ?? [] });
			return ok({ records: o.upcoming ?? [] });
		},
		async request(type: string, rec: any, space?: string) {
			calls.push({ op: type, args: [rec, space] });
			const failed = o.fail?.(type, rec);
			if (failed) return failed;
			const key = `${rec.subpath}/${rec.shortname}`;
			if (type === 'create' && rec.shortname !== 'auto' && entries[key])
				return {
					status: 'failed',
					error: { info: [{ failed: [{ error: 'entry exists', error_code: 400 }] }] }
				};
			if (type === 'create' && rec.shortname !== 'auto') {
				deleted.delete(key);
				entries[key] = {
					shortname: rec.shortname,
					owner_shortname: 'montada_jobs',
					...rec.attributes
				};
			}
			if (type === 'patch' && entries[key])
				entries[key] = {
					...entries[key],
					payload: {
						...entries[key].payload,
						body: { ...entries[key].payload?.body, ...rec.attributes.payload?.body }
					}
				};
			if (type === 'assign' && entries[key])
				entries[key].owner_shortname = rec.attributes.owner_shortname;
			if (type === 'move') {
				const to = `${rec.attributes.dest_subpath}/${rec.attributes.dest_shortname}`;
				entries[to] = entries[key];
				delete entries[key];
				deleted.add(key);
			}
			if (type === 'delete') {
				delete entries[key];
				deleted.add(key);
			}
			return ok();
		},
		async entry(_rt: string, subpath: string, shortname: string) {
			calls.push({ op: 'entry', args: [subpath, shortname] });
			return entries[`${subpath}/${shortname}`] ?? null;
		},
		async download(subpath: string, file: string) {
			calls.push({ op: 'download', args: [subpath, file] });
			return { bytes: new Uint8Array([1, 2, 3]), type: 'image/png' };
		},
		async upload(subpath: string, shortname: string, _f: unknown, ext: string) {
			calls.push({ op: 'upload', args: [subpath, shortname, ext] });
			// the attachment hangs under its post, as dmart lists it with the post
			const parent = entries[subpath];
			if (parent)
				parent.attachments = {
					media: [...(parent.attachments?.media ?? []), { shortname }]
				};
			return ok();
		}
	};
	return rest;
}

const forumSettings = { shortname: 'forum', payload: { body: { features: {} } } };
const ready = {
	'/settings/forum': forumSettings,
	'/settings/scheduled_ready': { shortname: 'scheduled_ready' }
};

/** A scheduled thread as the due query lists it, and as an entry (with a picture). */
function scheduled(o: { publishAt?: number; owner?: string; name?: string } = {}) {
	const name = o.name ?? 'abc123';
	const body = {
		title: 'Hello',
		body: 'Hi @bob ![p](x)',
		tags: [],
		publish_at: o.publishAt ?? NOW - 1000
	};
	const attributes = {
		owner_shortname: o.owner ?? 'alice',
		payload: { content_type: 'json', schema_shortname: 'thread_discussion', body }
	};
	return {
		rec: { subpath: 'scheduled/alice/general', shortname: name, attributes },
		entry: {
			shortname: name,
			uuid: `5c4ed01e-0000-4000-8000-${name.padStart(12, '0')}`,
			...attributes,
			attachments: {
				media: [{ shortname: 'pic1', attributes: { payload: { body: 'pic1.png' } } }]
			}
		}
	};
}

const general = {
	shortname: 'general',
	payload: { body: { tier: 'pub', post_types: ['discussion'] } }
};

describe('a run', () => {
	it('does nothing but say so until "Update forum" has added scheduled posts', async () => {
		const rest = fakeRest({ entries: { '/settings/forum': forumSettings } });
		const states: any[] = [];
		const jobs = createJobs({
			space: S,
			rest: rest as any,
			now: () => NOW,
			log: () => {},
			writeState: (s) => states.push(s)
		});
		const { state, nextIn } = await jobs.run();
		expect(state).toMatchObject({ ok: true, ready: false, published: 0, lifted: 0 });
		expect(states).toEqual([state]);
		expect(nextIn).toBe(TICK_MS);
		expect(rest.calls.some((c) => c.op === 'move' || c.op === 'query')).toBe(false);
	});

	it('publishes a due thread: a fresh copy, its picture, its author, into its category; then the original goes', async () => {
		const s = scheduled();
		const rest = fakeRest({
			entries: {
				...ready,
				'/categories/general': general,
				'/scheduled/alice/general/abc123': s.entry,
				'/profiles/bob/profile': { shortname: 'profile' }
			},
			due: [s.rec],
			upcoming: [{ attributes: { payload: { body: { publish_at: NOW + 20_000 } } } }],
			account: () => ({ is_active: true, roles: ['montada_member'] })
		});
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		const { state, nextIn } = await jobs.run();
		expect(state).toMatchObject({ ok: true, ready: true, published: 1, queued: 0, refused: 0 });
		// the next publish time is before the tick: the next run waits for it
		expect(nextIn).toBe(20_250);

		const writes = rest.calls.filter((c) => !['entry', 'query', 'download'].includes(c.op));
		// the mentions are told before the original goes (while it is there, a run finishes it)
		expect(writes.map((c) => c.op)).toEqual([
			'delete',
			'create',
			'upload',
			'assign',
			'move',
			'create',
			'delete'
		]);
		const [clear, stage, up, assign, move, mention, del] = writes;
		// no old copy is ever published: whatever the staging folder holds under that name goes first
		expect(clear.args[0]).toMatchObject({
			subpath: '/scheduled/montada_jobs/alice',
			shortname: 'abc123'
		});
		expect(stage.args[0]).toMatchObject({
			subpath: '/scheduled/montada_jobs/alice',
			shortname: 'abc123',
			attributes: {
				payload: {
					schema_shortname: 'thread_discussion',
					body: { title: 'Hello', body: 'Hi @bob ![p](x)', tags: [] }
				}
			}
		});
		expect(stage.args[0].attributes.payload.body).not.toHaveProperty('publish_at');
		expect(up.args).toEqual(['/scheduled/montada_jobs/alice/abc123', 'pic1', 'png']);
		expect(rest.calls.find((c) => c.op === 'download')!.args).toEqual([
			'/scheduled/alice/general/abc123',
			'pic1.png'
		]);
		expect(assign.args[0].attributes).toEqual({ owner_shortname: 'alice' });
		expect(move.args[0].attributes).toEqual({
			src_subpath: '/scheduled/montada_jobs/alice',
			src_shortname: 'abc123',
			dest_subpath: '/c/pub/general',
			dest_shortname: 'abc123'
		});
		expect(del.args[0]).toMatchObject({ subpath: '/scheduled/alice/general', shortname: 'abc123' });
		expect(mention.args[0]).toMatchObject({
			subpath: '/notifications/bob',
			// named after the scheduled thread: telling again finds it written
			shortname: mentionShortname(s.entry.uuid),
			attributes: {
				payload: {
					body: {
						kind: 'moderation',
						action: 'published_mention',
						target: { subpath: '/c/pub/general', shortname: 'abc123' }
					}
				}
			}
		});
		expect(rest.entries['/c/pub/general/abc123'].owner_shortname).toBe('alice');
	});

	it('sends a newcomer’s due thread to the approval queue, telling no one yet', async () => {
		const s = scheduled();
		const rest = fakeRest({
			entries: {
				...ready,
				'/settings/forum': { payload: { body: { features: { review_new: true } } } },
				'/categories/general': general,
				'/scheduled/alice/general/abc123': s.entry
			},
			due: [s.rec],
			account: () => ({ is_active: true, roles: ['montada_member'] })
		});
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		expect((await jobs.run()).state).toMatchObject({ queued: 1, published: 0 });
		const move = rest.calls.find((c) => c.op === 'move')!;
		expect(move.args[0].attributes.dest_subpath).toBe('/pending/alice/general');
		expect(
			rest.calls.some((c) => c.op === 'create' && c.args[0].subpath.startsWith('/notifications'))
		).toBe(false);
	});

	it('holds a thread back while its category’s slow mode says it is too soon, never failing it', async () => {
		const s = scheduled();
		/** dmart's created_at: the host's local time, naive */
		const local = (ms: number) => {
			const d = new Date(ms);
			const p = (n: number, w = 2) => String(n).padStart(w, '0');
			return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.000000`;
		};
		const slowGeneral = {
			shortname: 'general',
			payload: { body: { tier: 'pub', post_types: ['discussion'], slow_mode_seconds: 60 } }
		};
		const queries: any[] = [];
		const world = (o: { lastAgo: number | null; marker?: boolean; roles?: string[] }) =>
			fakeRest({
				entries: {
					...ready,
					...(o.marker === false ? {} : { '/settings/slow_mode_ready': { shortname: 'x' } }),
					'/categories/general': slowGeneral,
					'/scheduled/alice/general/abc123': s.entry
				},
				due: [s.rec],
				account: () => ({ is_active: true, roles: o.roles ?? ['montada_member'] }),
				recent: (q) => {
					queries.push(q);
					return o.lastAgo === null ? [] : [{ attributes: { created_at: local(NOW - o.lastAgo) } }];
				}
			});
		// posted 20 s ago in a category of one post a minute: it waits, and the next run is due
		// when it may go (40 s on)
		const rest = world({ lastAgo: 20_000 });
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		const r = await jobs.run();
		expect(r.state).toMatchObject({ published: 0, queued: 0, refused: 0 });
		expect(r.nextIn).toBeGreaterThanOrEqual(40_000);
		expect(r.nextIn).toBeLessThan(41_000);
		expect(rest.calls.some((c) => ['move', 'patch', 'create'].includes(c.op))).toBe(false);
		expect(queries[0]).toMatchObject({
			subpath: '/c/pub/general',
			sort_type: 'descending',
			limit: 1
		});
		expect(queries[0].search).toBe(
			`@owner_shortname:alice @created_at:[${NOW - 60_000} 32503679999000]`
		);
		// nothing of theirs within the minute, staff, or before "Update forum": it goes
		for (const w of [
			{ lastAgo: null },
			{ lastAgo: 20_000, roles: ['montada_moderator'] },
			{ lastAgo: 20_000, marker: false }
		]) {
			const free = world(w);
			const run = createJobs({ space: S, rest: free as any, now: () => NOW, log: () => {} });
			expect((await run.run()).state).toMatchObject({ published: 1 });
		}
	});

	it('marks a thread it may not publish, saying why, and publishes nothing', async () => {
		const s = scheduled();
		const rest = fakeRest({
			entries: { ...ready, '/scheduled/alice/general/abc123': s.entry },
			due: [s.rec],
			account: () => ({ is_active: true, roles: ['montada_member'] })
		});
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		expect((await jobs.run()).state).toMatchObject({ refused: 1, published: 0 });
		const writes = rest.calls.filter((c) => !['entry', 'query'].includes(c.op));
		expect(writes).toEqual([
			{
				op: 'patch',
				args: [
					{
						resource_type: 'content',
						subpath: '/scheduled/alice/general',
						shortname: 'abc123',
						attributes: {
							payload: {
								content_type: 'json',
								body: { publish_failed: true, publish_error: 'category_gone' }
							}
						}
					},
					undefined
				]
			}
		]);
	});

	it('a record whose owner is not its folder’s member is marked malformed', async () => {
		const s = scheduled({ owner: 'mallory' });
		const rest = fakeRest({
			entries: { ...ready, '/scheduled/alice/general/abc123': s.entry },
			due: [s.rec]
		});
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		await jobs.run();
		const patch = rest.calls.find((c) => c.op === 'patch')!;
		expect(patch.args[0].attributes.payload.body.publish_error).toBe('malformed');
	});

	it('a failed attempt leaves no copy behind; the next stages afresh from the author’s latest text', async () => {
		const s = scheduled();
		let failMove = true;
		const rest = fakeRest({
			entries: {
				...ready,
				'/categories/general': general,
				'/scheduled/alice/general/abc123': s.entry
			},
			due: [s.rec],
			account: () => ({ is_active: true, roles: ['montada_member'] }),
			fail: (op) =>
				op === 'move' && failMove ? { status: 'failed', error: { message: 'boom' } } : null
		});
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		expect((await jobs.run()).state).toMatchObject({ ok: true, published: 0, refused: 0 });
		expect(rest.entries['/scheduled/montada_jobs/alice/abc123']).toBeUndefined();
		// the author edits it before the next run: that is what is published
		s.entry.payload.body.title = 'Hello again';
		failMove = false;
		expect((await jobs.run()).state).toMatchObject({ published: 1 });
		expect(rest.entries['/c/pub/general/abc123'].payload.body.title).toBe('Hello again');
		expect(rest.entries['/scheduled/alice/general/abc123']).toBeUndefined();
	});

	it('an old copy in the staging folder is cleared, never published', async () => {
		const s = scheduled();
		const rest = fakeRest({
			entries: {
				...ready,
				'/categories/general': general,
				'/scheduled/alice/general/abc123': s.entry,
				'/scheduled/montada_jobs/alice/abc123': {
					shortname: 'abc123',
					owner_shortname: 'alice',
					payload: { body: { title: 'Stale' } }
				},
				'/scheduled/montada_jobs/alice/orphan1': { shortname: 'orphan1' }
			},
			due: [s.rec],
			account: () => ({ is_active: true, roles: ['montada_member'] })
		});
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		expect((await jobs.run()).state).toMatchObject({ published: 1 });
		expect(rest.entries['/c/pub/general/abc123'].payload.body.title).toBe('Hello');
		expect(
			Object.keys(rest.entries).filter((k) => k.startsWith('/scheduled/montada_jobs/'))
		).toEqual([]);
	});

	it('a thread an earlier run moved into place is finished: its mentions told, its original gone', async () => {
		// the move landed and its answer was lost (or the run stopped there): no one was told yet
		const s = scheduled();
		const rest = fakeRest({
			entries: {
				...ready,
				'/categories/general': general,
				'/scheduled/alice/general/abc123': s.entry,
				'/c/pub/general/abc123': { shortname: 'abc123', owner_shortname: 'alice' },
				'/profiles/bob/profile': { shortname: 'profile' }
			},
			due: [s.rec],
			account: () => ({ is_active: true, roles: ['montada_member'] })
		});
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		expect((await jobs.run()).state).toMatchObject({ published: 1 });
		const writes = rest.calls.filter((c) => !['entry', 'query'].includes(c.op));
		expect(writes.map((c) => [c.op, c.args[0].subpath, c.args[0].shortname])).toEqual([
			['create', '/notifications/bob', mentionShortname(s.entry.uuid)],
			['delete', '/scheduled/alice/general', 'abc123']
		]);
		expect(writes[0].args[0].attributes.payload.body).toMatchObject({
			action: 'published_mention',
			target: { subpath: '/c/pub/general', shortname: 'abc123' }
		});
	});

	it('one an earlier run told of and stopped before its original went tells no one twice', async () => {
		const s = scheduled();
		const told = `/notifications/bob/${mentionShortname(s.entry.uuid)}`;
		const logs: string[] = [];
		const rest = fakeRest({
			entries: {
				...ready,
				'/categories/general': general,
				'/scheduled/alice/general/abc123': s.entry,
				'/c/pub/general/abc123': { shortname: 'abc123', owner_shortname: 'alice' },
				'/profiles/bob/profile': { shortname: 'profile' },
				[told]: { shortname: mentionShortname(s.entry.uuid) }
			},
			due: [s.rec],
			account: () => ({ is_active: true, roles: ['montada_member'] })
		});
		const jobs = createJobs({
			space: S,
			rest: rest as any,
			now: () => NOW,
			log: (l) => logs.push(l)
		});
		expect((await jobs.run()).state).toMatchObject({ published: 1 });
		// dmart refuses the same name again: one notice, and nothing logged as failed
		expect(Object.keys(rest.entries).filter((k) => k.startsWith('/notifications/bob/'))).toEqual([
			told
		]);
		expect(logs.join('\n')).not.toMatch(/mention failed/);
		expect(rest.entries['/scheduled/alice/general/abc123']).toBeUndefined();
	});

	it('a rescheduled thread read again is not due: it waits', async () => {
		const s = scheduled();
		s.entry.payload.body.publish_at = NOW + 3_600_000; // the author moved it on meanwhile
		const rest = fakeRest({
			entries: {
				...ready,
				'/categories/general': general,
				'/scheduled/alice/general/abc123': s.entry
			},
			due: [s.rec],
			account: () => ({ is_active: true, roles: ['montada_member'] })
		});
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		expect((await jobs.run()).state).toMatchObject({ published: 0, refused: 0 });
		expect(rest.calls.filter((c) => !['entry', 'query'].includes(c.op))).toEqual([]);
	});

	it('marks a thread failed once it failed MAX_ATTEMPTS times in a row', async () => {
		const s = scheduled({ name: 'def456' });
		const rest = fakeRest({
			entries: {
				...ready,
				'/categories/general': general,
				'/scheduled/alice/general/def456': s.entry
			},
			due: [s.rec],
			account: () => ({ is_active: true, roles: ['montada_member'] }),
			fail: (op) => (op === 'move' ? { status: 'failed', error: { message: 'boom' } } : null)
		});
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		for (let i = 1; i < MAX_ATTEMPTS; i++) await jobs.run();
		expect(rest.calls.some((c) => c.op === 'patch')).toBe(false);
		expect((await jobs.run()).state).toMatchObject({ refused: 1 });
		const patch = rest.calls.filter((c) => c.op === 'patch').at(-1)!;
		expect(patch.args[0]).toMatchObject({
			subpath: '/scheduled/alice/general',
			shortname: 'def456'
		});
		expect(patch.args[0].attributes.payload.body).toEqual({
			publish_failed: true,
			publish_error: 'failed'
		});
	});

	it('publishes DUE_PAGE threads a run; with more due, the next run comes at once', async () => {
		const all = Array.from({ length: DUE_PAGE + 5 }, (_, i) =>
			scheduled({ name: `p${String(i).padStart(2, '0')}` })
		);
		const rest = fakeRest({
			entries: {
				...ready,
				'/categories/general': general,
				...Object.fromEntries(
					all.map((x) => [`/scheduled/alice/general/${x.rec.shortname}`, x.entry])
				)
			},
			due: all.map((x) => x.rec),
			account: () => ({ is_active: true, roles: ['montada_member'] })
		});
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		const first = await jobs.run();
		expect(first.state).toMatchObject({ published: DUE_PAGE });
		expect(first.nextIn).toBe(250);
		const second = await jobs.run();
		expect(second.state).toMatchObject({ published: 5 });
		expect(second.nextIn).toBe(TICK_MS);
	});

	/** Records a member can write by hand in /scheduled that are no scheduled thread, all due. */
	function junk(n: number) {
		return Array.from({ length: n }, (_, i) => {
			const name = `j${String(i).padStart(3, '0')}`;
			const kind = i % 3;
			const subpath =
				kind === 0
					? 'scheduled/mallory'
					: kind === 1
						? 'scheduled/mallory/general/deeper'
						: 'scheduled/mallory/general';
			// no schema: a time dmart's search finds due though it is no whole number
			const body =
				kind === 2 ? { title: 'x', publish_at: i + 0.5 } : { title: 'x', publish_at: i + 1 };
			const attributes = {
				owner_shortname: 'mallory',
				payload: {
					content_type: 'json',
					...(kind === 2 ? {} : { schema_shortname: 'thread_discussion' }),
					body
				}
			};
			return {
				rec: { subpath, shortname: name, attributes },
				key: `/${subpath}/${name}`,
				entry: { shortname: name, ...attributes }
			};
		});
	}

	it('marks what is no scheduled thread, and reads on past what it can’t mark', async () => {
		const bad = junk(25);
		const good = scheduled();
		// some marks are refused (say, the author holds a lock): those stay due
		const locked = new Set([bad[1].key, bad[2].key, bad[24].key]);
		const rest = fakeRest({
			entries: {
				...ready,
				'/categories/general': general,
				...Object.fromEntries(bad.map((x) => [x.key, x.entry])),
				'/scheduled/alice/general/abc123': good.entry
			},
			due: [...bad.map((x) => x.rec), good.rec],
			account: () => ({ is_active: true, roles: ['montada_member'] }),
			fail: (op, rec) =>
				op === 'patch' && locked.has(`${rec.subpath}/${rec.shortname}`)
					? { status: 'failed', error: { message: 'locked' } }
					: null
		});
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		const { state } = await jobs.run();
		expect(state).toMatchObject({ ok: true, published: 1, refused: 22 });
		expect(rest.entries['/c/pub/general/abc123']?.owner_shortname).toBe('alice');
		for (const x of bad) {
			const body = rest.entries[x.key].payload.body;
			if (locked.has(x.key)) expect(body.publish_failed).toBeUndefined();
			else expect(body).toMatchObject({ publish_failed: true, publish_error: 'malformed' });
		}
		// nothing of mallory's was published
		expect(Object.keys(rest.entries).filter((k) => k.startsWith('/c/'))).toEqual([
			'/c/pub/general/abc123'
		]);
	});

	it('reads at most DUE_SCAN a run; the next reads on from there, the one after from the start', async () => {
		const bad = junk(DUE_SCAN + 10);
		const good = scheduled();
		const rest = fakeRest({
			entries: {
				...ready,
				'/categories/general': general,
				...Object.fromEntries(bad.map((x) => [x.key, x.entry])),
				'/scheduled/alice/general/abc123': good.entry
			},
			due: [...bad.map((x) => x.rec), good.rec],
			account: () => ({ is_active: true, roles: ['montada_member'] }),
			// none can be marked
			fail: (op) => (op === 'patch' ? { status: 'failed', error: { message: 'locked' } } : null)
		});
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		const first = await jobs.run();
		expect(first.state).toMatchObject({ published: 0 });
		// nothing got anywhere: no run at once, the tick reads on
		expect(first.nextIn).toBe(TICK_MS);
		const offsets = () =>
			rest.calls
				.filter((c) => c.op === 'query' && String(c.args[0].search).includes('publish_at:[0 '))
				.map((c) => c.args[0].offset);
		expect(offsets()).toEqual([0, 20, 40, 60, 80]);
		rest.calls.length = 0;
		expect((await jobs.run()).state).toMatchObject({ published: 1 });
		expect(offsets()).toEqual([DUE_SCAN]);
		rest.calls.length = 0;
		await jobs.run();
		expect(offsets()[0]).toBe(0);
	});

	it('a record that is gone or rescheduled since the query is left alone', async () => {
		const s = scheduled();
		const rest = fakeRest({
			entries: { ...ready, '/categories/general': general },
			due: [s.rec],
			account: () => ({ is_active: true, roles: ['montada_member'] })
		});
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		expect((await jobs.run()).state).toMatchObject({ ok: true, published: 0, refused: 0 });
		expect(rest.calls.filter((c) => !['entry', 'query'].includes(c.op))).toEqual([]);
	});

	it('lifts a suspension whose end has passed as an admin would, and waits for the next end', async () => {
		const record = {
			shortname: 'suspension',
			payload: {
				body: {
					until: NOW - 1,
					reason: 'x',
					roles: ['montada_member', 'montada_trusted'],
					since: 1
				}
			}
		};
		const rest = fakeRest({
			entries: {
				...ready,
				'/settings/modlog_ready': { shortname: 'modlog_ready' },
				'/standing/bob/suspension': record
			},
			standing: [
				{ subpath: 'standing/bob', attributes: { payload: { body: { until: NOW - 1 } } } },
				{ subpath: 'standing/carol', attributes: { payload: { body: { until: NOW + 30_000 } } } }
			],
			account: () => ({ is_active: true, roles: ['montada_suspended'] })
		});
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		const { state, nextIn } = await jobs.run();
		expect(state).toMatchObject({ lifted: 1 });
		expect(nextIn).toBe(30_250);
		const writes = rest.calls.filter((c) => !['entry', 'query'].includes(c.op));
		expect(writes.map((c) => [c.op, c.args[0].subpath, c.args[1]])).toEqual([
			['update', '/users', 'management'],
			['delete', '/standing/bob', undefined],
			['create', '/modlog', undefined],
			['create', '/notifications/bob', undefined]
		]);
		expect(writes[0].args[0].attributes.roles).toEqual(['montada_member', 'montada_trusted']);
		expect(writes[2].args[0].attributes.payload.body).toEqual(unsuspendLog('bob'));
		expect(writes[3].args[0].attributes.payload.body).toMatchObject({
			kind: 'moderation',
			action: 'unsuspended',
			actor: 'montada_jobs'
		});
	});

	it('leaves a suspension extended meanwhile, and an account from outside the forum', async () => {
		const rest = fakeRest({
			entries: {
				...ready,
				'/standing/bob/suspension': { payload: { body: { until: NOW + 99_000 } } }
			},
			standing: [
				{ subpath: 'standing/bob', attributes: { payload: { body: { until: NOW - 1 } } } },
				{ subpath: 'standing/eve', attributes: { payload: { body: { until: NOW - 1 } } } }
			],
			account: (u) =>
				u === 'eve'
					? { is_active: true, roles: ['montada_suspended', 'other_admin'] }
					: { is_active: true, roles: ['montada_suspended'] }
		});
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		expect((await jobs.run()).state).toMatchObject({ ok: true, lifted: 0 });
		expect(rest.calls.filter((c) => !['entry', 'query'].includes(c.op))).toEqual([]);
	});

	it('reads on past ended suspensions it can’t lift, to the ones after them', async () => {
		// more than a page of ended suspensions of accounts from outside the forum, ending first
		const stuck = Array.from({ length: SUSPENSIONS_PAGE + 20 }, (_, i) => ({
			subpath: `standing/x${String(i).padStart(3, '0')}`,
			attributes: { payload: { body: { until: NOW - 10_000 + i } } }
		}));
		const rest = fakeRest({
			entries: {
				...ready,
				'/standing/bob/suspension': { payload: { body: { until: NOW - 1, roles: [] } } }
			},
			standing: [
				...stuck,
				{ subpath: 'standing/bob', attributes: { payload: { body: { until: NOW - 1 } } } },
				{ subpath: 'standing/carol', attributes: { payload: { body: { until: NOW + 30_000 } } } }
			],
			account: (u) =>
				u === 'bob'
					? { is_active: true, roles: ['montada_suspended'] }
					: { is_active: true, roles: ['montada_suspended', 'other_admin'] }
		});
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		const { state, nextIn } = await jobs.run();
		expect(state).toMatchObject({ ok: true, lifted: 1 });
		expect(nextIn).toBe(30_250);
		expect(rest.calls.some((c) => c.op === 'delete' && c.args[0].subpath === '/standing/bob')).toBe(
			true
		);
	});

	it('auto-close goes after the rest, on its own marker; its failure is logged, never the run’s', async () => {
		const rest = fakeRest({
			entries: { ...ready, '/settings/auto_close_ready': { shortname: 'auto_close_ready' } }
		});
		const query = rest.query.bind(rest);
		rest.query = async (q: any, space?: string) => {
			if (q.subpath === '/categories') throw new Error('categories unreadable');
			return query(q, space);
		};
		const logs: string[] = [];
		const jobs = createJobs({
			space: S,
			rest: rest as any,
			now: () => NOW,
			log: (m) => logs.push(m)
		});
		const { state } = await jobs.run();
		expect(state).toMatchObject({ ok: true, ready: true, closed: 0 });
		expect(logs.join('\n')).toMatch(/auto-close: categories unreadable/);
		// after the scheduled posts and the suspensions
		const order = rest.calls.map((c) => c.args[0]?.subpath ?? c.args[1]);
		expect(order.lastIndexOf('/standing')).toBeLessThan(order.indexOf('auto_close_ready'));

		// without its marker, auto-close reads nothing
		const bare = fakeRest({ entries: ready });
		await createJobs({ space: S, rest: bare as any, now: () => NOW, log: () => {} }).run();
		expect(bare.calls.some((c) => c.args[0]?.subpath === '/categories')).toBe(false);
	});

	it('a failure is reported, not thrown', async () => {
		const rest = fakeRest({});
		rest.entry = async () => {
			throw new Error('signing in as montada_jobs failed');
		};
		const jobs = createJobs({ space: S, rest: rest as any, now: () => NOW, log: () => {} });
		const { state, nextIn } = await jobs.run();
		expect(state.ok).toBe(false);
		expect(state.error).toMatch(/signing in/);
		// tried again soon (dmart may still be starting), not in a minute
		expect(nextIn).toBe(RETRY_MS + 250);
	});

	it('never runs twice at once; a wake meanwhile makes one more run', async () => {
		vi.useFakeTimers();
		try {
			let release: () => void = () => {};
			let runs = 0;
			const rest = fakeRest({ entries: { ...ready } });
			const inner = rest.entry;
			rest.entry = async (...a: [string, string, string]) => {
				if (a[2] === 'forum') {
					runs++;
					if (runs === 1) await new Promise<void>((r) => (release = r));
				}
				return inner(...a);
			};
			const jobs = createJobs({
				space: S,
				rest: rest as any,
				now: () => Date.now(),
				log: () => {}
			});
			const first = jobs.tick();
			await vi.advanceTimersByTimeAsync(0);
			await jobs.tick(); // while the first runs: remembered, not run
			expect(runs).toBe(1);
			release();
			await first;
			await vi.advanceTimersByTimeAsync(1_000);
			expect(runs).toBe(2);
			jobs.stop();
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('the REST client', () => {
	const res = (status: number, body: unknown) =>
		({ status, ok: status < 300, json: async () => body }) as unknown as Response;

	it('signs in with the stored password once, and again when dmart answers 401', async () => {
		const seen: string[] = [];
		let tokens = 0;
		let expired = false;
		const fetch = vi.fn(async (url: string, init: any) => {
			const path = url.replace('http://d', '');
			seen.push(`${path} ${init.headers?.authorization ?? ''}`.trim());
			if (path === '/user/login') {
				expect(JSON.parse(init.body)).toEqual({ shortname: 'montada_jobs', password: 'pw' });
				return res(200, { records: [{ attributes: { access_token: `t${++tokens}` } }] });
			}
			if (expired) {
				expired = false;
				return res(401, { status: 'failed' });
			}
			return res(200, { status: 'success', records: [] });
		});
		const rest = createRest({
			dmartUrl: 'http://d/',
			space: S,
			fetch: fetch as any,
			credentials: () => ({ shortname: 'montada_jobs', password: 'pw' })
		});
		expect(rest.signedIn).toBe(false);
		await rest.query({ subpath: '/scheduled' });
		await rest.query({ subpath: '/scheduled' });
		expired = true;
		await rest.query({ subpath: '/scheduled' });
		expect(seen).toEqual([
			'/user/login',
			'/managed/query Bearer t1',
			'/managed/query Bearer t1',
			'/managed/query Bearer t1',
			'/user/login',
			'/managed/query Bearer t2'
		]);
		expect(rest.signedIn).toBe(true);
	});

	it('without credentials (no install, or no password set), it can not sign in', async () => {
		const rest = createRest({
			dmartUrl: 'http://d',
			space: S,
			fetch: vi.fn() as any,
			credentials: () => null
		});
		await expect(rest.query({})).rejects.toThrow(/credentials/);
	});
});
