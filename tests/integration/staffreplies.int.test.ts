/* eslint-disable @typescript-eslint/no-explicit-any */
// Saved replies for staff (round 3, feature 10), against the live dmart: the library is staff
// only. Forum admins, built-in moderators and custom roles with Moderate read, add, edit and
// delete every entry (whoever added it), through the app's own functions; members and visitors
// neither read nor write one, and no one hides an entry with an ACL or moves a post in. The schema
// bounds a reply's text. "Update forum" brings it all to a forum installed without it, and its
// custom roles step gives an older custom role its grant.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/state/session.svelte', () => ({
	session: { user: null, access: { canModerate: () => true } }
}));
vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});
import { selfOps } from '$lib/dmart/client';
import { repairRoles } from '$lib/forum/admin/customRoles';
import { updateSettings } from '$lib/forum/admin/settingsAdmin';
import {
	addStaffReply,
	deleteStaffReply,
	editStaffReply,
	listStaffReplies,
	probeStaffReplies
} from '$lib/forum/staffReplies';
import { customPermissionName, customRoleName } from '$lib/model/customRoles';
import { buildRoles, rolesForForumRole } from '$lib/model/permissions';
import { runInstall, updateInput } from '$lib/setup/installer';
import {
	SPACE,
	content,
	failure,
	freshForum,
	list,
	mk,
	putCustomRole,
	req,
	thread,
	useClient
} from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
const MGMT = 'management';
const FOLDER = 'staff_replies';
const MEMBER = rolesForForumRole(SPACE, 'member');
const MODERATOR = rolesForForumRole(SPACE, 'moderator');
const ADMIN = rolesForForumRole(SPACE, 'admin');
const KEY = 'rsrmod001';
const STARTER = 'rsrstart1';

let admin: string;
let fa: U, mod: U, mod2: U, alice: U, scoped: U, starter: U;
const everyone: string[] = [];

async function user(prefix: string, roles: string[]): Promise<U> {
	const u = await registerUser(prefix);
	everyone.push(u.shortname);
	await grantRoles(u.shortname, roles);
	return u;
}

const ok = (res: any, what = '') =>
	expect(res.status, `${what} ${JSON.stringify(res.error)}`).toBe('success');
const refused = (res: any, what = '') => {
	expect(res.status, `${what}: expected a refusal`).toBe('failed');
	expect(
		[401, 220, 404].includes(failure(res).code as number),
		`${what} ${JSON.stringify(failure(res))}`
	).toBe(true);
};
const reply = (title: string, body = `${title} text`) => content('staff_reply', { title, body });
const stored = async (sn: string) =>
	(await api(admin).entry(`content/${SPACE}/${FOLDER}/${sn}`)) as any;
/** A saved reply made as `token` straight through dmart; its shortname. */
async function made(token: string, title: string): Promise<string> {
	const res = await mk(token, 'content', FOLDER, 'auto', reply(title));
	ok(res, `create ${title}`);
	return res.records[0].shortname;
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	const role = await putCustomRole({
		key: KEY,
		name: { en: 'Reply mods', ar: 'Reply mods' },
		powers: { general: 'moderate', lounge: 'read' }
	} as never);
	const startRole = await putCustomRole({
		key: STARTER,
		name: { en: 'Starters', ar: 'Starters' },
		powers: { general: 'start' }
	} as never);
	[fa, mod, mod2, alice, scoped, starter] = await Promise.all([
		user('itsrfa', ADMIN),
		user('itsrm', MODERATOR),
		user('itsrm2', MODERATOR),
		user('itsra', MEMBER),
		user('itsrcr', [...MEMBER, role]),
		user('itsrst', [...MEMBER, startRole])
	]);
}, 120_000);

afterAll(async () => {
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, MGMT);
});

describe('enforced by dmart', () => {
	it('the install leaves the forum ready for saved replies (the marker anyone reads)', async () => {
		useClient(alice.token);
		expect(await probeStaffReplies()).toBe('ready');
		useClient(mod.token);
		expect(await probeStaffReplies()).toBe('ready');
	});

	it('staff add, list, edit and delete every entry through the app, whoever added it', async () => {
		useClient(mod.token);
		const sn = await addStaffReply('  Off topic  ', '  Please keep to the category, {author}.\n');
		expect(sn).toMatch(/\S/);
		expect((await stored(sn)).owner_shortname).toBe(mod.shortname);
		expect((await stored(sn)).payload.body).toEqual({
			title: 'Off topic',
			body: 'Please keep to the category, {author}.'
		});
		// another moderator reads it, edits it and an admin edits it again
		useClient(mod2.token);
		expect((await listStaffReplies()).map((r) => [r.title, r.author])).toEqual([
			['Off topic', mod.shortname]
		]);
		await editStaffReply(sn, 'Off topic (edited)', 'Moved: stay on topic, {author}.');
		useClient(fa.token);
		expect((await listStaffReplies()).find((r) => r.shortname === sn)?.title).toBe(
			'Off topic (edited)'
		);
		await editStaffReply(sn, 'Off topic', 'Edited by an admin, {author}.');
		expect((await stored(sn)).payload.body.body).toBe('Edited by an admin, {author}.');
		// the custom role's moderator edits the admin's text, then the second moderator deletes it
		useClient(scoped.token);
		expect((await listStaffReplies()).map((r) => r.shortname)).toContain(sn);
		await editStaffReply(sn, 'Off topic', 'Edited through a custom role.');
		useClient(mod2.token);
		await deleteStaffReply(sn);
		expect((await stored(sn)).status).toBe('failed');
		// a second delete finds it gone, which counts as deleted
		await deleteStaffReply(sn);
	});

	it('a custom role with Moderate adds and deletes; the admin’s entry too', async () => {
		useClient(scoped.token);
		const mine = await addStaffReply('Duplicate', 'Asked before: {thread}.');
		expect((await stored(mine)).owner_shortname).toBe(scoped.shortname);
		const theirs = await made(fa.token, 'Admin’s welcome');
		expect((await listStaffReplies()).map((r) => r.title)).toEqual(
			expect.arrayContaining(['Duplicate', 'Admin’s welcome'])
		);
		await deleteStaffReply(theirs);
		await deleteStaffReply(mine);
		expect(await listStaffReplies()).toEqual([]);
	});

	it('members, visitors and a role without Moderate neither read nor write the library', async () => {
		const sn = await made(mod.token, 'Staff only');
		const one = `content/${SPACE}/${FOLDER}/${sn}`;
		for (const [who, token] of [
			['member', alice.token],
			['starter', starter.token]
		] as const) {
			expect(await list(token, `/${FOLDER}`), who).toEqual([]);
			expect((await api(token).entry(one)).status, who).toBe('failed');
			refused(await mk(token, 'content', FOLDER, 'auto', reply('Mine')), `${who} create`);
			refused(await req(token, 'update', 'content', FOLDER, sn, reply('Changed')), `${who} update`);
			refused(await req(token, 'patch', 'content', FOLDER, sn, reply('Changed')), `${who} patch`);
			refused(await req(token, 'delete', 'content', FOLDER, sn), `${who} delete`);
			// the app's own calls: an empty library, refused writes
			useClient(token);
			expect(await listStaffReplies(), who).toEqual([]);
			await expect(addStaffReply('Mine', 'x'), who).rejects.toThrow('savedreplies.err_refused');
			await expect(editStaffReply(sn, 'Mine', 'x'), who).rejects.toThrow(
				'savedreplies.err_refused'
			);
			await expect(deleteStaffReply(sn), who).rejects.toThrow('savedreplies.err_refused');
		}
		// a visitor (no session): nothing listed, nothing by name, no write
		expect(await list(undefined, `/${FOLDER}`)).toEqual([]);
		expect((await api().entry(one)).status).toBe('failed');
		const anon = await api().request({
			request_type: 'create',
			space_name: SPACE,
			records: [
				{ resource_type: 'content', subpath: FOLDER, shortname: 'auto', attributes: reply('x') }
			]
		});
		expect(anon.status).toBe('failed');
		// still there, unchanged
		expect((await stored(sn)).payload.body.title).toBe('Staff only');
		ok(await req(mod.token, 'delete', 'content', FOLDER, sn));
	});

	it('no one hides an entry with an ACL, tags one, or moves a post in', async () => {
		const acl = [{ user_shortname: mod2.shortname, denied: ['view', 'query'] }];
		for (const token of [mod.token, fa.token, scoped.token]) {
			refused(await mk(token, 'content', FOLDER, 'auto', { ...reply('Hidden'), acl }), 'acl');
			refused(await mk(token, 'content', FOLDER, 'auto', { ...reply('Tagged'), tags: ['x'] }));
		}
		const sn = await made(mod.token, 'Open to staff');
		refused(await req(mod.token, 'update', 'content', FOLDER, sn, { acl }), 'acl update');
		refused(await req(fa.token, 'patch', 'content', FOLDER, sn, { ...reply('x'), acl }));
		// a thread moved in, by a forum admin (who may move it out of its category)
		const t = await thread(fa.token, 'pub', 'general', 'not a saved reply');
		const move = (token: string) =>
			api(token).request({
				request_type: 'move',
				space_name: SPACE,
				records: [
					{
						resource_type: 'content',
						subpath: 'c/pub/general',
						shortname: t,
						attributes: {
							src_subpath: 'c/pub/general',
							src_shortname: t,
							dest_subpath: FOLDER,
							dest_shortname: t
						}
					}
				]
			});
		refused(await move(fa.token), 'move in, forum admin');
		refused(await move(mod.token), 'move in, moderator');
		expect((await stored(t)).status).toBe('failed');
		ok(await req(mod.token, 'delete', 'content', FOLDER, sn));
	});

	it('the schema bounds a reply: a title and a text, at most 5,000 characters', async () => {
		const long = 'x'.repeat(5001);
		const bad = [
			content('staff_reply', { title: 'Long', body: long }),
			content('staff_reply', { title: 't'.repeat(121), body: 'x' }),
			content('staff_reply', { title: 'No text' }),
			content('staff_reply', { title: 'Extra', body: 'x', author: 'someone' })
		];
		for (const attrs of bad)
			expect((await mk(mod.token, 'content', FOLDER, 'auto', attrs)).status).toBe('failed');
		ok(await mk(mod.token, 'content', FOLDER, 'auto', reply('Exact', 'x'.repeat(5000))), '5000');
		const sn = await made(mod.token, 'Grows');
		expect(
			(await req(mod.token, 'update', 'content', FOLDER, sn, reply('Grows', long))).status
		).toBe('failed');
		expect((await stored(sn)).payload.body.body).toBe('Grows text');
		// the app checks first and sends nothing
		useClient(mod.token);
		await expect(addStaffReply('Long', long)).rejects.toThrow('savedreplies.err_body_long');
		await expect(editStaffReply(sn, ' ', 'x')).rejects.toThrow('savedreplies.err_title_empty');
		for (const r of await listStaffReplies()) await deleteStaffReply(r.shortname);
		expect(await listStaffReplies()).toEqual([]);
	});
});

describe('Update forum', () => {
	it('its custom roles step gives an older custom role the saved replies grant', async () => {
		const p = customPermissionName(SPACE, KEY, 'replies');
		const role = customRoleName(SPACE, KEY);
		// an older forum: the role's records from before saved replies
		const before = await api(admin).entry(`role/${MGMT}/roles/${role}`);
		expect(before.permissions).toContain(p);
		ok(
			await req(
				admin,
				'update',
				'role',
				'roles',
				role,
				{ permissions: before.permissions.filter((x: string) => x !== p) },
				MGMT
			)
		);
		ok(await req(admin, 'delete', 'permission', 'permissions', p, {}, MGMT));
		refused(await mk(scoped.token, 'content', FOLDER, 'auto', reply('Before')), 'before');
		// the definition the forum keeps, applied, as Apply leaves it
		useClient(admin);
		await updateSettings((st) => ({
			...st,
			custom_roles: [
				{
					key: KEY,
					name: { en: 'Reply mods', ar: 'Reply mods' },
					description: {},
					powers: { general: 'moderate', lounge: 'read' },
					applied: { general: 'moderate', lounge: 'read' }
				},
				{
					key: STARTER,
					name: { en: 'Starters', ar: 'Starters' },
					description: {},
					powers: { general: 'start' },
					applied: { general: 'start' }
				}
			]
		}));
		expect((await repairRoles(selfOps)).failed).toEqual([]);
		expect((await api(admin).entry(`role/${MGMT}/roles/${role}`)).permissions).toContain(p);
		// a role without Moderate gets none
		expect(
			(await api(admin).entry(`role/${MGMT}/roles/${customRoleName(SPACE, STARTER)}`)).permissions
		).not.toContain(customPermissionName(SPACE, STARTER, 'replies'));
		useClient(scoped.token);
		const sn = await addStaffReply('After', 'Granted again.');
		await deleteStaffReply(sn);
	});

	it('brings saved replies to a forum installed without them', async () => {
		const n = `${SPACE}_mod_replies`;
		// back to a forum from before: no marker, schema or grant (the folder stays: harmless)
		ok(await req(admin, 'delete', 'content', 'settings', 'staff_replies_ready'));
		ok(await req(admin, 'delete', 'schema', 'schema', 'staff_reply'));
		const moderator = buildRoles(SPACE).find((r) => r.shortname === `${SPACE}_moderator`)!;
		ok(
			await req(
				admin,
				'update',
				'role',
				'roles',
				moderator.shortname,
				{ permissions: moderator.permissions.filter((x) => x !== n) },
				MGMT
			)
		);
		ok(await req(admin, 'delete', 'permission', 'permissions', n, {}, MGMT));
		// and a custom role with Moderate applied then: no saved replies grant
		const crp = customPermissionName(SPACE, KEY, 'replies');
		const crole = customRoleName(SPACE, KEY);
		const held = (await api(admin).entry(`role/${MGMT}/roles/${crole}`)).permissions;
		ok(
			await req(
				admin,
				'update',
				'role',
				'roles',
				crole,
				{ permissions: held.filter((x: string) => x !== crp) },
				MGMT
			)
		);
		ok(await req(admin, 'delete', 'permission', 'permissions', crp, {}, MGMT));
		useClient(mod.token);
		expect(await probeStaffReplies()).toBe('needs_update');
		refused(await mk(mod.token, 'content', FOLDER, 'auto', reply('Before')), 'moderator before');
		refused(await mk(fa.token, 'content', FOLDER, 'auto', reply('Before')), 'admin before');

		useClient(admin);
		const states = new Map<string, string>();
		await runInstall(await updateInput(SPACE), (id, s) => {
			if (s !== 'running') states.set(id, s);
		});
		expect(states.get('staff_replies')).toBe('created');
		expect(states.get('permissions')).toBe('created');
		expect(states.get('roles')).toBe('updated');
		expect(states.get('schemas')).toBe('created');
		useClient(mod.token);
		expect(await probeStaffReplies()).toBe('ready');
		const sn = await addStaffReply('After the update', 'Back, {author}.');
		useClient(fa.token);
		expect((await listStaffReplies()).map((r) => r.title)).toEqual(['After the update']);
		await deleteStaffReply(sn);
		// the custom role got its grant back before the marker, without the custom roles step
		const after = (await api(admin).entry(`role/${MGMT}/roles/${crole}`)).permissions;
		expect(after).toEqual([...held.filter((x: string) => x !== crp), crp]);
		expect((await api(admin).entry(`permission/${MGMT}/permissions/${crp}`)).subpaths).toEqual({
			[SPACE]: ['staff_replies']
		});
		useClient(scoped.token);
		await deleteStaffReply(await addStaffReply('Custom after the update', 'Yes.'));
		// a role without Moderate gets none
		expect(
			(await api(admin).entry(`role/${MGMT}/roles/${customRoleName(SPACE, STARTER)}`)).permissions
		).not.toContain(customPermissionName(SPACE, STARTER, 'replies'));
	});
});
