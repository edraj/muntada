// Sections against the dev dmart: deleting a section clears it from the categories that named
// it, then removes it from the settings. Run as a non-super forum admin in the `ittest` space.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});

import { patch } from '$lib/dmart/client';
import { createCategory } from '$lib/forum/admin/categoriesAdmin';
import {
	addSection,
	deleteSection,
	renameSection,
	reorderSections
} from '$lib/forum/admin/sectionsAdmin';
import { currentSettings } from '$lib/forum/admin/settingsAdmin';
import { fetchCategories } from '$lib/forum/settings';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Category } from '$lib/model/types';
import { SPACE, freshForum, req, useClient } from './forum';
import { adminToken, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;

let admin: string;
let fa: U;

const cat = (key: string): Category => ({
	key,
	name: { en: key },
	description: {},
	icon: 'briefcase',
	color: '#0369a1',
	order: 10,
	parent: null,
	post_types: ['discussion'],
	tier: 'pub'
});

const stored = async (key: string): Promise<Category> => {
	const c = (await fetchCategories()).find((x) => x.key === key);
	if (!c) throw new Error(`category ${key} not found`);
	return c;
};

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	fa = await registerUser('itsecfa');
	await grantRoles(fa.shortname, rolesForForumRole(SPACE, 'admin'));
	useClient(fa.token);
}, 60_000);

afterAll(async () => {
	await req(admin, 'delete', 'user', 'users', fa.shortname, {}, 'management');
});

describe('sections (as the forum admin)', () => {
	it('adds, renames and reorders sections', async () => {
		const a = await addSection({ en: 'Help', ar: 'مساعدة' });
		const b = await addSection({ en: 'Help' }); // same name: another key
		expect(b.key).not.toBe(a.key);
		await renameSection(a.key, { en: 'Support' });
		expect((await currentSettings()).sections.find((s) => s.key === a.key)?.name).toEqual({
			en: 'Support'
		});
		await reorderSections([b, { ...a, name: { en: 'Support' } }]);
		expect((await currentSettings()).sections.map((s) => s.key)).toEqual([b.key, a.key]);
		await deleteSection(b.key, []);
		await deleteSection(a.key, []);
		expect((await currentSettings()).sections).toEqual([]);
	});

	it('deleteSection clears the section from its categories, then removes it', async () => {
		const sec = await addSection({ en: 'Temp' });
		await createCategory(cat('sec_a'));
		await createCategory(cat('sec_b'));
		await createCategory(cat('sec_c'));
		// the light body write (only the changed field) that puts a category in a section
		for (const k of ['sec_a', 'sec_b'])
			await patch('content', 'categories', k, {
				payload: { content_type: 'json', schema_shortname: 'category', body: { section: sec.key } }
			});
		expect((await stored('sec_a')).section).toBe(sec.key);

		const before = await fetchCategories();
		await deleteSection(sec.key, before);

		expect((await stored('sec_a')).section).toBeNull();
		expect((await stored('sec_b')).section).toBeNull();
		expect((await stored('sec_c')).section).toBeNull();
		expect((await currentSettings()).sections.find((s) => s.key === sec.key)).toBeUndefined();
	});
});
