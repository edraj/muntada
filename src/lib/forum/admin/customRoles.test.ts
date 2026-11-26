import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DmartOps } from '$lib/dmart/client';
import type { Category, CustomRole, MemberGroup, PersonRecord, Power } from '$lib/model/types';

type Settings = { custom_roles: CustomRole[]; name: { en: string } };

const h = vi.hoisted(() => ({
	log: [] as string[],
	settings: { custom_roles: [], name: { en: 'Forum' } } as unknown as {
		custom_roles: CustomRole[];
	},
	categories: [] as unknown[],
	/** Runs inside every settings write, after the change is stored (another admin's turn). */
	afterWrite: null as null | ((n: number) => void),
	writes: 0
}));
const server = vi.hoisted(() => ({
	applyOnServer: vi.fn(),
	removeFromServer: vi.fn(),
	removePermissions: vi.fn(),
	serverLeftovers: vi.fn(),
	enforcesFolderPolicy: vi.fn()
}));
const bk = vi.hoisted(() => ({
	recalc: vi.fn(),
	markStale: vi.fn(async () => {})
}));
const data = vi.hoisted(() => ({
	listGroups: vi.fn(),
	allPeople: vi.fn(),
	cleanGroup: vi.fn()
}));
const users = vi.hoisted(() => ({ customRoleHolders: vi.fn() }));
const client = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock('$lib/config', () => ({ getConfig: () => ({ dmartUrl: 'http://d', space: 'montada' }) }));
vi.mock('$lib/dmart/client', async (orig) => ({
	...(await orig<object>()),
	query: client.query
}));
vi.mock('$lib/state/cache.svelte', () => ({ invalidate: vi.fn(), invalidateEveryTab: vi.fn() }));
vi.mock('$lib/forum/settings', () => ({
	fetchCategories: vi.fn(async () => structuredClone(h.categories))
}));
vi.mock('./settingsAdmin', async (orig) => ({
	...(await orig<object>()),
	currentSettings: vi.fn(async () => structuredClone(h.settings)),
	updateSettings: vi.fn(async (change: (s: Settings) => Settings) => {
		const next = change(structuredClone(h.settings) as Settings);
		h.settings = structuredClone(next);
		h.log.push('settings');
		h.afterWrite?.(++h.writes);
		return next;
	})
}));
vi.mock('./roleServer', () => server);
vi.mock('./bookkeeping', () => ({
	exclusive: (fn: (recalc: typeof bk.recalc) => Promise<unknown>) => fn(bk.recalc),
	markStale: bk.markStale
}));
vi.mock('./badgeData', () => data);
vi.mock('./users', () => users);

import { keyHeldByRole, roleStatus, withoutCategory } from '$lib/model/customRoles';
import {
	RoleStepError,
	applyRole,
	deleteRole,
	pickRoleKey,
	repairRoles,
	roleHolders,
	rolesHolders,
	saveRole,
	saveRoleText,
	validateRole
} from './customRoles';
import { updateSettings } from './settingsAdmin';

const K = 'rk3j9x2ab';

const cat = (key: string): Category => ({
	key,
	name: { en: key },
	description: {},
	icon: 'message-square',
	color: '#0369a1',
	order: 10,
	parent: null,
	post_types: ['discussion'],
	tier: 'pub'
});

const def = (key: string, over: Partial<CustomRole> = {}): CustomRole => ({
	key,
	name: { en: 'Founders', ar: 'المؤسسون' },
	description: { en: '', ar: '' },
	powers: {},
	applied: null,
	...over
});

const group = (key: string, members: string[], custom_roles: string[]): MemberGroup => ({
	key,
	name: { en: key },
	description: {},
	members,
	tags: [],
	role: null,
	custom_roles
});

const person = (custom_roles: string[]): PersonRecord => ({
	own_role: 'member',
	tags: [],
	applied_role: 'member',
	pending_role: null,
	custom_roles,
	applied_custom: custom_roles,
	pending_custom: null
});

const stored = (key = K) => h.settings.custom_roles.find((r) => r.key === key);

/** Elevated ops: only pickRoleKey reads through them directly here (roleServer is mocked). */
function opsWith(roles: string[] = []): DmartOps {
	return {
		query: vi.fn(),
		getEntry: vi.fn(async (rt: string, _sub: string, name: string) =>
			rt === 'role' && roles.includes(name) ? ({ shortname: name } as never) : null
		),
		create: vi.fn(),
		update: vi.fn(),
		remove: vi.fn(),
		serverSettings: vi.fn()
	};
}
const ops = opsWith();

beforeEach(() => {
	vi.clearAllMocks();
	h.log.length = 0;
	h.writes = 0;
	h.afterWrite = null;
	h.settings = { custom_roles: [], name: { en: 'Forum' } } as unknown as Settings;
	h.categories = ['a', 'b', 'c', 'vip_room'].map(cat);
	server.applyOnServer.mockImplementation(async () => void h.log.push('server'));
	server.removeFromServer.mockImplementation(async () => void h.log.push('remove'));
	server.removePermissions.mockImplementation(async () => void h.log.push('permissions'));
	server.serverLeftovers.mockResolvedValue({ roles: [], permissions: [] });
	server.enforcesFolderPolicy.mockResolvedValue(true);
	bk.recalc.mockImplementation(async () => {
		h.log.push('recalc');
		return { failed: [] };
	});
	data.listGroups.mockResolvedValue([]);
	data.allPeople.mockResolvedValue(new Map());
	data.cleanGroup.mockImplementation(async () => void h.log.push('group'));
	users.customRoleHolders.mockResolvedValue([]);
});

describe('validateRole', () => {
	const cats = ['a', 'b', 'vip_room', 'x__y'].map(cat);
	it('accepts a well-formed role', () => {
		expect(validateRole(def(K, { powers: { a: 'read', vip_room: 'moderate' } }), [], cats)).toEqual(
			[]
		);
	});
	it('err_key, err_key_taken, err_name_required, err_unknown_category', () => {
		expect(validateRole(def('admin'), [], cats)).toContain('roles.err_key');
		expect(validateRole(def(K), [def(K)], cats)).toContain('roles.err_key_taken');
		expect(validateRole(def(K, { name: { en: ' ', ar: '' } }), [], cats)).toContain(
			'roles.err_name_required'
		);
		expect(validateRole(def(K, { powers: { gone: 'read' } }), [], cats)).toEqual([
			'roles.err_unknown_category'
		]);
	});
	it("a category key custom roles can't grant (__) is an unknown category, so Apply never throws plain English", () => {
		expect(validateRole(def(K, { powers: { x__y: 'read' } }), [], cats)).toEqual([
			'roles.err_unknown_category'
		]);
	});
	it('a power that is not one is refused too', () => {
		expect(validateRole(def(K, { powers: { a: 'owner' as unknown as Power } }), [], cats)).toEqual([
			'roles.err_unknown_category'
		]);
	});
});

describe('saveRole', () => {
	it('saveRole: definition, then server, then applied, in that order', async () => {
		const seen: unknown[] = [];
		server.applyOnServer.mockImplementation(async (_ops, space, r: CustomRole) => {
			h.log.push('server');
			seen.push({ space, powers: r.powers, stored: structuredClone(stored()) });
		});
		const out = await saveRole(def(K, { powers: { a: 'read', b: 'start' } }), {
			mode: 'create',
			ops
		});
		expect(h.log).toEqual(['settings', 'server', 'settings']);
		// step 1 stored the powers, applied still null; step 2 applied them
		expect(seen).toEqual([
			{
				space: 'montada',
				powers: { a: 'read', b: 'start' },
				stored: expect.objectContaining({ powers: { a: 'read', b: 'start' }, applied: null })
			}
		]);
		expect(server.applyOnServer.mock.calls[0][0]).toBe(ops);
		expect(stored()).toEqual(
			expect.objectContaining({
				powers: { a: 'read', b: 'start' },
				applied: { a: 'read', b: 'start' }
			})
		);
		expect(roleStatus(stored()!)).toBe('applied');
		expect(out).toEqual(stored());
	});

	it('a create is added last and an edit keeps its place and its applied until step 3', async () => {
		h.settings.custom_roles = [
			def('r11111111', { powers: { a: 'read' }, applied: { a: 'read' } }),
			def(K, { powers: { a: 'read' }, applied: { a: 'read' } })
		];
		let mid: CustomRole | undefined;
		server.applyOnServer.mockImplementation(async () => void (mid = structuredClone(stored())));
		await saveRole(def(K, { name: { en: ' Elders ' }, powers: { b: 'moderate' } }), {
			mode: 'edit',
			ops
		});
		expect(mid).toEqual(
			expect.objectContaining({ powers: { b: 'moderate' }, applied: { a: 'read' } })
		);
		expect(h.settings.custom_roles.map((r) => r.key)).toEqual(['r11111111', K]);
		expect(stored()).toEqual(
			expect.objectContaining({
				name: { en: 'Elders', ar: '' },
				powers: { b: 'moderate' },
				applied: { b: 'moderate' }
			})
		);

		await saveRole(def('r22222222', { powers: {} }), { mode: 'create', ops });
		expect(h.settings.custom_roles.map((r) => r.key)).toEqual(['r11111111', K, 'r22222222']);
		expect(stored('r22222222')?.applied).toEqual({});
	});

	it('a server failure leaves applied as it was (Not applied), names the step "server", and applyRole finishes', async () => {
		h.settings.custom_roles = [def(K, { powers: { a: 'read' }, applied: { a: 'read' } })];
		const cause = new Error('offline');
		server.applyOnServer.mockRejectedValueOnce(cause);
		const err = await saveRole(def(K, { powers: { a: 'moderate' } }), { mode: 'edit', ops }).catch(
			(e) => e
		);
		expect(err).toBeInstanceOf(RoleStepError);
		expect(err.step).toBe('server');
		expect(err.cause).toBe(cause);
		expect(stored()).toEqual(
			expect.objectContaining({ powers: { a: 'moderate' }, applied: { a: 'read' } })
		);
		expect(roleStatus(stored()!)).toBe('not_applied');

		h.log.length = 0;
		await applyRole(K, ops);
		// Apply now raises the ceiling before any server write, like step 1
		expect(h.log).toEqual(['settings', 'server', 'settings']);
		expect(server.applyOnServer.mock.lastCall?.[2].powers).toEqual({ a: 'moderate' });
		expect(stored()?.applied).toEqual({ a: 'moderate' });
		expect(stored()).not.toHaveProperty('ceiling');
		expect(roleStatus(stored()!)).toBe('applied');
	});

	it('a failed applied save names the step "applied" and leaves the role Not applied', async () => {
		h.settings.custom_roles = [def(K, { powers: { a: 'read' }, applied: { a: 'read' } })];
		vi.mocked(updateSettings)
			.mockImplementationOnce(async (change) => {
				const next = change(structuredClone(h.settings) as never);
				h.settings = structuredClone(next) as never;
				return next;
			})
			.mockRejectedValueOnce(new Error('offline'));
		const err = await saveRole(def(K, { powers: { b: 'read' } }), { mode: 'edit', ops }).catch(
			(e) => e
		);
		expect(err).toBeInstanceOf(RoleStepError);
		expect(err.step).toBe('applied');
		expect(roleStatus(stored()!)).toBe('not_applied');
	});

	it('a failed definition save names the step "definition" and writes nothing on the server', async () => {
		vi.mocked(updateSettings).mockRejectedValueOnce(new Error('offline'));
		const err = await saveRole(def(K, { powers: { a: 'read' } }), { mode: 'create', ops }).catch(
			(e) => e
		);
		expect(err).toBeInstanceOf(RoleStepError);
		expect(err.step).toBe('definition');
		expect(server.applyOnServer).not.toHaveBeenCalled();
	});

	// Review Focus 1
	it('step 3 stores the powers step 2 applied, not powers another admin stored meanwhile', async () => {
		h.settings.custom_roles = [def(K, { powers: { a: 'read' }, applied: { a: 'read' } })];
		server.applyOnServer.mockImplementation(async () => {
			// admin B saves new powers while A's apply is between its server writes and step 3
			h.settings.custom_roles = h.settings.custom_roles.map((r) =>
				r.key === K ? { ...r, powers: { c: 'start' } } : r
			);
		});
		await saveRole(def(K, { powers: { b: 'moderate' } }), { mode: 'edit', ops });
		expect(stored()).toEqual(
			expect.objectContaining({ powers: { c: 'start' }, applied: { b: 'moderate' } })
		);
		expect(roleStatus(stored()!)).toBe('not_applied');
	});

	it('step 3 changes only that role’s applied', async () => {
		h.settings.custom_roles = [def('r11111111', { powers: { a: 'read' } }), def(K)];
		server.applyOnServer.mockImplementation(async () => {
			h.settings.custom_roles = [
				def('r11111111', { powers: { b: 'reply' }, applied: { b: 'reply' } }),
				...h.settings.custom_roles.slice(1),
				def('r33333333')
			];
			(h.settings as unknown as Settings).name = { en: 'Renamed' };
		});
		await saveRole(def(K, { powers: { a: 'read' } }), { mode: 'edit', ops });
		expect(h.settings.custom_roles.map((r) => [r.key, r.powers, r.applied])).toEqual([
			['r11111111', { b: 'reply' }, { b: 'reply' }],
			[K, { a: 'read' }, { a: 'read' }],
			['r33333333', {}, null]
		]);
		expect((h.settings as unknown as Settings).name).toEqual({ en: 'Renamed' });
	});

	// Review Focus 2
	it('editing a role that is gone or retired is refused and nothing is written', async () => {
		for (const roles of [
			[],
			[def(K, { powers: { a: 'read' }, applied: { a: 'read' }, retired: true })]
		]) {
			h.settings.custom_roles = structuredClone(roles) as CustomRole[];
			const before = structuredClone(h.settings);
			const err = await saveRole(def(K, { powers: { a: 'moderate' } }), {
				mode: 'edit',
				ops
			}).catch((e) => e);
			expect(err).toBeInstanceOf(Error);
			expect(err).not.toBeInstanceOf(RoleStepError);
			expect(err.message).toBe('roles.err_role_gone');
			expect(h.settings).toEqual(before);
			expect(h.log).toEqual([]);
			expect(server.applyOnServer).not.toHaveBeenCalled();
		}
	});

	it('a role deleted (or retired) between the check and the write is refused as gone, writing nothing', async () => {
		h.settings.custom_roles = [def(K, { powers: { a: 'read' }, applied: { a: 'read' } })];
		// the other tab retires it after saveRole read the settings to validate
		const fetchCats = (await import('$lib/forum/settings')).fetchCategories;
		vi.mocked(fetchCats).mockImplementationOnce(async () => {
			h.settings.custom_roles = [{ ...h.settings.custom_roles[0], retired: true }];
			return structuredClone(h.categories) as Category[];
		});
		await expect(
			saveRole(def(K, { powers: { a: 'moderate' } }), { mode: 'edit', ops })
		).rejects.toThrow('roles.err_role_gone');
		expect(stored()).toEqual(expect.objectContaining({ powers: { a: 'read' }, retired: true }));
		expect(server.applyOnServer).not.toHaveBeenCalled();
	});

	it('a role retired after its definition was stored is refused before the server is touched', async () => {
		h.settings.custom_roles = [def(K, { powers: { a: 'read' }, applied: { a: 'read' } })];
		h.afterWrite = (n) => {
			if (n === 1) h.settings.custom_roles = [{ ...h.settings.custom_roles[0], retired: true }];
		};
		await expect(
			saveRole(def(K, { powers: { a: 'moderate' } }), { mode: 'edit', ops })
		).rejects.toThrow('roles.err_role_gone');
		expect(server.applyOnServer).not.toHaveBeenCalled();
	});

	it('a role deleted (or being deleted) by step 3 is not written back, and what step 2 wrote is removed again', async () => {
		for (const after of [
			[],
			[def(K, { powers: { a: 'read' }, applied: { a: 'read' }, retired: true })]
		]) {
			vi.clearAllMocks();
			h.settings.custom_roles = [def(K, { powers: { a: 'read' }, applied: { a: 'read' } })];
			// the other tab's delete ran its server step while this save's server step was going
			server.applyOnServer.mockImplementationOnce(async () => {
				h.log.push('server');
				h.settings.custom_roles = structuredClone(after) as CustomRole[];
			});
			h.log.length = 0;
			const err = await saveRole(def(K, { powers: { a: 'moderate' } }), {
				mode: 'edit',
				ops
			}).catch((e) => e);
			expect(err).not.toBeInstanceOf(RoleStepError);
			expect(err.message).toBe('roles.err_role_gone');
			expect(h.settings.custom_roles).toEqual(after);
			expect(h.log).toEqual(['settings', 'server', 'remove']);
			expect(server.removeFromServer).toHaveBeenCalledWith(ops, 'montada', K);
		}
	});

	it('a create refuses a taken key, retired definitions included, writing nothing', async () => {
		h.settings.custom_roles = [def(K, { retired: true })];
		await expect(
			saveRole(def(K, { powers: { a: 'read' } }), { mode: 'create', ops })
		).rejects.toThrow('roles.err_key_taken');
		expect(h.log).toEqual([]);
	});

	it('validates first: an unknown category, no name or a long space writes nothing', async () => {
		await expect(
			saveRole(def(K, { powers: { gone: 'read' } }), { mode: 'create', ops })
		).rejects.toThrow('roles.err_unknown_category');
		await expect(
			saveRole(def(K, { name: {}, powers: { a: 'read' } }), { mode: 'create', ops })
		).rejects.toThrow('roles.err_name_required');
		expect(h.log).toEqual([]);
	});

	it('applyRole refuses a role that is gone or retired', async () => {
		await expect(applyRole(K, ops)).rejects.toThrow('roles.err_role_gone');
		h.settings.custom_roles = [def(K, { retired: true })];
		await expect(applyRole(K, ops)).rejects.toThrow('roles.err_role_gone');
		expect(server.applyOnServer).not.toHaveBeenCalled();
	});
});

describe('saveRoleText', () => {
	it('a name-only change writes settings and needs no ops', async () => {
		h.settings.custom_roles = [def(K, { powers: { a: 'read' }, applied: { a: 'read' } })];
		await saveRoleText(K, { en: ' Elders ', ar: 'الشيوخ' }, { en: 'Old hands' });
		expect(h.log).toEqual(['settings']);
		expect(stored()).toEqual({
			...def(K, { powers: { a: 'read' }, applied: { a: 'read' } }),
			name: { en: 'Elders', ar: 'الشيوخ' },
			description: { en: 'Old hands', ar: '' }
		});
		expect(server.applyOnServer).not.toHaveBeenCalled();
	});

	it('refuses a missing or retired role, and a missing name', async () => {
		await expect(saveRoleText(K, { en: 'X' }, {})).rejects.toThrow('roles.err_role_gone');
		h.settings.custom_roles = [def(K, { retired: true })];
		await expect(saveRoleText(K, { en: 'X' }, {})).rejects.toThrow('roles.err_role_gone');
		h.settings.custom_roles = [def(K)];
		await expect(saveRoleText(K, { en: ' ' }, {})).rejects.toThrow('roles.err_name_required');
		expect(stored()?.name).toEqual(def(K).name);
	});
});

describe('deleteRole', () => {
	function holders() {
		data.listGroups.mockResolvedValue([
			group('g1', ['amy', 'bob'], [K, 'r11111111']),
			group('g2', ['cat'], ['r11111111'])
		]);
		data.allPeople.mockResolvedValue(
			new Map<string, PersonRecord | null>([
				['dan', person([K])],
				['eve', person(['r11111111'])],
				['gone', null]
			])
		);
		users.customRoleHolders.mockResolvedValue(['fay', 'amy']);
	}

	it('deleteRole: retire, people, server, then the definition; a failure leaves it retired and a rerun finishes', async () => {
		h.settings.custom_roles = [
			def('r11111111'),
			def(K, { powers: { a: 'read' }, applied: { a: 'read' } })
		];
		holders();
		let retiredAtPeople: boolean | undefined;
		bk.recalc.mockImplementation(async () => {
			h.log.push('recalc');
			retiredAtPeople = stored()?.retired;
			return { failed: [] };
		});
		server.removeFromServer.mockRejectedValueOnce(new Error('offline'));
		const err = await deleteRole(K, ops).catch((e) => e);
		expect(err).toBeInstanceOf(RoleStepError);
		expect(err.step).toBe('remove');
		expect(h.log).toEqual(['settings', 'group', 'recalc']);
		expect(retiredAtPeople).toBe(true);
		expect(roleStatus(stored()!)).toBe('deleting');

		// the group lost the key, everyone who held it was recalculated without it
		expect(data.cleanGroup).toHaveBeenCalledWith(group('g1', ['amy', 'bob'], ['r11111111']));
		expect(users.customRoleHolders).toHaveBeenCalledWith([K]);
		const [who, o] = bk.recalc.mock.calls[0];
		expect([...who].sort()).toEqual(['amy', 'bob', 'dan', 'fay']);
		expect(o.change(person([K, 'r11111111'])).custom_roles).toEqual(['r11111111']);

		// Finish deleting
		h.log.length = 0;
		expect(await deleteRole(K, ops)).toEqual({ failed: [] });
		expect(h.log).toEqual(['group', 'recalc', 'remove', 'settings']);
		expect(server.removeFromServer).toHaveBeenLastCalledWith(ops, 'montada', K);
		expect(h.settings.custom_roles.map((r) => r.key)).toEqual(['r11111111']);
	});

	it('people it could not update keep it Being deleted; the server is still cleared', async () => {
		h.settings.custom_roles = [def(K, { powers: { a: 'read' }, applied: { a: 'read' } })];
		holders();
		bk.recalc.mockResolvedValueOnce({ failed: ['bob'] });
		expect(await deleteRole(K, ops)).toEqual({ failed: ['bob'] });
		expect(server.removeFromServer).toHaveBeenCalledTimes(1);
		expect(roleStatus(stored()!)).toBe('deleting');

		expect(await deleteRole(K, ops)).toEqual({ failed: [] });
		expect(stored()).toBeUndefined();
	});

	it('a group it could not clean lists its members and keeps the role Being deleted', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		h.settings.custom_roles = [def(K)];
		holders();
		data.cleanGroup.mockRejectedValueOnce(new Error('offline'));
		const res = await deleteRole(K, ops);
		expect(res.failed.sort()).toEqual(['amy', 'bob']);
		expect(bk.markStale).toHaveBeenCalled();
		expect(roleStatus(stored()!)).toBe('deleting');
		error.mockRestore();
	});

	it('a failed people step names the step "people" and the server is not touched', async () => {
		h.settings.custom_roles = [def(K)];
		data.listGroups.mockRejectedValueOnce(new Error('offline'));
		const err = await deleteRole(K, ops).catch((e) => e);
		expect(err.step).toBe('people');
		expect(server.removeFromServer).not.toHaveBeenCalled();
		expect(roleStatus(stored()!)).toBe('deleting');
	});

	it('refuses a role that is gone', async () => {
		await expect(deleteRole(K, ops)).rejects.toThrow('roles.err_role_gone');
		expect(server.removeFromServer).not.toHaveBeenCalled();
	});
});

describe('pickRoleKey', () => {
	it("pickRoleKey skips every definition's key (retired included) and keys whose dmart role exists", async () => {
		// newKey('r', random) maps each draw to one of 36 characters
		const keyOf = (c: string) => `r${c.repeat(8)}`;
		const draws = ['a', 'b', 'c'].flatMap((c) =>
			Array(8).fill(('0123456789abcdefghijklmnopqrstuvwxyz'.indexOf(c) + 0.5) / 36)
		);
		const random = () => draws.shift()!;
		const o = opsWith([`montada_cr_${keyOf('b')}`]);
		expect(await pickRoleKey(o, [keyOf('a')], random)).toBe(keyOf('c'));
		expect(o.getEntry).toHaveBeenCalledWith('role', '/roles', `montada_cr_${keyOf('b')}`, {
			space: 'management'
		});
	});

	it('gives up after a few tries', async () => {
		await expect(pickRoleKey(opsWith(), ['raaaaaaaa'], () => 10.5 / 36)).rejects.toThrow(
			'roles.err_key'
		);
	});
});

describe('repairRoles', () => {
	it('applies every definition, finishes retired ones, removes leftovers, then the folder policy check', async () => {
		h.settings.custom_roles = [
			def('r11111111', { powers: { a: 'read' }, applied: { a: 'read' } }),
			def('r22222222', { powers: { b: 'start' }, applied: null }),
			def('r33333333', { powers: { a: 'read' }, applied: { a: 'read' }, retired: true })
		];
		server.serverLeftovers.mockResolvedValue({
			roles: ['montada_cr_r44444444'],
			permissions: ['montada_crp_r55555555_read']
		});
		server.enforcesFolderPolicy.mockResolvedValue(false);
		const progress: [number, number][] = [];
		const res = await repairRoles(ops, { onProgress: (d, t) => progress.push([d, t]) });
		expect(res).toEqual({ failed: [], enforceOff: true });
		expect(server.applyOnServer.mock.calls.map((c) => c[2].key)).toEqual([
			'r11111111',
			'r22222222'
		]);
		expect(server.removeFromServer.mock.calls.map((c) => c[2])).toEqual(['r33333333', 'r44444444']);
		expect(server.removePermissions).toHaveBeenCalledWith(ops, ['montada_crp_r55555555_read']);
		// leftovers are read after the retired definitions are gone
		expect(server.serverLeftovers.mock.calls[0][2].map((r: CustomRole) => r.key)).toEqual([
			'r11111111',
			'r22222222'
		]);
		expect(h.settings.custom_roles.map((r) => [r.key, roleStatus(r)])).toEqual([
			['r11111111', 'applied'],
			['r22222222', 'applied']
		]);
		expect(progress.at(-1)).toEqual([3, 3]);
	});

	it('a role that fails is listed and the others go on', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		h.settings.custom_roles = [
			def('r11111111', { powers: { a: 'read' } }),
			def('r22222222', { powers: { b: 'read' } })
		];
		server.applyOnServer.mockRejectedValueOnce(new Error('offline'));
		const res = await repairRoles(ops);
		expect(res).toEqual({ failed: ['r11111111'], enforceOff: false });
		expect(stored('r22222222')?.applied).toEqual({ b: 'read' });
		error.mockRestore();
	});

	it("never sweeps the records of a role that has a definition by the time it's removed", async () => {
		h.settings.custom_roles = [];
		server.serverLeftovers.mockImplementation(async () => {
			// another admin creates r44444444 (definition, then server) while Repair lists
			h.settings.custom_roles = [def('r44444444', { powers: { a: 'read' } })];
			return {
				roles: ['montada_cr_r44444444'],
				permissions: ['montada_crp_r44444444_read', 'montada_crp_r55555555_read']
			};
		});
		await repairRoles(ops);
		expect(server.removeFromServer).not.toHaveBeenCalled();
		expect(server.removePermissions).toHaveBeenCalledWith(ops, ['montada_crp_r55555555_read']);
	});

	it('drops categories that no longer exist from every role, then applies', async () => {
		h.settings.custom_roles = [
			def('r11111111', { powers: { a: 'read', gone: 'moderate' }, applied: { gone: 'moderate' } })
		];
		await repairRoles(ops);
		expect(server.applyOnServer.mock.calls[0][2].powers).toEqual({ a: 'read' });
		expect(stored('r11111111')).toEqual(
			expect.objectContaining({ powers: { a: 'read' }, applied: { a: 'read' } })
		);
	});

	it('an unknown folder policy is not reported as off', async () => {
		server.enforcesFolderPolicy.mockResolvedValue(null);
		expect((await repairRoles(ops)).enforceOff).toBe(false);
	});
});

describe('roleHolders', () => {
	it('people from one @roles: count, groups from the group list', async () => {
		client.query.mockResolvedValue({ records: [], total: 7 });
		data.listGroups.mockResolvedValue([
			group('g1', [], [K]),
			group('g2', [], ['r11111111']),
			group('g3', [], ['r11111111', K])
		]);
		expect(await roleHolders(K)).toEqual({ people: 7, groups: 2 });
		expect(client.query).toHaveBeenCalledWith(
			expect.objectContaining({
				subpath: '/users',
				search: `@roles:montada_cr_${K}`,
				retrieve_total: true
			}),
			{ space: 'management' }
		);
	});
});

describe('rolesHolders', () => {
	it('reads the group list once for a whole page of roles', async () => {
		const L = 'r22222222';
		client.query.mockImplementation(async (q: { search: string }) => ({
			records: [],
			total: q.search.endsWith(K) ? 7 : 3
		}));
		data.listGroups.mockClear();
		data.listGroups.mockResolvedValue([group('g1', [], [K]), group('g3', [], [L, K])]);
		const out = await rolesHolders([K, L]);
		expect([...out]).toEqual([
			[K, { people: 7, groups: 2 }],
			[L, { people: 3, groups: 1 }]
		]);
		expect(data.listGroups).toHaveBeenCalledTimes(1);
	});
});

describe('the ceiling keeps status and key reuse truthful after a failed apply (ruling R7)', () => {
	let real: NonNullable<
		ReturnType<ReturnType<typeof vi.mocked<typeof updateSettings>>['getMockImplementation']>
	>;
	beforeEach(() => {
		real = vi.mocked(updateSettings).getMockImplementation()!;
	});
	afterEach(() => {
		vi.mocked(updateSettings).mockImplementation(real);
	});
	/** Makes the n-th settings write (from now) fail without storing anything. */
	function failWrite(n: number) {
		let count = 0;
		vi.mocked(updateSettings).mockImplementation(async (change) => {
			if (++count === n) throw new Error('offline');
			return real(change);
		});
	}

	it('step 1 stores the ceiling, step 3 clears it once the stored powers are what step 2 applied', async () => {
		h.settings.custom_roles = [def(K, { powers: { a: 'moderate' }, applied: { a: 'moderate' } })];
		let mid: CustomRole | undefined;
		server.applyOnServer.mockImplementation(
			async (_ops, _space, r: CustomRole) => void (mid = structuredClone(stored(r.key)))
		);
		await saveRole(def(K, { powers: { a: 'read', b: 'start' } }), { mode: 'edit', ops });
		// the most the server may grant meanwhile: old and new together
		expect(mid?.ceiling).toEqual({ a: 'moderate', b: 'start' });
		expect(roleStatus(mid!)).toBe('not_applied');
		expect(stored()).not.toHaveProperty('ceiling');
		expect(roleStatus(stored()!)).toBe('applied');

		await saveRole(def('r22222222', { powers: { c: 'reply' } }), { mode: 'create', ops });
		expect(mid?.ceiling).toEqual({ c: 'reply' });
		expect(stored('r22222222')).not.toHaveProperty('ceiling');
	});

	it("the reviewer's scenario: a widening whose step 3 failed, then the new category deleted, keeps the key held until Apply now", async () => {
		h.settings.custom_roles = [def(K, { powers: { a: 'read' }, applied: { a: 'read' } })];
		failWrite(2); // step 1 lands, step 3 doesn't (step 2 already granted c on the server)
		const err = await saveRole(def(K, { powers: { a: 'read', c: 'read' } }), {
			mode: 'edit',
			ops
		}).catch((e) => e);
		expect(err.step).toBe('applied');
		expect(stored()).toEqual(
			expect.objectContaining({
				powers: { a: 'read', c: 'read' },
				applied: { a: 'read' },
				ceiling: { a: 'read', c: 'read' }
			})
		);
		vi.mocked(updateSettings).mockImplementation(real);

		// category c is deleted: powers lose it, but the server may still grant on it
		h.settings.custom_roles = withoutCategory(h.settings.custom_roles, 'c');
		expect(stored()?.powers).toEqual({ a: 'read' });
		expect(roleStatus(stored()!)).toBe('not_applied');
		expect(keyHeldByRole('c', h.settings.custom_roles)).toBe(true);

		// Apply now converges the server to { a } and frees c
		await applyRole(K, ops);
		expect(server.applyOnServer.mock.lastCall?.[2].powers).toEqual({ a: 'read' });
		expect(stored()).toEqual(def(K, { powers: { a: 'read' }, applied: { a: 'read' } }));
		expect(roleStatus(stored()!)).toBe('applied');
		expect(keyHeldByRole('c', h.settings.custom_roles)).toBe(false);
	});

	it('editing a role back to its applied powers after a failed step 2 still reads Not applied', async () => {
		h.settings.custom_roles = [def(K, { powers: { a: 'read' }, applied: { a: 'read' } })];
		server.applyOnServer.mockRejectedValueOnce(new Error('session closed mid-apply'));
		await saveRole(def(K, { powers: { a: 'moderate' } }), { mode: 'edit', ops }).catch(() => {});
		expect(stored()?.ceiling).toEqual({ a: 'moderate' });

		server.applyOnServer.mockRejectedValueOnce(new Error('offline'));
		await saveRole(def(K, { powers: { a: 'read' } }), { mode: 'edit', ops }).catch(() => {});
		// powers equal applied again, but the server may still hold Moderate on a
		expect(stored()).toEqual(
			expect.objectContaining({
				powers: { a: 'read' },
				applied: { a: 'read' },
				ceiling: { a: 'moderate' }
			})
		);
		expect(roleStatus(stored()!)).toBe('not_applied');

		await applyRole(K, ops);
		expect(stored()).not.toHaveProperty('ceiling');
		expect(roleStatus(stored()!)).toBe('applied');
	});

	it('admin B saves new powers (and fails at step 2) while A applies: the ceiling covers both, status stays Not applied', async () => {
		h.settings.custom_roles = [def(K, { powers: { a: 'read' }, applied: { a: 'read' } })];
		server.applyOnServer.mockImplementationOnce(async () => {
			// B's whole save runs during A's step 2; its own step 2 fails
			server.applyOnServer.mockRejectedValueOnce(new Error('offline'));
			await saveRole(def(K, { powers: { b: 'start' } }), { mode: 'edit', ops }).catch(() => {});
		});
		await saveRole(def(K, { powers: { a: 'moderate' } }), { mode: 'edit', ops });
		expect(stored()).toEqual(
			expect.objectContaining({
				powers: { b: 'start' },
				applied: { a: 'moderate' },
				ceiling: { a: 'moderate', b: 'start' }
			})
		);
		expect(roleStatus(stored()!)).toBe('not_applied');
		expect(keyHeldByRole('b', h.settings.custom_roles)).toBe(true);

		await applyRole(K, ops);
		expect(stored()).toEqual(def(K, { powers: { b: 'start' }, applied: { b: 'start' } }));
	});

	it("admin B's apply finishes inside A's step 2: A's step 3 keeps a ceiling over both, so Not applied stays truthful", async () => {
		h.settings.custom_roles = [def(K, { powers: { a: 'read' }, applied: { a: 'read' } })];
		server.applyOnServer.mockImplementationOnce(async () => {
			// B saves and applies completely (its step 3 clears the ceiling); A's server write
			// may still land after B's
			await saveRole(def(K, { powers: { b: 'start' } }), { mode: 'edit', ops });
			expect(stored()).not.toHaveProperty('ceiling');
		});
		await saveRole(def(K, { powers: { a: 'moderate' } }), { mode: 'edit', ops });
		// the server holds A's or B's records: both are under the ceiling
		expect(stored()).toEqual(
			expect.objectContaining({
				powers: { b: 'start' },
				applied: { a: 'moderate' },
				ceiling: { a: 'moderate', b: 'start' }
			})
		);
		expect(roleStatus(stored()!)).toBe('not_applied');
	});

	it('a name-only change keeps the ceiling', async () => {
		h.settings.custom_roles = [
			def(K, { powers: { a: 'read' }, applied: { a: 'read' }, ceiling: { a: 'moderate' } })
		];
		await saveRoleText(K, { en: 'Elders' }, {});
		expect(stored()?.ceiling).toEqual({ a: 'moderate' });
	});

	it('repair leaves the permissions of a role with a ceiling alone when its apply fails', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		h.settings.custom_roles = [
			def(K, { powers: { a: 'read' }, applied: { a: 'read' }, ceiling: { a: 'read', c: 'start' } })
		];
		server.applyOnServer.mockRejectedValueOnce(new Error('offline'));
		server.serverLeftovers.mockResolvedValue({
			roles: [],
			permissions: [`montada_crp_${K}_start`]
		});
		const res = await repairRoles(ops);
		expect(res.failed).toEqual([K]);
		expect(server.removePermissions).not.toHaveBeenCalled();
		error.mockRestore();
	});
});
