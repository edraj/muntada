import { describe, expect, it, vi } from 'vitest';
import { DmartError, type DmartOps, type Q, type ResponseRecord } from '$lib/dmart/client';
import { buildRolePermissions, customPermissionName } from '$lib/model/customRoles';
import { permissionAttrs } from '$lib/model/permissions';
import type { CustomRole, Power } from '$lib/model/types';
import {
	applyOnServer,
	enforcesFolderPolicy,
	removeFromServer,
	removePermissions,
	serverLeftovers
} from './roleServer';

const SPACE = 'montada';
const KEY = 'rk3j9x2ab';
const ROLE = `${SPACE}_cr_${KEY}`;
const perm = (p: string, key = KEY) => `${SPACE}_crp_${key}_${p}`;

type Rec = Record<string, unknown>;

/**
 * dmart's `management` space as these services see it: roles, permissions and users by
 * shortname. `@shortname:` globs match as dmart's ILIKE does (`_` is any one character), and
 * `@roles:` is exact containment. Every write is logged as "<verb> <rt> <shortname>".
 */
function fakeServer(o: { settings?: () => Promise<Rec> } = {}) {
	const store = { role: new Map<string, Rec>(), permission: new Map<string, Rec>() };
	const users = new Map<string, string[]>();
	const log: string[] = [];
	const missing = (name: string) => new DmartError(`'${name}' not found`, 220, 'request', 400);
	const table = (rt: string) => {
		if (rt !== 'role' && rt !== 'permission' && rt !== 'user') throw new Error(`no ${rt} here`);
		return rt;
	};
	const like = (glob: string) =>
		new RegExp(
			'^' +
				glob
					.split('')
					.map((c) =>
						c === '*' ? '.*' : c === '_' ? '.' : c.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
					)
					.join('') +
				'$',
			'i'
		);
	const page = <T>(all: T[], q: Q) => {
		const offset = q.offset ?? 0;
		return all.slice(offset, offset + (q.limit ?? 10));
	};
	const ops: DmartOps = {
		query: vi.fn(async (q: Q, opts?: { space?: string }) => {
			expect(opts?.space).toBe('management');
			const search = q.search ?? '';
			if (q.subpath === '/users') {
				const m = /^@roles:(\S+)$/.exec(search);
				if (!m) throw new Error(`unexpected users search ${search}`);
				const names = [...users]
					.filter(([, roles]) => roles.includes(m[1]))
					.map(([u]) => u)
					.sort();
				const records = page(names, q).map(
					(u) =>
						({
							resource_type: 'user',
							shortname: u,
							subpath: 'users',
							attributes: { roles: [...users.get(u)!] }
						}) as unknown as ResponseRecord
				);
				return { records, total: names.length };
			}
			const rt = q.subpath === '/roles' ? 'role' : q.subpath === '/permissions' ? 'permission' : '';
			if (!rt) throw new Error(`unexpected query ${q.subpath}`);
			const m = /^@shortname:(\S+)$/.exec(search);
			const names = [...store[rt].keys()].filter((n) => !m || like(m[1]).test(n)).sort();
			const records = page(names, q).map(
				(n) =>
					({ resource_type: rt, shortname: n, subpath: q.subpath }) as unknown as ResponseRecord
			);
			return { records, total: names.length };
		}),
		getEntry: vi.fn(async (rt: string, _sub: string, name: string, opts?: { space?: string }) => {
			expect(opts?.space).toBe('management');
			const rec = store[table(rt) as 'role' | 'permission'].get(name);
			return rec ? ({ shortname: name, ...structuredClone(rec) } as never) : null;
		}),
		create: vi.fn(async (rt: string, _sub: string, name: string, attrs: object) => {
			log.push(`create ${rt} ${name}`);
			const t = store[table(rt) as 'role' | 'permission'];
			if (t.has(name)) throw new DmartError('entry exists', 400, 'request', 400);
			t.set(name, structuredClone(attrs as Rec));
		}),
		update: vi.fn(async (rt: string, _sub: string, name: string, attrs: object) => {
			log.push(`update ${rt} ${name}`);
			if (rt === 'user') {
				if (!users.has(name)) throw missing(name);
				users.set(name, [...((attrs as { roles: string[] }).roles ?? [])]);
				return;
			}
			const t = store[table(rt) as 'role' | 'permission'];
			const now = t.get(name);
			if (!now) throw missing(name);
			t.set(name, { ...now, ...structuredClone(attrs as Rec) });
		}),
		remove: vi.fn(async (rt: string, _sub: string, name: string) => {
			log.push(`delete ${rt} ${name}`);
			const t = store[table(rt) as 'role' | 'permission'];
			if (!t.delete(name)) throw missing(name);
		}),
		serverSettings: vi.fn(o.settings ?? (async () => ({ enforce_folder_content_policy: true })))
	};
	const writes = () => log.splice(0);
	return { ops, store, users, log, writes };
}

const role = (powers: Record<string, Power>, over: Partial<CustomRole> = {}): CustomRole => ({
	key: KEY,
	name: { en: 'Founders', ar: 'المؤسسون' },
	description: {},
	powers,
	applied: null,
	...over
});

/** The server holds exactly what buildRolePermissions says for `powers`. */
function expectServerMatches(
	s: ReturnType<typeof fakeServer>,
	r: CustomRole,
	powers: Record<string, Power>
) {
	const want = buildRolePermissions(SPACE, { ...r, powers });
	const mine = [...s.store.permission.keys()].filter((n) => n.startsWith(`${SPACE}_crp_${KEY}_`));
	expect(mine.sort()).toEqual(want.permissions.map((p) => p.shortname).sort());
	for (const p of want.permissions) {
		const stored = s.store.permission.get(p.shortname)!;
		expect(stored).toMatchObject(permissionAttrs(p));
		expect(stored.is_active).toBe(true);
	}
	expect(s.store.role.get(ROLE)).toMatchObject({
		is_active: true,
		permissions: want.role.permissions,
		grantable_by: [`${SPACE}_admin`],
		displayname: r.name,
		description: want.role.description
	});
}

describe('applyOnServer', () => {
	it('writes permissions, then the role, then deletes the permissions the role no longer lists', async () => {
		const s = fakeServer();
		const before = role({ a: 'start', b: 'moderate' });
		await applyOnServer(s.ops, SPACE, before);
		expect(s.writes()).toEqual([
			...['read', 'interact', 'start', 'mod', 'reports', 'log', 'replies'].map(
				(p) => `create permission ${perm(p)}`
			),
			`create role ${ROLE}`
		]);
		expectServerMatches(s, before, before.powers);

		// b goes down to Reply, a is gone: read/interact/reports change in place, reply is new,
		// the role lists the new set, and only then start and mod go
		const after = role({ b: 'reply' });
		await applyOnServer(s.ops, SPACE, after);
		expect(s.writes()).toEqual([
			`update permission ${perm('read')}`,
			`update permission ${perm('interact')}`,
			`create permission ${perm('reply')}`,
			`update role ${ROLE}`,
			`delete permission ${perm('start')}`,
			`delete permission ${perm('mod')}`,
			`delete permission ${perm('reports')}`,
			`delete permission ${perm('log')}`,
			`delete permission ${perm('replies')}`
		]);
		expectServerMatches(s, after, after.powers);
	});

	it('applyOnServer run twice writes nothing the second time', async () => {
		const s = fakeServer();
		const r = role({ a: 'read', b: 'reply', c: 'start', d: 'moderate' });
		await applyOnServer(s.ops, SPACE, r);
		s.writes();
		await applyOnServer(s.ops, SPACE, r);
		expect(s.writes()).toEqual([]);
	});

	it('brings back what drifted: a deactivated role, a changed name, a widened permission', async () => {
		const s = fakeServer();
		const r = role({ a: 'read' });
		await applyOnServer(s.ops, SPACE, r);
		s.writes();
		s.store.role.set(ROLE, { ...s.store.role.get(ROLE)!, is_active: false });
		s.store.permission.set(perm('read'), {
			...s.store.permission.get(perm('read'))!,
			subpaths: { [SPACE]: ['c'] }
		});
		await applyOnServer(s.ops, SPACE, r);
		expect(s.writes()).toEqual([`update permission ${perm('read')}`, `update role ${ROLE}`]);
		expectServerMatches(s, r, r.powers);

		const renamed = role({ a: 'read' }, { name: { en: 'Elders' } });
		await applyOnServer(s.ops, SPACE, renamed);
		expect(s.writes()).toEqual([`update role ${ROLE}`]);
		expect(s.store.role.get(ROLE)!.displayname).toEqual({ en: 'Elders' });
	});

	it('the role never lists a permission before it exists in its new version', async () => {
		const s = fakeServer();
		await applyOnServer(s.ops, SPACE, role({ a: 'read' }));
		s.writes();
		// the role write fails: the role still lists the old set, and nothing is deleted
		const update = vi.mocked(s.ops.update).getMockImplementation()!;
		vi.mocked(s.ops.update).mockImplementation(async (rt, ...rest) => {
			if (rt === 'role') throw new Error('offline');
			return update(rt, ...rest);
		});
		await expect(applyOnServer(s.ops, SPACE, role({ b: 'moderate' }))).rejects.toThrow('offline');
		expect(s.store.role.get(ROLE)!.permissions).toEqual([perm('read'), perm('interact')]);
		expect(s.writes()).toEqual([
			`update permission ${perm('read')}`,
			`update permission ${perm('interact')}`,
			`create permission ${perm('mod')}`,
			`create permission ${perm('reports')}`,
			`create permission ${perm('log')}`,
			`create permission ${perm('replies')}`
		]);
	});

	it('a role with no categories is a role with no permissions', async () => {
		const s = fakeServer();
		await applyOnServer(s.ops, SPACE, role({ a: 'moderate' }));
		s.writes();
		await applyOnServer(s.ops, SPACE, role({}));
		expect(s.store.role.get(ROLE)!.permissions).toEqual([]);
		expect([...s.store.permission.keys()]).toEqual([]);
	});

	it('reads the role and its six permissions at once, before any write; then writes as before', async () => {
		const s = fakeServer();
		await applyOnServer(s.ops, SPACE, role({ a: 'start', b: 'moderate' }));
		s.writes();
		const seen = { now: 0, max: 0 };
		const get = vi.mocked(s.ops.getEntry).getMockImplementation()!;
		vi.mocked(s.ops.getEntry).mockImplementation(async (rt, sub, name, opts) => {
			s.log.push(`read ${rt} ${name}`);
			seen.max = Math.max(seen.max, ++seen.now);
			for (let i = 0; i < 3; i++) await Promise.resolve();
			seen.now--;
			return get(rt, sub, name, opts);
		});
		await applyOnServer(s.ops, SPACE, role({ b: 'reply' }));
		const log = s.writes();
		const reads = [
			`read role ${ROLE}`,
			...['read', 'interact', 'reply', 'start', 'mod', 'reports', 'log', 'replies'].map(
				(p) => `read permission ${perm(p)}`
			)
		];
		expect(log.slice(0, reads.length).sort()).toEqual(reads.sort());
		expect(seen.max).toBe(reads.length);
		// the same writes, in the same order
		expect(log.slice(reads.length)).toEqual([
			`update permission ${perm('read')}`,
			`update permission ${perm('interact')}`,
			`create permission ${perm('reply')}`,
			`update role ${ROLE}`,
			`delete permission ${perm('start')}`,
			`delete permission ${perm('mod')}`,
			`delete permission ${perm('reports')}`,
			`delete permission ${perm('log')}`,
			`delete permission ${perm('replies')}`
		]);
	});

	it('a read that fails writes nothing', async () => {
		const s = fakeServer();
		await applyOnServer(s.ops, SPACE, role({ a: 'read' }));
		s.writes();
		const get = vi.mocked(s.ops.getEntry).getMockImplementation()!;
		vi.mocked(s.ops.getEntry).mockImplementation(async (rt, sub, name, opts) => {
			if (rt === 'role') throw new Error('offline');
			return get(rt, sub, name, opts);
		});
		await expect(applyOnServer(s.ops, SPACE, role({ b: 'moderate' }))).rejects.toThrow('offline');
		expect(s.writes()).toEqual([]);
	});

	it('refuses a space past 41 characters before writing anything', async () => {
		const s = fakeServer();
		await expect(applyOnServer(s.ops, 'x'.repeat(42), role({ a: 'read' }))).rejects.toThrow(
			'roles.err_space_too_long'
		);
		expect(s.log).toEqual([]);
	});
});

describe('removeFromServer', () => {
	it('removeFromServer clears accounts first, then the role, then the permissions; missing records are fine', async () => {
		const s = fakeServer();
		await applyOnServer(s.ops, SPACE, role({ a: 'start' }));
		const other = `${SPACE}_cr_r99999999`;
		for (let i = 0; i < 7; i++)
			s.users.set(`u${i}`, [`${SPACE}_member`, ROLE, ...(i % 2 ? [other] : [])]);
		s.users.set('bystander', [`${SPACE}_member`, other]);
		s.writes();
		await removeFromServer(s.ops, SPACE, KEY);
		const log = s.writes();
		const firstNonUser = log.findIndex((w) => !w.startsWith('update user'));
		expect(log.slice(0, firstNonUser).sort()).toEqual(
			[...Array(7).keys()].map((i) => `update user u${i}`).sort()
		);
		expect(log.slice(firstNonUser)).toEqual([
			`delete role ${ROLE}`,
			...['read', 'interact', 'reply', 'start', 'mod', 'reports', 'log', 'replies'].map(
				(p) => `delete permission ${perm(p)}`
			)
		]);
		for (let i = 0; i < 7; i++)
			expect(s.users.get(`u${i}`)).toEqual([`${SPACE}_member`, ...(i % 2 ? [other] : [])]);
		expect(s.users.get('bystander')).toEqual([`${SPACE}_member`, other]);
		expect(s.store.role.size).toBe(0);
		expect(s.store.permission.size).toBe(0);

		// a second run finds nothing left, and that is a success
		await removeFromServer(s.ops, SPACE, KEY);
		expect(s.writes().filter((w) => w.startsWith('update'))).toEqual([]);
	});

	it('pages through every holder (each page is read again from the start)', async () => {
		const s = fakeServer();
		for (let i = 0; i < 1203; i++) s.users.set(`u${String(i).padStart(4, '0')}`, [ROLE]);
		await removeFromServer(s.ops, SPACE, KEY);
		expect([...s.users.values()].every((r) => r.length === 0)).toBe(true);
	});

	it('stops (throws) when an account keeps the role after the write, instead of looping', async () => {
		const s = fakeServer();
		s.users.set('stuck', [ROLE]);
		vi.mocked(s.ops.update).mockImplementation(async () => {});
		await expect(removeFromServer(s.ops, SPACE, KEY)).rejects.toThrow(/stuck/);
		expect(s.ops.remove).not.toHaveBeenCalled();
	});

	it('a failed account write stops before the role is deleted', async () => {
		const s = fakeServer();
		await applyOnServer(s.ops, SPACE, role({ a: 'read' }));
		s.users.set('u1', [ROLE]);
		vi.mocked(s.ops.update).mockRejectedValueOnce(new Error('offline'));
		await expect(removeFromServer(s.ops, SPACE, KEY)).rejects.toThrow('offline');
		expect(s.store.role.has(ROLE)).toBe(true);
	});

	it('writes up to 4 accounts at once, every holder of a page before reading the next', async () => {
		const s = fakeServer();
		for (let i = 0; i < 1203; i++) s.users.set(`u${String(i).padStart(4, '0')}`, [ROLE]);
		const seen = { now: 0, max: 0 };
		const events: string[] = [];
		const update = vi.mocked(s.ops.update).getMockImplementation()!;
		vi.mocked(s.ops.update).mockImplementation(async (...args) => {
			events.push('write');
			seen.max = Math.max(seen.max, ++seen.now);
			for (let i = 0; i < 3; i++) await Promise.resolve();
			seen.now--;
			return update(...args);
		});
		const query = vi.mocked(s.ops.query).getMockImplementation()!;
		vi.mocked(s.ops.query).mockImplementation(async (...args) => {
			// no account write is still on its way when a page is read
			expect(seen.now).toBe(0);
			events.push('read');
			return query(...args);
		});
		await removeFromServer(s.ops, SPACE, KEY);
		expect(seen.max).toBe(4);
		// 500 per page: 500, 500, 203, then an empty page
		const pages = events.join(' ').split('read').slice(1);
		expect(pages.map((p) => p.trim().split(' ').filter(Boolean).length)).toEqual([
			500, 500, 203, 0
		]);
		expect([...s.users.values()].every((r) => r.length === 0)).toBe(true);
	});

	it('deletes the six permissions up to 4 at once, after the role', async () => {
		const s = fakeServer();
		await applyOnServer(s.ops, SPACE, role({ a: 'moderate' }));
		s.writes();
		const seen = { now: 0, max: 0 };
		const remove = vi.mocked(s.ops.remove).getMockImplementation()!;
		vi.mocked(s.ops.remove).mockImplementation(async (...args) => {
			seen.max = Math.max(seen.max, ++seen.now);
			for (let i = 0; i < 3; i++) await Promise.resolve();
			seen.now--;
			return remove(...args);
		});
		await removeFromServer(s.ops, SPACE, KEY);
		expect(seen.max).toBe(4);
		expect(s.writes()).toEqual([
			`delete role ${ROLE}`,
			...['read', 'interact', 'reply', 'start', 'mod', 'reports', 'log', 'replies'].map(
				(p) => `delete permission ${perm(p)}`
			)
		]);
		expect(s.store.permission.size).toBe(0);
	});

	it('a permission delete that fails fails the call, and no more start', async () => {
		const s = fakeServer();
		await applyOnServer(s.ops, SPACE, role({ a: 'moderate' }));
		vi.mocked(s.ops.remove).mockImplementation(async (rt, _sub, name) => {
			s.log.push(`delete ${rt} ${name}`);
			if (name === perm('read')) throw new Error('offline');
		});
		s.writes();
		await expect(removeFromServer(s.ops, SPACE, KEY)).rejects.toThrow('offline');
		const log = s.writes();
		expect(log[0]).toBe(`delete role ${ROLE}`);
		expect(log.length).toBeLessThanOrEqual(1 + 4);
	});

	it('removePermissions deletes up to 4 at once', async () => {
		const s = fakeServer();
		await applyOnServer(s.ops, SPACE, role({ a: 'moderate' }));
		const seen = { now: 0, max: 0 };
		const remove = vi.mocked(s.ops.remove).getMockImplementation()!;
		vi.mocked(s.ops.remove).mockImplementation(async (...args) => {
			seen.max = Math.max(seen.max, ++seen.now);
			for (let i = 0; i < 3; i++) await Promise.resolve();
			seen.now--;
			return remove(...args);
		});
		await removePermissions(
			s.ops,
			['read', 'interact', 'reply', 'start', 'mod', 'reports', 'log', 'replies'].map((p) => perm(p))
		);
		expect(seen.max).toBe(4);
		expect(s.store.permission.size).toBe(0);
	});

	it('refuses anything but a custom role key', async () => {
		const s = fakeServer();
		await expect(removeFromServer(s.ops, SPACE, 'admin')).rejects.toThrow();
		expect(s.ops.query).not.toHaveBeenCalled();
	});

	it('removePermissions deletes each, a missing one included', async () => {
		const s = fakeServer();
		await applyOnServer(s.ops, SPACE, role({ a: 'read' }));
		await removePermissions(s.ops, [perm('read'), perm('mod')]);
		expect([...s.store.permission.keys()]).toEqual([perm('interact')]);
	});
});

describe('serverLeftovers', () => {
	it('serverLeftovers keeps only exact <space>_cr_<key> names (ILIKE treats _ as a wildcard)', async () => {
		const s = fakeServer();
		const known = 'r11111111';
		const orphan = 'r22222222';
		for (const n of [
			`${SPACE}_cr_${known}`,
			`${SPACE}_cr_${orphan}`,
			`${SPACE}xcr_${orphan}`, // matched by the ILIKE, not ours
			`${SPACE}_crx${orphan}`,
			`${SPACE}_cr_member`,
			`${SPACE}_cr_${orphan}x`,
			`${SPACE}_admin`,
			`other_cr_${orphan}`
		])
			s.store.role.set(n, {});
		const out = await serverLeftovers(s.ops, SPACE, [
			{ key: known, name: {}, description: {}, powers: {}, applied: null }
		]);
		expect(out.roles).toEqual([`${SPACE}_cr_${orphan}`]);
		expect(out.permissions).toEqual([]);
	});

	it('a role is a leftover only without a definition (a retired one still has one)', async () => {
		const s = fakeServer();
		s.store.role.set(`${SPACE}_cr_r11111111`, {});
		s.store.role.set(`${SPACE}_cr_r22222222`, {});
		const out = await serverLeftovers(s.ops, SPACE, [
			{ key: 'r11111111', name: {}, description: {}, powers: {}, applied: null, retired: true }
		]);
		expect(out.roles).toEqual([`${SPACE}_cr_r22222222`]);
	});

	it("a permission is a leftover when its key has no live definition, or applied doesn't need that power", async () => {
		const s = fakeServer();
		const names = [
			// live, applied { a: start }: read, interact, start needed
			...['read', 'interact', 'start', 'mod', 'reports'].map((p) => perm(p, 'r11111111')),
			// applied null: none needed
			perm('read', 'r22222222'),
			// retired: none needed
			perm('read', 'r33333333'),
			// no definition
			perm('mod', 'r44444444'),
			// not ours
			`${SPACE}_crp_r11111111_owner`,
			`${SPACE}xcrp_r11111111_read`,
			`${SPACE}_member_post`
		];
		for (const n of names) s.store.permission.set(n, {});
		const defs: CustomRole[] = [
			{
				key: 'r11111111',
				name: {},
				description: {},
				powers: { a: 'moderate' },
				applied: { a: 'start' }
			},
			{ key: 'r22222222', name: {}, description: {}, powers: { a: 'read' }, applied: null },
			{
				key: 'r33333333',
				name: {},
				description: {},
				powers: { a: 'read' },
				applied: { a: 'read' },
				retired: true
			}
		];
		const out = await serverLeftovers(s.ops, SPACE, defs);
		expect(out.permissions.sort()).toEqual(
			[
				perm('mod', 'r11111111'),
				perm('reports', 'r11111111'),
				perm('read', 'r22222222'),
				perm('read', 'r33333333'),
				perm('mod', 'r44444444')
			].sort()
		);
		expect(out.roles).toEqual([]);
	});

	it('reads every page of a long listing', async () => {
		const s = fakeServer();
		for (let i = 0; i < 1500; i++)
			s.store.role.set(`${SPACE}_cr_r${String(i).padStart(8, '0')}`, {});
		const out = await serverLeftovers(s.ops, SPACE, []);
		expect(out.roles).toHaveLength(1500);
	});
});

describe('enforcesFolderPolicy', () => {
	it("reads the server's ENFORCE_FOLDER_CONTENT_POLICY; null when it can't be read", async () => {
		const on = fakeServer({ settings: async () => ({ enforce_folder_content_policy: true }) });
		expect(await enforcesFolderPolicy(on.ops)).toBe(true);
		const off = fakeServer({ settings: async () => ({ enforce_folder_content_policy: false }) });
		expect(await enforcesFolderPolicy(off.ops)).toBe(false);
		const silent = fakeServer({ settings: async () => ({}) });
		expect(await enforcesFolderPolicy(silent.ops)).toBeNull();
		const refused = fakeServer({
			settings: async () => {
				throw new DmartError('not allowed', 401, 'auth', 401);
			}
		});
		expect(await enforcesFolderPolicy(refused.ops)).toBeNull();
	});
});

describe('every write goes to management', () => {
	it('applyOnServer and removeFromServer pass the management space', async () => {
		const s = fakeServer();
		await applyOnServer(s.ops, SPACE, role({ a: 'read' }));
		s.users.set('u', [ROLE]);
		await removeFromServer(s.ops, SPACE, KEY);
		for (const f of [s.ops.create, s.ops.update, s.ops.remove] as ReturnType<typeof vi.fn>[])
			for (const call of f.mock.calls) expect(call.at(-1)).toEqual({ space: 'management' });
		expect(customPermissionName(SPACE, KEY, 'read')).toBe(perm('read'));
	});
});
