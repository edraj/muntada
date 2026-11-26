import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Category } from '$lib/model/types';

const h = vi.hoisted(() => ({
	query: vi.fn(),
	fetchAccount: vi.fn(),
	getProfile: vi.fn(),
	profileSince: vi.fn(),
	listFollowRecords: vi.fn(),
	listTopicFollows: vi.fn(),
	listSearchAlerts: vi.fn(),
	fetchMutes: vi.fn(),
	fetchDevices: vi.fn(),
	fetchNotifyPrefs: vi.fn(),
	listSaved: vi.fn()
}));

vi.mock('$lib/dmart/client', () => ({ query: h.query, getProfile: h.fetchAccount }));
vi.mock('$lib/state/cache.svelte', () => ({
	cached: vi.fn(),
	invalidate: vi.fn(),
	invalidateEveryTab: vi.fn()
}));
vi.mock('./profiles', () => ({
	getProfile: h.getProfile,
	profileSince: h.profileSince,
	forgetProfile: vi.fn(),
	avatarUrl: () => null
}));
vi.mock('./follows', () => ({ listFollowRecords: h.listFollowRecords }));
vi.mock('./followTopics', () => ({ listTopicFollows: h.listTopicFollows }));
vi.mock('./searchAlerts', () => ({ listSearchAlerts: h.listSearchAlerts }));
vi.mock('./mutes', () => ({ fetchMutes: h.fetchMutes }));
vi.mock('./push', () => ({ fetchDevices: h.fetchDevices }));
vi.mock('./notifyPrefs', () => ({ fetchNotifyPrefs: h.fetchNotifyPrefs }));
vi.mock('./saved', () => ({ listSaved: h.listSaved }));
vi.mock('./queue', () => ({
	parsePendingSubpath: (s: string) => {
		const p = s.split('/').filter(Boolean);
		return p[0] === 'pending' && p.length >= 3 && p.length <= 4
			? { author: p[1], category: p[2], thread: p[3] ?? null }
			: null;
	}
}));

import {
	EXPORT_PAGE,
	categoryNames,
	exportFileName,
	exportScopes,
	exportText,
	gatherYourData,
	type ExportProgress
} from './yourData';

const cat = (key: string, en: string, parent: string | null = null, ar = ''): Category => ({
	key,
	name: { en, ...(ar ? { ar } : {}) },
	description: {},
	icon: 'folder',
	color: '#000',
	order: 0,
	parent,
	post_types: ['discussion'],
	tier: 'pub'
});
const CATS = [cat('help', 'Help', null, 'مساعدة'), cat('wifi', 'Wi-Fi', 'help')];

const threadRec = (n: number) => ({
	resource_type: 'content',
	uuid: `u${n}`,
	shortname: `t${n}`,
	subpath: 'c/pub/wifi',
	attributes: {
		owner_shortname: 'dalia',
		created_at: '2026-12-01T10:00:00.000000',
		updated_at: '2026-12-01T10:00:00.000000',
		payload: {
			schema_shortname: 'thread_discussion',
			body: { title: `Thread ${n}`, body: `Body ${n}`, tags: [], deleted: false }
		}
	}
});

beforeEach(() => {
	vi.clearAllMocks();
	h.fetchAccount.mockResolvedValue({
		shortname: 'dalia',
		roles: ['montada_member'],
		email: 'd@x.test',
		displayname: 'Dalia'
	});
	h.getProfile.mockResolvedValue({
		shortname: 'dalia',
		displayname: 'Dalia',
		bio: 'Hi',
		signature: '',
		locale: null,
		avatar: null,
		show_online: true
	});
	h.profileSince.mockResolvedValue(new Date('2026-11-01T00:00:00Z'));
	h.listFollowRecords.mockResolvedValue([]);
	h.listTopicFollows.mockResolvedValue([]);
	h.listSearchAlerts.mockResolvedValue([]);
	h.fetchMutes.mockResolvedValue({ list: { members: [], categories: [] }, exists: false });
	h.fetchDevices.mockResolvedValue({
		list: [
			{
				endpoint: 'https://fcm.googleapis.com/fcm/send/x',
				keys: { p256dh: 'p', auth: 'a' },
				label: 'Chrome · Android',
				created: '2026-12-01T08:00:00.000Z'
			}
		],
		exists: true
	});
	h.fetchNotifyPrefs.mockResolvedValue({
		prefs: {
			off: ['follows'],
			quiet: { on: true, from: '23:00', to: '06:30', tz: 'Asia/Baghdad' }
		},
		exists: true
	});
	h.listSaved.mockResolvedValue({ records: [], total: 0 });
});

describe('exportFileName', () => {
	it('is montada-<user>-<yyyy-mm-dd>.json, the day in local time', () => {
		expect(exportFileName('dalia', new Date(2026, 0, 5, 23, 59))).toBe(
			'montada-dalia-2026-01-05.json'
		);
		expect(exportFileName('سعيد_1', new Date(2026, 11, 9))).toBe('montada-سعيد_1-2026-12-09.json');
	});
});

describe('categoryNames', () => {
	it('names the category from the top of the tree down, in the locale, a missing one by key', () => {
		expect(categoryNames('wifi', CATS, 'en')).toEqual(['Help', 'Wi-Fi']);
		expect(categoryNames('wifi', CATS, 'ar')).toEqual(['مساعدة', 'Wi-Fi']);
		expect(categoryNames('gone', CATS, 'en')).toEqual(['gone']);
	});

	it('stops at a loop', () => {
		const loop = [cat('a', 'A', 'b'), cat('b', 'B', 'a')];
		expect(categoryNames('a', loop, 'en')).toEqual(['B', 'A']);
	});
});

describe('exportScopes', () => {
	it('adds the categories the list cap left out, as category scopes, once each', () => {
		const cats = [cat('a', 'A'), { ...cat('b', 'B'), tier: 'mem' as const }];
		expect(
			exportScopes({ scopes: ['/c/pub', '/c/mem/x'], overflow: ['b', 'gone', 'b'] }, cats)
		).toEqual(['/c/pub', '/c/mem/x', '/c/mem/b']);
		expect(exportScopes({ scopes: ['/c/pub'], overflow: [] }, cats)).toEqual(['/c/pub']);
	});
});

describe('gatherYourData', () => {
	const input = (onProgress?: (p: ExportProgress) => void) => ({
		user: 'dalia',
		scopes: ['/c/pub', '/c/mem'],
		categories: CATS,
		locale: 'en' as const,
		forum: { name: 'F', address: 'https://f.test/' },
		link: (p: string) => `https://f.test${p}`,
		onProgress,
		now: new Date('2026-12-09T12:00:00Z')
	});

	it('pages through each scope by owner, one after another, and keeps going past a failed part', async () => {
		const many = Array.from({ length: EXPORT_PAGE + 30 }, (_, i) => threadRec(i));
		h.query.mockImplementation(async (q: Record<string, unknown>) => {
			const search = String(q.search ?? '');
			if (String(q.subpath).startsWith('/pending')) throw new Error('refused');
			if (q.subpath === '/c/pub' && !q.type && search.includes('thread_*')) {
				const at = Number(q.offset ?? 0);
				return { records: many.slice(at, at + Number(q.limit)), total: many.length };
			}
			return { records: [], total: 0 };
		});
		const steps: ExportProgress[] = [];
		const file = await gatherYourData(input((p) => steps.push(p)));

		const threadQueries = h.query.mock.calls
			.map((c) => c[0])
			.filter((q) => !q.type && String(q.search).includes('thread_*'));
		expect(threadQueries.map((q) => [q.subpath, q.offset, q.limit])).toEqual([
			['/c/pub', 0, EXPORT_PAGE],
			['/c/pub', EXPORT_PAGE, EXPORT_PAGE],
			['/c/mem', 0, EXPORT_PAGE]
		]);
		expect(threadQueries[0]).toMatchObject({
			search:
				'@owner_shortname:dalia @payload.schema_shortname:thread_* -@payload.body.deleted:true',
			sort_by: 'created_at',
			sort_type: 'ascending'
		});
		expect(file.threads).toHaveLength(EXPORT_PAGE + 30);
		expect(file.threads[0]).toMatchObject({
			title: 'Thread 0',
			body: 'Body 0',
			category: { key: 'wifi', path: ['Help', 'Wi-Fi'] },
			link: 'https://f.test/t/wifi/t0'
		});
		expect(steps.filter((s) => s.step === 'threads').map((s) => s.count)).toEqual([
			0,
			EXPORT_PAGE,
			EXPORT_PAGE + 30,
			EXPORT_PAGE + 30
		]);
		// the waiting posts failed: said so, and the rest is there
		expect(file.incomplete).toEqual([{ part: 'waiting', reason: 'failed', message: 'refused' }]);
		expect(file.account).toMatchObject({
			username: 'dalia',
			email: 'd@x.test',
			joined: '2026-11-01T00:00:00.000Z'
		});
		expect(file.profile).toMatchObject({ display_name: 'Dalia', bio: 'Hi' });
		expect(file.mutes).toEqual({ ignored_members: [], muted_categories: [] });
		// the devices phone notifications are on for, without their keys
		expect(file.phone_notification_devices).toEqual([
			{
				name: 'Chrome · Android',
				turned_on: '2026-12-01T08:00:00.000Z',
				push_address: 'https://fcm.googleapis.com/fcm/send/x'
			}
		]);
		// the notification settings, as saved
		expect(file.notification_settings).toEqual({
			groups_switched_off: ['follows'],
			quiet_hours: { on: true, from: '23:00', to: '06:30', time_zone: 'Asia/Baghdad' }
		});
		expect(file.exported_at).toBe('2026-12-09T12:00:00.000Z');
		expect(JSON.parse(exportText(file))).toEqual(JSON.parse(JSON.stringify(file)));
	});

	it('lists thread, category and tag follows and saved searches, each with its kind', async () => {
		h.query.mockResolvedValue({ records: [], total: 0 });
		const since = new Date('2026-12-01T10:00:00Z');
		h.listFollowRecords.mockResolvedValue([
			{ key: 'k1', threadSubpath: '/c/pub/wifi/t1', state: 'muted', since }
		]);
		h.listTopicFollows.mockResolvedValue([
			{ key: 'fc_1', kind: 'category', target: 'wifi', since },
			{ key: 'ft_1', kind: 'tag', target: 'راوتر', since }
		]);
		h.listSearchAlerts.mockResolvedValue([
			{ key: 'fs_1', query: 'mesh router', category: 'wifi', tag: null, since },
			{ key: 'fs_2', query: 'راوتر', category: null, tag: 'راوتر', since }
		]);
		const file = await gatherYourData(input());
		expect(file.follows).toEqual([
			{
				kind: 'thread',
				state: 'muted',
				thread: 'https://f.test/t/wifi/t1',
				since: since.toISOString()
			},
			{
				kind: 'category',
				state: 'following',
				category: { key: 'wifi', path: ['Help', 'Wi-Fi'] },
				link: 'https://f.test/c/wifi',
				since: since.toISOString()
			},
			{
				kind: 'tag',
				state: 'following',
				tag: 'راوتر',
				link: `https://f.test/tag/${encodeURIComponent('راوتر')}`,
				since: since.toISOString()
			},
			{
				kind: 'search',
				state: 'following',
				query: 'mesh router',
				category: { key: 'wifi', path: ['Help', 'Wi-Fi'] },
				link: 'https://f.test/search?q=mesh%20router&category=wifi',
				since: since.toISOString()
			},
			{
				kind: 'search',
				state: 'following',
				query: 'راوتر',
				tag: 'راوتر',
				link: `https://f.test/search?q=${encodeURIComponent('راوتر')}&tag=${encodeURIComponent('راوتر')}`,
				since: since.toISOString()
			}
		]);
	});

	it('never queries for a name that is not a username', async () => {
		await expect(gatherYourData({ ...input(), user: 'a b' })).rejects.toThrow();
		expect(h.query).not.toHaveBeenCalled();
	});
});
