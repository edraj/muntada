import { beforeEach, describe, expect, it, vi } from 'vitest';

const c = vi.hoisted(() => {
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
		query: vi.fn(),
		getEntry: vi.fn(),
		create: vi.fn(),
		update: vi.fn(),
		patch: vi.fn()
	};
});

const me = vi.hoisted(() => ({
	session: { user: { shortname: 'admin1' } as { shortname: string } | null }
}));

vi.mock('$lib/dmart/client', () => c);
vi.mock('$lib/config', () => ({
	getConfig: () => ({ dmartUrl: 'http://dmart.test', space: 'montada' })
}));
vi.mock('$lib/state/session.svelte', () => me);
const modlog = vi.hoisted(() => ({ logAction: vi.fn() }));
vi.mock('$lib/forum/modlog', () => modlog);

import {
	FOREIGN_ROLES,
	SELF,
	activateAccount,
	customRoleHolders,
	forumAccounts,
	inviteUser,
	listForumUsers,
	manageBlock,
	nextRoles,
	roleChange,
	setBanned,
	setForumRoles
} from './users';

/** Custom role keys: two defined ones (any state) and one without a definition. */
const RA = 'ralpha001';
const RB = 'rbravo001';
const KNOWN = [RA, RB];

const userRecord = (shortname: string, roles: string[], over: Record<string, unknown> = {}) => ({
	resource_type: 'user',
	shortname,
	subpath: 'users',
	attributes: {
		is_active: true,
		displayname: { en: shortname.toUpperCase() },
		email: `${shortname}@montada.test`,
		created_at: '2026-11-17T08:57:47.275285',
		roles,
		...over
	}
});

/** The users query answers with these accounts (filter_shortnames honoured). */
const accounts = (...recs: ReturnType<typeof userRecord>[]) =>
	c.query.mockImplementation(async (q: { filter_shortnames?: string[] }) => {
		const hit = q.filter_shortnames
			? recs.filter((r) => q.filter_shortnames!.includes(r.shortname))
			: recs;
		return { records: hit, total: hit.length };
	});

beforeEach(() => {
	Object.values(c).forEach((f) => typeof f === 'function' && 'mockReset' in f && f.mockReset());
	c.query.mockResolvedValue({ records: [], total: 0 });
	c.update.mockResolvedValue(undefined);
	c.create.mockResolvedValue({});
	me.session.user = { shortname: 'admin1' };
});

describe('nextRoles', () => {
	it('keeps non-forum roles and adds the moderator role', () => {
		expect(nextRoles(['world_x', 'montada_member'], 'montada', 'moderator', [])).toEqual([
			'world_x',
			'montada_member',
			'montada_moderator'
		]);
	});

	it('demoting to member drops moderator and admin', () => {
		expect(
			nextRoles(
				['world_x', 'montada_member', 'montada_moderator', 'montada_admin'],
				'montada',
				'member',
				[]
			)
		).toEqual(['world_x', 'montada_member']);
	});

	it('promoting to admin gives the whole forum ladder once', () => {
		expect(nextRoles(['montada_member'], 'montada', 'admin', [])).toEqual([
			'montada_member',
			'montada_moderator',
			'montada_admin'
		]);
	});

	it('nextRoles replaces the ladder and the custom roles in one list, keeping every other role', () => {
		expect(
			nextRoles(
				['world_x', 'montada_member', 'montada_cr_rold00000', 'other_cr_rk3j9x2ab'],
				'montada',
				'moderator',
				['rk3j9x2ab']
			)
		).toEqual([
			'world_x',
			'other_cr_rk3j9x2ab',
			'montada_member',
			'montada_moderator',
			'montada_cr_rk3j9x2ab'
		]);
	});

	it('appends the custom roles sorted and once; a name that is not a custom role is kept', () => {
		expect(
			nextRoles(['montada_cr_bad', 'montada_member', `montada_cr_${RB}`], 'montada', 'member', [
				RB,
				RA,
				RB
			])
		).toEqual(['montada_cr_bad', 'montada_member', `montada_cr_${RA}`, `montada_cr_${RB}`]);
		// no custom keys: every custom role of the forum goes
		expect(nextRoles([`montada_cr_${RA}`, 'montada_member'], 'montada', 'member', [])).toEqual([
			'montada_member'
		]);
	});
});

describe('accounts locked at sign-up (invite links)', () => {
	const LOCK = { content_type: 'json', body: { invite: 'x', signup_lock: { reason: 'used_up' } } };

	it('a locked account the sign-up plugin marked says why; a ban or an active account says nothing', async () => {
		accounts(
			userRecord('locked', ['montada_member'], { is_active: false, payload: LOCK }),
			userRecord('banned', ['montada_member'], { is_active: false }),
			userRecord('back', ['montada_member'], { is_active: true, payload: LOCK })
		);
		const { items } = await listForumUsers({});
		const by = (n: string) => items.find((u) => u.shortname === n)!;
		expect(by('locked')).toMatchObject({ banned: true, signupLock: 'used_up' });
		expect(by('banned')).toMatchObject({ banned: true, signupLock: null });
		expect(by('back')).toMatchObject({ banned: false, signupLock: null });
		// the payload is what carries the mark
		expect(c.query.mock.calls[0][0]).toMatchObject({ retrieve_json_payload: true });
	});

	it('activating sets it active and takes the mark off, keeping the rest of its payload', async () => {
		accounts(userRecord('locked', ['montada_member'], { is_active: false, payload: LOCK }));
		c.getEntry.mockResolvedValue(null); // no profile yet: nothing to list
		modlog.logAction.mockClear();
		await activateAccount('locked', KNOWN);
		expect(c.update).toHaveBeenCalledWith(
			'user',
			'/users',
			'locked',
			// dmart merges a body in: the null takes the mark out
			{
				is_active: true,
				payload: { content_type: 'json', body: { invite: 'x', signup_lock: null } }
			},
			{ space: 'management' }
		);
		expect(modlog.logAction).not.toHaveBeenCalled();
	});

	it('a ban takes the mark off, so a banned account never reads as locked at sign-up', async () => {
		accounts(
			userRecord('planted', ['montada_member'], {
				payload: { content_type: 'json', body: { signup_lock: { reason: 'closed' } } }
			})
		);
		await setBanned('planted', true, KNOWN);
		expect(c.update).toHaveBeenCalledWith(
			'user',
			'/users',
			'planted',
			{
				is_active: false,
				payload: { content_type: 'json', body: { signup_lock: null } }
			},
			{ space: 'management' }
		);
	});

	it('activating is refused on your own account and on one outside the forum', async () => {
		accounts(userRecord('admin1', ['montada_member']), userRecord('boss', ['super_admin']));
		await expect(activateAccount('admin1', KNOWN)).rejects.toMatchObject({ type: SELF });
		await expect(activateAccount('boss', KNOWN)).rejects.toMatchObject({ type: FOREIGN_ROLES });
		expect(c.update).not.toHaveBeenCalled();
	});
});

describe('setBanned', () => {
	it('sends an update of the user with {is_active:false} in the management space', async () => {
		accounts(userRecord('bob', ['montada_member']));
		await setBanned('bob', true, KNOWN);
		expect(c.update).toHaveBeenCalledWith(
			'user',
			'/users',
			'bob',
			{ is_active: false },
			{ space: 'management' }
		);
		expect(c.patch).not.toHaveBeenCalled();
	});

	it('unbans with {is_active:true}', async () => {
		accounts(userRecord('bob', ['montada_member']));
		await setBanned('bob', false, KNOWN);
		expect(c.update).toHaveBeenCalledWith(
			'user',
			'/users',
			'bob',
			{ is_active: true },
			{ space: 'management' }
		);
	});

	it('unlists the profile before the ban, and lists it again after the unban', async () => {
		accounts(userRecord('bob', ['montada_member']));
		c.getEntry.mockResolvedValue({ shortname: 'profile', tags: ['keep'] });
		const writes = () =>
			c.update.mock.calls.map(
				([rt, sp, sn, attrs]) => `${rt} ${sp}/${sn} ${JSON.stringify(attrs)}`
			);
		await setBanned('bob', true, KNOWN);
		expect(writes()).toEqual([
			'content /profiles/bob/profile {"tags":["keep","unlisted"]}',
			'user /users/bob {"is_active":false}'
		]);
		c.update.mockClear();
		c.getEntry.mockResolvedValue({ shortname: 'profile', tags: ['keep', 'unlisted'] });
		await setBanned('bob', false, KNOWN);
		expect(writes()).toEqual([
			'user /users/bob {"is_active":true}',
			'content /profiles/bob/profile {"tags":["keep"]}'
		]);
	});

	it('logs the unban even when the profile could not be listed again, and reports the error', async () => {
		accounts(userRecord('bob', ['montada_member']));
		modlog.logAction.mockClear();
		c.getEntry.mockResolvedValue({ shortname: 'profile', tags: ['unlisted'] });
		c.update.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('tags refused'));
		await expect(setBanned('bob', false, KNOWN)).rejects.toThrow('tags refused');
		expect(c.update).toHaveBeenCalledWith(
			'user',
			'/users',
			'bob',
			{ is_active: true },
			{
				space: 'management'
			}
		);
		expect(modlog.logAction).toHaveBeenCalledWith({ action: 'unban', member: 'bob' });
	});

	it('bans an account with no profile yet (never signed in)', async () => {
		accounts(userRecord('newbie', ['montada_member']));
		c.getEntry.mockResolvedValue(null);
		await setBanned('newbie', true, KNOWN);
		expect(c.update).toHaveBeenCalledTimes(1);
		expect(c.update).toHaveBeenCalledWith(
			'user',
			'/users',
			'newbie',
			{ is_active: false },
			{
				space: 'management'
			}
		);
	});

	it('does not ban when the profile could not be unlisted', async () => {
		accounts(userRecord('bob', ['montada_member']));
		modlog.logAction.mockClear();
		c.getEntry.mockResolvedValue({ shortname: 'profile' });
		c.update.mockRejectedValueOnce(new Error('profile write refused'));
		await expect(setBanned('bob', true, KNOWN)).rejects.toThrow('profile write refused');
		expect(c.update).toHaveBeenCalledTimes(1);
		expect(modlog.logAction).not.toHaveBeenCalled();
	});

	it('refuses an account that also holds a role from outside the forum, without writing', async () => {
		accounts(userRecord('boss', ['montada_member', 'super_admin']));
		const err = await setBanned('boss', true, KNOWN).catch((e) => e);
		expect(err).toBeInstanceOf(c.DmartError);
		expect(err.type).toBe(FOREIGN_ROLES);
		expect(c.update).not.toHaveBeenCalled();
	});

	it('refuses an account in a group, without writing', async () => {
		accounts(userRecord('grp', ['montada_member'], { groups: ['ops'] }));
		await expect(setBanned('grp', true, KNOWN)).rejects.toMatchObject({ type: FOREIGN_ROLES });
		expect(c.update).not.toHaveBeenCalled();
	});

	it("dmart's implicit logged_in role does not count as foreign", async () => {
		accounts(userRecord('bob', ['montada_member', 'logged_in']));
		await setBanned('bob', true, KNOWN);
		expect(c.update).toHaveBeenCalledTimes(1);
	});

	it("a custom role with a definition is the forum's own; one without is foreign", async () => {
		accounts(
			userRecord('bob', ['montada_member', `montada_cr_${RA}`]),
			userRecord('eve', ['montada_member', 'montada_cr_rundef001'])
		);
		await setBanned('bob', true, KNOWN);
		expect(c.update).toHaveBeenCalledTimes(1);
		await expect(setBanned('eve', true, KNOWN)).rejects.toMatchObject({ type: FOREIGN_ROLES });
		await expect(setBanned('bob', true, [])).rejects.toMatchObject({ type: FOREIGN_ROLES });
		expect(c.update).toHaveBeenCalledTimes(1);
	});

	it('refuses the caller themself, without reading or writing', async () => {
		const err = await setBanned('admin1', true, KNOWN).catch((e) => e);
		expect(err).toBeInstanceOf(c.DmartError);
		expect(err.type).toBe(SELF);
		expect(c.query).not.toHaveBeenCalled();
		expect(c.update).not.toHaveBeenCalled();
	});

	it('fails without writing when the user is not visible', async () => {
		await expect(setBanned('ghost', true, KNOWN)).rejects.toBeInstanceOf(c.DmartError);
		expect(c.update).not.toHaveBeenCalled();
	});
});

describe('setForumRoles', () => {
	it("reads the user's roles and writes nextRoles in the management space", async () => {
		accounts(userRecord('bob', ['montada_member']));
		await setForumRoles('bob', 'moderator', [], KNOWN);
		expect(c.query).toHaveBeenCalledWith(
			expect.objectContaining({ subpath: '/users', filter_shortnames: ['bob'] }),
			{ space: 'management' }
		);
		expect(c.update).toHaveBeenCalledWith(
			'user',
			'/users',
			'bob',
			{ roles: ['montada_member', 'montada_moderator'] },
			{ space: 'management' }
		);
	});

	it('refuses an account with a foreign role as a FOREIGN_ROLES DmartError, without writing', async () => {
		accounts(userRecord('bob', ['montada_member', 'world']));
		const err = await setForumRoles('bob', 'moderator', [], KNOWN).catch((e) => e);
		expect(err).toBeInstanceOf(c.DmartError);
		expect(err.type).toBe(FOREIGN_ROLES);
		expect(c.update).not.toHaveBeenCalled();
	});

	it('refuses the caller themself (no self-demotion out of the back-office)', async () => {
		await expect(setForumRoles('admin1', 'member', [], KNOWN)).rejects.toMatchObject({
			type: SELF
		});
		expect(c.update).not.toHaveBeenCalled();
	});

	it('passes other refusals through unchanged', async () => {
		accounts(userRecord('bob', ['montada_member']));
		const refusal = new c.DmartError('offline', 0, 'network');
		c.update.mockRejectedValue(refusal);
		await expect(setForumRoles('bob', 'admin', [], KNOWN)).rejects.toBe(refusal);
	});

	it('fails without writing when the user is not visible', async () => {
		await expect(setForumRoles('ghost', 'member', [], KNOWN)).rejects.toBeInstanceOf(c.DmartError);
		expect(c.update).not.toHaveBeenCalled();
	});

	it('writes the ladder and the custom roles in one update, replacing the custom roles held', async () => {
		accounts(userRecord('bob', ['montada_member', `montada_cr_${RB}`, 'montada_public']));
		await setForumRoles('bob', 'moderator', [RA], KNOWN);
		expect(c.update).toHaveBeenCalledTimes(1);
		expect(c.update).toHaveBeenCalledWith(
			'user',
			'/users',
			'bob',
			{ roles: ['montada_public', 'montada_member', 'montada_moderator', `montada_cr_${RA}`] },
			{ space: 'management' }
		);
	});

	it('refuses to give a custom role without a definition, without writing', async () => {
		accounts(userRecord('bob', ['montada_member']));
		await expect(setForumRoles('bob', 'member', ['rundef001'], KNOWN)).rejects.toThrow(
			'membertags.err_custom_role'
		);
		await expect(setForumRoles('bob', 'member', ['not a key'], ['not a key'])).rejects.toThrow(
			'membertags.err_custom_role'
		);
		expect(c.update).not.toHaveBeenCalled();
	});
});

describe('customRoleHolders', () => {
	it('asks management for every account holding any of the roles, page by page', async () => {
		const page = (from: number, n: number) =>
			Array.from({ length: n }, (_, i) => userRecord(`u${from + i}`, ['montada_member']));
		c.query
			.mockResolvedValueOnce({ records: page(0, 1000), total: 0 })
			.mockResolvedValueOnce({ records: page(1000, 3), total: 0 });
		const out = await customRoleHolders([RA, RB]);
		expect(out).toHaveLength(1003);
		expect(c.query).toHaveBeenCalledTimes(2);
		const [q, opts] = c.query.mock.calls[0];
		expect(opts).toEqual({ space: 'management' });
		expect(q).toMatchObject({
			subpath: '/users',
			search: `@roles:montada_cr_${RA}|montada_cr_${RB}`,
			offset: 0
		});
		expect(c.query.mock.calls[1][0]).toMatchObject({ offset: 1000 });
	});

	it('asks nothing without a key, and leaves out what is not a key', async () => {
		expect(await customRoleHolders([])).toEqual([]);
		expect(await customRoleHolders(['x|y', '@roles:z'])).toEqual([]);
		expect(c.query).not.toHaveBeenCalled();
	});
});

describe('manageBlock (what the users table disables)', () => {
	const u = (shortname: string, roles: string[], groups: string[] = []) => ({
		shortname,
		displayname: shortname,
		email: null,
		role: 'member' as const,
		banned: false,
		createdAt: new Date(0),
		roles,
		groups,
		custom: [],
		suspended: false,
		signupLock: null
	});

	it('is "self" for your own row, "foreign" for an account the forum admin cannot manage', () => {
		expect(manageBlock(u('admin1', ['montada_member']), 'admin1', KNOWN)).toBe('self');
		expect(manageBlock(u('boss', ['montada_member', 'super_admin']), 'admin1', KNOWN)).toBe(
			'foreign'
		);
		expect(manageBlock(u('grp', ['montada_member'], ['ops']), 'admin1', KNOWN)).toBe('foreign');
		expect(
			manageBlock(u('bob', ['montada_member', 'montada_moderator']), 'admin1', KNOWN)
		).toBeNull();
	});

	it("manageBlock: a defined custom role (any state) is the forum's own; an undefined one is foreign", () => {
		const bob = u('bob', ['montada_member', `montada_cr_${RA}`, `montada_cr_${RB}`]);
		expect(manageBlock(bob, 'admin1', KNOWN)).toBeNull();
		expect(manageBlock(bob, 'admin1', [RA])).toBe('foreign');
		expect(manageBlock(u('eve', ['montada_member', 'montada_cr_rundef001']), 'admin1', KNOWN)).toBe(
			'foreign'
		);
		// not a custom role of this forum: another space's, or not a valid key
		expect(manageBlock(u('oli', ['montada_member', `other_cr_${RA}`]), 'admin1', KNOWN)).toBe(
			'foreign'
		);
		expect(manageBlock(u('kai', ['montada_member', 'montada_cr_bad']), 'admin1', ['bad'])).toBe(
			'foreign'
		);
	});
});

describe('inviteUser', () => {
	it('creates a passwordless, active user holding the member role', async () => {
		await inviteUser({ username: 'carol', email: 'carol@montada.test', displayname: 'Carol' });
		expect(c.create).toHaveBeenCalledTimes(1);
		const [rt, subpath, shortname, attrs, opts] = c.create.mock.calls[0];
		expect([rt, subpath, shortname, opts]).toEqual([
			'user',
			'/users',
			'carol',
			{ space: 'management' }
		]);
		expect(attrs).toMatchObject({
			is_active: true,
			email: 'carol@montada.test',
			roles: ['montada_member'],
			displayname: { en: 'Carol', ar: 'Carol' }
		});
		expect(attrs).not.toHaveProperty('password');
		expect(attrs).not.toHaveProperty('type');
		expect(attrs).not.toHaveProperty('groups');
	});

	it('refuses an invalid username before calling dmart', async () => {
		await expect(
			inviteUser({ username: 'bad name', email: 'x@montada.test', displayname: 'X' })
		).rejects.toThrow();
		expect(c.create).not.toHaveBeenCalled();
	});
});

describe('listForumUsers', () => {
	it('queries management /users for forum members and maps role, ban and join date', async () => {
		c.query.mockResolvedValue({
			records: [
				userRecord('admin1', ['montada_member', 'montada_moderator', 'montada_admin']),
				userRecord(
					'bob',
					['montada_member', `montada_cr_${RB}`, `other_cr_${RA}`, `montada_cr_${RA}`],
					{ is_active: false, email: null }
				)
			],
			total: 2
		});
		const { items, total } = await listForumUsers({ search: 'bo', offset: 25, limit: 25 });
		const [q, opts] = c.query.mock.calls[0];
		expect(opts).toEqual({ space: 'management' });
		expect(q).toMatchObject({ subpath: '/users', offset: 25, limit: 25, retrieve_total: true });
		expect(q.search).toContain('@roles:montada_member');
		expect(q.search).toContain('bo');
		expect(total).toBe(2);
		expect(items[0]).toMatchObject({
			shortname: 'admin1',
			displayname: 'ADMIN1',
			email: 'admin1@montada.test',
			role: 'admin',
			banned: false
		});
		expect(items[0].createdAt.getFullYear()).toBe(2026);
		expect(items[1]).toMatchObject({ shortname: 'bob', role: 'member', banned: true, email: null });
		// the roles travel with the row, so the table can disable what dmart would refuse
		expect(items[0].roles).toEqual(['montada_member', 'montada_moderator', 'montada_admin']);
		expect(items[1].groups).toEqual([]);
		// the forum's custom roles the account holds, by key, sorted
		expect(items[0].custom).toEqual([]);
		expect(items[1].custom).toEqual([RA, RB]);
	});

	it('with role adds @roles:<space>_cr_<key>; an invalid key is ignored', async () => {
		c.query.mockResolvedValue({ records: [], total: 0 });
		await listForumUsers({ search: 'bo', role: RA });
		expect(c.query.mock.calls[0][0].search).toBe(
			`@roles:montada_member|montada_suspended @roles:montada_cr_${RA} bo`
		);
		c.query.mockClear();
		for (const bad of ['', 'nope', 'ralpha001 or x', 'montada_admin', 'RALPHA001'])
			await listForumUsers({ role: bad });
		for (const [q] of c.query.mock.calls)
			expect(q.search).toBe('@roles:montada_member|montada_suspended');
	});

	it('neutralizes search syntax in the free text', async () => {
		await listForumUsers({ search: '@roles:super_admin or (x) -y "z|w"' });
		const search: string = c.query.mock.calls[0][0].search;
		const filter = '@roles:montada_member|montada_suspended';
		expect(search.startsWith(filter)).toBe(true);
		expect(search.slice(filter.length)).not.toMatch(/[@()|"]|\bor\b|\s-/);
	});
});

describe('forumAccounts', () => {
	const account = (shortname: string) => ({
		resource_type: 'user',
		shortname,
		subpath: 'users',
		attributes: { roles: ['montada_member'], is_active: true }
	});

	it('reads 500 names per query, all the queries at once, and keeps every account in order', async () => {
		const names = Array.from({ length: 1200 }, (_, i) => `u${i}`);
		const seen = { now: 0, max: 0 };
		c.query.mockImplementation(async (q: { filter_shortnames: string[] }) => {
			seen.max = Math.max(seen.max, ++seen.now);
			for (let i = 0; i < 3; i++) await Promise.resolve();
			seen.now--;
			// an account the chunk did not ask for is left out
			const records = [...q.filter_shortnames, 'stranger'].map(account);
			return { records, total: records.length };
		});
		const out = await forumAccounts([...names, 'u3', '']);
		expect(c.query.mock.calls.map(([q]) => q.filter_shortnames.length)).toEqual([500, 500, 200]);
		expect(seen.max).toBe(3);
		expect([...out.keys()]).toEqual(names);
		expect(out.get('u1199')).toMatchObject({ shortname: 'u1199', role: 'member' });
	});

	it('a failed query fails the call (an account is never read as gone)', async () => {
		c.query.mockImplementation(async (q: { filter_shortnames: string[] }) => {
			if (q.filter_shortnames.includes('u700')) throw new Error('offline');
			return { records: q.filter_shortnames.map(account), total: q.filter_shortnames.length };
		});
		await expect(forumAccounts(Array.from({ length: 1200 }, (_, i) => `u${i}`))).rejects.toThrow(
			'offline'
		);
	});
});

describe('the moderation log', () => {
	beforeEach(() => modlog.logAction.mockClear());

	it('a ban and an unban are logged about the account, after the write', async () => {
		accounts(userRecord('bob', ['montada_member']));
		await setBanned('bob', true, KNOWN);
		await setBanned('bob', false, KNOWN);
		expect(modlog.logAction.mock.calls).toEqual([
			[{ action: 'ban', member: 'bob' }],
			[{ action: 'unban', member: 'bob' }]
		]);
	});

	it('a role change is logged with the roles before and after; a write that changes nothing is not', async () => {
		accounts(userRecord('bob', ['montada_member']));
		await setForumRoles('bob', 'moderator', [RA], KNOWN);
		expect(modlog.logAction).toHaveBeenCalledWith({
			action: 'role',
			member: 'bob',
			detail: { from: 'member', to: 'moderator', custom_from: [], custom_to: [RA] }
		});
		modlog.logAction.mockClear();
		accounts(userRecord('bob', ['montada_member']));
		await setForumRoles('bob', 'member', [], KNOWN);
		expect(modlog.logAction).not.toHaveBeenCalled();
	});

	it('nothing is logged when the write is refused', async () => {
		accounts(userRecord('bob', ['montada_member', 'world']));
		await expect(setBanned('bob', true, KNOWN)).rejects.toBeTruthy();
		expect(modlog.logAction).not.toHaveBeenCalled();
	});
});

describe('roleChange', () => {
	it('compares the forum role and the custom roles', () => {
		expect(roleChange(['montada_member'], ['montada_member'], 'montada')).toBeNull();
		expect(
			roleChange(
				['montada_member', 'montada_moderator', `montada_cr_${RB}`],
				['montada_member'],
				'montada'
			)
		).toEqual({ from: 'moderator', to: 'member', custom_from: [RB], custom_to: [] });
	});
});

describe('setForumRoles on a suspended account', () => {
	beforeEach(() => {
		c.update.mockClear();
		modlog.logAction.mockClear();
	});

	it('is refused while its suspension record holds its roles', async () => {
		accounts(userRecord('bob', ['montada_suspended']));
		c.getEntry.mockResolvedValue({ shortname: 'suspension' });
		await expect(setForumRoles('bob', 'member', [], KNOWN)).rejects.toMatchObject({
			type: 'suspended'
		});
		expect(c.update).not.toHaveBeenCalled();
	});

	it('sets its roles when the record is gone: the suspended role comes off with them', async () => {
		accounts(userRecord('bob', ['montada_suspended']));
		c.getEntry.mockResolvedValue(null);
		await setForumRoles('bob', 'moderator', [], KNOWN);
		expect(c.getEntry).toHaveBeenCalledWith('content', '/standing/bob', 'suspension');
		expect(c.update).toHaveBeenCalledWith(
			'user',
			'/users',
			'bob',
			{ roles: ['montada_member', 'montada_moderator'] },
			{ space: 'management' }
		);
	});
});
