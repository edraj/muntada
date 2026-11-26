/* eslint-disable @typescript-eslint/no-explicit-any */
// Custom roles (spec "What a role allows: its dmart permissions", "Security review"), proven
// against the live dev dmart in the default `ittest` space. The role's records are written as
// the global admin (putCustomRole, as Apply writes them); everything else acts as the people
// involved. As in permissions.int.test.ts, every refused write is followed by a read-back as the
// global admin, and a refused read counts only once the global admin reads the same path.
import { appendFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { patch } from '$lib/dmart/client';
import { moveCategoryTier } from '$lib/dmart/tree';
import { newKey } from '$lib/forum/badges/keys';
import { ROLE_PERMISSIONS, customPermissionName, customRoleName } from '$lib/model/customRoles';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Category, TierKey } from '$lib/model/types';
import { runInstall } from '$lib/setup/installer';
import {
	SPACE,
	attachments,
	bodyOnly,
	content,
	dropAllCustomRoles,
	failure,
	freshForum,
	ittestInput,
	list,
	mk,
	putCustomRole,
	reaction,
	reply,
	req,
	thread,
	threadBody,
	useClient
} from './forum';
import { adminToken, api, grantRoles, registerUser, wsFrames } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
const MEMBER = rolesForForumRole(SPACE, 'member');
const MODERATOR = rolesForForumRole(SPACE, 'moderator');
const ADMIN = rolesForForumRole(SPACE, 'admin');

let admin: string;
let holder: U, member: U, mod: U, fa: U;
const everyone: string[] = [];
const KEY = newKey('r');
let main: string;

const cat = (key: string, tier: TierKey, order: number): Category => ({
	key,
	name: { en: key, ar: key },
	description: {},
	icon: 'message-square',
	color: '#0369a1',
	order,
	parent: null,
	post_types: ['discussion'],
	tier
});
const CATS: Category[] = [
	cat('founders', 'priv', 20),
	cat('annc', 'memstaff', 21),
	cat('a', 'pub', 22),
	cat('c', 'mem', 23),
	cat('vip_room', 'priv', 24),
	cat('vipxroom', 'priv', 25)
];

async function user(prefix: string, roles: string[]): Promise<U> {
	const u = await registerUser(prefix);
	everyone.push(u.shortname);
	await grantRoles(u.shortname, roles);
	return u;
}

const asAdmin = (path: string) => api(admin).entry(path);
const userRecord = (name: string) => asAdmin(`user/management/users/${name}`);
const body = async (subpath: string, shortname: string) =>
	(await asAdmin(`content/${SPACE}/${subpath}/${shortname}`)).payload?.body;
const names = (recs: any[]) => recs.map((r) => r.shortname);
const titlesIn = async (subpath: string) =>
	(await list(admin, subpath, true)).map((r) => r.attributes?.payload?.body?.title);
const ok = (res: any) => expect(res.status, JSON.stringify(res.error)).toBe('success');
const AUTH_CODES = [401, 220, 404];
const AUTH_MESSAGE = /no \w+ access|not allowed|not permitted|requires a global admin|not found/i;
/** An authorization refusal (never e.g. a schema error). */
/** PERM_TRACE=<file> appends what dmart answered (as permissions.int.test.ts does). */
const trace = (what: unknown) => {
	if (process.env.PERM_TRACE)
		appendFileSync(
			process.env.PERM_TRACE,
			`${expect.getState().currentTestName} :: ${JSON.stringify(what)}\n`
		);
};
const refused = (res: any) => {
	const f = failure(res);
	trace(f);
	expect(res.status, 'expected a refusal').toBe('failed');
	expect(
		AUTH_CODES.includes(f.code as number) || AUTH_MESSAGE.test(f.message),
		`expected an authorization refusal, got ${JSON.stringify(f)}`
	).toBe(true);
};
/** A refusal by the folder's content policy (content_resource_types / content_schema_shortnames). */
const refusedByPolicy = (res: any) => {
	trace(failure(res));
	expect(res.status, 'expected a refusal').toBe('failed');
	expect(failure(res).message).toMatch(/not permitted in this folder/);
};
/** A refused read of `path`, counted only once the global admin reads the same record. */
const refusedRead = async (token: string | undefined, path: string) => {
	refused(await api(token).entry(path));
	const back = await asAdmin(path);
	expect(back.status, `the global admin must read ${path}: ${JSON.stringify(back.error)}`).not.toBe(
		'failed'
	);
	expect(back.shortname).toBe(path.split('/').at(-1));
};
const absent = (res: any) => {
	expect(res.status, 'expected no such record').toBe('failed');
	expect([220, 404]).toContain(failure(res).code);
};
const mv = (token: string, rt: string, from: [string, string], to: [string, string]) =>
	req(token, 'move', rt, from[0], from[1], {
		src_subpath: from[0],
		src_shortname: from[1],
		dest_subpath: to[0],
		dest_shortname: to[1]
	});
const lock = async (token: string, subpath: string, shortname: string) =>
	(await api(token).raw('PUT', `/managed/lock/content/${SPACE}/${subpath}/${shortname}`)).json();
const vote = (token: string, who: string, at: string) =>
	mk(token, 'json', at, `vote_${who}`, {
		payload: { content_type: 'json', body: { options: ['a'] } }
	});

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	await dropAllCustomRoles();
	useClient(admin);
	await runInstall({ ...ittestInput(), categories: CATS }, () => {});
	[holder, member, mod, fa] = await Promise.all([
		user('itcrh', MEMBER),
		user('itcrm', MEMBER),
		user('itcrmod', MODERATOR),
		user('itcradm', ADMIN)
	]);
	main = await putCustomRole({
		key: KEY,
		name: { en: 'Founders', ar: 'المؤسسون' },
		powers: { founders: 'read', vip_room: 'reply', annc: 'start', a: 'moderate', c: 'moderate' }
	});
	await grantRoles(holder.shortname, [...MEMBER, main]);
}, 60_000);

afterAll(async () => {
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, 'management');
	await dropAllCustomRoles();
}, 60_000);

describe('the role records', () => {
	it('are what buildRolePermissions describes, listed by the role', async () => {
		const role = await asAdmin(`role/management/roles/${main}`);
		expect(role.permissions).toEqual(
			ROLE_PERMISSIONS.map((p) => customPermissionName(SPACE, KEY, p))
		);
		expect(role.grantable_by).toEqual([`${SPACE}_admin`]);
		expect(role.is_active).toBe(true);
		const reply = await asAdmin(
			`permission/management/permissions/${customPermissionName(SPACE, KEY, 'reply')}`
		);
		expect(reply.allowed_fields_values).toEqual({
			'payload.schema_shortname': ['reply'],
			'payload.content_type': ['json']
		});
		const reports = await asAdmin(
			`permission/management/permissions/${customPermissionName(SPACE, KEY, 'reports')}`
		);
		expect(reports.filter_fields_values).toBe('@payload.body.category:a|c');
	});
});

describe('Read', () => {
	it('Read: the holder lists, reads, reacts and votes in a private category but cannot post there', async () => {
		const t = await thread(fa.token, 'priv', 'founders', 'secret');
		const at = `c/priv/founders/${t}`;
		const r = await reply(fa.token, at);
		expect(names(await list(holder.token, '/c/priv/founders', true))).toContain(t);
		expect((await api(holder.token).entry(`content/${SPACE}/${at}`)).payload.body.title).toBe(
			'secret'
		);
		expect(names(await list(holder.token, `/${at}`, true))).toEqual([r]);
		ok(await reaction(holder.token, holder.shortname, at));
		ok(await vote(holder.token, holder.shortname, at));
		expect(names(await attachments(holder.token, `/${at}`, true)).sort()).toEqual(
			[`${holder.shortname}_like`, `vote_${holder.shortname}`].sort()
		);
		// no thread, no reply, no edit of someone else's post
		refused(
			await mk(
				holder.token,
				'content',
				'c/priv/founders',
				'auto',
				content('thread_discussion', threadBody('holder thread'))
			)
		);
		refused(
			await mk(
				holder.token,
				'content',
				at,
				'auto',
				content('reply', { body: 'holder reply', quote_of: null, deleted: false })
			)
		);
		refused(
			await req(
				holder.token,
				'patch',
				'content',
				'c/priv/founders',
				t,
				content('thread_discussion', { title: 'mine' })
			)
		);
		expect(await titlesIn('/c/priv/founders')).toEqual(['secret']);
		expect(names(await list(admin, `/${at}`, true))).toEqual([r]);
	});

	it('Read: a member, a built-in moderator and a visitor get nothing there; the forum admin reads it', async () => {
		const t = await thread(fa.token, 'priv', 'founders', 'hidden');
		const at = `c/priv/founders/${t}`;
		const r = await reply(fa.token, at);
		ok(await reaction(fa.token, fa.shortname, at));
		for (const token of [member.token, mod.token, undefined]) {
			expect(await list(token, '/c/priv/founders', true)).toEqual([]);
			expect(await list(token, '/c/priv')).toEqual([]);
			await refusedRead(token, `content/${SPACE}/${at}`);
			await refusedRead(token, `content/${SPACE}/${at}/${r}`);
			expect(await attachments(token, `/${at}`, true)).toEqual([]);
		}
		for (const who of [member, mod]) {
			refused(await reaction(who.token, who.shortname, at));
			refused(
				await mk(
					who.token,
					'content',
					'c/priv/founders',
					'auto',
					content('thread_discussion', threadBody(`by ${who.shortname}`))
				)
			);
		}
		expect(await titlesIn('/c/priv/founders')).not.toContain(`by ${member.shortname}`);
		expect(names(await attachments(admin, `/${at}`, true))).toEqual([`${fa.shortname}_like`]);
		expect(names(await list(fa.token, '/c/priv/founders', true))).toContain(t);
		expect((await api(fa.token).entry(`content/${SPACE}/${at}`)).shortname).toBe(t);
	});
});

describe('Reply (vip_room)', () => {
	it('Reply: a reply under a thread succeeds; a thread schema (in the category or under a thread) and a reply-schema record at category level are refused', async () => {
		const sp = 'c/priv/vip_room';
		const t = await thread(fa.token, 'priv', 'vip_room', 'reply here');
		const r = await reply(holder.token, `${sp}/${t}`, 'a reply');
		expect(names(await list(admin, `/${sp}/${t}`, true))).toEqual([r]);
		// a thread, in the category or nested under a thread (allowed_fields_values)
		refused(
			await mk(holder.token, 'content', sp, 'auto', content('thread_discussion', threadBody('t1')))
		);
		refused(
			await mk(
				holder.token,
				'content',
				`${sp}/${t}`,
				'auto',
				content('thread_discussion', threadBody('t2'))
			)
		);
		// a reply-schema record in the category itself (the folder's schema policy)
		refusedByPolicy(
			await mk(
				holder.token,
				'content',
				sp,
				'auto',
				content('reply', { body: 'top-level reply', quote_of: null, deleted: false })
			)
		);
		// dmart accepts a schema-less create at category level; the forum ignores such records (see Task 2b)
		expect(names(await list(admin, `/${sp}`, true))).toEqual([t]);
		expect(names(await list(admin, `/${sp}/${t}`, true))).toEqual([r]);
	});
});

describe('Start threads (annc, members read, staff post)', () => {
	it('Start threads: a thread succeeds; one carrying payload.body.pinned, payload.body.locked, tags or acl is refused', async () => {
		const sp = 'c/memstaff/annc';
		// control: a member without the role cannot start one here
		refused(
			await mk(member.token, 'content', sp, 'auto', content('thread_discussion', threadBody('m')))
		);
		const t = await thread(holder.token, 'memstaff', 'annc', 'started');
		expect((await body(sp, t)).title).toBe('started');
		// Start threads includes Reply
		const r = await reply(holder.token, `${sp}/${t}`);
		expect(names(await list(admin, `/${sp}/${t}`, true))).toEqual([r]);
		const attempts: [string, Record<string, unknown>][] = [
			['pinned', content('thread_discussion', { ...threadBody('pinned'), pinned: true })],
			[
				'pinned false',
				content('thread_discussion', { ...threadBody('pinned false'), pinned: false })
			],
			['locked', content('thread_discussion', { ...threadBody('locked'), locked: true })],
			['tags', { ...content('thread_discussion', threadBody('tags')), tags: ['x'] }],
			[
				'acl',
				{
					...content('thread_discussion', threadBody('acl')),
					acl: [{ user_shortname: 'anonymous', allowed_actions: ['view', 'query'] }]
				}
			]
		];
		for (const [what, attrs] of attempts) {
			const res = await mk(holder.token, 'content', sp, 'auto', attrs);
			expect(res.status, what).toBe('failed');
			refused(res);
		}
		expect(await titlesIn(`/${sp}`)).toEqual(['started']);
	});
});

describe('Moderate (a and c)', () => {
	it("Moderate: pins, locks, unlocks, edits and deletes others' posts, and moves a thread between its two categories", async () => {
		const sp = 'c/pub/a';
		const t = await thread(member.token, 'pub', 'a', 'member thread');
		const r = await reply(member.token, `${sp}/${t}`);
		ok(
			await req(
				holder.token,
				'patch',
				'content',
				sp,
				t,
				content('thread_discussion', { pinned: true, locked: true, title: 'edited by mod' })
			)
		);
		expect(await body(sp, t)).toMatchObject({ pinned: true, locked: true, title: 'edited by mod' });
		ok(
			await req(
				holder.token,
				'patch',
				'content',
				sp,
				t,
				content('thread_discussion', { locked: false })
			)
		);
		expect((await body(sp, t)).locked).toBe(false);
		// a lock the member holds on its own thread: broken with the unlock grant (force)
		ok(await lock(member.token, sp, t));
		const blocked = await req(
			holder.token,
			'patch',
			'content',
			sp,
			t,
			content('thread_discussion', { title: 'while locked' })
		);
		expect(failure(blocked)).toEqual({
			code: 31,
			message: `This entry is locked by ${member.shortname}`
		});
		useClient(holder.token);
		await patch('content', sp, t, content('thread_discussion', { title: 'forced' }), {
			force: true
		});
		expect((await body(sp, t)).title).toBe('forced');
		// reactions too, and a hard delete of the reply
		ok(await reaction(member.token, member.shortname, `${sp}/${t}`));
		ok(await req(holder.token, 'delete', 'reaction', `${sp}/${t}`, `${member.shortname}_like`));
		ok(await req(holder.token, 'delete', 'content', `${sp}/${t}`, r));
		absent(await asAdmin(`content/${SPACE}/${sp}/${t}/${r}`));
		// a → c and back
		ok(await mv(holder.token, 'content', [sp, t], ['c/mem/c', t]));
		expect((await body('c/mem/c', t)).title).toBe('forced');
		absent(await asAdmin(`content/${SPACE}/${sp}/${t}`));
		ok(await mv(holder.token, 'content', ['c/mem/c', t], [sp, t]));
		expect((await body(sp, t)).title).toBe('forced');
		// and deletes a thread
		const doomed = await thread(member.token, 'mem', 'c', 'doomed');
		ok(await req(holder.token, 'delete', 'content', 'c/mem/c', doomed));
		absent(await asAdmin(`content/${SPACE}/c/mem/c/${doomed}`));
	}, 30_000);

	it('Moderate: refused moving into a category it does not moderate, update_acl, and folder create, move or delete', async () => {
		const sp = 'c/pub/a';
		const t = await thread(member.token, 'pub', 'a', 'stays put');
		for (const to of ['c/priv/founders', 'c/priv/vip_room', 'c/memstaff/annc', 'c/pub/general']) {
			refused(await mv(holder.token, 'content', [sp, t], [to, t]));
			absent(await asAdmin(`content/${SPACE}/${to}/${t}`));
		}
		expect((await body(sp, t)).title).toBe('stays put');
		// no acl, by update_acl or on a create or update
		const hide = {
			acl: [{ user_shortname: mod.shortname, allowed_actions: [], denied: ['view', 'query'] }]
		};
		refused(await req(holder.token, 'update_acl', 'content', sp, t, hide));
		refused(
			await req(holder.token, 'update', 'content', sp, t, {
				...content('thread_discussion', threadBody('stays put')),
				...hide
			})
		);
		refused(
			await mk(holder.token, 'content', sp, 'auto', {
				...content('thread_discussion', threadBody('with acl')),
				...hide
			})
		);
		expect((await asAdmin(`content/${SPACE}/${sp}/${t}`)).acl ?? []).toEqual([]);
		expect(await titlesIn(`/${sp}`)).not.toContain('with acl');
		// folders: no category made, changed, moved or deleted
		refused(await mk(holder.token, 'folder', 'c/pub', 'newcat', {}));
		absent(await asAdmin(`folder/${SPACE}/c/pub/newcat`));
		refused(await mk(holder.token, 'folder', sp, 'sub', {}));
		absent(await asAdmin(`folder/${SPACE}/${sp}/sub`));
		const before = await asAdmin(`folder/${SPACE}/c/pub/a`);
		refused(
			await req(holder.token, 'update', 'folder', 'c/pub', 'a', {
				payload: { content_type: 'json', body: { content_resource_types: ['content', 'folder'] } }
			})
		);
		expect((await asAdmin(`folder/${SPACE}/c/pub/a`)).payload).toEqual(before.payload);
		refused(await mv(holder.token, 'folder', ['c/pub', 'a'], ['c/priv', 'a']));
		refused(await mv(holder.token, 'folder', ['c/mem', 'c'], ['c/pub', 'c']));
		absent(await asAdmin(`folder/${SPACE}/c/priv/a`));
		absent(await asAdmin(`folder/${SPACE}/c/pub/c`));
		refused(await req(holder.token, 'delete', 'folder', 'c/mem', 'c'));
		expect(names(await list(admin, '/c/mem', true))).toContain('c');
		expect(names(await list(admin, '/c/pub', true))).toContain('a');
	}, 30_000);
});

describe('underscores in category keys', () => {
	it('underscore guard: a role on vip_room neither lists nor reads vipxroom', async () => {
		const near = await thread(fa.token, 'priv', 'vip_room', 'mine');
		const far = await thread(fa.token, 'priv', 'vipxroom', 'not mine');
		expect(names(await list(holder.token, '/c/priv/vip_room', true))).toContain(near);
		expect(await list(holder.token, '/c/priv/vipxroom', true)).toEqual([]);
		expect(await list(holder.token, '/c/priv/vipxroom')).toEqual([]);
		expect(names(await list(holder.token, '/c/priv'))).not.toContain(far);
		await refusedRead(holder.token, `content/${SPACE}/c/priv/vipxroom/${far}`);
		refused(
			await mk(
				holder.token,
				'content',
				`c/priv/vipxroom/${far}`,
				'auto',
				content('reply', { body: 'r', quote_of: null, deleted: false })
			)
		);
		refused(await reaction(holder.token, holder.shortname, `c/priv/vipxroom/${far}`));
		expect(await list(admin, `/c/priv/vipxroom/${far}`, true)).toEqual([]);
		expect(await attachments(admin, `/c/priv/vipxroom/${far}`, true)).toEqual([]);
	});
});

describe('access levels', () => {
	/** Every record of the role, as stored: permissions and the role itself. */
	const snapshot = async () =>
		Promise.all([
			asAdmin(`role/management/roles/${main}`),
			...ROLE_PERMISSIONS.map((p) =>
				asAdmin(`permission/management/permissions/${customPermissionName(SPACE, KEY, p)}`)
			)
		]);

	it("access level shared → private → staff keeps the holder's powers; no permission record changes", async () => {
		const before = await snapshot();
		const t = await thread(member.token, 'pub', 'a', 'travels');
		const a = CATS.find((x) => x.key === 'a')!;
		useClient(fa.token);
		for (const to of ['priv', 'staff'] as const) {
			await moveCategoryTier(a, to);
			const sp = `c/${to}/a`;
			expect(names(await list(holder.token, `/${sp}`, true)), to).toContain(t);
			expect((await api(holder.token).entry(`content/${SPACE}/${sp}/${t}`)).shortname).toBe(t);
			ok(
				await req(
					holder.token,
					'patch',
					'content',
					sp,
					t,
					content('thread_discussion', { pinned: to === 'priv' })
				)
			);
			expect((await body(sp, t)).pinned).toBe(to === 'priv');
			const r = await reply(holder.token, `${sp}/${t}`);
			ok(await req(holder.token, 'delete', 'content', `${sp}/${t}`, r));
			// members without the role read neither tier, built-in moderators only staff
			await refusedRead(member.token, `content/${SPACE}/${sp}/${t}`);
			if (to === 'priv') await refusedRead(mod.token, `content/${SPACE}/${sp}/${t}`);
			else expect((await api(mod.token).entry(`content/${SPACE}/${sp}/${t}`)).shortname).toBe(t);
		}
		expect(await snapshot()).toEqual(before);
	}, 60_000);
});

describe('who changes roles', () => {
	const mgmt = (
		token: string,
		type: string,
		rt: 'user' | 'role' | 'permission',
		name: string,
		attrs: object
	) =>
		req(
			token,
			type,
			rt,
			rt === 'user' ? 'users' : rt === 'role' ? 'roles' : 'permissions',
			name,
			attrs as Record<string, unknown>,
			'management'
		);

	it("the forum admin is refused writing a role's permissions, permission list or grantable_by, but gives and takes the role on a member", async () => {
		const readName = customPermissionName(SPACE, KEY, 'read');
		const reportsName = customPermissionName(SPACE, KEY, 'reports');
		const perm = `permission/management/permissions/${readName}`;
		const roleAt = `role/management/roles/${main}`;
		const [permBefore, reportsBefore, roleBefore] = await Promise.all([
			asAdmin(perm),
			asAdmin(`permission/management/permissions/${reportsName}`),
			asAdmin(roleAt)
		]);
		refused(
			await mgmt(fa.token, 'update', 'permission', readName, { subpaths: { [SPACE]: ['c'] } })
		);
		refused(
			await mgmt(fa.token, 'update', 'permission', readName, {
				actions: ['view', 'query', 'create']
			})
		);
		refused(await mgmt(fa.token, 'update', 'permission', readName, { resource_types: [] }));
		refused(
			await mgmt(fa.token, 'update', 'permission', reportsName, { filter_fields_values: '' })
		);
		refused(
			await mgmt(fa.token, 'update', 'permission', customPermissionName(SPACE, KEY, 'reply'), {
				allowed_fields_values: {}
			})
		);
		refused(
			await mgmt(fa.token, 'update', 'role', main, {
				permissions: [...roleBefore.permissions, `${SPACE}_admin_space`]
			})
		);
		refused(await mgmt(fa.token, 'update', 'role', main, { grantable_by: [`${SPACE}_member`] }));
		refused(await mgmt(fa.token, 'delete', 'role', main, {}));
		refused(await mgmt(fa.token, 'delete', 'permission', readName, {}));
		const other = newKey('r');
		refused(
			await mgmt(fa.token, 'create', 'permission', customPermissionName(SPACE, other, 'read'), {
				subpaths: { [SPACE]: ['c'] },
				resource_types: [],
				actions: ['view', 'query'],
				conditions: [],
				restricted_fields: []
			})
		);
		refused(
			await mgmt(fa.token, 'create', 'role', customRoleName(SPACE, other), {
				permissions: [`${SPACE}_admin_space`],
				grantable_by: [`${SPACE}_admin`]
			})
		);
		absent(
			await asAdmin(
				`permission/management/permissions/${customPermissionName(SPACE, other, 'read')}`
			)
		);
		absent(await asAdmin(`role/management/roles/${customRoleName(SPACE, other)}`));
		expect(await asAdmin(perm)).toEqual(permBefore);
		expect(await asAdmin(`permission/management/permissions/${reportsName}`)).toEqual(
			reportsBefore
		);
		expect(await asAdmin(roleAt)).toEqual(roleBefore);

		// gives the role, and it works; takes it back, and it stops
		const t = await thread(fa.token, 'priv', 'founders', 'given');
		expect(await list(member.token, '/c/priv/founders', true)).toEqual([]);
		ok(await mgmt(fa.token, 'update', 'user', member.shortname, { roles: [...MEMBER, main] }));
		expect((await userRecord(member.shortname)).roles).toEqual([...MEMBER, main]);
		expect(names(await list(member.token, '/c/priv/founders', true))).toContain(t);
		ok(await mgmt(fa.token, 'update', 'user', member.shortname, { roles: MEMBER }));
		expect((await userRecord(member.shortname)).roles).toEqual(MEMBER);
		expect(await list(member.token, '/c/priv/founders', true)).toEqual([]);
	}, 30_000);

	it('a member cannot add a custom role to its own account', async () => {
		refused(
			await mgmt(member.token, 'update', 'user', member.shortname, { roles: [...MEMBER, main] })
		);
		// the profile endpoint takes no roles either (whatever it answers)
		await api(member.token).raw('POST', '/user/profile', {
			attributes: { roles: [...MEMBER, main] }
		});
		await api(member.token).raw('POST', '/user/profile', { roles: [...MEMBER, main] });
		expect((await userRecord(member.shortname)).roles).toEqual(MEMBER);
		expect(await list(member.token, '/c/priv/founders', true)).toEqual([]);
	});
});

describe('live events', () => {
	it('no live event about a private post reaches a member without the role', async () => {
		// the holder may start threads in founders through a second role
		const posters = await putCustomRole({
			key: newKey('r'),
			name: { en: 'Founders posters' },
			powers: { founders: 'start' }
		});
		await grantRoles(holder.shortname, [...MEMBER, main, posters]);
		const shortnameOf = (f: any) => f?.message?.shortname;

		// control: the holder hears its own new thread there, so events do flow on this channel
		let mine = '';
		const heard = await wsFrames(holder.token, 'c/priv/founders', 3000, async () => {
			mine = await thread(holder.token, 'priv', 'founders', 'live control');
		});
		trace({ control: 'holder', subscribed: heard.subscribed, frames: heard.frames });
		expect(heard.subscribed).toBe(true);
		expect(heard.frames.map(shortnameOf)).toContain(mine);

		for (const at of ['c/priv/founders', 'c/priv', 'c']) {
			let t = '';
			const got = await wsFrames(member.token, at, 3000, async () => {
				t = await thread(holder.token, 'priv', 'founders', `live ${at}`);
			});
			expect(t).not.toBe('');
			trace({ subpath: at, subscribed: got.subscribed, frames: got.frames });
			expect(got.frames, `${at}: subscribed=${got.subscribed}`).toEqual([]);
		}
	}, 60_000);
});

describe('a member who lost a role', () => {
	// spec "Base grants change too": member_own keeps all of `c` (`c/priv` among it) with the
	// `own` condition, refusing any schema but `reply`, and dmart does not check read access on
	// such a write.
	// This pins what that leaves: own-content integrity only. The member can still edit or
	// soft-delete its own old posts there, blind (the answer carries no content, and it reads
	// nothing back), with the staff flags and acl still refused.
	it('can still update, patch or soft-delete its own old posts in a private category, without reading them', async () => {
		const posters = await putCustomRole({
			key: newKey('r'),
			name: { en: 'Founders writers' },
			powers: { founders: 'start' }
		});
		const lost = await user('itcrlost', [...MEMBER, posters]);
		const t = await thread(lost.token, 'priv', 'founders', 'written while a founder');
		const at = `c/priv/founders/${t}`;
		const r = await reply(lost.token, at, 'my reply');
		const others = await reply(fa.token, at, 'not mine');

		await grantRoles(lost.shortname, MEMBER);
		await refusedRead(lost.token, `content/${SPACE}/${at}`);
		await refusedRead(lost.token, `content/${SPACE}/${at}/${r}`);
		expect(await list(lost.token, '/c/priv/founders', true)).toEqual([]);

		const blind = (res: any) => {
			ok(res);
			// a write's answer names no stored field: nothing of the post is read back
			expect(JSON.stringify(res)).not.toMatch(/written while a founder|my reply|not mine/);
		};
		blind(
			await req(
				lost.token,
				'update',
				'content',
				'c/priv/founders',
				t,
				bodyOnly(threadBody('edited after losing it'))
			)
		);
		blind(
			await req(lost.token, 'patch', 'content', 'c/priv/founders', t, bodyOnly({ deleted: true }))
		);
		blind(
			await req(
				lost.token,
				'update',
				'content',
				at,
				r,
				content('reply', { body: 'reply edited after', quote_of: null, deleted: false })
			)
		);
		expect(await body('c/priv/founders', t)).toMatchObject({
			title: 'edited after losing it',
			deleted: true
		});
		expect((await body(at, r)).body).toBe('reply edited after');

		// still only its own posts, and still no staff flags, ACL or hard delete
		refused(
			await req(
				lost.token,
				'update',
				'content',
				at,
				others,
				content('reply', { body: 'hijacked', quote_of: null, deleted: false })
			)
		);
		refused(
			await req(lost.token, 'patch', 'content', 'c/priv/founders', t, bodyOnly({ pinned: true }))
		);
		refused(await req(lost.token, 'delete', 'content', at, r));
		expect((await body(at, others)).body).toBe('not mine');
		expect((await body('c/priv/founders', t)).pinned).not.toBe(true);
		await refusedRead(lost.token, `content/${SPACE}/${at}`);
	});
});
