/* eslint-disable @typescript-eslint/no-explicit-any */
// Member tags: who may read and write /badges, /groups and /people, and the installer's folders
// and schemas for them. Role changes need management writes, so this runs in the default
// `ittest` space like the permission matrix.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normalizeSettings } from '$lib/forum/settings';
import { probeMemberTags } from '$lib/forum/upgrade';
import { ADMIN_SUBPATHS, rolesForForumRole } from '$lib/model/permissions';
import {
	badgeSchema,
	badgesStatusSchema,
	memberGroupSchema,
	personSchema
} from '$lib/model/schemas';
import { runInstall, updateInput } from '$lib/setup/installer';
import {
	SPACE,
	content,
	failure,
	freshForum,
	ittestInput,
	list,
	mk,
	req,
	useClient
} from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let member: U, mod: U, fa: U;
const everyone: string[] = [];

async function user(prefix: string, roles: string[]): Promise<U> {
	const u = await registerUser(prefix);
	everyone.push(u.shortname);
	await grantRoles(u.shortname, roles);
	return u;
}

const badgeBody = () => content('badge', { tags: ['admin'] });
const groupBody = () =>
	content('member_group', { name: { en: 'G', ar: 'م' }, members: [], tags: [], role: null });
const personBody = () => content('person', { own_role: 'member', tags: [] });
const ENTRIES: [string, () => Record<string, unknown>][] = [
	['badges', badgeBody],
	['groups', groupBody],
	['people', personBody]
];
const ok = (res: any) => expect(res.status, JSON.stringify(res.error)).toBe('success');
/** "Not found" in dmart's answers: an entry missing, or one the caller may not see. */
const NOT_FOUND_CODES = [404, 220];
const NOT_FOUND = /not found/i;
/** dmart's ways of saying "you may not". */
const NOT_ALLOWED = /no \w+ access|not allowed|not permitted/i;
/**
 * A refused READ: "not allowed", or "not found", which is how dmart answers an entry the caller
 * may not read. The callers check that the entry is there (as the forum admin).
 */
const refusedRead = (res: any) => {
	const f = failure(res);
	expect(res.status, 'expected a refusal').toBe('failed');
	expect(
		f.code === 401 ||
			NOT_FOUND_CODES.includes(f.code as number) ||
			NOT_ALLOWED.test(f.message) ||
			NOT_FOUND.test(f.message),
		JSON.stringify(f)
	).toBe(true);
};
/**
 * A refused WRITE: "not allowed" only. A "not found" would also come back for a write that
 * missed its target (a typo, an entry not seeded), which proves nothing about the grants.
 */
const refusedWrite = (res: any) => {
	const f = failure(res);
	expect(res.status, 'expected a refusal').toBe('failed');
	expect(
		!NOT_FOUND_CODES.includes(f.code as number) && !NOT_FOUND.test(f.message),
		`a write refusal must not be "not found": ${JSON.stringify(f)}`
	).toBe(true);
	expect(f.code === 401 || NOT_ALLOWED.test(f.message), JSON.stringify(f)).toBe(true);
};
const names = (recs: any[]) => recs.map((r) => r.shortname);
const adminEntry = (sub: string, name: string) =>
	api(admin).entry(`content/${SPACE}/${sub}/${name}`);

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[member, mod, fa] = await Promise.all([
		user('itbm', rolesForForumRole(SPACE, 'member')),
		user('itbmod', rolesForForumRole(SPACE, 'moderator')),
		user('itbadm', rolesForForumRole(SPACE, 'admin'))
	]);
	for (const [sub, body] of ENTRIES) ok(await mk(fa.token, 'content', sub, 'seed', body()));
}, 60_000);

afterAll(async () => {
	await req(admin, 'update', 'role', 'roles', `${SPACE}_public`, { is_active: true }, 'management');
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, 'management');
});

describe('member tags permissions', () => {
	it('a member reads /badges but cannot create, update or delete there', async () => {
		expect(names(await list(member.token, '/badges', true))).toContain('seed');
		expect((await api(member.token).entry(`content/${SPACE}/badges/seed`)).shortname).toBe('seed');
		refusedWrite(await mk(member.token, 'content', 'badges', 'mine', badgeBody()));
		refusedWrite(
			await req(member.token, 'update', 'content', 'badges', 'seed', content('badge', { tags: [] }))
		);
		refusedWrite(await req(member.token, 'delete', 'content', 'badges', 'seed'));
		expect((await adminEntry('badges', 'mine')).status).toBe('failed');
		expect((await adminEntry('badges', 'seed')).payload.body.tags).toEqual(['admin']);
	});

	it('a write that misses its target is no refusal: refusedWrite rejects "not found"', async () => {
		// the forum admin may write in /badges: updating an entry that isn't there is "not found"
		const missed = await req(
			fa.token,
			'update',
			'content',
			'badges',
			'no_such_entry',
			content('badge', { tags: [] })
		);
		expect(missed.status, JSON.stringify(failure(missed))).toBe('failed');
		expect(() => refusedWrite(missed)).toThrow();
		// a refused read may say "not found" (dmart hides what the caller can't read)
		refusedRead(missed);
	});

	it('a member cannot view or query /groups or /people', async () => {
		for (const sub of ['groups', 'people']) {
			expect(await list(member.token, `/${sub}`, true), sub).toEqual([]);
			refusedRead(await api(member.token).entry(`content/${SPACE}/${sub}/seed`));
			expect((await adminEntry(sub, 'seed')).shortname).toBe('seed');
		}
	});

	it('a moderator cannot write /badges, /groups or /people', async () => {
		for (const [sub, body] of ENTRIES) {
			refusedWrite(await mk(mod.token, 'content', sub, 'modmade', body()));
			refusedWrite(await req(mod.token, 'delete', 'content', sub, 'seed'));
			expect((await adminEntry(sub, 'modmade')).status, sub).toBe('failed');
			expect((await adminEntry(sub, 'seed')).shortname, sub).toBe('seed');
		}
	});

	it('a visitor reads /badges on a public forum and is refused when require_login_to_read is on', async () => {
		expect(names(await list(undefined, '/badges', true))).toContain('seed');
		expect((await api().entry(`content/${SPACE}/badges/seed`)).shortname).toBe('seed');
		for (const sub of ['groups', 'people'])
			expect(await list(undefined, `/${sub}`, true), sub).toEqual([]);
		try {
			ok(
				await req(
					fa.token,
					'update',
					'role',
					'roles',
					`${SPACE}_public`,
					{ is_active: false },
					'management'
				)
			);
			expect(await list(undefined, '/badges', true)).toEqual([]);
			refusedRead(await api().entry(`content/${SPACE}/badges/seed`));
		} finally {
			await req(
				admin,
				'update',
				'role',
				'roles',
				`${SPACE}_public`,
				{ is_active: true },
				'management'
			);
		}
		expect(names(await list(undefined, '/badges', true))).toContain('seed');
	});

	it('an admin creates, updates and deletes entries in all three', async () => {
		for (const [sub, body] of ENTRIES) {
			ok(await mk(fa.token, 'content', sub, 'adm', body()));
			const upd: Record<string, unknown> = { ...(body().payload as object) };
			(upd as any).body = { ...(body().payload as any).body, tags: ['author'] };
			ok(await req(fa.token, 'update', 'content', sub, 'adm', { payload: upd }));
			expect((await adminEntry(sub, 'adm')).payload.body.tags, sub).toEqual(['author']);
			ok(await req(fa.token, 'delete', 'content', sub, 'adm'));
			expect((await adminEntry(sub, 'adm')).status, sub).toBe('failed');
		}
	});

	it('an admin reads and writes badges_status in /settings with no new grant', async () => {
		ok(
			await mk(
				fa.token,
				'content',
				'settings',
				'badges_status',
				content('badges_status', { stale: true, since: null })
			)
		);
		ok(
			await req(
				fa.token,
				'update',
				'content',
				'settings',
				'badges_status',
				content('badges_status', { stale: false, since: null })
			)
		);
		expect(
			(await api(fa.token).entry(`content/${SPACE}/settings/badges_status`)).payload.body.stale
		).toBe(false);
	});
});

describe('member tags installer', () => {
	it('the installer run twice reports the new folders and schemas as "exists" the second time', async () => {
		useClient(admin);
		const states = new Map<string, string>();
		await runInstall(ittestInput(), (id, s) => s !== 'running' && states.set(id, s));
		expect(states.get('folders')).toBe('exists');
		expect(states.get('schemas')).toBe('exists');
		const a = api(admin);
		for (const f of ['badges', 'groups', 'people'])
			expect((await a.entry(`folder/${SPACE}/__root__/${f}`)).shortname, f).toBe(f);
		for (const [name, schema] of [
			['badge', badgeSchema],
			['member_group', memberGroupSchema],
			['person', personSchema],
			['badges_status', badgesStatusSchema]
		] as const)
			expect((await a.entry(`schema/${SPACE}/schema/${name}`)).payload?.body, name).toEqual(schema);
	});

	it('"Update forum" stores the three built-ins in settings that lack member_tags', async () => {
		useClient(admin);
		const stored = (await adminEntry('settings', 'forum')).payload.body;
		const { member_tags: _drop, ...old } = stored;
		void _drop;
		// an update merges into the stored body, so drop the key by delete + create
		ok(await req(admin, 'delete', 'content', 'settings', 'forum'));
		ok(await mk(admin, 'content', 'settings', 'forum', content('forum_settings', old)));
		const run = async () => {
			const states = new Map<string, string>();
			await runInstall(await updateInput(SPACE), (id, s) => s !== 'running' && states.set(id, s));
			return states.get('settings');
		};
		expect(await run()).toBe('updated');
		const after = (await adminEntry('settings', 'forum')).payload.body;
		expect(after.member_tags.map((t: { key: string }) => t.key)).toEqual([
			'admin',
			'mod',
			'author'
		]);
		expect(after.name).toEqual(old.name);
		expect(await run()).toBe('exists');
	});

	it('"Update forum" keeps stored custom tags and edited built-in names', async () => {
		useClient(admin);
		const stored = (await adminEntry('settings', 'forum')).payload.body;
		const tags = normalizeSettings(stored).member_tags.map((t) =>
			t.key === 'mod' ? { ...t, name: { en: 'Helper', ar: 'مساعد' } } : t
		);
		tags.push({
			key: 'tabcd1234',
			builtin: false,
			name: { en: 'VIP', ar: 'مميز' },
			color: '#0369a1'
		} as (typeof tags)[number]);
		ok(
			await req(
				admin,
				'update',
				'content',
				'settings',
				'forum',
				content('forum_settings', { ...stored, member_tags: tags })
			)
		);
		const states = new Map<string, string>();
		await runInstall(await updateInput(SPACE), (id, s) => s !== 'running' && states.set(id, s));
		expect(states.get('settings')).toBe('exists');
		const after = (await adminEntry('settings', 'forum')).payload.body;
		expect(after.member_tags).toEqual(JSON.parse(JSON.stringify(tags)));
		// leave the forum as found for the next test
		ok(
			await req(
				admin,
				'update',
				'content',
				'settings',
				'forum',
				content('forum_settings', { ...stored, member_tags: normalizeSettings(stored).member_tags })
			)
		);
	});

	it('forum settings save against the real forum_settings schema with and without member_tags', async () => {
		useClient(admin);
		const stored = (await adminEntry('settings', 'forum')).payload.body;
		const full = normalizeSettings(stored);
		ok(
			await req(fa.token, 'update', 'content', 'settings', 'forum', content('forum_settings', full))
		);
		expect((await adminEntry('settings', 'forum')).payload.body.member_tags).toHaveLength(3);
		const { member_tags: _drop, ...without } = full;
		void _drop;
		ok(
			await req(
				fa.token,
				'update',
				'content',
				'settings',
				'forum',
				content('forum_settings', without)
			)
		);
		ok(
			await req(fa.token, 'update', 'content', 'settings', 'forum', content('forum_settings', full))
		);
	});

	it("the Users page's check (R16): ready when updated, an update needed without /people or its grant", async () => {
		useClient(fa.token);
		expect(await probeMemberTags()).toBe('ready');
		try {
			// the folder is there, but the forum admin's grant leaves it out (an update that failed)
			ok(
				await req(
					admin,
					'update',
					'permission',
					'permissions',
					`${SPACE}_admin_space`,
					{ subpaths: { [SPACE]: ADMIN_SUBPATHS.filter((f) => f !== 'people') } },
					'management'
				)
			);
			useClient(fa.token);
			expect(await probeMemberTags()).toBe('needs_update');
			// no folder at all: a forum from before member tags
			ok(await req(admin, 'delete', 'content', 'people', 'seed'));
			ok(await req(admin, 'delete', 'folder', '/', 'people'));
			useClient(fa.token);
			expect(await probeMemberTags()).toBe('needs_update');
		} finally {
			// "Update forum" brings both back
			useClient(admin);
			await runInstall(await updateInput(SPACE), () => {});
		}
		useClient(fa.token);
		expect(await probeMemberTags()).toBe('ready');
	});
});
