import { beforeEach, describe, expect, it, vi } from 'vitest';

const c = vi.hoisted(() => ({
	getEntry: vi.fn(),
	create: vi.fn(),
	update: vi.fn(),
	patch: vi.fn(),
	query: vi.fn(),
	remove: vi.fn()
}));
const t = vi.hoisted(() => ({ moveCategoryTier: vi.fn() }));
const m = vi.hoisted(() => ({ categoryReports: vi.fn(), rerouteReports: vi.fn() }));
/** The stored settings' custom roles (currentSettings / updateSettings read and write them). */
const st = vi.hoisted(() => ({
	roles: [] as import('$lib/model/types').CustomRole[],
	log: [] as string[]
}));

vi.mock('$lib/dmart/client', () => ({
	...c,
	DmartError: class DmartError extends Error {}
}));
vi.mock('$lib/dmart/tree', () => t);
vi.mock('./moderation', () => m);
vi.mock('./settingsAdmin', async (orig) => ({
	...(await orig<object>()),
	currentSettings: vi.fn(async () => ({ custom_roles: structuredClone(st.roles) })),
	updateSettings: vi.fn(async (change: (s: object) => { custom_roles: typeof st.roles }) => {
		const next = change({ custom_roles: structuredClone(st.roles) });
		st.roles = structuredClone(next.custom_roles);
		st.log.push('settings');
		return next;
	})
}));

import {
	PostTypesInUseError,
	createCategory,
	deleteCategory,
	findSplitMove,
	findUnfinishedMove,
	inspectCategory,
	planCategoryEdit,
	postTypesInUse,
	prepareCategoryEdit,
	reorder,
	saveCategoryEdit,
	saveOrder,
	splitMoveIn,
	tierChoices,
	unfinishedMoveIn,
	updateCategory,
	validateCategory,
	type FolderScan
} from './categoriesAdmin';
import { starterCategories } from '$lib/model/defaults';
import { TIER_KEYS } from '$lib/model/tiers';
import type { Category, CustomRole } from '$lib/model/types';
import { updateSettings } from './settingsAdmin';

const TYPES = ['discussion', 'question', 'announcement'];

const cat = (key: string, over: Partial<Category> = {}): Category => ({
	key,
	name: { en: key, ar: key },
	description: {},
	icon: 'message-square',
	color: '#0369a1',
	order: 10,
	parent: null,
	post_types: ['discussion'],
	tier: 'pub',
	section: null,
	layout: null,
	...over
});

const folderWrites = () =>
	[...c.create.mock.calls, ...c.update.mock.calls, ...c.patch.mock.calls].filter(
		([rt]) => rt === 'folder'
	);

beforeEach(() => {
	Object.values(c).forEach((f) => f.mockReset());
	st.roles = [];
	st.log = [];
	vi.mocked(updateSettings).mockClear();
	t.moveCategoryTier.mockReset();
	m.categoryReports.mockReset();
	m.rerouteReports.mockReset();
	c.getEntry.mockResolvedValue(null);
	c.create.mockResolvedValue({});
	c.update.mockResolvedValue(undefined);
	c.patch.mockResolvedValue(undefined);
	c.remove.mockResolvedValue(undefined);
	c.query.mockResolvedValue({ records: [], total: 0 });
	t.moveCategoryTier.mockResolvedValue(undefined);
});

describe('tierChoices', () => {
	const OLD = ['pub', 'pubstaff', 'mem', 'memstaff', 'staff'];

	it('offers only the five old shared tiers before the update', () => {
		expect(tierChoices({ private: false, reply: false })).toEqual(OLD);
		expect(tierChoices({ private: false, reply: false }, 'pub', undefined, null)).toEqual(OLD);
	});

	it('adds the two reply levels in place once the reply marker exists', () => {
		expect(tierChoices({ private: false, reply: true })).toEqual([
			'pub',
			'pubreply',
			'pubstaff',
			'mem',
			'memreply',
			'memstaff',
			'staff'
		]);
	});

	it('offers all eight once private and reply are both ready', () => {
		expect(tierChoices({ private: true, reply: true })).toEqual(TIER_KEYS);
	});

	it('keeps a kept private tier on offer', () => {
		expect(tierChoices({ private: false, reply: false }, 'priv')).toContain('priv');
		expect(tierChoices({ private: false, reply: false }, 'pub', 'priv')).toContain('priv');
	});

	it('keeps only the reply tier that is kept, not its sibling', () => {
		const got = tierChoices({ private: false, reply: false }, 'memreply');
		expect(got).toContain('memreply');
		expect(got).not.toContain('pubreply');
		expect(got).toEqual(['pub', 'pubstaff', 'mem', 'memreply', 'memstaff', 'staff']);
	});
});

const S = [{ key: 'help', name: { en: 'Help', ar: 'مساعدة' } }];
/** The body of the category entry the last create wrote. */
const lastEntryBody = () =>
	c.create.mock.calls.filter(([rt]) => rt === 'content').at(-1)?.[3].payload.body;

describe('validateCategory sections and layouts', () => {
	it('does not judge the section of a sub-category', () => {
		const parent = cat('p');
		expect(
			validateCategory(cat('q', { parent: 'p', section: 'gone' }), [parent], undefined, {
				sections: S
			})
		).not.toContain('customize.err_section_missing');
	});
	it('an edit saves a changed section and layout', () => {
		const o = cat('q');
		const plan = planCategoryEdit(o, { ...o, section: 'help', layout: 'classic' }, o);
		expect(plan.next).toMatchObject({ section: 'help', layout: 'classic' });
	});
	it('an edit of a sub-category writes section null', () => {
		const o = cat('q', { section: 'help' });
		const draft = { ...o, parent: 'p', section: null };
		expect(planCategoryEdit(o, draft, o).next).toMatchObject({ parent: 'p', section: null });
		expect(planCategoryEdit(o, { ...o, parent: 'p' }, o).next.section).toBeNull();
	});
	it('refuses a section that does not exist', () => {
		expect(
			validateCategory(cat('q', { section: 'nope' }), [], undefined, { sections: S })
		).toContain('customize.err_section_missing');
	});
	it('accepts no section and a known one', () => {
		expect(
			validateCategory(cat('q', { section: 'help' }), [], undefined, { sections: S })
		).not.toContain('customize.err_section_missing');
		expect(validateCategory(cat('q'), [], undefined, { sections: S })).not.toContain(
			'customize.err_section_missing'
		);
	});
	it('refuses an unknown layout', () => {
		expect(validateCategory(cat('q', { layout: 'bogus' as never }), [])).toContain(
			'customize.err_layout'
		);
	});
	it('always writes section and layout, null when none', async () => {
		await createCategory(cat('q'));
		expect(lastEntryBody()).toMatchObject({ section: null, layout: null });
		await createCategory(cat('q2', { section: 'help', layout: 'classic' }));
		expect(lastEntryBody()).toMatchObject({ section: 'help', layout: 'classic' });
	});
});

describe('post templates (starting text for new threads)', () => {
	const BUG = '## Steps\n\n## Expected\n';

	it('refuses a starting text past 4000 characters', () => {
		expect(validateCategory(cat('q', { template: 'x'.repeat(4000) }), [])).toEqual([]);
		expect(validateCategory(cat('q', { template: 'x'.repeat(4001) }), [])).toEqual([
			'templates.err_too_long'
		]);
	});

	it('writes the starting text, and null when there is none (an update then drops it)', async () => {
		await createCategory(cat('q', { template: BUG }));
		expect(lastEntryBody().template).toBe(BUG);
		for (const template of [undefined, null, '', ' \n ']) {
			await createCategory(cat('q2', { template }));
			expect(lastEntryBody()).toHaveProperty('template', null);
		}
	});

	it('an edit takes a changed starting text, and clearing one stores null', async () => {
		const o = cat('bugs', { template: BUG });
		const set = planCategoryEdit(cat('bugs'), { ...cat('bugs'), template: BUG }, cat('bugs'));
		expect(set.next.template).toBe(BUG);
		const cleared = planCategoryEdit(o, { ...o, template: '' }, o);
		expect(cleared.next.template).toBe('');
		await updateCategory(o, cleared.next);
		const entry = c.update.mock.calls.find(([rt]) => rt === 'content');
		expect(entry?.[3].payload.body).toHaveProperty('template', null);
	});

	it('a form that left it alone keeps a starting text set elsewhere meanwhile', () => {
		// opened with none ('' as read, or absent on a blank form), saved by another admin since
		for (const opened of [cat('bugs', { template: '' }), cat('bugs')]) {
			const plan = planCategoryEdit(
				opened,
				{ ...opened, icon: 'bug' },
				cat('bugs', { template: BUG })
			);
			expect(plan.next.template).toBe(BUG);
			expect(plan.next.icon).toBe('bug');
		}
	});
});

describe('auto-close (close threads after N days without new posts)', () => {
	it('takes off or one of the offered days, nothing else', () => {
		for (const d of [null, undefined, 7, 14, 30, 60, 90, 180, 365])
			expect(validateCategory(cat('q', { auto_close_days: d }), []), String(d)).toEqual([]);
		for (const d of [0, 8, -7, 1000, 7.5])
			expect(validateCategory(cat('q', { auto_close_days: d }), []), String(d)).toEqual([
				'autoclose.err_days'
			]);
	});

	it('writes the days, and null when off (an update then drops them)', async () => {
		await createCategory(cat('q', { auto_close_days: 30 }));
		expect(lastEntryBody().auto_close_days).toBe(30);
		for (const auto_close_days of [undefined, null]) {
			await createCategory(cat('q2', { auto_close_days }));
			expect(lastEntryBody()).toHaveProperty('auto_close_days', null);
		}
	});

	it('an edit changes it; a form that left it alone keeps one set elsewhere meanwhile', () => {
		const o = cat('bugs', { auto_close_days: 30 });
		expect(planCategoryEdit(o, { ...o, auto_close_days: null }, o).next.auto_close_days).toBe(null);
		expect(planCategoryEdit(o, { ...o, auto_close_days: 90 }, o).next.auto_close_days).toBe(90);
		const plan = planCategoryEdit(cat('bugs'), { ...cat('bugs'), icon: 'bug' }, o);
		expect(plan.next.auto_close_days).toBe(30);
	});
});

describe('validateCategory', () => {
	it('accepts a well-formed new category', () => {
		expect(validateCategory(cat('jobs'), starterCategories(), TYPES)).toEqual([]);
	});

	it('flags a duplicate key', () => {
		expect(validateCategory(cat('general'), starterCategories(), TYPES)).toContain(
			'customize.err_key_taken'
		);
	});

	it('flags a key with a space (and other non [a-z0-9_] keys)', () => {
		expect(validateCategory(cat('my cat'), [], TYPES)).toContain('customize.err_key_format');
		expect(validateCategory(cat(''), [], TYPES)).toContain('customize.err_key_format');
		expect(validateCategory(cat('Jobs'), [], TYPES)).toContain('customize.err_key_format');
		expect(validateCategory(cat('وظائف'), [], TYPES)).toContain('customize.err_key_format');
		expect(validateCategory(cat('auto'), [], TYPES)).toContain('customize.err_key_format');
	});

	it('refuses the key new (the address of the page that creates a category)', () => {
		expect(validateCategory(cat('new'), [], TYPES)).toContain('customize.err_key_format');
		expect(validateCategory(cat('news'), [], TYPES)).not.toContain('customize.err_key_format');
		// an existing category keeps its stored key
		expect(validateCategory(cat('new'), [], TYPES, { existing: true })).not.toContain(
			'customize.err_key_format'
		);
	});

	it('flags a parent that is itself a child (one level only)', () => {
		const all = [cat('a'), cat('b', { parent: 'a' })];
		expect(validateCategory(cat('c', { parent: 'b' }), all, TYPES)).toContain(
			'customize.err_parent_depth'
		);
		expect(validateCategory(cat('c', { parent: 'a' }), all, TYPES)).toEqual([]);
	});

	it('flags a parent that is missing or the category itself', () => {
		expect(validateCategory(cat('c', { parent: 'nope' }), [], TYPES)).toContain(
			'customize.err_parent_missing'
		);
		expect(validateCategory(cat('c', { parent: 'c' }), [], TYPES)).toContain(
			'customize.err_parent_self'
		);
	});

	it('flags a category with sub-forums that is given a parent', () => {
		const others = [cat('a'), cat('kid', { parent: 'b' })];
		expect(validateCategory(cat('b', { parent: 'a' }), others, TYPES)).toContain(
			'customize.err_parent_depth'
		);
	});

	it('flags empty post_types and unknown post types', () => {
		expect(validateCategory(cat('c', { post_types: [] }), [], TYPES)).toContain(
			'customize.err_post_types_required'
		);
		expect(validateCategory(cat('c', { post_types: ['job'] }), [], TYPES)).toContain(
			'customize.err_post_type_unknown'
		);
	});

	it('requires a name in at least one language', () => {
		expect(validateCategory(cat('c', { name: { en: ' ', ar: '' } }), [], TYPES)).toContain(
			'customize.err_name_required'
		);
		expect(validateCategory(cat('c', { name: { ar: 'وظائف' } }), [], TYPES)).toEqual([]);
	});

	it('only accepts hex colors and lucide-style icon names', () => {
		expect(validateCategory(cat('c', { color: 'red;background:url(x)' }), [], TYPES)).toContain(
			'customize.err_color'
		);
		expect(validateCategory(cat('c', { icon: '<svg>' }), [], TYPES)).toContain(
			'customize.err_icon'
		);
	});
});

describe('reorder', () => {
	const abc = () => [cat('a', { order: 1 }), cat('b', { order: 2 }), cat('c', { order: 3 })];

	it('moves c before a → orders [10:c, 20:a, 30:b]', () => {
		expect(reorder(abc(), 'c', 'a').map((x) => [x.order, x.key])).toEqual([
			[10, 'c'],
			[20, 'a'],
			[30, 'b']
		]);
	});

	it('moves to the end with beforeKey null, and is pure', () => {
		const input = abc();
		const out = reorder(input, 'a', null);
		expect(out.map((x) => [x.order, x.key])).toEqual([
			[10, 'b'],
			[20, 'c'],
			[30, 'a']
		]);
		expect(input.map((x) => x.order)).toEqual([1, 2, 3]);
	});

	it('renumbers only within the same parent', () => {
		const all = [
			...abc(),
			cat('k1', { parent: 'a', order: 7 }),
			cat('k2', { parent: 'a', order: 9 })
		];
		const out = reorder(all, 'k2', 'k1');
		expect(out.find((x) => x.key === 'k2')?.order).toBe(10);
		expect(out.find((x) => x.key === 'k1')?.order).toBe(20);
		expect(out.filter((x) => !x.parent).map((x) => x.order)).toEqual([1, 2, 3]);
	});

	it('ignores a drop onto a category with another parent', () => {
		const all = [...abc(), cat('k1', { parent: 'a', order: 7 })];
		expect(reorder(all, 'k1', 'b')).toEqual(all);
	});
});

describe('saveOrder', () => {
	it('patches only the categories whose order changed', async () => {
		const prev = [cat('a', { order: 10 }), cat('b', { order: 20 }), cat('c', { order: 30 })];
		const next = reorder(prev, 'b', 'a');
		await saveOrder(prev, next);
		expect(c.patch.mock.calls.map(([, , sn, attrs]) => [sn, attrs.payload.body])).toEqual([
			['b', { order: 10 }],
			['a', { order: 20 }]
		]);
	});
});

describe('createCategory', () => {
	it('creates the folder with its exact content policy, then the category entry', async () => {
		const jobs = cat('jobs', { tier: 'mem', post_types: ['discussion', 'question'] });
		await createCategory(jobs);
		const folder = c.create.mock.calls.find(([rt]) => rt === 'folder');
		expect(folder?.slice(0, 3)).toEqual(['folder', '/c/mem', 'jobs']);
		expect(folder?.[3].payload.body).toEqual({
			content_resource_types: ['content'],
			content_schema_shortnames: ['thread_discussion', 'thread_question']
		});
		expect(folder?.[3].payload.schema_shortname).toBeUndefined();
		const entry = c.create.mock.calls.find(([rt]) => rt === 'content');
		expect(entry?.slice(0, 3)).toEqual(['content', '/categories', 'jobs']);
		expect(entry?.[3].payload).toMatchObject({ schema_shortname: 'category', body: jobs });
		expect(c.create.mock.calls.map(([rt]) => rt)).toEqual(['folder', 'content']);
	});

	it('resumes after a half-done create: an existing folder only gets its policy rewritten', async () => {
		c.getEntry.mockImplementation(async (rt: string) =>
			rt === 'folder' ? { shortname: 'jobs' } : null
		);
		await createCategory(cat('jobs'));
		expect(c.create.mock.calls.map(([rt]) => rt)).toEqual(['content']);
		expect(folderWrites()).toHaveLength(1);
		expect(c.update).toHaveBeenCalledWith('folder', '/c/pub', 'jobs', expect.any(Object));
	});
});

/** getEntry answering for the folder at `tier` with the given policy. */
const folderWith = (tier: string, postTypes: string[]) =>
	c.getEntry.mockImplementation(async (rt: string, sp: string) =>
		rt === 'folder' && sp === `/c/${tier}`
			? {
					shortname: 'jobs',
					payload: {
						body: {
							content_resource_types: ['content'],
							content_schema_shortnames: postTypes.map((k) => `thread_${k}`)
						}
					}
				}
			: null
	);

describe('updateCategory', () => {
	it('a changed tier calls moveCategoryTier once', async () => {
		const prev = cat('jobs', { tier: 'mem' });
		const next = { ...prev, tier: 'pub' as const };
		const onProgress = vi.fn();
		await updateCategory(prev, next, onProgress);
		expect(t.moveCategoryTier).toHaveBeenCalledTimes(1);
		// as the entry stores it (no starting text, no slow mode, no auto-close: nulls)
		expect(t.moveCategoryTier).toHaveBeenCalledWith(
			{ ...prev, template: null, slow_mode_seconds: null, auto_close_days: null },
			'pub',
			onProgress
		);
		// the entry keeps the old tier; moveCategoryTier patches it when the move is done
		const entry = c.update.mock.calls.find(([rt]) => rt === 'content');
		expect(entry?.[3].payload.body.tier).toBe('mem');
	});

	it('with unchanged tier but changed post_types, updates only the folder policy (no move)', async () => {
		folderWith('pub', ['discussion']);
		const prev = cat('jobs');
		const next = { ...prev, post_types: ['discussion', 'question'] };
		await updateCategory(prev, next);
		expect(t.moveCategoryTier).not.toHaveBeenCalled();
		expect(c.create).not.toHaveBeenCalled();
		expect(folderWrites()).toHaveLength(1);
		const write = c.update.mock.calls.find(([rt]) => rt === 'folder');
		expect(write?.slice(0, 3)).toEqual(['folder', '/c/pub', 'jobs']);
		const attrs = write?.[3];
		expect(attrs.payload.body).toEqual({
			content_resource_types: ['content'],
			content_schema_shortnames: ['thread_discussion', 'thread_question']
		});
		expect(attrs.payload.schema_shortname).toBeUndefined();
	});

	it('with unchanged tier and post_types, writes only the category entry', async () => {
		folderWith('pub', ['discussion']);
		const prev = cat('jobs');
		await updateCategory(prev, { ...prev, name: { en: 'Jobs', ar: 'وظائف' } });
		expect(t.moveCategoryTier).not.toHaveBeenCalled();
		expect(folderWrites()).toEqual([]);
		expect(c.update).toHaveBeenCalledTimes(1);
		expect(c.update.mock.calls[0].slice(0, 3)).toEqual(['content', '/categories', 'jobs']);
	});

	it('repairs a folder whose stored policy drifted from the entry', async () => {
		folderWith('pub', ['announcement']);
		const prev = cat('jobs');
		await updateCategory(prev, { ...prev });
		expect(folderWrites()).toHaveLength(1);
		expect(c.update.mock.calls.find(([rt]) => rt === 'folder')?.[3].payload.body).toEqual({
			content_resource_types: ['content'],
			content_schema_shortnames: ['thread_discussion']
		});
	});

	it('refuses to change the key', async () => {
		await expect(updateCategory(cat('a'), cat('b'))).rejects.toThrow('customize.err_key_immutable');
		expect(c.update).not.toHaveBeenCalled();
	});

	it('a tier move plus new post types rewrites the policy at the new tier', async () => {
		folderWith('pub', ['discussion']); // what moveCategoryTier copied from the source
		const prev = cat('jobs', { tier: 'mem' });
		await updateCategory(prev, { ...prev, tier: 'pub', post_types: ['question'] });
		expect(folderWrites().map(([rt, sp, sn]) => [rt, sp, sn])).toEqual([
			['folder', '/c/pub', 'jobs']
		]);
		expect(
			c.update.mock.calls.find(([rt]) => rt === 'folder')?.[3].payload.body
				.content_schema_shortnames
		).toEqual(['thread_question']);
	});
});

/**
 * A dmart with folders for `jobs` in the given tiers, holding `n` content records each
 * (anything at any depth under /c/<tier>/jobs).
 */
const world = (folders: Partial<Record<string, number>>, entry = false) => {
	c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) => {
		if (rt === 'content' && sp === '/categories') return entry ? { shortname: sn } : null;
		if (rt !== 'folder') return null;
		const tier = sp.replace('/c/', '');
		return tier in folders ? { shortname: sn, payload: { body: {} } } : null;
	});
	c.query.mockImplementation(async (q: { subpath: string }) => {
		const m = /^\/c\/([a-z]+)\/jobs$/.exec(q.subpath);
		const n = m ? (folders[m[1]] ?? 0) : 0;
		return { records: [], total: n };
	});
};

describe('findUnfinishedMove', () => {
	const jobs = () => cat('jobs', { tier: 'mem' });

	it('names the other tier when the entry tier has no folder and that one holds content', async () => {
		world({ pub: 4 });
		expect(await findUnfinishedMove(jobs())).toBe('pub');
	});

	it('names the other tier when the entry-tier folder is empty and that one holds content', async () => {
		world({ mem: 0, pub: 4 });
		expect(await findUnfinishedMove(jobs())).toBe('pub');
	});

	it('offers nothing when the entry-tier folder holds content (a stray folder is not a move)', async () => {
		world({ mem: 2, pub: 4 });
		expect(await findUnfinishedMove(jobs())).toBeNull();
	});

	it('offers nothing for an empty folder in another tier', async () => {
		world({ mem: 0, staff: 0 });
		expect(await findUnfinishedMove(jobs())).toBeNull();
		world({ staff: 0 });
		expect(await findUnfinishedMove(jobs())).toBeNull();
	});

	it('is null when only the category tier has the folder', async () => {
		world({ mem: 3 });
		expect(await findUnfinishedMove(jobs())).toBeNull();
	});
});

describe('deleteCategory', () => {
	it('refuses while the folder still holds threads', async () => {
		world({ pub: 3 });
		await expect(deleteCategory(cat('jobs'), [])).rejects.toThrow('customize.err_not_empty');
		expect(c.remove).not.toHaveBeenCalled();
	});

	it('refuses while sub-forums point at it', async () => {
		await expect(deleteCategory(cat('a'), [cat('a'), cat('kid', { parent: 'a' })])).rejects.toThrow(
			'customize.err_has_children'
		);
		expect(c.remove).not.toHaveBeenCalled();
	});

	it('refuses after an interrupted tier move (entry tier has no folder, the threads sit elsewhere)', async () => {
		world({ mem: 5 }); // the entry still says pub
		await expect(deleteCategory(cat('jobs'), [])).rejects.toThrow('customize.err_move_unfinished');
		expect(c.remove).not.toHaveBeenCalled();
	});

	it('counts content in every tier that has a folder for this key', async () => {
		world({ pub: 2, staff: 1 }); // entry-tier folder not empty, so this is no "move"
		await expect(deleteCategory(cat('jobs'), [])).rejects.toThrow('customize.err_not_empty');
		const counted = c.query.mock.calls.map(([q]) => q.subpath).filter((sp) => /^\/c\//.test(sp));
		expect(counted).toEqual(expect.arrayContaining(['/c/pub/jobs', '/c/staff/jobs']));
		expect(c.remove).not.toHaveBeenCalled();
	});

	it('removes every empty folder for the key, then the entry', async () => {
		world({ pub: 0, memstaff: 0 });
		await deleteCategory(cat('jobs'), []);
		expect(c.remove.mock.calls).toEqual([
			['folder', '/c/pub', 'jobs'],
			['folder', '/c/memstaff', 'jobs'],
			['content', '/categories', 'jobs']
		]);
	});

	it("tombstones the category's reports (~key, private) after its checks and before anything is deleted", async () => {
		world({ priv: 0 });
		const reports = [
			{ shortname: 'r1', category: 'jobs', private: true, status: 'open' },
			{ shortname: 'r2', category: 'jobs', private: true, status: 'resolved' }
		];
		m.categoryReports.mockReset().mockResolvedValue(reports);
		m.rerouteReports.mockReset().mockImplementation(async () => void st.log.push('reports'));
		st.roles = [role('r11111111', { powers: { jobs: 'read' }, applied: { jobs: 'read' } })];
		c.remove.mockImplementation(async () => void st.log.push('remove'));
		await deleteCategory(cat('jobs', { tier: 'priv' }), []);
		// every report of the key, open and resolved (categoryReports pages through them all)
		expect(m.categoryReports).toHaveBeenCalledWith('jobs');
		expect(m.rerouteReports).toHaveBeenCalledWith(reports, { category: '~jobs', private: true });
		expect(st.log).toEqual(['reports', 'settings', 'remove', 'remove']);
	});

	it('a refused delete tombstones no report', async () => {
		world({ pub: 3 });
		m.categoryReports.mockReset().mockResolvedValue([]);
		m.rerouteReports.mockReset();
		await expect(deleteCategory(cat('jobs'), [])).rejects.toThrow('customize.err_not_empty');
		expect(m.rerouteReports).not.toHaveBeenCalled();
	});

	it('a failed tombstone write deletes nothing', async () => {
		world({ pub: 0 });
		m.categoryReports.mockReset().mockResolvedValue([{ shortname: 'r1' }]);
		m.rerouteReports.mockReset().mockRejectedValue(new Error('down'));
		await expect(deleteCategory(cat('jobs'), [])).rejects.toThrow('down');
		expect(c.remove).not.toHaveBeenCalled();
	});
});

describe('ensuring the folder never recreates one at a stale tier', () => {
	it('an unchanged-tier save refuses, writing nothing, while another tier holds the folder', async () => {
		world({ mem: 5 }); // moveCategoryTier deleted /c/pub/jobs but did not patch the entry
		const prev = cat('jobs');
		await expect(updateCategory(prev, { ...prev, name: { en: 'Jobs!' } })).rejects.toThrow(
			'customize.err_move_unfinished'
		);
		expect(c.create).not.toHaveBeenCalled();
		expect(c.update).not.toHaveBeenCalled();
	});

	it('still creates a missing folder when no other tier has one', async () => {
		world({});
		const prev = cat('jobs');
		await updateCategory(prev, { ...prev });
		expect(c.create.mock.calls.map(([rt, sp, sn]) => [rt, sp, sn])).toEqual([
			['folder', '/c/pub', 'jobs']
		]);
	});
});

describe('createCategory against a key taken meanwhile', () => {
	it('refuses before touching any folder', async () => {
		world({ mem: 0 }, true);
		await expect(createCategory(cat('jobs', { tier: 'mem' }))).rejects.toThrow(
			'customize.err_key_taken'
		);
		expect(c.create).not.toHaveBeenCalled();
		expect(c.update).not.toHaveBeenCalled();
	});
});

describe('validateCategory on an existing category (review C-I3)', () => {
	it('checks the key format only on create, so an off-format stored key stays editable', () => {
		expect(validateCategory(cat('General'), [], TYPES, { existing: true })).toEqual([]);
		expect(validateCategory(cat('عام'), [], TYPES, { existing: true })).toEqual([]);
		expect(validateCategory(cat('General'), [], TYPES)).toContain('customize.err_key_format');
		// other checks still apply to an existing category
		expect(
			validateCategory(cat('General', { post_types: [] }), [], TYPES, { existing: true })
		).toContain('customize.err_post_types_required');
	});
});

describe('planCategoryEdit: a 3-way merge of the form against the stored category (review C-C1)', () => {
	const original = () => cat('general', { tier: 'pub', description: { en: 'Old' } });

	it('a stale form whose tier was not touched keeps the stored tier: no move', () => {
		// another admin moved General to staff after this form opened
		const stored = { ...original(), tier: 'staff' as const, order: 40 };
		const draft = { ...original(), description: { en: 'Fixed typo' } };
		const plan = planCategoryEdit(original(), draft, stored);
		expect(plan.move).toBeNull();
		expect(plan.keptTier).toBe('staff');
		expect(plan.next.tier).toBe('staff');
		expect(plan.next.description).toEqual({ en: 'Fixed typo' });
		// a field this form did not change is the stored one (review C-M1)
		expect(plan.next.order).toBe(40);
	});

	it('a tier picked in this form moves from the stored tier', () => {
		const draft = { ...original(), tier: 'mem' as const };
		const plan = planCategoryEdit(original(), draft, original());
		expect(plan.move).toEqual({ from: 'pub', to: 'mem' });
		expect(plan.next.tier).toBe('mem');
		expect(plan.keptTier).toBeNull();
	});

	it('a picked tier the stored category already has is no move (a finished earlier attempt)', () => {
		const draft = { ...original(), tier: 'mem' as const };
		const plan = planCategoryEdit(original(), draft, { ...original(), tier: 'mem' });
		expect(plan.move).toBeNull();
		expect(plan.keptTier).toBeNull();
		expect(plan.next.tier).toBe('mem');
	});

	it('refuses a picked tier when the stored tier changed elsewhere since the form opened', () => {
		const draft = { ...original(), tier: 'mem' as const };
		expect(() => planCategoryEdit(original(), draft, { ...original(), tier: 'staff' })).toThrow(
			'customize.err_tier_changed'
		);
	});

	it('takes only the fields this form changed; the rest come from the stored version', () => {
		const stored = { ...original(), color: '#111111', name: { en: 'General!' } };
		const draft = { ...original(), icon: 'star', post_types: ['discussion', 'question'] };
		const plan = planCategoryEdit(original(), draft, stored);
		expect(plan.next).toEqual({
			...stored,
			icon: 'star',
			post_types: ['discussion', 'question']
		});
	});

	it('a reordered post type list is not a change', () => {
		const o = cat('general', { post_types: ['discussion', 'question'] });
		const stored = { ...o, post_types: ['discussion', 'question', 'announcement'] };
		const plan = planCategoryEdit(o, { ...o, post_types: ['question', 'discussion'] }, stored);
		expect(plan.next.post_types).toEqual(stored.post_types);
	});

	it('refuses a key change', () => {
		expect(() => planCategoryEdit(original(), cat('other'), original())).toThrow(
			'customize.err_key_immutable'
		);
	});
});

/** getEntry answering the stored category entry, and folders in `folders` (with content counts). */
const storedWorld = (stored: Category, folders: Partial<Record<string, number>> = {}) => {
	world(folders);
	const folderGet = c.getEntry.getMockImplementation()!;
	c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) =>
		rt === 'content' && sp === '/categories' && sn === stored.key
			? { shortname: stored.key, payload: { body: { ...stored } } }
			: folderGet(rt, sp, sn)
	);
};

describe('saveCategoryEdit: the stale-form save path (review C-C1)', () => {
	const original = () => cat('jobs', { tier: 'pub', description: { en: 'Old' } });

	it('C1: a typo fix in a form opened before another admin moved the category moves nothing', async () => {
		storedWorld({ ...original(), tier: 'staff' }, { staff: 3 });
		const draft = { ...original(), description: { en: 'Fixed typo' } };
		const plan = await saveCategoryEdit(original(), draft);
		expect(t.moveCategoryTier).not.toHaveBeenCalled();
		expect(plan.keptTier).toBe('staff');
		const entry = c.update.mock.calls.find(([rt]) => rt === 'content');
		expect(entry?.slice(0, 3)).toEqual(['content', '/categories', 'jobs']);
		expect(entry?.[3].payload.body).toMatchObject({
			tier: 'staff',
			description: { en: 'Fixed typo' }
		});
		// no folder is created at the stale tier
		expect(c.create).not.toHaveBeenCalled();
	});

	it('a move runs only when confirmed for exactly that from → to', async () => {
		storedWorld(original(), { pub: 2 });
		const draft = { ...original(), tier: 'mem' as const };
		await expect(saveCategoryEdit(original(), draft)).rejects.toThrow(
			'customize.err_move_unconfirmed'
		);
		await expect(
			saveCategoryEdit(original(), draft, { confirmed: { from: 'staff', to: 'mem' } })
		).rejects.toThrow('customize.err_move_unconfirmed');
		expect(c.update).not.toHaveBeenCalled();
		expect(t.moveCategoryTier).not.toHaveBeenCalled();

		// the (mocked) move leaves the threads and the folder at the new tier
		t.moveCategoryTier.mockImplementation(async () =>
			storedWorld({ ...original(), tier: 'mem' }, { mem: 2 })
		);
		await saveCategoryEdit(original(), draft, { confirmed: { from: 'pub', to: 'mem' } });
		expect(t.moveCategoryTier).toHaveBeenCalledTimes(1);
		expect(t.moveCategoryTier.mock.calls[0][0].tier).toBe('pub');
		expect(t.moveCategoryTier.mock.calls[0][1]).toBe('mem');
	});

	it('refuses, writing nothing, when the category is gone', async () => {
		world({});
		await expect(saveCategoryEdit(original(), original())).rejects.toThrow(
			'customize.err_category_gone'
		);
		expect(c.update).not.toHaveBeenCalled();
	});

	it('prepareCategoryEdit reports the move against the fresh stored tier', async () => {
		storedWorld(original(), { pub: 2 });
		const prep = await prepareCategoryEdit(original(), { ...original(), tier: 'staff' });
		expect(prep.plan.move).toEqual({ from: 'pub', to: 'staff' });
		expect(prep.threads).toBe(2);
		expect(prep.inUse).toEqual([]);
	});
});

/**
 * Threads by schema per category folder: `{ '/c/pub/jobs': { thread_question: 2 } }`. Folders
 * listed exist; counts answer queries filtered by schema (and the unfiltered ones in total).
 */
const typedWorld = (stored: Category, threads: Record<string, Record<string, number>>) => {
	c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) => {
		if (rt === 'content' && sp === '/categories' && sn === stored.key)
			return { shortname: sn, payload: { body: { ...stored } } };
		if (rt === 'folder' && `${sp}/${sn}` in threads)
			return { shortname: sn, payload: { body: {} } };
		return null;
	});
	c.query.mockImplementation(async (q: { subpath: string; filter_schema_names?: string[] }) => {
		const per = threads[q.subpath] ?? {};
		const names = q.filter_schema_names ?? Object.keys(per);
		const total = names.reduce((n, s) => n + (per[s] ?? 0), 0);
		return { records: [], total };
	});
};

describe('unticking a post type that still has threads (review C-I1)', () => {
	const help = () => cat('help', { tier: 'pub', post_types: ['discussion', 'question'] });

	it('updateCategory refuses with the counts, writing nothing', async () => {
		typedWorld(help(), { '/c/pub/help': { thread_question: 3, thread_discussion: 1 } });
		const err = await updateCategory(help(), { ...help(), post_types: ['discussion'] }).catch(
			(e) => e
		);
		expect(err).toBeInstanceOf(PostTypesInUseError);
		expect(err.message).toBe('customize.err_type_has_threads');
		expect(err.inUse).toEqual([{ type: 'question', count: 3 }]);
		expect(c.update).not.toHaveBeenCalled();
		expect(c.create).not.toHaveBeenCalled();
		expect(t.moveCategoryTier).not.toHaveBeenCalled();
	});

	it('counts the threads in every tier folder of the key (a half-done move included)', async () => {
		typedWorld(help(), {
			'/c/pub/help': { thread_question: 1 },
			'/c/mem/help': { thread_question: 2 }
		});
		const err = await updateCategory(help(), { ...help(), post_types: ['discussion'] }).catch(
			(e) => e
		);
		expect(err.inUse).toEqual([{ type: 'question', count: 3 }]);
	});

	it('unticking a type with no threads is saved', async () => {
		typedWorld(help(), { '/c/pub/help': { thread_discussion: 4 } });
		await updateCategory(help(), { ...help(), post_types: ['discussion'] });
		expect(c.update.mock.calls.map(([rt]) => rt)).toEqual(['folder', 'content']);
	});

	it('prepareCategoryEdit lists the blocked types before any confirm', async () => {
		typedWorld(help(), { '/c/pub/help': { thread_question: 2 } });
		const prep = await prepareCategoryEdit(help(), {
			...help(),
			tier: 'mem',
			post_types: ['discussion']
		});
		expect(prep.inUse).toEqual([{ type: 'question', count: 2 }]);
	});
});

describe('findSplitMove (review C-I5)', () => {
	const jobs = () => cat('jobs', { tier: 'mem' });

	it('names the other tier when both the entry tier and another tier hold content', async () => {
		world({ mem: 2, pub: 4 });
		expect(await findSplitMove(jobs())).toEqual({ tier: 'pub', count: 4 });
	});

	it('is null when only the entry tier holds content', async () => {
		world({ mem: 3, staff: 0 });
		expect(await findSplitMove(jobs())).toBeNull();
	});

	it('is null when the entry tier is empty (that is findUnfinishedMove)', async () => {
		world({ mem: 0, pub: 4 });
		expect(await findSplitMove(jobs())).toBeNull();
	});
});

describe('the interrupted-move rules, over one read of the folders', () => {
	const scan = (over: Partial<FolderScan>): FolderScan => ({
		own: true,
		content: 0,
		occupied: null,
		...over
	});

	it('unfinishedMoveIn: the occupied tier, unless the entry-tier folder holds content', () => {
		expect(unfinishedMoveIn(scan({ own: false, occupied: 'pub' }))).toBe('pub');
		expect(unfinishedMoveIn(scan({ own: true, content: 0, occupied: 'pub' }))).toBe('pub');
		expect(unfinishedMoveIn(scan({ own: true, content: 2, occupied: 'pub' }))).toBeNull();
		expect(unfinishedMoveIn(scan({ own: false, occupied: null }))).toBeNull();
		// a count dmart did not make (-1) is not content, as before
		expect(unfinishedMoveIn(scan({ own: true, content: -1, occupied: 'pub' }))).toBe('pub');
	});

	it('splitMoveIn: the occupied tier, only while the entry-tier folder holds content', () => {
		expect(splitMoveIn(scan({ own: true, content: 2, occupied: 'pub' }))).toBe('pub');
		expect(splitMoveIn(scan({ own: true, content: 0, occupied: 'pub' }))).toBeNull();
		expect(splitMoveIn(scan({ own: false, content: 0, occupied: 'pub' }))).toBeNull();
		expect(splitMoveIn(scan({ own: true, content: 2, occupied: null }))).toBeNull();
		expect(splitMoveIn(scan({ own: true, content: -1, occupied: 'pub' }))).toBe('pub');
	});
});

/** Records how many folder reads were waiting at once (they each take a few ticks). */
const trackFolderReads = () => {
	const seen = { now: 0, max: 0 };
	const read = c.getEntry.getMockImplementation()!;
	c.getEntry.mockImplementation(async (...args: unknown[]) => {
		seen.max = Math.max(seen.max, ++seen.now);
		for (let i = 0; i < 3; i++) await Promise.resolve();
		seen.now--;
		return read(...args);
	});
	return seen;
};

describe('inspectCategory (review A4: the editor reads the folders once)', () => {
	const jobs = () => cat('jobs', { tier: 'mem' });
	const inspect = async (x: Category) => {
		const r = inspectCategory(x);
		return { threads: await r.threads, move: await r.move };
	};

	it('a settled category: its threads, no move; one read per tier folder, all together', async () => {
		world({ mem: 3 });
		const seen = trackFolderReads();
		expect(await inspect(jobs())).toEqual({ threads: 3, move: null });
		expect(c.getEntry).toHaveBeenCalledTimes(TIER_KEYS.length);
		expect(seen.max).toBe(TIER_KEYS.length);
		// the entry tier's deep count and its threads count, nothing for the other tiers
		expect(c.query).toHaveBeenCalledTimes(2);
		expect(c.query.mock.calls.map(([q]) => [q.subpath, q.exact_subpath])).toEqual(
			expect.arrayContaining([
				['/c/mem/jobs', false],
				['/c/mem/jobs', true]
			])
		);
	});

	it('a failed read of another tier still gives the threads of the entry tier', async () => {
		world({ mem: 3 });
		const read = c.getEntry.getMockImplementation()!;
		c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) => {
			if (rt === 'folder' && sp === '/c/pub') throw new Error('HTTP 500');
			return read(rt, sp, sn);
		});
		const r = inspectCategory(jobs());
		expect(await r.threads).toBe(3);
		await expect(r.move).rejects.toThrow('HTTP 500');
	});

	it('an unfinished move: the other tier, without a count', async () => {
		world({ pub: 4 });
		expect(await inspect(jobs())).toEqual({ threads: 0, move: { tier: 'pub', count: null } });
		world({ mem: 0, pub: 4 });
		expect(await inspect(jobs())).toEqual({ threads: 0, move: { tier: 'pub', count: null } });
	});

	it('a split: the other tier and its threads', async () => {
		world({ mem: 2, pub: 4 });
		expect(await inspect(jobs())).toEqual({ threads: 2, move: { tier: 'pub', count: 4 } });
	});

	it('an empty folder elsewhere is no move', async () => {
		world({ mem: 3, staff: 0 });
		expect(await inspect(jobs())).toEqual({ threads: 3, move: null });
		world({ staff: 0 });
		expect(await inspect(jobs())).toEqual({ threads: 0, move: null });
	});

	it('with folders in two other tiers, the first that holds content (tier order) is the one', async () => {
		world({ pub: 0, mem: 5, staff: 7 }, false);
		const r = inspectCategory(cat('jobs', { tier: 'pubstaff' }));
		expect(await r.move).toEqual({ tier: 'mem', count: null });
		// pub was read and is empty, mem holds content: staff is never counted
		expect(c.query.mock.calls.map(([q]) => q.subpath)).not.toContain('/c/staff/jobs');
	});

	it('decides what the serial finders decided before it, for every entry tier', async () => {
		// findUnfinishedMove and findSplitMove as they were before review A4, read for read
		const folder = async (t: string, key: string) => !!(await c.getEntry('folder', `/c/${t}`, key));
		const deep = async (t: string, key: string) =>
			(await c.query({ subpath: `/c/${t}/${key}`, exact_subpath: false })).total as number;
		const exact = async (t: string, key: string) =>
			(await c.query({ subpath: `/c/${t}/${key}`, exact_subpath: true })).total as number;
		const others = async (x: Category) => {
			const out: string[] = [];
			for (const t of TIER_KEYS) if (t !== x.tier && (await folder(t, x.key))) out.push(t);
			return out;
		};
		const oldUnfinished = async (x: Category) => {
			if ((await folder(x.tier, x.key)) && (await deep(x.tier, x.key)) > 0) return null;
			for (const t of await others(x)) if ((await deep(t, x.key)) > 0) return t;
			return null;
		};
		const oldSplit = async (x: Category) => {
			if (!(await folder(x.tier, x.key)) || (await deep(x.tier, x.key)) === 0) return null;
			for (const t of await others(x))
				if ((await deep(t, x.key)) > 0) return { tier: t, count: await exact(t, x.key) };
			return null;
		};
		const oldThreads = async (x: Category) =>
			(await folder(x.tier, x.key)) ? exact(x.tier, x.key) : 0;

		const worlds: Partial<Record<string, number>>[] = [
			{},
			{ mem: 3 },
			{ mem: 0 },
			{ pub: 4 },
			{ mem: 0, pub: 4 },
			{ mem: 2, pub: 4 },
			{ mem: 3, staff: 0 },
			{ staff: 0 },
			{ pub: 0, staff: 6 },
			{ mem: 1, pub: 0, staff: 6 },
			{ priv: 2, pub: 1 },
			{ pub: 2, pubstaff: 3, mem: 4, memstaff: 5, staff: 6, priv: 7 },
			// a count dmart did not make
			{ mem: -1, pub: 4 },
			{ mem: -1 }
		];
		for (const w of worlds)
			for (const tier of TIER_KEYS) {
				world(w);
				const x = cat('jobs', { tier });
				const unfinished = await oldUnfinished(x);
				const want = {
					threads: await oldThreads(x),
					move: unfinished ? { tier: unfinished, count: null } : await oldSplit(x)
				};
				const label = `${tier} ${JSON.stringify(w)}`;
				expect(await inspect(x), label).toEqual(want);
				expect(await findUnfinishedMove(x), label).toBe(unfinished);
				expect(await findSplitMove(x), label).toEqual(await oldSplit(x));
			}
	});

	it('a failed folder read fails both answers (the page shows neither)', async () => {
		c.getEntry.mockRejectedValue(new Error('offline'));
		const r = inspectCategory(jobs());
		await expect(r.threads).rejects.toThrow('offline');
		await expect(r.move).rejects.toThrow('offline');
	});
});

describe('the finders read the tier folders together', () => {
	it('findUnfinishedMove and findSplitMove probe every tier folder at once', async () => {
		world({ mem: 0, pub: 4 });
		let seen = trackFolderReads();
		expect(await findUnfinishedMove(cat('jobs', { tier: 'mem' }))).toBe('pub');
		expect(seen.max).toBe(TIER_KEYS.length);
		world({ mem: 2, pub: 4 });
		seen = trackFolderReads();
		expect(await findSplitMove(cat('jobs', { tier: 'mem' }))).toEqual({ tier: 'pub', count: 4 });
		expect(seen.max).toBe(TIER_KEYS.length);
	});
});

describe('updateCategory and reports', () => {
	const reports = [{ shortname: 'r1' }];
	beforeEach(() => {
		m.categoryReports.mockReset().mockResolvedValue(reports);
		m.rerouteReports.mockReset().mockResolvedValue(undefined);
	});

	it('a category going private marks its reports private before the tier move; leaving private, after it', async () => {
		const order: string[] = [];
		m.rerouteReports.mockImplementation(async (_r: unknown, to: { private: boolean }) => {
			order.push(`reroute:${to.private}`);
		});
		c.update.mockImplementation(async () => void order.push('update'));
		t.moveCategoryTier.mockImplementation(async () => void order.push('move'));

		const prev = cat('jobs', { tier: 'mem' });
		await updateCategory(prev, { ...prev, tier: 'priv' });
		expect(m.categoryReports).toHaveBeenCalledWith('jobs');
		expect(m.rerouteReports).toHaveBeenCalledWith(reports, { category: 'jobs', private: true });
		expect(order[0]).toBe('reroute:true');
		expect(order.indexOf('move')).toBeGreaterThan(0);

		order.length = 0;
		const priv = cat('jobs', { tier: 'priv' });
		await updateCategory(priv, { ...priv, tier: 'staff' });
		expect(order.at(-1)).toBe('reroute:false');
		expect(order.indexOf('move')).toBeLessThan(order.indexOf('reroute:false'));
		expect(m.rerouteReports).toHaveBeenLastCalledWith(reports, {
			category: 'jobs',
			private: false
		});
	});

	// like the real rerouteReports: writes only the reports that differ
	const realLike = () =>
		m.rerouteReports.mockImplementation(
			async (rs: { shortname: string; category: string; private: boolean }[], to) => {
				for (const r of rs)
					if (r.category !== to.category || r.private !== to.private)
						await c.update('content', '/reports', r.shortname, {});
			}
		);
	const reportWrites = () => c.update.mock.calls.filter(([, sp]) => sp === '/reports');

	it('an edit with no tier change writes nothing when the reports are already right', async () => {
		realLike();
		m.categoryReports.mockResolvedValue([{ shortname: 'r1', category: 'jobs', private: false }]);
		const prev = cat('jobs', { tier: 'mem' });
		await updateCategory(prev, { ...prev });
		expect(reportWrites()).toHaveLength(0);
	});

	it('a rerun after a failure late in the move (stored tier already new) finishes the reports', async () => {
		realLike();
		m.categoryReports.mockResolvedValue([{ shortname: 'r1', category: 'jobs', private: true }]);
		const priv = cat('jobs', { tier: 'priv' });
		const next = { ...priv, tier: 'staff' as const };
		// the first run: the move ends, then the folder policy fails; the sweep never runs
		folderWith('staff', ['discussion']);
		c.update.mockRejectedValueOnce(new Error('folder policy failed'));
		await expect(updateCategory(priv, next)).rejects.toThrow('folder policy failed');
		expect(reportWrites()).toHaveLength(0);
		// the retry sees the stored tier as the new one
		c.update.mockReset().mockResolvedValue(undefined);
		await updateCategory(next, next);
		expect(reportWrites().map(([, , sn]) => sn)).toEqual(['r1']);
	});

	it('a report filed during the move as public is made private afterwards', async () => {
		realLike();
		const order: string[] = [];
		t.moveCategoryTier.mockImplementation(async () => void order.push('move'));
		m.categoryReports
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ shortname: 'late', category: 'jobs', private: false }]);
		c.update.mockImplementation(
			async (_rt, sp) => void order.push(sp === '/reports' ? 'report' : 'u')
		);
		const prev = cat('jobs', { tier: 'mem' });
		await updateCategory(prev, { ...prev, tier: 'priv' });
		expect(m.categoryReports).toHaveBeenCalledTimes(2);
		expect(order.indexOf('report')).toBeGreaterThan(order.indexOf('move'));
		expect(reportWrites()).toHaveLength(1);
	});
});

describe('category keys custom roles cannot grant', () => {
	it('validateCategory refuses a new key with two underscores in a row, never an existing one', () => {
		expect(validateCategory(cat('vip__room'), [], TYPES)).toEqual([
			'customize.err_key_underscores'
		]);
		expect(validateCategory(cat('__all_subpaths__'), [], TYPES)).toEqual([
			'customize.err_key_underscores'
		]);
		expect(validateCategory(cat('vip_room'), [], TYPES)).toEqual([]);
		expect(validateCategory(cat('vip__room'), [], TYPES, { existing: true })).toEqual([]);
	});
});

const role = (key: string, over: Partial<CustomRole> = {}): CustomRole => ({
	key,
	name: { en: key },
	description: {},
	powers: {},
	applied: null,
	...over
});

describe('category keys and custom roles (spec "Category changes")', () => {
	it("validateCategory refuses a new key still in a role's applied, retired roles included", () => {
		const roles = [
			role('r11111111', { powers: { jobs: 'read' }, applied: null }),
			role('r22222222', { powers: {}, applied: { old: 'read' }, retired: true })
		];
		expect(validateCategory(cat('old'), [], TYPES, { roles })).toContain(
			'customize.err_key_in_role'
		);
		// powers alone (not applied yet) hold nothing on the server
		expect(validateCategory(cat('jobs'), [], TYPES, { roles })).toEqual([]);
		// an existing category's key is its own
		expect(validateCategory(cat('old'), [], TYPES, { existing: true, roles })).toEqual([]);
	});

	it("createCategory refuses a key still in a role's applied (customize.err_key_in_role)", async () => {
		st.roles = [role('r11111111', { powers: {}, applied: { jobs: 'start' } })];
		await expect(createCategory(cat('jobs'))).rejects.toThrow('customize.err_key_in_role');
		expect(c.create).not.toHaveBeenCalled();
		expect(c.update).not.toHaveBeenCalled();

		// after Apply now (applied no longer names it) the key is free again
		st.roles = [role('r11111111', { powers: {}, applied: {} })];
		await createCategory(cat('jobs'));
		expect(c.create.mock.calls.map(([rt]) => rt)).toEqual(['folder', 'content']);
	});

	it("deleteCategory drops the key from every role's powers", async () => {
		world({ pub: 0 });
		st.roles = [
			role('r11111111', {
				powers: { jobs: 'read', b: 'start' },
				applied: { jobs: 'read', b: 'start' }
			}),
			role('r22222222', { powers: { jobs: 'moderate' }, applied: null }),
			role('r33333333', { powers: { b: 'reply' }, applied: { b: 'reply' } })
		];
		c.remove.mockImplementation(async () => void st.log.push('remove'));
		await deleteCategory(cat('jobs'), []);
		expect(st.roles.map((r) => [r.powers, r.applied])).toEqual([
			[{ b: 'start' }, { jobs: 'read', b: 'start' }],
			[{}, null],
			[{ b: 'reply' }, { b: 'reply' }]
		]);
		// the roles change before anything is deleted: a failed delete is then run again from the
		// category page, and a failed settings write deletes nothing
		expect(st.log).toEqual(['settings', 'remove', 'remove']);
	});

	it('deleteCategory writes no settings when no role names the category', async () => {
		world({ pub: 0 });
		st.roles = [role('r11111111', { powers: { b: 'read' }, applied: { jobs: 'read' } })];
		await deleteCategory(cat('jobs'), []);
		expect(updateSettings).not.toHaveBeenCalled();
		expect(c.remove).toHaveBeenCalledTimes(2);
	});

	it('a refused delete changes no role', async () => {
		world({ pub: 3 });
		st.roles = [role('r11111111', { powers: { jobs: 'read' } })];
		await expect(deleteCategory(cat('jobs'), [])).rejects.toThrow('customize.err_not_empty');
		expect(updateSettings).not.toHaveBeenCalled();
	});
});

describe('postTypesInUse', () => {
	it('counts each post type across every tier folder, sending every count at once', async () => {
		const pending: (() => void)[] = [];
		c.query.mockReset();
		c.query.mockImplementation(
			(q: { subpath: string; filter_schema_names: string[] }) =>
				new Promise((resolve) =>
					pending.push(() =>
						resolve({
							records: [],
							total:
								q.filter_schema_names[0] === 'thread_question' && q.subpath.includes('/mem/')
									? 2
									: 0
						})
					)
				)
		);
		const out = postTypesInUse('qa', ['question', 'poll']);
		await new Promise((r) => setTimeout(r, 0));
		expect(c.query).toHaveBeenCalledTimes(2 * TIER_KEYS.length); // 2 types x every tier
		pending.forEach((go) => go());
		expect(await out).toEqual([{ type: 'question', count: 2 }]);
	});
});
