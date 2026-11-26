/* eslint-disable @typescript-eslint/no-explicit-any */
// The announcement bar (settings `announcement`) against the live dmart: the install writes its
// marker and a settings schema that takes it; the forum admin saves one and a visitor reads it;
// the schema refuses one past 280 characters or with an unknown tone, audience or key; a member
// can't write the settings; and a forum from before the bar (old schema, no marker) reads as
// "needs update" until "Update forum" brings both, keeping its stored settings.
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});

import { updateSettings } from '$lib/forum/admin/settingsAdmin';
import { probeAnnouncement } from '$lib/forum/announcement';
import { fetchSettings } from '$lib/forum/settings';
import type { Announcement } from '$lib/model/announcement';
import { ANNOUNCEMENT_READY } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import { forumSettingsSchema } from '$lib/model/schemas';
import { runInstall, updateInput } from '$lib/setup/installer';
import { SPACE, failure, freshForum, req, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let fa: U, m: U;

const A: Announcement = {
	on: true,
	text: 'Maintenance **tonight** — see [status](https://status.example)',
	tone: 'warning',
	audience: 'members',
	ends_at: Date.now() + 86_400_000
};

/** A light update of the stored settings body as `token` (dmart merges `body` in). */
function patchSettings(token: string, body: Record<string, unknown>) {
	return req(token, 'update', 'content', 'settings', 'forum', {
		payload: { content_type: 'json', schema_shortname: 'forum_settings', body }
	});
}

async function storedBody(): Promise<any> {
	const e = await api(await adminToken()).entry(`content/${SPACE}/settings/forum`);
	return e.payload?.body ?? e.attributes?.payload?.body;
}

beforeAll(async () => {
	await freshForum();
	[fa, m] = await Promise.all([registerUser('itannfa'), registerUser('itannm')]);
	await grantRoles(fa.shortname, rolesForForumRole(SPACE, 'admin'));
	await grantRoles(m.shortname, rolesForForumRole(SPACE, 'member'));
}, 120_000);

describe('announcement bar', () => {
	it('the install writes its marker, and the forum admin sees the bar ready', async () => {
		useClient(fa.token);
		expect(await probeAnnouncement()).toBe('ready');
		const e = await api(fa.token).entry(`content/${SPACE}/settings/${ANNOUNCEMENT_READY}`);
		expect(e.status).not.toBe('failed');
	});

	it('the forum admin saves one; a visitor reads it with the settings', async () => {
		useClient(fa.token);
		const saved = await updateSettings((s) => ({ ...s, announcement: A }));
		expect(saved.announcement).toEqual(A);
		useClient(null);
		expect((await fetchSettings())?.announcement).toEqual(A);
		// switched off with no end: dmart leaves the stored null out, and it reads back as none
		useClient(fa.token);
		await updateSettings((s) => ({ ...s, announcement: { ...A, on: false, ends_at: null } }));
		expect((await fetchSettings())?.announcement).toEqual({ ...A, on: false, ends_at: null });
	});

	it('the schema refuses a text past 280 characters, an unknown tone, audience or key', async () => {
		for (const bad of [
			{ ...A, text: 'x'.repeat(281) },
			{ ...A, tone: 'loud' },
			{ ...A, audience: 'robots' },
			{ ...A, colour: 'red' },
			{ ...A, ends_at: 'tomorrow' }
		]) {
			const res = await patchSettings(fa.token, { announcement: bad });
			expect(res.status, JSON.stringify(bad).slice(0, 60)).toBe('failed');
		}
		expect((await storedBody()).announcement.text).toBe(A.text);
	});

	it('a member cannot write the settings', async () => {
		const res = await patchSettings(m.token, { announcement: { ...A, text: 'hijacked' } });
		expect(res.status).toBe('failed');
		expect(failure(res).code).toBe(401);
		expect((await storedBody()).announcement.text).toBe(A.text);
	});

	it('a forum from before the bar needs "Update forum", which brings the schema and the marker', async () => {
		const root = await adminToken();
		// what an older install left: the settings schema without `announcement`, and no marker
		const old: any = structuredClone(forumSettingsSchema);
		delete old.properties.announcement;
		const put = await req(root, 'update', 'schema', 'schema', 'forum_settings', {
			payload: { content_type: 'json', schema_shortname: 'meta_schema', body: old }
		});
		expect(put.status, JSON.stringify(put)).toBe('success');
		const del = await req(root, 'delete', 'content', 'settings', ANNOUNCEMENT_READY, {});
		expect(del.status, JSON.stringify(del)).toBe('success');

		useClient(fa.token);
		expect(await probeAnnouncement()).toBe('needs_update');
		// readers still read the forum (what is stored stays as it is)
		useClient(null);
		expect((await fetchSettings())?.name).toBeTruthy();

		useClient(root);
		await runInstall(await updateInput(SPACE), () => {});
		useClient(fa.token);
		expect(await probeAnnouncement()).toBe('ready');
		const schema = await api(root).entry(`schema/${SPACE}/schema/forum_settings`);
		const body = schema.payload?.body ?? schema.attributes?.payload?.body;
		expect(body.properties.announcement.properties.text.maxLength).toBe(280);
		expect((await storedBody()).announcement.text).toBe(A.text);
	});
});
