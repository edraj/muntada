import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Category, ForumSettings } from '$lib/model/types';

const h = vi.hoisted(() => {
	class DmartError extends Error {
		code: number;
		type: string;
		status: number | null;
		constructor(message: string, code = 0, type = 'unknown', status: number | null = null) {
			super(message);
			this.code = code;
			this.type = type;
			this.status = status;
		}
	}
	return {
		DmartError,
		getEntry: vi.fn(),
		move: vi.fn(),
		query: vi.fn(),
		remove: vi.fn(),
		update: vi.fn(),
		invalidate: vi.fn(),
		logAction: vi.fn(),
		countFor: vi.fn(),
		notifyMember: vi.fn(),
		notifyPublished: vi.fn(),
		session: { user: { shortname: 'admin1' } as { shortname: string } | null }
	};
});

vi.mock('$lib/dmart/client', () => ({
	DmartError: h.DmartError,
	getEntry: h.getEntry,
	move: h.move,
	query: h.query,
	remove: h.remove,
	update: h.update
}));
vi.mock('$lib/config', () => ({ getConfig: () => ({ dmartUrl: 'http://x', space: 'montada' }) }));
vi.mock('$lib/state/cache.svelte', () => ({ invalidate: h.invalidate, cached: vi.fn() }));
vi.mock('$lib/state/session.svelte', () => ({ session: h.session }));
vi.mock('./modlog', () => ({ logAction: h.logAction, countFor: h.countFor }));
vi.mock('./notifications', () => ({
	notifyMember: h.notifyMember,
	notifyPublished: h.notifyPublished
}));

import {
	ApproveError,
	applyQueue,
	approve,
	destinationOf,
	listWaiting,
	parsePendingSubpath,
	keepQueueFeatures,
	queueSetting,
	reject,
	removeMalformed,
	sweepTrustDue,
	trust,
	trustEveryone,
	waitsForReview,
	writeMemberRole,
	type Waiting
} from './queue';

const cat = (key: string, tier: Category['tier'], post_types: string[] = []): Category => ({
	key,
	name: { en: key },
	description: {},
	icon: '',
	color: '',
	order: 0,
	parent: null,
	post_types,
	tier
});
const settings = (on: boolean, posts?: number) =>
	({ features: { review_new: on, review_posts: posts } }) as unknown as ForumSettings;
const access = (level: 'read' | 'reply' | 'start' | 'moderate' | null = null) => ({
	level: () => level
});
const who = (o: Partial<Parameters<typeof waitsForReview>[0]> = {}) => ({
	settings: settings(true),
	role: 'member' as const,
	roles: ['montada_member'],
	space: 'montada',
	access: access(),
	...o
});
const P = { key: 'general', tier: 'pub' as const };

const waitingThread = (over: Partial<Waiting> = {}): Waiting => ({
	author: 'nu',
	category: 'general',
	thread: null,
	shortname: 'p1',
	ref: { subpath: '/pending/nu/general', shortname: 'p1' },
	kind: 'thread',
	schema: 'thread_discussion',
	title: 'Hello',
	body: 'Hi there',
	createdAt: new Date(0),
	updated: '2026-12-03T10:00:00.000000',
	quoteOf: null,
	held: null,
	problem: null,
	...over
});

beforeEach(() => {
	vi.clearAllMocks();
	h.session.user = { shortname: 'admin1' };
	// the waiting entry as it was shown (approve reads it again), and a thread that is open
	h.getEntry.mockResolvedValue({
		updated_at: '2026-12-03T10:00:00.000000',
		owner_shortname: 'olga',
		payload: { body: { locked: false } }
	});
});

describe('queueSetting and waitsForReview', () => {
	it('reads the setting with a default of 3 posts', () => {
		expect(queueSetting(null)).toMatchObject({ on: false, posts: 3 });
		expect(queueSetting(settings(true, 5))).toMatchObject({ on: true, posts: 5 });
		expect(queueSetting(settings(true, 0))).toMatchObject({ on: true, posts: 3 });
	});

	it('with the queue off nothing waits, for anyone', () => {
		expect(waitsForReview(who({ settings: settings(false) }), P, 'thread')).toBe(false);
		expect(waitsForReview(who({ settings: settings(false) }), P, 'reply')).toBe(false);
		expect(waitsForReview(who({ settings: null }), P, 'thread')).toBe(false);
	});

	it('with it on, only an untrusted plain member waits; a custom role that posts there does not', () => {
		expect(waitsForReview(who(), P, 'thread')).toBe(true);
		expect(waitsForReview(who(), P, 'reply')).toBe(true);
		expect(waitsForReview(who({ roles: ['montada_member', 'montada_trusted'] }), P, 'thread')).toBe(
			false
		);
		expect(waitsForReview(who({ role: 'moderator' }), P, 'thread')).toBe(false);
		expect(waitsForReview(who({ role: 'admin' }), P, 'thread')).toBe(false);
		expect(waitsForReview(who({ suspended: true }), P, 'thread')).toBe(false);
		expect(waitsForReview(who({ access: access('start') }), P, 'thread')).toBe(false);
		expect(waitsForReview(who({ access: access('reply') }), P, 'thread')).toBe(true);
		expect(waitsForReview(who({ access: access('reply') }), P, 'reply')).toBe(false);
	});
});

describe('parsePendingSubpath', () => {
	it('reads the author, category and thread of a waiting post', () => {
		expect(parsePendingSubpath('/pending/nu/general')).toEqual({
			author: 'nu',
			category: 'general',
			thread: null
		});
		expect(parsePendingSubpath('pending/nu/general/t1')).toEqual({
			author: 'nu',
			category: 'general',
			thread: 't1'
		});
		expect(parsePendingSubpath('/pending/nu')).toBeNull();
		expect(parsePendingSubpath('/c/pub/general')).toBeNull();
		expect(parsePendingSubpath('/pending/nu/general/t1/x')).toBeNull();
	});
});

describe('listWaiting', () => {
	const rec = (
		subpath: string,
		schema: string | null,
		o: { sn?: string; contentType?: string; body?: unknown; owner?: string } = {}
	) => ({
		shortname: o.sn ?? `p_${schema}_${subpath.split('/').length}`,
		subpath,
		attributes: {
			created_at: '2026-12-03T10:00:00.000000',
			owner_shortname: o.owner,
			payload: schema
				? {
						content_type: o.contentType ?? 'json',
						schema_shortname: schema,
						body: o.body ?? { title: 't', body: 'b' }
					}
				: undefined
		}
	});

	it('offers for approval only a thread schema at a category and a reply under a thread', async () => {
		h.query.mockResolvedValue({
			records: [
				rec('/pending/nu/general', 'thread_discussion'),
				rec('/pending/nu/general/t1', 'reply'),
				rec('/pending/nu/general', 'reply'),
				rec('/pending/nu/general/t1', 'thread_discussion'),
				rec('/pending/nu/general', 'profile'),
				rec('/pending/nu/general', null)
			],
			total: 6
		});
		const { items, malformed } = await listWaiting();
		expect(items.map((w) => [w.kind, w.schema])).toEqual([
			['thread', 'thread_discussion'],
			['reply', 'reply']
		]);
		expect(malformed.map((w) => [w.author, w.problem])).toEqual([
			['nu', 'schema'],
			['nu', 'schema'],
			['nu', 'schema'],
			['nu', 'schema']
		]);
	});

	it('shows staff what it can’t publish, by its author, instead of hiding it', async () => {
		h.query.mockResolvedValue({
			records: [
				rec('/pending/nu', 'thread_discussion', { sn: 'flat' }),
				rec('/pending/nu/general/t1/a/b', 'reply', { sn: 'deep' }),
				rec('/pending/nu/general', 'thread_discussion', {
					sn: 'md',
					contentType: 'markdown',
					body: 'x'
				}),
				rec('/pending/nu/general', 'thread_discussion', { sn: 'str', body: 'text' }),
				rec('/pending/nu/general', null, { sn: 'bare' }),
				rec('/pending', 'thread_discussion', { sn: 'top', owner: 'nu2' })
			],
			total: 6
		});
		const { items, malformed } = await listWaiting();
		expect(items).toEqual([]);
		expect(malformed.map((w) => [w.shortname, w.author, w.problem])).toEqual([
			['flat', 'nu', 'place'],
			['deep', 'nu', 'place'],
			['md', 'nu', 'payload'],
			['str', 'nu', 'payload'],
			['bare', 'nu', 'schema'],
			['top', 'nu2', 'place']
		]);
	});

	it('reads on past a flood of records it can’t publish until it has a full page of posts', async () => {
		const all = [
			...Array.from({ length: 55 }, (_, i) =>
				rec('/pending/junk', 'thread_discussion', { sn: `j${i}` })
			),
			rec('/pending/nu/general', 'thread_discussion', { sn: 'real' })
		];
		h.query.mockImplementation(async (q: { offset: number; limit: number }) => ({
			records: all.slice(q.offset, q.offset + q.limit),
			total: all.length
		}));
		const { items, malformed, total } = await listWaiting();
		expect(items.map((w) => w.shortname)).toEqual(['real']);
		expect(malformed).toHaveLength(55);
		expect(total).toBe(56);
		expect(h.query.mock.calls.map(([q]) => q.offset)).toEqual([0, 50]);
	});

	it('stops reading at its limit, and once it has a page of posts', async () => {
		const junk = Array.from({ length: 5000 }, (_, i) =>
			rec('/pending/junk', 'thread_discussion', { sn: `j${i}` })
		);
		h.query.mockImplementation(async (q: { offset: number; limit: number }) => ({
			records: junk.slice(q.offset, q.offset + q.limit),
			total: junk.length
		}));
		await listWaiting();
		expect(h.query).toHaveBeenCalledTimes(20);
		const posts = Array.from({ length: 120 }, (_, i) =>
			rec('/pending/nu/general', 'thread_discussion', { sn: `p${i}` })
		);
		h.query.mockReset();
		h.query.mockImplementation(async (q: { offset: number; limit: number }) => ({
			records: posts.slice(q.offset, q.offset + q.limit),
			total: posts.length
		}));
		expect((await listWaiting()).items).toHaveLength(50);
		expect(h.query).toHaveBeenCalledTimes(1);
	});
});

describe('removing what the queue can’t publish', () => {
	it('deletes each record, logs one entry per author (never private), tells no one', async () => {
		const bad = (author: string, subpath: string, sn: string) =>
			waitingThread({
				author,
				category: subpath.split('/')[3] ?? '',
				shortname: sn,
				ref: { subpath, shortname: sn },
				problem: 'place'
			});
		await removeMalformed([
			bad('nu', '/pending/nu', 'a'),
			bad('nu', '/pending/nu/vault/t/x/y', 'b'),
			bad('zed', '/pending/zed', 'c')
		]);
		expect(h.remove.mock.calls.map((c) => [c[1], c[2], c[3]])).toEqual([
			['/pending/nu', 'a', { force: true }],
			['/pending/nu/vault/t/x/y', 'b', { force: true }],
			['/pending/zed', 'c', { force: true }]
		]);
		expect(h.logAction.mock.calls.map(([e]) => e)).toEqual([
			{ action: 'reject', member: 'nu', category: null, private: false, detail: { malformed: 2 } },
			{ action: 'reject', member: 'zed', category: null, private: false, detail: { malformed: 1 } }
		]);
		expect(h.notifyMember).not.toHaveBeenCalled();
	});

	it('one already gone counts as removed', async () => {
		h.remove.mockRejectedValueOnce(new h.DmartError('gone', 404, 'not_found', 404));
		await removeMalformed([waitingThread({ problem: 'schema' })]);
		expect(h.logAction).toHaveBeenCalledTimes(1);
	});

	it('a well-formed post is never removed this way', async () => {
		await expect(removeMalformed([waitingThread()])).rejects.toThrow();
		expect(h.remove).not.toHaveBeenCalled();
	});
});

describe('destinationOf', () => {
	const yes = () => true;
	it('a thread goes to its category folder, when members may start there and the type fits', async () => {
		expect(await destinationOf(waitingThread(), cat('general', 'pub'), yes)).toBe('/c/pub/general');
		await expect(
			destinationOf(waitingThread(), cat('news', 'pubstaff'), yes)
		).rejects.toMatchObject({ reason: 'not_allowed' });
		await expect(
			destinationOf(waitingThread(), cat('qa', 'pub', ['question']), yes)
		).rejects.toMatchObject({ reason: 'post_type' });
		await expect(destinationOf(waitingThread(), null, yes)).rejects.toMatchObject({
			reason: 'category_gone'
		});
		await expect(
			destinationOf(waitingThread(), cat('general', 'pub'), () => false)
		).rejects.toMatchObject({ reason: 'not_yours' });
	});

	it('a reply goes under its thread, while it is there and open', async () => {
		const w = waitingThread({
			kind: 'reply',
			thread: 't1',
			schema: 'reply',
			ref: { subpath: '/pending/nu/general/t1', shortname: 'p1' }
		});
		h.getEntry.mockResolvedValue({ payload: { body: { locked: false } } });
		expect(await destinationOf(w, cat('general', 'pubreply'), yes)).toBe('/c/pubreply/general/t1');
		h.getEntry.mockResolvedValue({ payload: { body: { locked: true } } });
		await expect(destinationOf(w, cat('general', 'pub'), yes)).rejects.toMatchObject({
			reason: 'thread_closed'
		});
		h.getEntry.mockResolvedValue(null);
		await expect(destinationOf(w, cat('general', 'pub'), yes)).rejects.toMatchObject({
			reason: 'thread_gone'
		});
		await expect(
			destinationOf({ ...w, schema: 'thread_discussion' }, cat('general', 'pub'), yes)
		).rejects.toBeInstanceOf(ApproveError);
	});
});

describe('approve and reject', () => {
	const o = (isAdmin: boolean, posts = 2) => ({
		category: cat('general', 'pub'),
		canModerate: () => true,
		posts,
		isAdmin,
		known: [] as string[]
	});

	it('moves the post into place (force), then tells the author and logs it', async () => {
		h.countFor.mockResolvedValue(1);
		const res = await approve(waitingThread(), o(false));
		expect(h.move).toHaveBeenCalledWith(
			'content',
			{ subpath: '/pending/nu/general', shortname: 'p1' },
			{ subpath: '/c/pub/general', shortname: 'p1' },
			{ force: true }
		);
		expect(h.notifyMember).toHaveBeenCalledWith('nu', 'approved', {
			target: res.ref,
			excerpt: 'Hello'
		});
		expect(h.logAction).toHaveBeenCalledWith({
			action: 'approve',
			member: 'nu',
			target: res.ref,
			title: 'Hello',
			category: 'general'
		});
		expect(h.move.mock.invocationCallOrder[0]).toBeLessThan(
			h.notifyMember.mock.invocationCallOrder[0]
		);
		expect(res.trusted).toBe(false);
	});

	/**
	 * dmart's answers by place: the accounts (by shortname; `nu`'s roles are `roles`), the live
	 * posts under /c, the log (a `due` entry's owner is the moderator `mo` unless it says), and
	 * the suspension records (`records`: user → its stored body).
	 */
	const server = (o: {
		posts: number;
		roles?: string[];
		due?: (string | { member: string; owner: string })[];
		accounts?: Record<string, string[]>;
		records?: Record<string, Record<string, unknown>>;
	}) => {
		const accounts: Record<string, string[]> = {
			mo: ['montada_moderator'],
			ad: ['montada_admin'],
			plain: ['montada_member'],
			...o.accounts,
			nu: o.roles ?? o.accounts?.nu ?? ['montada_member']
		};
		h.query.mockImplementation(async (q: { subpath: string; filter_shortnames?: string[] }) => {
			if (q.subpath === '/users') {
				const names = q.filter_shortnames ?? Object.keys(accounts);
				return {
					records: names
						.filter((n) => accounts[n])
						.map((n) => ({ shortname: n, attributes: { roles: accounts[n], groups: [] } })),
					total: names.length
				};
			}
			if (q.subpath === '/c') return { records: [], total: o.posts };
			if (q.subpath === '/modlog')
				return {
					records: (o.due ?? []).map((d, i) => {
						const { member, owner } = typeof d === 'string' ? { member: d, owner: 'mo' } : d;
						return {
							shortname: `e_${i}`,
							attributes: {
								owner_shortname: owner,
								payload: { body: { action: 'trust_due', member } }
							}
						};
					}),
					total: (o.due ?? []).length
				};
			return { records: [], total: 0 };
		});
		h.getEntry.mockImplementation(async (_rt: string, sp: string) => {
			if (sp.startsWith('/standing/')) {
				const body = o.records?.[sp.split('/')[2]];
				return body ? { payload: { body } } : null;
			}
			return {
				updated_at: '2026-12-03T10:00:00.000000',
				owner_shortname: 'olga',
				payload: { body: { locked: false } }
			};
		});
	};

	it('the Nth approval: a moderator logs trust_due; an admin trusts at once', async () => {
		h.countFor.mockResolvedValue(2);
		server({ posts: 2 });
		expect((await approve(waitingThread(), o(false))).trusted).toBe('due');
		expect(h.logAction).toHaveBeenLastCalledWith({ action: 'trust_due', member: 'nu' });
		expect((await approve(waitingThread(), o(true))).trusted).toBe(true);
		expect(h.update).toHaveBeenCalledWith(
			'user',
			'/users',
			'nu',
			{ roles: ['montada_member', 'montada_trusted'] },
			{ space: 'management' }
		);
		expect(h.logAction).toHaveBeenLastCalledWith({ action: 'trust', member: 'nu' });
	});

	it('an admin trusts only on the author’s live posts, never on log entries alone', async () => {
		// the log says two approvals (one forged), the forum holds one live post of theirs
		h.countFor.mockResolvedValue(2);
		server({ posts: 1 });
		expect((await approve(waitingThread(), o(true))).trusted).toBe(false);
		expect(h.update).not.toHaveBeenCalled();
		const live = h.query.mock.calls.find(([q]) => q.subpath === '/c')![0];
		expect(live).toMatchObject({
			search: '@owner_shortname:nu -@payload.body.deleted:true',
			retrieve_total: true
		});
	});

	it('the trust sweep re-derives from live posts: a forged trust_due trusts nobody', async () => {
		server({ posts: 0, due: ['nu'] });
		expect(await sweepTrustDue([], 2)).toEqual([]);
		expect(h.update).not.toHaveBeenCalled();
		server({ posts: 2, due: ['nu'] });
		expect(await sweepTrustDue([], 2)).toEqual(['nu']);
	});

	it('the sweep heeds only a built-in moderator’s or admin’s entry, never one about themselves', async () => {
		// a custom role's holder, an outsider, and the member itself wrote these
		server({
			posts: 5,
			due: [
				{ member: 'nu', owner: 'plain' },
				{ member: 'nu', owner: 'nu' },
				{ member: 'nu', owner: 'gone' }
			]
		});
		expect(await sweepTrustDue([], 2)).toEqual([]);
		expect(h.update).not.toHaveBeenCalled();
		server({ posts: 5, due: [{ member: 'mo', owner: 'mo' }] });
		expect(await sweepTrustDue([], 2)).toEqual([]);
		server({
			posts: 5,
			due: [
				{ member: 'nu', owner: 'plain' },
				{ member: 'nu', owner: 'ad' }
			]
		});
		expect(await sweepTrustDue([], 2)).toEqual(['nu']);
	});

	it('the sweep reads an entry’s action as written: a stray body is not a trust_due', async () => {
		server({ posts: 5 });
		const base = h.query.getMockImplementation()!;
		h.query.mockImplementation(async (q: { subpath: string }) =>
			q.subpath === '/modlog'
				? {
						records: [
							{
								shortname: 'e',
								attributes: {
									owner_shortname: 'mo',
									payload: { body: { action: ['trust_due'], member: 'nu' } }
								}
							}
						],
						total: 1
					}
				: base(q)
		);
		expect(await sweepTrustDue([], 2)).toEqual([]);
	});

	it('trust re-reads the account and its standing first: a suspension under way gets it in its record', async () => {
		// the record is written before the roles change: read between the two, the account is
		// still a member, but the record says what its lift gives back
		server({
			posts: 3,
			records: { nu: { until: 9, reason: 'r', roles: ['montada_member'], since: 1 } }
		});
		expect(await trust('nu', [])).toBe(false);
		expect(h.update).toHaveBeenCalledTimes(1);
		expect(h.update.mock.calls[0].slice(0, 3)).toEqual(['content', '/standing/nu', 'suspension']);
	});

	it('trusting a suspended member puts the role in what its lift gives back', async () => {
		server({
			posts: 3,
			roles: ['montada_suspended'],
			records: { nu: { until: 9, reason: 'r', roles: ['montada_member'], since: 1 } }
		});
		expect(await trust('nu', [])).toBe(false);
		expect(h.update).toHaveBeenCalledWith(
			'content',
			'/standing/nu',
			'suspension',
			expect.objectContaining({
				payload: expect.objectContaining({
					body: expect.objectContaining({ roles: ['montada_member', 'montada_trusted'] })
				})
			})
		);
	});

	it('never approves what the queue can’t publish', async () => {
		await expect(approve(waitingThread({ problem: 'place' }), o(true))).rejects.toMatchObject({
			reason: 'malformed'
		});
		expect(h.move).not.toHaveBeenCalled();
	});

	it('a refused destination moves nothing', async () => {
		await expect(
			approve(waitingThread(), { ...o(false), category: cat('n', 'pubstaff') })
		).rejects.toBeInstanceOf(ApproveError);
		expect(h.move).not.toHaveBeenCalled();
		expect(h.notifyMember).not.toHaveBeenCalled();
	});

	it('reject deletes it, then tells the author with the reason and logs it', async () => {
		await reject(waitingThread(), '  Off topic ');
		expect(h.remove).toHaveBeenCalledWith('content', '/pending/nu/general', 'p1', { force: true });
		expect(h.notifyMember).toHaveBeenCalledWith('nu', 'rejected', {
			target: { subpath: '/categories', shortname: 'general' },
			excerpt: 'Off topic'
		});
		expect(h.logAction).toHaveBeenCalledWith({
			action: 'reject',
			member: 'nu',
			title: 'Hello',
			category: 'general',
			reason: 'Off topic',
			private: false
		});
	});
});

describe('turning it on and off', () => {
	it('trusts every member lacking it, page by page, and the roles suspensions give back', async () => {
		const pages = [
			[
				{ shortname: 'a', attributes: { roles: ['montada_member'] } },
				{ shortname: 'b', attributes: { roles: ['montada_member', 'x'] } }
			],
			[]
		];
		const ops = {
			query: vi.fn(async (q: { subpath: string }) =>
				q.subpath === '/users'
					? { records: pages.shift() ?? [], total: 0 }
					: {
							records: [
								{
									shortname: 'suspension',
									subpath: '/standing/s1',
									attributes: {
										payload: { body: { until: 1, reason: 'r', roles: ['montada_member'] } }
									}
								}
							],
							total: 1
						}
			),
			getEntry: vi.fn(async (_rt: string, _sp: string, name: string) => ({
				roles: name === 'a' ? ['montada_member'] : ['montada_member', 'x']
			})),
			update: vi.fn()
		};
		expect(await trustEveryone(ops as never)).toBe(2);
		expect(ops.update.mock.calls.map((c) => [c[2], c[3]])).toEqual([
			['a', { roles: ['montada_member', 'montada_trusted'] }],
			['b', { roles: ['montada_member', 'x', 'montada_trusted'] }],
			[
				'suspension',
				expect.objectContaining({
					payload: expect.objectContaining({
						body: expect.objectContaining({ roles: ['montada_member', 'montada_trusted'] })
					})
				})
			]
		]);
		expect(ops.query.mock.calls[0][0]).toMatchObject({
			search: '@roles:montada_member -@roles:montada_trusted'
		});
	});

	it('re-reads each account just before writing it: one suspended or trusted since is left alone', async () => {
		const pages = [
			[
				{ shortname: 'a', attributes: { roles: ['montada_member'] } },
				{ shortname: 'b', attributes: { roles: ['montada_member'] } },
				{ shortname: 'c', attributes: { roles: ['montada_member'] } }
			],
			[]
		];
		const now: Record<string, string[] | null> = {
			a: ['montada_suspended'],
			b: ['montada_member', 'montada_trusted'],
			c: ['montada_member', 'y']
		};
		const ops = {
			query: vi.fn(async (q: { subpath: string }) =>
				q.subpath === '/users'
					? { records: pages.shift() ?? [], total: 0 }
					: { records: [], total: 0 }
			),
			getEntry: vi.fn(async (_rt: string, _sp: string, name: string) =>
				now[name] ? { roles: now[name] } : null
			),
			update: vi.fn()
		};
		expect(await trustEveryone(ops as never)).toBe(1);
		expect(ops.update.mock.calls.map((c) => [c[2], c[3]])).toEqual([
			['c', { roles: ['montada_member', 'y', 'montada_trusted'] }]
		]);
		expect(ops.getEntry).toHaveBeenCalledWith('user', '/users', 'a', { space: 'management' });
	});

	it('rewrites the member role for the queue on or off', async () => {
		const ops = { update: vi.fn() };
		await writeMemberRole(ops as never, true);
		const perms = ops.update.mock.calls[0][3].permissions as string[];
		expect(ops.update.mock.calls[0].slice(0, 3)).toEqual(['role', '/roles', 'montada_member']);
		expect(perms).not.toContain('montada_member_post');
		await writeMemberRole(ops as never, false);
		expect(ops.update.mock.calls[1][3].permissions).toContain('montada_member_post');
	});
});

describe('applyQueue: the order that never leaves members unable to post', () => {
	/** A fake server-admin session; `failRole` makes the member role's write fail. */
	const fake = (failRole = false) => {
		const log: string[] = [];
		const ops = {
			query: vi.fn(async () => ({ records: [], total: 0 })),
			update: vi.fn(async (rt: string, _sp: string, sn: string) => {
				log.push(`${rt} ${sn}`);
				if (failRole && rt === 'role') throw new Error('refused');
			})
		};
		const saves: Record<string, unknown>[] = [];
		const save = vi.fn(async (f: Record<string, unknown>) => {
			saves.push(f);
			log.push(`save ${JSON.stringify(f)}`);
		});
		return { ops, save, saves, log };
	};

	it('on: saves the setting first (newcomers go to /pending), trusts everyone, then removes the grants', async () => {
		const f = fake();
		await applyQueue(f.ops as never, true, 2, f.save);
		expect(f.log[0]).toBe('save {"review_new":true,"review_posts":2,"review_applying":"on"}');
		expect(f.log.at(-2)).toBe('role montada_member');
		expect(f.log.at(-1)).toBe('save {"review_applying":null}');
	});

	it('off: gives the grants back first, then saves the setting', async () => {
		const f = fake();
		await applyQueue(f.ops as never, false, 2, f.save);
		expect(f.log).toEqual([
			'save {"review_applying":"off"}',
			'role montada_member',
			'save {"review_new":false,"review_applying":null}'
		]);
	});

	it('a failed step leaves the setting marked unfinished, to run again', async () => {
		const on = fake(true);
		await expect(applyQueue(on.ops as never, true, 2, on.save)).rejects.toThrow('refused');
		expect(on.saves).toEqual([{ review_new: true, review_posts: 2, review_applying: 'on' }]);
		const off = fake(true);
		await expect(applyQueue(off.ops as never, false, 2, off.save)).rejects.toThrow('refused');
		expect(off.saves).toEqual([{ review_applying: 'off' }]);
	});

	it('the setting reads the unfinished state; only a finished “on” holds the queue on the server', () => {
		const f = (features: Record<string, unknown>) => ({ features }) as unknown as ForumSettings;
		expect(queueSetting(f({ review_new: true, review_applying: 'on' }))).toMatchObject({
			on: true,
			applying: 'on',
			enforced: false
		});
		expect(queueSetting(f({ review_new: true }))).toMatchObject({ applying: null, enforced: true });
		expect(queueSetting(f({ review_new: true, review_applying: 'off' }))).toMatchObject({
			on: true,
			enforced: false
		});
		expect(queueSetting(f({}))).toMatchObject({ on: false, enforced: false });
	});
});

describe('approve: what is approved is what was shown, and it reads as a new post', () => {
	const o = {
		category: cat('general', 'pub'),
		canModerate: () => true,
		posts: 9,
		isAdmin: false,
		known: []
	};
	const stored = (updated: string | null, extra: Record<string, unknown> = {}) =>
		h.getEntry.mockImplementation(async (_rt: string, sp: string) =>
			sp.startsWith('/pending') || sp.startsWith('pending')
				? updated === null
					? null
					: { updated_at: updated, payload: { body: {} } }
				: { owner_shortname: 'olga', payload: { body: { locked: false, title: 'Host' } }, ...extra }
		);

	it('refuses a post its author changed or withdrew since it was shown, moving nothing', async () => {
		stored('2026-12-03T11:00:00.000000');
		await expect(approve(waitingThread(), o)).rejects.toMatchObject({ reason: 'changed' });
		stored(null);
		await expect(approve(waitingThread(), o)).rejects.toMatchObject({ reason: 'gone' });
		expect(h.move).not.toHaveBeenCalled();
	});

	it('a published reply alerts the thread owner, the people it mentions and quotes, after the log', async () => {
		stored('2026-12-03T10:00:00.000000');
		h.countFor.mockResolvedValue(0);
		const w = waitingThread({
			kind: 'reply',
			thread: 't1',
			schema: 'reply',
			ref: { subpath: '/pending/nu/general/t1', shortname: 'p1' },
			body: 'hi @bob',
			quoteOf: 'r9'
		});
		await approve(w, o);
		expect(h.notifyPublished).toHaveBeenCalledWith({
			ref: { subpath: '/c/pub/general/t1', shortname: 'p1' },
			author: 'nu',
			body: 'hi @bob',
			threadOwner: 'olga',
			quoteOf: 'r9'
		});
		expect(h.logAction.mock.invocationCallOrder[0]).toBeLessThan(
			h.notifyPublished.mock.invocationCallOrder[0]
		);
	});

	it('reject logs a private entry for a private category', async () => {
		await reject(waitingThread({ category: 'vault' }), 'no', cat('vault', 'priv'));
		expect(h.logAction).toHaveBeenCalledWith(
			expect.objectContaining({ action: 'reject', private: true })
		);
	});
});

describe('the settings page’s save keeps the queue’s own keys as stored', () => {
	it('overlays every review_* key from what is stored, whatever the form held', () => {
		const form = {
			reactions: false,
			review_new: false,
			review_posts: 9,
			review_applying: 'on',
			review_future: 1
		} as unknown as ForumSettings['features'];
		const stored = {
			reactions: true,
			review_new: true,
			review_posts: 2,
			review_applying: null
		} as unknown as ForumSettings['features'];
		expect(keepQueueFeatures(form, stored)).toEqual({
			reactions: false,
			review_new: true,
			review_posts: 2,
			review_applying: null
		});
		// nothing stored: none written
		expect(
			keepQueueFeatures(form, { reactions: true } as unknown as ForumSettings['features'])
		).toEqual({ reactions: false });
	});
});
