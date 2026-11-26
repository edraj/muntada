/* eslint-disable @typescript-eslint/no-explicit-any */
// The Rules and About pages (/settings/pages, and the settings' `pages` flags) against the live
// dmart: the install writes their schema and marker; the forum admin saves them and a visitor
// reads them, flags included, and so does the snapshot generator; clearing a page empties it and
// takes its flag off; the schema refuses a page past 20 000 characters or an unknown key; members
// and visitors can't write them; and a forum from before the pages (no schema, no marker) reads as
// "needs update" until "Update forum" brings both, keeping its stored settings.
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});

import { createClient } from '../../scripts/seo/dmart.mjs';
import { readForum } from '../../scripts/seo/forum.mjs';
import { buildOutput } from '../../scripts/seo/pages.mjs';
import { saveForumPages } from '$lib/forum/admin/forumPagesAdmin';
import { fetchForumPages, probeForumPages } from '$lib/forum/forumPages';
import { fetchSettings } from '$lib/forum/settings';
import { FORUM_PAGE_MAX } from '$lib/model/forumPages';
import { PAGES_READY } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import { forumPagesSchema } from '$lib/model/schemas';
import { runInstall, updateInput } from '$lib/setup/installer';
import { DMART_URL } from './env';
import { SPACE, failure, freshForum, req, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let fa: U, m: U;

const RULES = '## Be kind\n\nNo spam, no **personal attacks**. قواعد المنتدى.';
const ABOUT = 'A forum about *bread*.';

/** A pages write as `token` (dmart merges `body` in). */
function writePages(token: string, body: Record<string, unknown>, request_type = 'update') {
	return req(token, request_type, 'content', 'settings', 'pages', {
		is_active: true,
		payload: { content_type: 'json', schema_shortname: 'forum_pages', body }
	});
}

async function storedPages(): Promise<any> {
	const e = await api(await adminToken()).entry(`content/${SPACE}/settings/pages`);
	return e.payload?.body ?? e.attributes?.payload?.body;
}

beforeAll(async () => {
	await freshForum();
	[fa, m] = await Promise.all([registerUser('itpagfa'), registerUser('itpagm')]);
	await grantRoles(fa.shortname, rolesForForumRole(SPACE, 'admin'));
	await grantRoles(m.shortname, rolesForForumRole(SPACE, 'member'));
}, 120_000);

describe('Rules and About pages', () => {
	it('the install writes the pages schema and the marker; no page is written yet', async () => {
		const root = await adminToken();
		const schema = await api(root).entry(`schema/${SPACE}/schema/forum_pages`);
		expect(schema.payload?.body ?? schema.attributes?.payload?.body).toEqual(forumPagesSchema);
		useClient(fa.token);
		expect(await probeForumPages()).toBe('ready');
		useClient(null);
		expect(await fetchForumPages()).toEqual({ rules: '', about: '' });
		expect((await fetchSettings())?.pages).toEqual({ rules: false, about: false });
	});

	it('the forum admin saves both; a visitor reads them and the flags', async () => {
		useClient(fa.token);
		expect(await saveForumPages({ rules: RULES, about: ABOUT })).toEqual({
			rules: true,
			about: true
		});
		useClient(null);
		expect(await fetchForumPages()).toEqual({ rules: RULES, about: ABOUT });
		expect((await fetchSettings())?.pages).toEqual({ rules: true, about: true });
	});

	it('the snapshot generator reads them as a visitor and snapshots both', async () => {
		const forum = await readForum(createClient({ dmartUrl: DMART_URL, space: SPACE, delayMs: 0 }), {
			maxThreads: 100,
			replies: 5
		});
		expect(forum.pages.rules).toBe(RULES);
		expect(forum.pages.updated).toBeInstanceOf(Date);
		const out = buildOutput(forum, {
			origin: 'https://forum.example',
			indexHtml: '<!doctype html><html><head></head><body><div></div></body></html>',
			image: null
		});
		expect(out.files.get('rules/index.html')).toContain('<p>Be kind</p>');
		expect(out.files.get('about/index.html')).toContain('<p>A forum about bread.</p>');
		expect(out.files.get('sitemap.xml')).toContain('<loc>https://forum.example/rules</loc>');
	});

	it('clearing a page empties it for a visitor and takes its flag off', async () => {
		useClient(fa.token);
		expect(await saveForumPages({ rules: '  ', about: ABOUT })).toEqual({
			rules: false,
			about: true
		});
		useClient(null);
		expect(await fetchForumPages()).toEqual({ rules: '', about: ABOUT });
		expect((await fetchSettings())?.pages).toEqual({ rules: false, about: true });
		useClient(fa.token);
		await saveForumPages({ rules: RULES, about: ABOUT });
	});

	it(`the schema takes ${FORUM_PAGE_MAX} characters and refuses more, or an unknown key`, async () => {
		const full = 'ق'.repeat(FORUM_PAGE_MAX);
		const ok = await writePages(fa.token, { rules: full, about: ABOUT });
		expect(ok.status, JSON.stringify(ok.error ?? null)).toBe('success');
		for (const bad of [
			{ rules: full + 'ق', about: ABOUT },
			{ rules: RULES, about: 'x'.repeat(FORUM_PAGE_MAX + 1) },
			{ rules: RULES, about: ABOUT, footer: 'x' },
			{ rules: 7, about: ABOUT }
		]) {
			const res = await writePages(fa.token, bad);
			expect(res.status, JSON.stringify(bad).slice(0, 60)).toBe('failed');
		}
		expect((await storedPages()).rules).toBe(full);
		await writePages(fa.token, { rules: RULES, about: ABOUT });
	});

	it('members and visitors cannot write them, nor create them', async () => {
		for (const token of [m.token, '']) {
			const res = await writePages(token, { rules: 'hijacked', about: ABOUT });
			expect(res.status).toBe('failed');
		}
		expect(failure(await writePages(m.token, { rules: 'hijacked', about: '' })).code).toBe(401);
		expect((await storedPages()).rules).toBe(RULES);

		// with no entry there, a member's create is refused too
		const root = await adminToken();
		const del = await req(root, 'delete', 'content', 'settings', 'pages', {});
		expect(del.status, JSON.stringify(del)).toBe('success');
		const made = await writePages(m.token, { rules: 'hijacked', about: '' }, 'create');
		expect(made.status).toBe('failed');
		expect(failure(made).code).toBe(401);
		useClient(null);
		expect(await fetchForumPages()).toEqual({ rules: '', about: '' });

		// the admin's next save makes it again
		useClient(fa.token);
		await saveForumPages({ rules: RULES, about: ABOUT });
		useClient(null);
		expect(await fetchForumPages()).toEqual({ rules: RULES, about: ABOUT });
	});

	it('a forum from before the pages needs "Update forum", which brings the schema and the marker', async () => {
		const root = await adminToken();
		// what an older install left: no pages entry, schema or marker, and no flags
		for (const [rt, sp, sn] of [
			['content', 'settings', 'pages'],
			['content', 'settings', PAGES_READY],
			['schema', 'schema', 'forum_pages']
		]) {
			const del = await req(root, 'delete', rt, sp, sn, {});
			expect(del.status, `${sn}: ${JSON.stringify(del)}`).toBe('success');
		}
		const unflag = await req(root, 'update', 'content', 'settings', 'forum', {
			payload: {
				content_type: 'json',
				schema_shortname: 'forum_settings',
				body: { pages: { rules: false, about: true } }
			}
		});
		expect(unflag.status, JSON.stringify(unflag)).toBe('success');

		useClient(fa.token);
		expect(await probeForumPages()).toBe('needs_update');
		// readers still read the forum: no page, no error
		useClient(null);
		expect(await fetchForumPages()).toEqual({ rules: '', about: '' });
		expect((await fetchSettings())?.name).toBeTruthy();

		useClient(root);
		await runInstall(await updateInput(SPACE), () => {});
		useClient(fa.token);
		expect(await probeForumPages()).toBe('ready');
		const schema = await api(root).entry(`schema/${SPACE}/schema/forum_pages`);
		expect(schema.payload?.body ?? schema.attributes?.payload?.body).toEqual(forumPagesSchema);
		// the stored settings are kept as they were
		expect((await fetchSettings())?.pages).toEqual({ rules: false, about: true });
		expect(await saveForumPages({ rules: RULES, about: '' })).toEqual({
			rules: true,
			about: false
		});
	});
});
