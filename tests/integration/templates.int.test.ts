/* eslint-disable @typescript-eslint/no-explicit-any */
// Post templates (a category's `template`, its starting text for new threads) against the live
// dmart: the install writes the marker and a category schema that takes the text; the forum admin
// saves one, a visitor reads it with the categories, and clearing it takes it away; the schema
// refuses one past 4000 characters. A forum from before templates (category schema without the
// field, no marker) reads as "needs update", still reads its categories and still saves a
// category edit, until "Update forum" brings both.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});

import { createCategory, saveCategoryEdit } from '$lib/forum/admin/categoriesAdmin';
import { fetchCategories } from '$lib/forum/settings';
import { probeTemplates } from '$lib/forum/templates';
import { TEMPLATES_READY } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import { categorySchema } from '$lib/model/schemas';
import { TEMPLATE_MAX } from '$lib/model/template';
import type { Category } from '$lib/model/types';
import { runInstall, updateInput } from '$lib/setup/installer';
import { SPACE, freshForum, req, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let fa: U;

const BUG = '## Steps to reproduce\n\n1. \n\n## What happened\n\n';

const cat = (key: string, over: Partial<Category> = {}): Category => ({
	key,
	name: { en: key },
	description: {},
	icon: 'bug',
	color: '#0369a1',
	order: 50,
	parent: null,
	post_types: ['discussion'],
	tier: 'pub',
	...over
});

/** The category as a visitor reads it with the forum's categories. */
async function asVisitor(key: string): Promise<Category | undefined> {
	useClient(null);
	try {
		return (await fetchCategories()).find((c) => c.key === key);
	} finally {
		useClient(fa.token);
	}
}

async function storedBody(key: string): Promise<any> {
	const e = await api(admin).entry(`content/${SPACE}/categories/${key}`);
	return e.payload?.body ?? e.attributes?.payload?.body;
}

/** A light update of the category's stored body as `token` (dmart merges `body` in). */
function patchCategory(token: string, key: string, body: Record<string, unknown>) {
	return req(token, 'update', 'content', 'categories', key, {
		payload: { content_type: 'json', schema_shortname: 'category', body }
	});
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	fa = await registerUser('ittplfa');
	await grantRoles(fa.shortname, rolesForForumRole(SPACE, 'admin'));
	useClient(fa.token);
}, 120_000);

afterAll(async () => {
	if (fa) await req(admin, 'delete', 'user', 'users', fa.shortname, {}, 'management');
});

describe('post templates', () => {
	it('the install writes its marker, and the forum admin sees templates ready', async () => {
		useClient(fa.token);
		expect(await probeTemplates()).toBe('ready');
		const e = await api(fa.token).entry(`content/${SPACE}/settings/${TEMPLATES_READY}`);
		expect(e.status).not.toBe('failed');
	});

	it('the forum admin saves a starting text; a visitor reads it with the categories', async () => {
		useClient(fa.token);
		await createCategory(cat('bugs', { template: BUG }));
		expect((await asVisitor('bugs'))?.template).toBe(BUG);
		// a category without one reads as none
		await createCategory(cat('chat'));
		expect((await asVisitor('chat'))?.template).toBe('');
		expect(await storedBody('chat')).not.toHaveProperty('template');
	});

	it('an edit changes it, and clearing it takes it away', async () => {
		useClient(fa.token);
		const opened = (await asVisitor('bugs'))!;
		await saveCategoryEdit(opened, { ...opened, template: `${BUG}## Expected\n` });
		const changed = (await asVisitor('bugs'))!;
		expect(changed.template).toBe(`${BUG}## Expected\n`);
		await saveCategoryEdit(changed, { ...changed, template: '' });
		expect((await asVisitor('bugs'))?.template).toBe('');
		expect((await storedBody('bugs'))?.template ?? null).toBeNull();
		// the rest of the category is as it was
		expect((await asVisitor('bugs'))?.icon).toBe('bug');
	});

	it('the schema takes 4000 characters and refuses one more', async () => {
		const ok = await patchCategory(fa.token, 'bugs', { template: 'x'.repeat(TEMPLATE_MAX) });
		expect(ok.status, JSON.stringify(ok).slice(0, 300)).toBe('success');
		const res = await patchCategory(fa.token, 'bugs', { template: 'x'.repeat(TEMPLATE_MAX + 1) });
		expect(res.status).toBe('failed');
		expect((await storedBody('bugs')).template).toHaveLength(TEMPLATE_MAX);
		const back = await patchCategory(fa.token, 'bugs', { template: BUG });
		expect(back.status).toBe('success');
	});

	it('a forum from before templates keeps working and needs "Update forum" for them', async () => {
		// what an older install left: the category schema without `template`, and no marker
		const old: any = structuredClone(categorySchema);
		// dmart merges an update into the stored body: a null takes the property away
		old.properties.template = null;
		const put = await req(admin, 'update', 'schema', 'schema', 'category', {
			payload: { content_type: 'json', schema_shortname: 'meta_schema', body: old }
		});
		expect(put.status, JSON.stringify(put)).toBe('success');
		const schemaNow = await api(admin).entry(`schema/${SPACE}/schema/category`);
		const oldBody = schemaNow.payload?.body ?? schemaNow.attributes?.payload?.body;
		expect(oldBody.properties.template).toBeUndefined();
		const del = await req(admin, 'delete', 'content', 'settings', TEMPLATES_READY, {});
		expect(del.status, JSON.stringify(del)).toBe('success');

		useClient(fa.token);
		expect(await probeTemplates()).toBe('needs_update');
		// readers still read the categories (what is stored stays as it is)
		const cats = await (async () => {
			useClient(null);
			try {
				return await fetchCategories();
			} finally {
				useClient(fa.token);
			}
		})();
		expect(cats.find((c) => c.key === 'chat')?.template).toBe('');
		expect(cats.find((c) => c.key === 'bugs')?.template).toBe(BUG);
		// the category form (no starting text offered) still creates and saves categories
		await createCategory(cat('older', { order: 60 }));
		const older = (await asVisitor('older'))!;
		expect(older.template).toBe('');
		await saveCategoryEdit(older, { ...older, description: { en: 'Still editable' } });
		expect((await asVisitor('older'))?.description).toEqual({ en: 'Still editable' });
		const chat = (await asVisitor('chat'))!;
		await saveCategoryEdit(chat, { ...chat, icon: 'message-circle' });
		expect((await asVisitor('chat'))?.icon).toBe('message-circle');

		useClient(admin);
		await runInstall(await updateInput(SPACE), () => {});
		useClient(fa.token);
		expect(await probeTemplates()).toBe('ready');
		const schema = await api(admin).entry(`schema/${SPACE}/schema/category`);
		const body = schema.payload?.body ?? schema.attributes?.payload?.body;
		expect(body.properties.template.maxLength).toBe(TEMPLATE_MAX);
		// stored starting texts came through the update untouched
		expect((await asVisitor('bugs'))?.template).toBe(BUG);
		// and the field now refuses past the limit again
		const res = await patchCategory(fa.token, 'older', { template: 'x'.repeat(TEMPLATE_MAX + 1) });
		expect(res.status).toBe('failed');
	});
});
