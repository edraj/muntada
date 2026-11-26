import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomRole, ForumSettings, MemberTag } from '$lib/model/types';

/*
 * An in-memory dmart: content entries under /badges, /groups, /people and /settings, and the
 * management /users accounts. `update` deep-merges into the stored body like dmart does (a key
 * sent as null is removed, arrays and scalars are replaced), so the tests see what dmart would
 * store.
 */
const fake = vi.hoisted(() => {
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
	type Body = Record<string, unknown>;
	const isObj = (v: unknown): v is Body => !!v && typeof v === 'object' && !Array.isArray(v);
	const merge = (old: unknown, patch: unknown): unknown => {
		if (!isObj(patch)) return patch;
		const out: Body = isObj(old) ? { ...old } : {};
		for (const [k, v] of Object.entries(patch)) {
			if (v === null) delete out[k];
			else out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : v;
		}
		return out;
	};
	const norm = (s: string) => '/' + s.replace(/^\/+|\/+$/g, '');
	const state = {
		entries: new Map<string, Body>(),
		users: new Map<string, { roles: string[]; groups: string[] }>(),
		/** Every write, in order: `create /people/bob`, `update user bob`, `delete /badges/bob`. */
		log: [] as string[],
		/** Throws for a write whose log line matches. */
		failOn: null as RegExp | null,
		/** Each write first awaits this (to hold runs mid-way, or slow them down). */
		before: null as null | ((line: string) => Promise<void>)
	};
	const key = (subpath: string, shortname: string) => `${norm(subpath)}/${shortname}`;
	async function write(line: string) {
		state.log.push(line);
		if (state.before) await state.before(line);
		if (state.failOn?.test(line)) throw new DmartError(`refused: ${line}`, 401, 'request');
	}
	const bodyOf = (attrs: object) =>
		structuredClone((attrs as { payload?: { body?: Body } }).payload?.body ?? {});
	const client = {
		DmartError,
		query: vi.fn(
			async (
				q: {
					subpath: string;
					filter_shortnames?: string[];
					search?: string;
					limit?: number;
					offset?: number;
				},
				opts?: { space?: string }
			) => {
				if (opts?.space === 'management') {
					const want = /@roles:(\S+)/.exec(q.search ?? '')?.[1]?.split('|');
					const records = [...state.users]
						.filter(([n]) => !q.filter_shortnames || q.filter_shortnames.includes(n))
						.filter(([, u]) => !want || u.roles.some((r) => want.includes(r)))
						.map(([n, u]) => ({
							resource_type: 'user',
							shortname: n,
							subpath: 'users',
							attributes: { is_active: true, displayname: { en: n }, ...structuredClone(u) }
						}));
					return { records, total: records.length };
				}
				const sp = norm(q.subpath);
				const all = [...state.entries]
					.filter(([k]) => k.slice(0, k.lastIndexOf('/')) === sp)
					.map(([k, body]) => ({ shortname: k.slice(k.lastIndexOf('/') + 1), body }))
					.filter((e) => !q.filter_shortnames || q.filter_shortnames.includes(e.shortname))
					.sort((a, b) => a.shortname.localeCompare(b.shortname));
				const page = all.slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 10));
				return {
					records: page.map((e) => ({
						resource_type: 'content',
						shortname: e.shortname,
						subpath: sp.slice(1),
						attributes: { payload: { body: structuredClone(e.body) } }
					})),
					total: all.length
				};
			}
		),
		getEntry: vi.fn(async (_rt: string, subpath: string, shortname: string) => {
			const b = state.entries.get(key(subpath, shortname));
			return b ? { shortname, payload: { body: structuredClone(b) } } : null;
		}),
		create: vi.fn(async (rt: string, subpath: string, shortname: string, attrs: object) => {
			await write(`create ${key(subpath, shortname)}`);
			if (rt === 'user') throw new Error('not in this fake');
			if (state.entries.has(key(subpath, shortname)))
				throw new DmartError('already exists', 400, 'request');
			state.entries.set(key(subpath, shortname), bodyOf(attrs));
			return { shortname };
		}),
		update: vi.fn(async (rt: string, subpath: string, shortname: string, attrs: object) => {
			if (rt === 'user') {
				await write(`update user ${shortname}`);
				const u = state.users.get(shortname);
				if (!u) throw new DmartError('not found', 404, 'db', 404);
				u.roles = [...(attrs as { roles: string[] }).roles];
				return;
			}
			await write(`update ${key(subpath, shortname)}`);
			const k = key(subpath, shortname);
			if (!state.entries.has(k)) throw new DmartError('not found', 404, 'db', 404);
			state.entries.set(k, merge(state.entries.get(k), bodyOf(attrs)) as Body);
		}),
		remove: vi.fn(async (_rt: string, subpath: string, shortname: string) => {
			await write(`delete ${key(subpath, shortname)}`);
			if (!state.entries.delete(key(subpath, shortname)))
				throw new DmartError('not found', 404, 'db', 404);
		}),
		patch: vi.fn()
	};
	return { state, client };
});

const settings = vi.hoisted(() => ({ current: null as unknown as ForumSettings, saves: 0 }));
const me = vi.hoisted(() => ({
	session: { user: { shortname: 'boss' } as { shortname: string } }
}));
const cache = vi.hoisted(() => ({
	invalidate: vi.fn(),
	invalidateEveryTab: vi.fn(),
	cached: vi.fn()
}));

vi.mock('$lib/dmart/client', () => fake.client);
vi.mock('$lib/config', () => ({
	getConfig: () => ({ dmartUrl: 'http://dmart.test', space: 'montada' })
}));
vi.mock('$lib/state/session.svelte', () => me);
vi.mock('$lib/state/cache.svelte', () => cache);
const modlog = vi.hoisted(() => ({ logAction: vi.fn() }));
vi.mock('$lib/forum/modlog', () => modlog);
vi.mock('./settingsAdmin', () => ({
	hasText: (t: { en?: string; ar?: string } | undefined) => !!(t?.en?.trim() || t?.ar?.trim()),
	currentSettings: async () => structuredClone(settings.current),
	updateSettings: async (change: (s: ForumSettings) => ForumSettings) => {
		settings.current = change(structuredClone(settings.current));
		settings.saves++;
		return settings.current;
	}
}));

import { defaultMemberTags, defaultSettings } from '$lib/model/defaults';
import { rolesForForumRole } from '$lib/model/permissions';
import {
	clearStale,
	fetchBadgesStatus,
	markStale,
	reapplyAll,
	recalc,
	startingCustom,
	type Progress
} from './bookkeeping';
import { deleteGroup, getGroup, listGroups, saveGroup, validateGroup } from './groups';
import {
	countTagHolders,
	deleteMemberTag,
	moveMemberTag,
	placeMemberTag,
	saveMemberTag,
	validateMemberTag
} from './memberTags';
import { getPerson, setDirectCustomRoles, setDirectTags, setOwnRole } from './people';
import { FOREIGN_ROLES, SELF } from './users';

const S = 'montada';
const SPONSOR = 'tsponsor1';
const FOUNDER = 'tfounder1';
const db = fake.state;

/* Custom roles: two live ones, a retired one, one never applied, and a key with no definition. */
const RA = 'ralpha001';
const RB = 'rbravo001';
const RR = 'rretir001';
const RN = 'rnotap001';
const RU = 'rundef001';
const cr = (key: string) => `${S}_cr_${key}`;
const definition = (key: string, applied: CustomRole['applied'], retired?: true): CustomRole => ({
	key,
	name: { en: key, ar: key },
	description: {},
	powers: applied ?? { general: 'read' },
	applied,
	...(retired ? { retired } : {})
});
const DEFS: CustomRole[] = [
	definition(RA, { general: 'read' }),
	definition(RB, {}),
	definition(RR, { general: 'read' }, true),
	definition(RN, null)
];

const custom = (key: string, en: string): MemberTag => ({
	key,
	builtin: false,
	name: { en, ar: en },
	color: '#7c3aed'
});

function account(name: string, role: 'member' | 'moderator' | 'admin', extra: string[] = []) {
	db.users.set(name, { roles: [...rolesForForumRole(S, role), ...extra], groups: [] });
}
const roleOf = (name: string) => {
	const r = db.users.get(name)!.roles;
	return r.includes(`${S}_admin`) ? 'admin' : r.includes(`${S}_moderator`) ? 'moderator' : 'member';
};
/** A stored group; without custom roles, as one stored before them (no key). */
function group(
	key: string,
	members: string[],
	tags: string[] = [],
	role: 'moderator' | null = null,
	customRoles: string[] = []
) {
	db.entries.set(`/groups/${key}`, {
		name: { en: key, ar: key },
		description: { en: '', ar: '' },
		members,
		tags,
		...(role ? { role } : {}), // what dmart stores: a null role is no key at all
		...(customRoles.length ? { custom_roles: customRoles } : {})
	});
}
/**
 * A /people record; without `applied` it is a record from before R9 (no applied_role, and no
 * custom roles either). With it, a current record holding no custom role.
 */
const person = (name: string, own_role: string, tags: string[] = [], applied?: string) =>
	db.entries.set(`/people/${name}`, {
		own_role,
		tags,
		...(applied ? { applied_role: applied, custom_roles: [], applied_custom: [] } : {})
	});
/** A current /people record of a member whose role the bookkeeping applied, with custom roles. */
const customPerson = (
	name: string,
	direct: string[],
	applied: string[] | null,
	pending: string[] | null = null
) =>
	db.entries.set(`/people/${name}`, {
		own_role: 'member',
		tags: [],
		custom_roles: direct,
		applied_role: 'member',
		...(applied ? { applied_custom: applied } : {}),
		...(pending ? { pending_custom: pending } : {})
	});
/** The record of a member (no direct tags, role applied) with these custom role lists. */
const memberRecord = (direct: string[], applied: string[], pending?: string[]) => ({
	own_role: 'member',
	tags: [],
	custom_roles: direct,
	applied_role: 'member',
	applied_custom: applied,
	...(pending ? { pending_custom: pending } : {})
});
const rolesOf = (name: string) => db.users.get(name)!.roles;
const badge = (name: string, tags: string[]) => db.entries.set(`/badges/${name}`, { tags });
const stored = (path: string) => db.entries.get(path);
const writesFor = (name: string) =>
	db.log.filter((l) => l.endsWith(`/${name}`) || l.endsWith(` ${name}`));
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
	db.entries.clear();
	db.users.clear();
	db.log.length = 0;
	db.failOn = null;
	db.before = null;
	settings.saves = 0;
	settings.current = {
		...defaultSettings({ name: { en: 'F', ar: 'F' }, locale: 'en', preset: 'daftar' }),
		member_tags: [...defaultMemberTags(), custom(SPONSOR, 'Sponsor'), custom(FOUNDER, 'Founder')],
		custom_roles: structuredClone(DEFS)
	};
	me.session.user = { shortname: 'boss' };
	account('boss', 'admin');
	cache.invalidate.mockClear();
	Object.values(fake.client).forEach(
		(f) => typeof f === 'function' && 'mockClear' in f && f.mockClear()
	);
});

describe('recalc', () => {
	it('a member added to a Moderator group becomes moderator and gets the group tags', async () => {
		account('bob', 'member');
		group('gmods', ['bob'], [SPONSOR], 'moderator');
		expect(await recalc(['bob'])).toEqual({ failed: [] });
		expect(roleOf('bob')).toBe('moderator');
		expect(stored('/people/bob')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'moderator',
			applied_custom: []
		});
		expect(stored('/badges/bob')).toEqual({ tags: ['mod', SPONSOR] });
		// the /people record is written before the role changes, applied_role once it changed
		expect(writesFor('bob')).toEqual([
			'create /people/bob',
			'update user bob',
			'update /people/bob',
			'create /badges/bob'
		]);
		// the forum's other open tabs refresh the tags too, not after their 10-minute max age
		expect(cache.invalidateEveryTab).toHaveBeenCalledWith('/badges');
	});

	it('removing them restores own_role member and drops the group tags', async () => {
		account('bob', 'member');
		group('gmods', ['bob'], [SPONSOR], 'moderator');
		await recalc(['bob']);
		group('gmods', [], [SPONSOR], 'moderator');
		expect(await recalc(['bob'])).toEqual({ failed: [] });
		expect(roleOf('bob')).toBe('member');
		expect(db.users.get('bob')!.roles).toEqual([`${S}_member`]);
		expect(stored('/people/bob')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'member',
			applied_custom: []
		});
		expect(stored('/badges/bob')).toBeUndefined();
	});

	it('a real moderator who leaves a Moderator group stays moderator (own_role moderator)', async () => {
		account('carol', 'moderator');
		await recalc(['carol']); // record first: own_role is her real role
		expect(stored('/people/carol')).toEqual({
			own_role: 'moderator',
			tags: [],
			custom_roles: [],
			applied_role: 'moderator',
			applied_custom: []
		});
		group('gmods', ['carol'], [SPONSOR], 'moderator');
		await recalc(['carol']);
		expect(roleOf('carol')).toBe('moderator');
		group('gmods', [], [SPONSOR], 'moderator');
		await recalc(['carol']);
		expect(roleOf('carol')).toBe('moderator');
		expect(stored('/badges/carol')).toEqual({ tags: ['mod'] });
		expect(writesFor('carol')).not.toContain('update user carol');
	});

	it("the admin's own account in a Moderator group keeps its role and still gets the custom tags; stored role tag is its real role", async () => {
		group('gmods', ['boss'], [SPONSOR], 'moderator');
		person('boss', 'member'); // even a record that says member never demotes the caller
		expect(await recalc(['boss'])).toEqual({ failed: [] });
		expect(roleOf('boss')).toBe('admin');
		expect(writesFor('boss')).not.toContain('update user boss');
		expect(stored('/badges/boss')).toEqual({ tags: ['admin', SPONSOR] });
		// R9: its real role is recorded as applied all the same
		expect(stored('/people/boss')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'admin',
			applied_custom: []
		});
	});

	it('a foreign-role account: no role write, tags written, role tag from its real role', async () => {
		account('frank', 'member', ['other_space_admin']);
		group('gmods', ['frank'], [SPONSOR], 'moderator');
		expect(await recalc(['frank'])).toEqual({ failed: [] });
		expect(roleOf('frank')).toBe('member');
		expect(db.users.get('frank')!.roles).toContain('other_space_admin');
		expect(writesFor('frank')).not.toContain('update user frank');
		expect(stored('/badges/frank')).toEqual({ tags: [SPONSOR] });
		expect(stored('/people/frank')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'member',
			applied_custom: []
		});

		db.users.get('frank')!.groups = ['some_dmart_group'];
		db.users.get('frank')!.roles = rolesForForumRole(S, 'moderator');
		group('gmods', ['frank'], [SPONSOR], null);
		await recalc(['frank']);
		expect(roleOf('frank')).toBe('moderator');
		expect(stored('/badges/frank')).toEqual({ tags: ['mod', SPONSOR] });
	});

	it('missing /people record + Moderator group + account moderator → own_role member', async () => {
		account('dave', 'moderator');
		group('gmods', ['dave'], [], 'moderator');
		await recalc(['dave']);
		expect(stored('/people/dave')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'moderator',
			applied_custom: []
		});
		expect(roleOf('dave')).toBe('moderator');
		expect(stored('/badges/dave')).toEqual({ tags: ['mod'] });
		// leaving the group now takes the role away
		group('gmods', [], [], 'moderator');
		await recalc(['dave']);
		expect(roleOf('dave')).toBe('member');
		expect(stored('/badges/dave')).toBeUndefined();
	});

	it('a missing record without a Moderator group keeps the account role as own_role', async () => {
		account('mia', 'moderator');
		account('ada', 'admin');
		group('gfans', ['mia', 'ada'], [FOUNDER], null);
		group('gmods', ['ada'], [], 'moderator'); // can't explain an admin
		await recalc(['mia', 'ada']);
		expect(stored('/people/mia')).toEqual({
			own_role: 'moderator',
			tags: [],
			custom_roles: [],
			applied_role: 'moderator',
			applied_custom: []
		});
		expect(stored('/people/ada')).toEqual({
			own_role: 'admin',
			tags: [],
			custom_roles: [],
			applied_role: 'admin',
			applied_custom: []
		});
		expect(roleOf('ada')).toBe('admin');
		expect(stored('/badges/ada')).toEqual({ tags: ['admin', FOUNDER] });
	});

	it('a failed write marks the status stale and is listed in failed', async () => {
		account('ok1', 'member');
		account('erin', 'member');
		group('gfans', ['ok1', 'erin'], [SPONSOR], null);
		db.failOn = /\/badges\/erin$/;
		const progress: [number, number][] = [];
		const out = await recalc(['ok1', 'erin'], { onProgress: (d, t) => progress.push([d, t]) });
		expect(out).toEqual({ failed: ['erin'] });
		expect(stored('/badges/ok1')).toEqual({ tags: [SPONSOR] });
		const status = stored('/settings/badges_status') as { stale: boolean; since: string };
		expect(status.stale).toBe(true);
		expect(Number.isNaN(new Date(status.since).getTime())).toBe(false);
		expect(progress[0]).toEqual([0, 2]);
		expect(progress.at(-1)).toEqual([2, 2]);
		expect(await fetchBadgesStatus()).toEqual({ stale: true, since: new Date(status.since) });
	});

	it('a failed role write leaves that person failed; the badge shows the role they really hold', async () => {
		account('ivy', 'member');
		group('gmods', ['ivy'], [SPONSOR], 'moderator');
		db.failOn = /^update user ivy$/;
		expect(await recalc(['ivy'])).toEqual({ failed: ['ivy'] });
		expect(roleOf('ivy')).toBe('member');
		expect(stored('/badges/ivy')).toEqual({ tags: [SPONSOR] }); // no 'mod': still a member
		// the record keeps what the account held, and the role that was on its way (R12)
		expect(stored('/people/ivy')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'member',
			applied_custom: [],
			pending_role: 'moderator'
		});
		expect((stored('/settings/badges_status') as { stale: boolean }).stale).toBe(true);
	});

	it('a failed demotion after leaving a Moderator group: the badge keeps the real role, not the group tags', async () => {
		account('ike', 'member');
		group('gmods', ['ike'], [SPONSOR], 'moderator');
		await recalc(['ike']);
		expect(stored('/badges/ike')).toEqual({ tags: ['mod', SPONSOR] });
		group('gmods', [], [SPONSOR], 'moderator');
		db.failOn = /^update user ike$/;
		expect(await recalc(['ike'])).toEqual({ failed: ['ike'] });
		expect(roleOf('ike')).toBe('moderator');
		expect(stored('/badges/ike')).toEqual({ tags: ['mod'] });
		expect((stored('/settings/badges_status') as { stale: boolean }).stale).toBe(true);
		// the next run retries the demotion
		db.failOn = null;
		expect(await recalc(['ike'])).toEqual({ failed: [] });
		expect(roleOf('ike')).toBe('member');
		expect(stored('/people/ike')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'member',
			applied_custom: []
		});
		expect(stored('/badges/ike')).toBeUndefined();
	});

	it('a /people write that fails after the role write never leaves a stray moderator (R12)', async () => {
		account('bob', 'member');
		group('gmods', ['bob'], [SPONSOR], 'moderator');
		db.failOn = /^update \/people\/bob$/; // the record of the role write, after it landed
		expect(await recalc(['bob'])).toEqual({ failed: ['bob'] });
		expect(roleOf('bob')).toBe('moderator');
		expect(stored('/people/bob')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'member',
			applied_custom: [],
			pending_role: 'moderator'
		});
		expect(stored('/badges/bob')).toEqual({ tags: ['mod', SPONSOR] }); // the role it really holds
		// the admin removes Bob from the group
		db.failOn = null;
		group('gmods', [], [SPONSOR], 'moderator');
		expect(await recalc(['bob'])).toEqual({ failed: [] });
		expect(roleOf('bob')).toBe('member');
		expect(stored('/people/bob')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'member',
			applied_custom: []
		});
		expect(stored('/badges/bob')).toBeUndefined();
		// and a Re-apply keeps it that way
		expect(await reapplyAll()).toEqual({ failed: [], removed: [] });
		expect(roleOf('bob')).toBe('member');
	});

	it('a failed /people write applies no role', async () => {
		account('pat', 'member');
		group('gmods', ['pat'], [], 'moderator');
		db.failOn = /^create \/people\/pat$/;
		expect(await recalc(['pat'])).toEqual({ failed: ['pat'] });
		expect(roleOf('pat')).toBe('member');
		expect(writesFor('pat')).toEqual(['create /people/pat']);
	});

	it('an empty tag list deletes /badges/<user>', async () => {
		account('gus', 'member');
		person('gus', 'member', [], 'member');
		badge('gus', [SPONSOR, 'tdeleted0']);
		await recalc(['gus']);
		expect(stored('/badges/gus')).toBeUndefined();
		expect(writesFor('gus')).toEqual(['delete /badges/gus']);
	});

	it('writes nothing for a person whose stored state is already right', async () => {
		account('kim', 'moderator');
		person('kim', 'moderator', [FOUNDER], 'moderator');
		badge('kim', ['mod', FOUNDER]);
		expect(await recalc(['kim'])).toEqual({ failed: [] });
		expect(db.log).toEqual([]);
	});

	it('skips accounts that are not visible (gone), without failing', async () => {
		group('gfans', ['ghost'], [SPONSOR], 'moderator');
		expect(await recalc(['ghost'])).toEqual({ failed: [] });
		expect(db.log).toEqual([]);
	});

	it('a stored group role other than moderator never grants anything (admin included)', async () => {
		account('zed', 'member');
		db.entries.set('/groups/gbad', {
			name: { en: 'x' },
			members: ['zed'],
			tags: [],
			role: 'admin'
		});
		await recalc(['zed']);
		expect(roleOf('zed')).toBe('member');
		expect((await getGroup('gbad'))?.role).toBeNull();
	});

	it('at most 4 users are processed at once', async () => {
		const names = Array.from({ length: 10 }, (_, i) => `w${i}`);
		for (const n of names) account(n, 'member');
		group('gfans', names, [SPONSOR], null);
		let inFlight = 0;
		let peak = 0;
		db.before = async () => {
			inFlight++;
			peak = Math.max(peak, inFlight);
			await new Promise((r) => setTimeout(r, 2));
			inFlight--;
		};
		expect(await recalc(names)).toEqual({ failed: [] });
		expect(peak).toBe(4);
		for (const n of names) expect(stored(`/badges/${n}`)).toEqual({ tags: [SPONSOR] });
	});

	it('a second run waits for the first', async () => {
		account('h1', 'member');
		account('h2', 'member');
		group('gfans', ['h1', 'h2'], [SPONSOR], null);
		let release!: () => void;
		const held = new Promise<void>((r) => (release = r));
		db.before = (line) => (line === 'create /people/h1' ? held : Promise.resolve());
		const first = recalc(['h1']);
		const second = recalc(['h2']);
		for (let i = 0; i < 5; i++) await tick();
		const touchedH2 = fake.client.query.mock.calls.some(([q]) =>
			(q as { filter_shortnames?: string[] }).filter_shortnames?.includes('h2')
		);
		expect(touchedH2).toBe(false);
		expect(writesFor('h2')).toEqual([]);
		release();
		expect(await first).toEqual({ failed: [] });
		expect(await second).toEqual({ failed: [] });
		expect(stored('/badges/h2')).toEqual({ tags: [SPONSOR] });
		expect(db.log.indexOf('create /badges/h1')).toBeLessThan(db.log.indexOf('create /people/h2'));
	});

	it('a run that throws does not block the next one', async () => {
		account('n1', 'member');
		fake.client.query.mockRejectedValueOnce(new Error('offline'));
		expect(await recalc(['n1'])).toEqual({ failed: ['n1'] });
		expect(await recalc(['n1'])).toEqual({ failed: [] });
		expect(stored('/people/n1')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'member',
			applied_custom: []
		});
	});
});

describe('stale status', () => {
	it('fetchBadgesStatus is null without an entry; clearStale stores stale false with no since', async () => {
		expect(await fetchBadgesStatus()).toBeNull();
		await markStale();
		const first = (stored('/settings/badges_status') as { since: string }).since;
		await markStale(); // already stale: since stays the first failure's time
		expect((stored('/settings/badges_status') as { since: string }).since).toBe(first);
		await clearStale();
		expect(stored('/settings/badges_status')).toEqual({ stale: false });
		expect(await fetchBadgesStatus()).toEqual({ stale: false, since: null });
	});

	it('refreshes cached readers of the status (the dashboard tile) when it changes', async () => {
		await markStale();
		expect(cache.invalidate).toHaveBeenCalledWith('/settings/badges_status');
		cache.invalidate.mockClear();
		await clearStale();
		expect(cache.invalidate).toHaveBeenCalledWith('/settings/badges_status');
	});
});

describe('roles changed outside Montada (R9)', () => {
	it('demoted outside (no group): stays member, own_role follows', async () => {
		account('olly', 'member');
		person('olly', 'moderator', [], 'moderator');
		badge('olly', ['mod']);
		expect(await recalc(['olly'])).toEqual({ failed: [] });
		expect(roleOf('olly')).toBe('member');
		expect(writesFor('olly')).not.toContain('update user olly');
		expect(stored('/people/olly')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'member',
			applied_custom: []
		});
		expect(stored('/badges/olly')).toBeUndefined();
	});

	it('promoted outside (no group): stays moderator, own_role follows', async () => {
		account('pam', 'moderator');
		person('pam', 'member', [FOUNDER], 'member');
		expect(await recalc(['pam'])).toEqual({ failed: [] });
		expect(roleOf('pam')).toBe('moderator');
		expect(writesFor('pam')).not.toContain('update user pam');
		expect(stored('/people/pam')).toEqual({
			own_role: 'moderator',
			tags: [FOUNDER],
			custom_roles: [],
			applied_role: 'moderator',
			applied_custom: []
		});
		expect(stored('/badges/pam')).toEqual({ tags: ['mod', FOUNDER] });
	});

	it('demoted outside while a Moderator group still holds them: the group wins, own_role unchanged', async () => {
		account('quin', 'member');
		group('gmods', ['quin'], [], 'moderator');
		person('quin', 'member', [], 'moderator');
		expect(await recalc(['quin'])).toEqual({ failed: [] });
		expect(roleOf('quin')).toBe('moderator');
		expect(stored('/people/quin')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'moderator',
			applied_custom: []
		});
		expect(stored('/badges/quin')).toEqual({ tags: ['mod'] });
	});

	it('a moderator role a Moderator group explains is not adopted as own_role', async () => {
		account('ray', 'moderator');
		group('gmods', ['ray'], [], 'moderator');
		person('ray', 'member', [], 'member'); // the group's write landed, its record update did not
		await recalc(['ray']);
		expect(stored('/people/ray')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'moderator',
			applied_custom: []
		});
		group('gmods', [], [], 'moderator');
		await recalc(['ray']);
		expect(roleOf('ray')).toBe('member');
	});

	it('an admin in a Moderator group demoted to moderator outside: adopted, never re-promoted (R11)', async () => {
		account('wes', 'moderator');
		group('gmods', ['wes'], [], 'moderator');
		person('wes', 'admin', [], 'admin');
		expect(await recalc(['wes'])).toEqual({ failed: [] });
		expect(roleOf('wes')).toBe('moderator');
		expect(writesFor('wes')).not.toContain('update user wes');
		expect(stored('/people/wes')).toEqual({
			own_role: 'moderator',
			tags: [],
			custom_roles: [],
			applied_role: 'moderator',
			applied_custom: []
		});
		expect(stored('/badges/wes')).toEqual({ tags: ['mod'] });
	});

	it('a failed role write leaves applied_role as it was; the next run applies the effective role', async () => {
		account('rex', 'member');
		person('rex', 'member', [], 'member');
		group('gmods', ['rex'], [SPONSOR], 'moderator');
		db.failOn = /^update user rex$/;
		expect(await recalc(['rex'])).toEqual({ failed: ['rex'] });
		expect(roleOf('rex')).toBe('member');
		expect(stored('/people/rex')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'member',
			applied_custom: [],
			pending_role: 'moderator'
		});
		expect(stored('/badges/rex')).toEqual({ tags: [SPONSOR] });
		db.failOn = null;
		expect(await recalc(['rex'])).toEqual({ failed: [] });
		expect(roleOf('rex')).toBe('moderator');
		expect(stored('/people/rex')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'moderator',
			applied_custom: []
		});
		expect(stored('/badges/rex')).toEqual({ tags: ['mod', SPONSOR] });
	});

	it('a record from before applied_role behaves as before (own_role wins), then gets one', async () => {
		account('sal', 'member');
		person('sal', 'moderator'); // no applied_role
		account('tia', 'member');
		person('tia', 'member');
		group('gmods', ['tia'], [], 'moderator');
		expect(await recalc(['sal', 'tia'])).toEqual({ failed: [] });
		expect(roleOf('sal')).toBe('moderator');
		expect(stored('/people/sal')).toEqual({
			own_role: 'moderator',
			tags: [],
			custom_roles: [],
			applied_role: 'moderator',
			applied_custom: []
		});
		expect(roleOf('tia')).toBe('moderator');
		expect(stored('/people/tia')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'moderator',
			applied_custom: []
		});
	});

	it('a foreign-role account changed outside: own_role and applied_role follow, no role write', async () => {
		account('val', 'moderator', ['other_space_admin']);
		person('val', 'member', [], 'member');
		await recalc(['val']);
		expect(writesFor('val')).not.toContain('update user val');
		expect(stored('/people/val')).toEqual({
			own_role: 'moderator',
			tags: [],
			custom_roles: [],
			applied_role: 'moderator',
			applied_custom: []
		});
		expect(stored('/badges/val')).toEqual({ tags: ['mod'] });
	});

	it("an admin's explicit setOwnRole wins over a change made outside", async () => {
		account('uma', 'moderator'); // promoted outside
		person('uma', 'member', [], 'member');
		await setOwnRole('uma', 'member');
		expect(roleOf('uma')).toBe('member');
		expect(stored('/people/uma')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'member',
			applied_custom: []
		});
	});
});

/** Makes the next write to `/groups/<key>` find the group already deleted (by another admin). */
function deletedMeanwhile(key: string) {
	db.before = async (line) => {
		if (line === `update /groups/${key}`) db.entries.delete(`/groups/${key}`);
	};
}

describe('cleanups never bring back a group deleted meanwhile', () => {
	it('reapplyAll dropping a gone member', async () => {
		account('bob', 'member');
		group('gmods', ['bob', 'ghost'], [], 'moderator');
		await recalc(['bob']);
		expect(roleOf('bob')).toBe('moderator');
		deletedMeanwhile('gmods');
		expect(await reapplyAll()).toEqual({ failed: [], removed: ['ghost'] });
		expect(stored('/groups/gmods')).toBeUndefined();
		expect(roleOf('bob')).toBe('member');
	});

	it('deleteMemberTag removing the key from a group', async () => {
		account('bob', 'member');
		group('gmods', ['bob'], [SPONSOR], 'moderator');
		await recalc(['bob']);
		deletedMeanwhile('gmods');
		expect(await deleteMemberTag(SPONSOR)).toEqual({ failed: [] });
		expect(stored('/groups/gmods')).toBeUndefined();
		expect(roleOf('bob')).toBe('member');
	});
});

describe('reapplyAll', () => {
	it('covers people, badges, group members and staff; drops what belongs to gone accounts; clears stale', async () => {
		account('mod1', 'moderator'); // staff, no records at all
		account('mem1', 'member');
		account('mem2', 'member');
		person('mem1', 'member', [FOUNDER]);
		badge('mem2', [SPONSOR]); // stray badge, no reason left
		group('gfans', ['mem1', 'ghost'], [SPONSOR], null);
		person('ghost', 'member', [SPONSOR]);
		badge('ghost', [SPONSOR]);
		await markStale();
		const progress: [number, number][] = [];
		const out = await reapplyAll({ onProgress: (d, t) => progress.push([d, t]) } as Progress);
		// the gone account is reported as removed, not failed (final review M-6)
		expect(out).toEqual({ failed: [], removed: ['ghost'] });
		expect(stored('/badges/mod1')).toEqual({ tags: ['mod'] });
		expect(stored('/people/mod1')).toEqual({
			own_role: 'moderator',
			tags: [],
			custom_roles: [],
			applied_role: 'moderator',
			applied_custom: []
		});
		expect(stored('/badges/boss')).toEqual({ tags: ['admin'] });
		expect(stored('/badges/mem1')).toEqual({ tags: [SPONSOR, FOUNDER] });
		expect(stored('/badges/mem2')).toBeUndefined();
		expect(stored('/badges/ghost')).toBeUndefined();
		expect(stored('/people/ghost')).toBeUndefined();
		expect((stored('/groups/gfans') as { members: string[] }).members).toEqual(['mem1']);
		expect(await fetchBadgesStatus()).toEqual({ stale: false, since: null });
		expect(progress.at(-1)).toEqual([4, 4]); // boss, mod1, mem1, mem2
	});

	it('keeps the stale flag when anything failed', async () => {
		account('mod1', 'moderator');
		await markStale();
		db.failOn = /\/badges\/mod1$/;
		expect(await reapplyAll()).toEqual({ failed: ['mod1'], removed: [] });
		expect((await fetchBadgesStatus())?.stale).toBe(true);
	});

	it('lists a gone account whose data could not be removed as failed, not removed', async () => {
		badge('gone1', [SPONSOR]);
		badge('gone2', [FOUNDER]);
		db.failOn = /\/badges\/gone2$/;
		expect(await reapplyAll()).toEqual({ failed: ['gone2'], removed: ['gone1'] });
		expect(stored('/badges/gone1')).toBeUndefined();
	});

	it('removes nothing when the account lookup fails', async () => {
		account('mem1', 'member');
		person('mem1', 'member', [FOUNDER]);
		const real = fake.client.query.getMockImplementation()!;
		fake.client.query.mockImplementation(async (q, opts) => {
			if (opts?.space === 'management' && q.filter_shortnames) throw new Error('offline');
			return real(q, opts);
		});
		await expect(reapplyAll()).rejects.toThrow('offline');
		expect(stored('/people/mem1')).toEqual({ own_role: 'member', tags: [FOUNDER] }); // untouched
		expect(db.log.filter((l) => l.startsWith('delete'))).toEqual([]);
		fake.client.query.mockImplementation(real);
	});
});

describe('groups', () => {
	const G = (over: Partial<Parameters<typeof saveGroup>[0]> = {}) => ({
		key: 'gteam0001',
		name: { en: 'Team', ar: 'الفريق' },
		description: { en: '', ar: '' },
		members: [] as string[],
		tags: [] as string[],
		role: null as 'moderator' | null,
		custom_roles: [] as string[],
		...over
	});
	const CREATE = { mode: 'create' } as const;
	const EDIT = { mode: 'edit' } as const;

	it('saveGroup creates the group and recalculates its members', async () => {
		account('bob', 'member');
		const next = G({ members: ['bob'], tags: [SPONSOR], role: 'moderator' });
		expect(await saveGroup(next, null, CREATE)).toEqual({ failed: [] });
		expect(await getGroup(next.key)).toEqual(next);
		expect(await listGroups()).toEqual([next]);
		expect(roleOf('bob')).toBe('moderator');
	});

	it('saveGroup recalculates old and new members (and those only the stored group had)', async () => {
		for (const n of ['a1', 'a2', 'a3', 'a4']) account(n, 'member');
		const prev = G({ members: ['a1', 'a2'], role: 'moderator' });
		await saveGroup(prev, null, CREATE);
		// another admin added a3 meanwhile; this page still shows prev
		group('gteam0001', ['a1', 'a2', 'a3'], [], 'moderator');
		await recalc(['a3']);
		expect(roleOf('a3')).toBe('moderator');
		await saveGroup(G({ members: ['a2', 'a4'], role: 'moderator' }), prev, EDIT);
		expect(['a1', 'a2', 'a3', 'a4'].map(roleOf)).toEqual([
			'member',
			'moderator',
			'member',
			'moderator'
		]);
	});

	it('clearing the role, emptying members and tags all persist', async () => {
		account('bob', 'member');
		const prev = G({ members: ['bob'], tags: [SPONSOR], role: 'moderator' });
		await saveGroup(prev, null, CREATE);
		await saveGroup(G({ members: ['bob'], tags: [], role: null }), prev, EDIT);
		expect(stored('/groups/gteam0001')).toMatchObject({ members: ['bob'], tags: [] });
		expect(stored('/groups/gteam0001')).not.toHaveProperty('role');
		expect((await getGroup('gteam0001'))?.role).toBeNull();
		expect(roleOf('bob')).toBe('member');
		expect(stored('/badges/bob')).toBeUndefined();
		await saveGroup(G({ members: [] }), G({ members: ['bob'] }), EDIT);
		expect((await getGroup('gteam0001'))?.members).toEqual([]);
	});

	it('a name-only change recalculates nobody', async () => {
		account('bob', 'member');
		const prev = G({ members: ['bob'], tags: [SPONSOR] });
		await saveGroup(prev, null, CREATE);
		db.log.length = 0;
		await saveGroup({ ...prev, name: { en: 'Renamed', ar: 'x' } }, prev, EDIT);
		expect(db.log).toEqual(['update /groups/gteam0001']);
	});

	it('refuses a group role other than moderator or none, and built-in tags', async () => {
		await expect(saveGroup(G({ role: 'admin' as 'moderator' }), null, CREATE)).rejects.toThrow();
		await expect(saveGroup(G({ tags: ['mod'] }), null, CREATE)).rejects.toThrow();
		expect(db.log).toEqual([]);
	});

	it('saveGroup stores names and descriptions without surrounding spaces', async () => {
		await saveGroup(
			G({ name: { en: ' Team ', ar: ' الفريق' }, description: { en: 'Fans \n', ar: '' } }),
			null,
			CREATE
		);
		expect(stored('/groups/gteam0001')).toMatchObject({
			name: { en: 'Team', ar: 'الفريق' },
			description: { en: 'Fans', ar: '' }
		});
	});

	it('refuses a group without a name in either language', async () => {
		await expect(saveGroup(G({ name: { en: ' ', ar: '' } }), null, CREATE)).rejects.toThrow(
			'membertags.err_group_name_required'
		);
		expect(db.log).toEqual([]);
	});

	it('validateGroup lists what keeps a group from saving', () => {
		expect(validateGroup(G())).toEqual([]);
		expect(validateGroup(G({ name: { ar: 'الفريق' } }))).toEqual([]);
		expect(validateGroup(G({ name: { en: '  ', ar: '' } }))).toEqual([
			'membertags.err_group_name_required'
		]);
		expect(validateGroup(G({ key: 'team' }))).toEqual(['membertags.err_group_key']);
		expect(validateGroup(G({ role: 'admin' as 'moderator' }))).toEqual([
			'membertags.err_group_role'
		]);
		expect(validateGroup(G({ tags: [SPONSOR, 'author'] }))).toEqual(['membertags.err_group_tags']);
	});

	it('saveGroup in create mode refuses a key that already exists, and writes nothing', async () => {
		account('bob', 'member');
		group('gteam0001', ['bob'], [SPONSOR], 'moderator');
		const before = structuredClone(stored('/groups/gteam0001'));
		await expect(saveGroup(G({ name: { en: 'Other' } }), null, CREATE)).rejects.toThrow(
			'membertags.err_group_key_taken'
		);
		expect(stored('/groups/gteam0001')).toEqual(before);
		expect(db.log).toEqual([]);
	});

	it('saveGroup in create mode refuses a key taken between its read and its write', async () => {
		account('bob', 'member');
		db.before = async (line) => {
			if (line === 'create /groups/gteam0001') group('gteam0001', ['eve']);
		};
		await expect(saveGroup(G({ members: ['bob'] }), null, CREATE)).rejects.toThrow(
			'membertags.err_group_key_taken'
		);
		expect(stored('/groups/gteam0001')?.members).toEqual(['eve']);
		expect(db.log).toEqual(['create /groups/gteam0001']); // no update over the other group
		expect(roleOf('bob')).toBe('member');
	});

	it('saveGroup in edit mode never brings back a group another tab deleted', async () => {
		account('bob', 'member');
		const g = G({ members: ['bob'], tags: [SPONSOR], role: 'moderator' });
		await saveGroup(g, null, CREATE);
		await deleteGroup(g.key);
		db.log.length = 0;
		await expect(saveGroup({ ...g, name: { en: 'Renamed' } }, g, EDIT)).rejects.toThrow(
			'membertags.err_group_gone'
		);
		await expect(saveGroup(G({ key: 'gnever001' }), null, EDIT)).rejects.toThrow(
			'membertags.err_group_gone'
		);
		expect(stored('/groups/gteam0001')).toBeUndefined();
		expect(stored('/groups/gnever001')).toBeUndefined();
		expect(db.log).toEqual([]);
		expect(roleOf('bob')).toBe('member');
	});

	it('saveGroup in edit mode refuses a group deleted between its read and its write', async () => {
		account('bob', 'member');
		const g = G({ members: ['bob'] });
		await saveGroup(g, null, CREATE);
		db.log.length = 0;
		db.before = async (line) => {
			if (line === 'update /groups/gteam0001') db.entries.delete('/groups/gteam0001');
		};
		await expect(saveGroup({ ...g, role: 'moderator' }, g, EDIT)).rejects.toThrow(
			'membertags.err_group_gone'
		);
		expect(stored('/groups/gteam0001')).toBeUndefined();
		expect(db.log).toEqual(['update /groups/gteam0001']); // not created again
		expect(roleOf('bob')).toBe('member');
	});

	it('a real moderator with no record added to a Moderator group, then removed, stays moderator (M-1)', async () => {
		account('carl', 'moderator');
		const g = G({ members: ['carl'], role: 'moderator' });
		await saveGroup(g, null, CREATE);
		// own_role is the role the account held before the save, not "member"
		expect(stored('/people/carl')).toMatchObject({ own_role: 'moderator' });
		expect(roleOf('carl')).toBe('moderator');
		await saveGroup(G({ members: [], role: 'moderator' }), g, EDIT);
		expect(roleOf('carl')).toBe('moderator');
		expect(stored('/badges/carl')).toEqual({ tags: ['mod'] });
		expect(writesFor('carl')).not.toContain('update user carl');
	});

	it('the same for a moderator added to a Moderator group that already existed (M-1)', async () => {
		account('cleo', 'moderator');
		account('bob', 'member');
		const g = G({ members: ['bob'], role: 'moderator' });
		await saveGroup(g, null, CREATE);
		const added = G({ members: ['bob', 'cleo'], role: 'moderator' });
		await saveGroup(added, g, EDIT);
		expect(stored('/people/cleo')).toMatchObject({ own_role: 'moderator' });
		await saveGroup(G({ members: ['bob'], role: 'moderator' }), added, EDIT);
		expect(roleOf('cleo')).toBe('moderator');
		expect(roleOf('bob')).toBe('moderator');
	});

	it('a moderator without a record whom the group already explained starts as member (least privilege)', async () => {
		account('dina', 'moderator');
		group('gteam0001', ['dina'], [], 'moderator'); // her record was lost
		const prev = G({ members: ['dina'], role: 'moderator' });
		await saveGroup(G({ members: [], role: 'moderator' }), prev, EDIT);
		expect(stored('/people/dina')).toMatchObject({ own_role: 'member' });
		expect(roleOf('dina')).toBe('member');
	});

	it('deleteGroup: a moderator without a record whom the group explained starts as member', async () => {
		account('dora', 'moderator');
		account('carl', 'moderator');
		group('gteam0001', ['dora'], [], 'moderator'); // her record was lost
		await recalc(['carl']); // carl's record: a real moderator
		group('gteam0001', ['dora', 'carl'], [], 'moderator');
		await deleteGroup('gteam0001');
		expect(roleOf('dora')).toBe('member');
		expect(roleOf('carl')).toBe('moderator');
	});

	it('deleteGroup removes the entry and takes its role and tags from its members', async () => {
		account('bob', 'member');
		await saveGroup(G({ members: ['bob'], tags: [SPONSOR], role: 'moderator' }), null, CREATE);
		expect(await deleteGroup('gteam0001')).toEqual({ failed: [] });
		expect(stored('/groups/gteam0001')).toBeUndefined();
		expect(roleOf('bob')).toBe('member');
		expect(stored('/badges/bob')).toBeUndefined();
	});
});

describe('people', () => {
	it('setDirectTags writes the direct tags and the badge; an empty list persists', async () => {
		account('bob', 'member');
		await expect(setDirectTags('bob', ['mod'])).rejects.toThrow(); // built-ins come from roles
		await expect(setDirectTags('nobody', [SPONSOR])).rejects.toThrow();
		expect(db.log).toEqual([]);
		expect(await setDirectTags('bob', [FOUNDER, SPONSOR, FOUNDER])).toEqual({ failed: [] });
		expect(await getPerson('bob')).toEqual({
			own_role: 'member',
			tags: [FOUNDER, SPONSOR],
			custom_roles: [],
			pending_role: null,
			pending_custom: null,
			applied_role: 'member',
			applied_custom: []
		});
		expect(stored('/badges/bob')).toEqual({ tags: [SPONSOR, FOUNDER] });
		await setDirectTags('bob', []);
		expect(await getPerson('bob')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			pending_role: null,
			pending_custom: null,
			applied_role: 'member',
			applied_custom: []
		});
		expect(stored('/badges/bob')).toBeUndefined();
	});

	it('setOwnRole writes own_role, then the account role', async () => {
		account('bob', 'member');
		expect(await setOwnRole('bob', 'moderator')).toEqual({ failed: [] });
		expect(await getPerson('bob')).toEqual({
			own_role: 'moderator',
			tags: [],
			custom_roles: [],
			pending_role: null,
			pending_custom: null,
			applied_role: 'moderator',
			applied_custom: []
		});
		expect(roleOf('bob')).toBe('moderator');
		expect(writesFor('bob').slice(0, 2)).toEqual(['create /people/bob', 'update user bob']);
	});

	it('setOwnRole member on someone a Moderator group covers keeps them moderator', async () => {
		account('bob', 'moderator');
		group('gmods', ['bob'], [], 'moderator');
		person('bob', 'moderator', [], 'moderator');
		await setOwnRole('bob', 'member');
		expect(await getPerson('bob')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			pending_role: null,
			pending_custom: null,
			applied_role: 'moderator',
			applied_custom: []
		});
		expect(roleOf('bob')).toBe('moderator');
	});

	it('setOwnRole refuses the caller and foreign accounts without writing', async () => {
		account('frank', 'member', ['other_space_admin']);
		await expect(setOwnRole('boss', 'member')).rejects.toMatchObject({ type: SELF });
		await expect(setOwnRole('frank', 'moderator')).rejects.toMatchObject({ type: FOREIGN_ROLES });
		await expect(setOwnRole('nobody', 'moderator')).rejects.toThrow();
		await expect(setOwnRole('frank', 'owner' as 'admin')).rejects.toThrow();
		expect(db.log).toEqual([]);
	});
});

describe('member tags', () => {
	it('saveMemberTag adds a custom tag at the end and edits a built-in in place (key fixed)', async () => {
		await saveMemberTag(custom('tnewtag01', 'New'), { mode: 'create' });
		expect(settings.current.member_tags.at(-1)?.key).toBe('tnewtag01');
		await saveMemberTag(
			{
				key: 'mod',
				builtin: true,
				name: { en: 'Staff', ar: 'طاقم' },
				color: '#123456'
			},
			{ mode: 'edit' }
		);
		const mod = settings.current.member_tags.find((t) => t.key === 'mod');
		expect(mod).toEqual({
			key: 'mod',
			builtin: true,
			name: { en: 'Staff', ar: 'طاقم' },
			color: '#123456'
		});
		expect(settings.current.member_tags.findIndex((t) => t.key === 'mod')).toBe(1);
	});

	it('saveMemberTag refuses a bad key, an empty name or a non-hex colour', async () => {
		const create = { mode: 'create' } as const;
		await expect(saveMemberTag(custom('Bad key', 'x'), create)).rejects.toThrow();
		await expect(saveMemberTag({ ...custom('tnewtag02', ''), name: {} }, create)).rejects.toThrow();
		await expect(
			saveMemberTag({ ...custom('tnewtag03', 'x'), color: 'red;' }, create)
		).rejects.toThrow();
		expect(settings.saves).toBe(0);
	});

	it('saveMemberTag in create mode refuses a key that already exists (R14)', async () => {
		const before = structuredClone(settings.current.member_tags);
		await expect(saveMemberTag(custom(SPONSOR, 'Twice'), { mode: 'create' })).rejects.toThrow(
			'membertags.err_key_taken'
		);
		await expect(
			saveMemberTag(
				{ key: 'admin', builtin: true, name: { en: 'Boss' }, color: '#123456' },
				{ mode: 'create' }
			)
		).rejects.toThrow('membertags.err_key_taken');
		expect(settings.current.member_tags).toEqual(before);
		expect(settings.saves).toBe(0);
	});

	it('saveMemberTag in edit mode never brings back a tag another tab deleted (R14)', async () => {
		await deleteMemberTag(SPONSOR);
		const saves = settings.saves;
		await expect(saveMemberTag(custom(SPONSOR, 'Renamed'), { mode: 'edit' })).rejects.toThrow(
			'membertags.err_tag_gone'
		);
		await expect(saveMemberTag(custom('tnever001', 'Never'), { mode: 'edit' })).rejects.toThrow(
			'membertags.err_tag_gone'
		);
		expect(settings.current.member_tags.map((t) => t.key)).not.toContain(SPONSOR);
		expect(settings.current.member_tags.map((t) => t.key)).not.toContain('tnever001');
		expect(settings.saves).toBe(saves);
	});

	it('saveMemberTag in edit mode keeps the tag in its place', async () => {
		await saveMemberTag({ ...custom(SPONSOR, 'Patron'), color: '#0f766e' }, { mode: 'edit' });
		const keys = settings.current.member_tags.map((t) => t.key);
		expect(keys).toEqual(['admin', 'mod', 'author', SPONSOR, FOUNDER]);
		expect(settings.current.member_tags[3]).toEqual({
			key: SPONSOR,
			builtin: false,
			name: { en: 'Patron', ar: 'Patron' },
			color: '#0f766e'
		});
	});

	it('validateMemberTag lists what keeps a tag from saving', () => {
		expect(validateMemberTag(custom(SPONSOR, 'Sponsor'))).toEqual([]);
		expect(validateMemberTag({ ...custom(SPONSOR, ''), name: { ar: 'راعٍ' } })).toEqual([]);
		expect(validateMemberTag({ ...custom(SPONSOR, ''), name: { en: '  ' } })).toEqual([
			'membertags.err_name_required'
		]);
		expect(validateMemberTag({ ...custom('mod', 'Mod'), builtin: true, color: '#abc' })).toEqual(
			[]
		);
		expect(validateMemberTag({ ...custom('Bad', 'x'), color: 'blue' })).toEqual([
			'membertags.err_key',
			'membertags.err_color'
		]);
	});

	it('countTagHolders counts the people showing each tag from /badges', async () => {
		badge('b1', ['mod', SPONSOR]);
		badge('b2', [SPONSOR, SPONSOR]);
		badge('b3', ['admin']);
		badge('b4', []);
		const counts = await countTagHolders();
		expect(Object.fromEntries(counts)).toEqual({ mod: 1, [SPONSOR]: 2, admin: 1 });
		expect(counts.get(FOUNDER) ?? 0).toBe(0);
		// one read of /badges, no write
		const reads = fake.client.query.mock.calls.filter(([q]) => q.subpath === '/badges');
		expect(reads).toHaveLength(1);
		expect(db.log).toEqual([]);
	});

	it('moveMemberTag swaps a tag with its neighbour', async () => {
		await moveMemberTag(FOUNDER, -1);
		expect(settings.current.member_tags.map((t) => t.key).slice(-2)).toEqual([FOUNDER, SPONSOR]);
		await moveMemberTag(FOUNDER, -1);
		await moveMemberTag(FOUNDER, -1);
		await moveMemberTag(FOUNDER, -1);
		await moveMemberTag(FOUNDER, -1); // already first: nothing moves
		expect(settings.current.member_tags[0].key).toBe(FOUNDER);
	});

	it('placeMemberTag puts a tag before another, or last, from the stored order', async () => {
		await placeMemberTag(FOUNDER, 'admin');
		expect(settings.current.member_tags[0].key).toBe(FOUNDER);
		await placeMemberTag(FOUNDER, null);
		expect(settings.current.member_tags.at(-1)?.key).toBe(FOUNDER);
		const before = settings.current.member_tags.map((t) => t.key);
		await placeMemberTag('tgone0001', 'admin'); // gone meanwhile: nothing moves
		expect(settings.current.member_tags.map((t) => t.key)).toEqual(before);
	});

	it('deleteMemberTag refuses built-ins', async () => {
		for (const k of ['admin', 'mod', 'author']) await expect(deleteMemberTag(k)).rejects.toThrow();
		expect(settings.saves).toBe(0);
	});

	it('deleteMemberTag removes the key from settings, groups, /people and /badges', async () => {
		account('g1', 'member');
		account('p1', 'member');
		account('b1', 'moderator');
		group('gfans', ['g1'], [SPONSOR, FOUNDER], null);
		person('p1', 'member', [SPONSOR]);
		person('b1', 'moderator', []);
		badge('b1', ['mod', SPONSOR]); // stale badge, held only there
		await recalc(['g1', 'p1']);
		expect(await deleteMemberTag(SPONSOR)).toEqual({ failed: [] });
		expect(settings.current.member_tags.map((t) => t.key)).not.toContain(SPONSOR);
		expect((stored('/groups/gfans') as { tags: string[] }).tags).toEqual([FOUNDER]);
		expect(stored('/people/p1')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'member',
			applied_custom: []
		});
		expect(stored('/badges/g1')).toEqual({ tags: [FOUNDER] });
		expect(stored('/badges/p1')).toBeUndefined();
		expect(stored('/badges/b1')).toEqual({ tags: ['mod'] });
	});
});

describe('custom roles', () => {
	it('a member added to a group with a custom role gets <space>_cr_<key> in the same write as the ladder', async () => {
		account('bob', 'member');
		group('gcrew', ['bob'], [SPONSOR], 'moderator', [RA]);
		let atWrite: unknown = null;
		db.before = async (line) => {
			if (line === 'update user bob') atWrite = structuredClone(stored('/people/bob'));
		};
		expect(await recalc(['bob'])).toEqual({ failed: [] });
		expect(rolesOf('bob')).toEqual([`${S}_member`, `${S}_moderator`, cr(RA)]);
		// one account write for both; pending first, applied once it landed
		expect(writesFor('bob')).toEqual([
			'create /people/bob',
			'update user bob',
			'update /people/bob',
			'create /badges/bob'
		]);
		expect(atWrite).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'member',
			pending_role: 'moderator',
			applied_custom: [],
			pending_custom: [RA]
		});
		expect(stored('/people/bob')).toEqual({
			own_role: 'member',
			tags: [],
			custom_roles: [],
			applied_role: 'moderator',
			applied_custom: [RA]
		});
		// a custom role shows no tag of its own
		expect(stored('/badges/bob')).toEqual({ tags: ['mod', SPONSOR] });
	});

	it('a custom role alone changes the account in one write, keeping its forum role', async () => {
		account('cy', 'moderator', [`${S}_public`]);
		person('cy', 'moderator', [], 'moderator');
		group('gcrew', ['cy'], [], null, [RB, RA]);
		expect(await recalc(['cy'])).toEqual({ failed: [] });
		expect(rolesOf('cy')).toEqual([`${S}_public`, `${S}_member`, `${S}_moderator`, cr(RA), cr(RB)]);
		expect(writesFor('cy').filter((l) => l === 'update user cy')).toHaveLength(1);
		expect(stored('/people/cy')).toEqual({
			own_role: 'moderator',
			tags: [],
			custom_roles: [],
			applied_role: 'moderator',
			applied_custom: [RA, RB]
		});
	});

	it('leaving the group takes the role off', async () => {
		account('bob', 'member');
		group('gcrew', ['bob'], [], null, [RA]);
		await recalc(['bob']);
		expect(rolesOf('bob')).toContain(cr(RA));
		group('gcrew', [], [], null, [RA]);
		expect(await recalc(['bob'])).toEqual({ failed: [] });
		expect(rolesOf('bob')).toEqual([`${S}_member`]);
		expect(stored('/people/bob')).toEqual(memberRecord([], []));
	});

	it('an account already holding pending_custom: the write landed and applied_custom takes it', async () => {
		account('lan', 'member', [cr(RA)]);
		group('gcrew', ['lan'], [], null, [RA]);
		customPerson('lan', [], [], [RA]); // the role write landed, its record did not
		expect(await recalc(['lan'])).toEqual({ failed: [] });
		expect(writesFor('lan')).toEqual(['update /people/lan']);
		expect(stored('/people/lan')).toEqual(memberRecord([], [RA]));

		// the same, after the admin removed them from the group meanwhile: the role the group gave
		// is not taken for an outside addition, it comes off
		account('lin', 'member', [cr(RA)]);
		customPerson('lin', [], [], [RA]);
		expect(await recalc(['lin'])).toEqual({ failed: [] });
		expect(rolesOf('lin')).toEqual([`${S}_member`]);
		expect(stored('/people/lin')).toEqual(memberRecord([], []));
	});

	it('a record write that fails after the role write never leaves a stray role (as R12)', async () => {
		account('ray', 'member');
		group('gcrew', ['ray'], [], null, [RA]);
		db.failOn = /^update \/people\/ray$/;
		expect(await recalc(['ray'])).toEqual({ failed: ['ray'] });
		expect(rolesOf('ray')).toContain(cr(RA));
		expect(stored('/people/ray')).toEqual(memberRecord([], [], [RA]));
		db.failOn = null;
		group('gcrew', [], [], null, [RA]);
		expect(await recalc(['ray'])).toEqual({ failed: [] });
		expect(rolesOf('ray')).toEqual([`${S}_member`]);
		expect(stored('/people/ray')).toEqual(memberRecord([], []));
	});

	it('an outside addition is adopted as a direct role', async () => {
		account('oda', 'member', [cr(RB)]);
		customPerson('oda', [], []);
		expect(await recalc(['oda'])).toEqual({ failed: [] });
		expect(writesFor('oda')).not.toContain('update user oda');
		expect(rolesOf('oda')).toContain(cr(RB));
		expect(stored('/people/oda')).toEqual(memberRecord([RB], [RB]));
		// and it stays when a group that also gave it lets them go
		group('gcrew', ['oda'], [], null, [RB]);
		await recalc(['oda']);
		group('gcrew', [], [], null, [RB]);
		await recalc(['oda']);
		expect(rolesOf('oda')).toContain(cr(RB));
	});

	it('an outside removal of a role a group still grants is put back', async () => {
		account('orr', 'member'); // RA removed in dmart's own admin
		group('gcrew', ['orr'], [], null, [RA]);
		customPerson('orr', [], [RA]);
		expect(await recalc(['orr'])).toEqual({ failed: [] });
		expect(rolesOf('orr')).toEqual([`${S}_member`, cr(RA)]);
		expect(stored('/people/orr')).toEqual(memberRecord([], [RA]));
	});

	it('an outside removal of a direct role is adopted', async () => {
		account('odr', 'member', [cr(RB)]); // RA removed in dmart's own admin
		customPerson('odr', [RA, RB], [RA, RB]);
		expect(await recalc(['odr'])).toEqual({ failed: [] });
		expect(writesFor('odr')).not.toContain('update user odr');
		expect(rolesOf('odr')).toEqual([`${S}_member`, cr(RB)]);
		expect(stored('/people/odr')).toEqual(memberRecord([RB], [RB]));
	});

	it('a failed write keeps applied_custom, lists the person and marks stale; the next run retries', async () => {
		account('fay', 'member');
		group('gcrew', ['fay'], [], null, [RA]);
		db.failOn = /^update user fay$/;
		expect(await recalc(['fay'])).toEqual({ failed: ['fay'] });
		expect(rolesOf('fay')).toEqual([`${S}_member`]);
		expect(stored('/people/fay')).toEqual(memberRecord([], [], [RA]));
		expect((stored('/settings/badges_status') as { stale: boolean }).stale).toBe(true);
		db.failOn = null;
		expect(await recalc(['fay'])).toEqual({ failed: [] });
		expect(rolesOf('fay')).toEqual([`${S}_member`, cr(RA)]);
		expect(stored('/people/fay')).toEqual(memberRecord([], [RA]));
	});

	it('a retired or never-applied role is taken off the account', async () => {
		account('ret', 'member', [cr(RR), cr(RN), cr(RA)]);
		customPerson('ret', [RA, RN, RR], [RA, RN, RR]);
		group('gcrew', ['ret'], [], null, [RR]);
		expect(await recalc(['ret'])).toEqual({ failed: [] });
		expect(rolesOf('ret')).toEqual([`${S}_member`, cr(RA)]);
		expect(stored('/people/ret')).toMatchObject({ applied_custom: [RA] });
		expect(stored('/people/ret')).not.toHaveProperty('pending_custom');
	});

	it("no role write for the caller's own account or one holding an undefined <space>_cr_ role; tags still apply", async () => {
		account('und', 'member', [cr(RU), cr(RA)]);
		group('gcrew', ['boss', 'und'], [SPONSOR], 'moderator', [RB]);
		expect(await recalc(['boss', 'und'])).toEqual({ failed: [] });
		expect(db.log.filter((l) => l.startsWith('update user'))).toEqual([]);
		expect(rolesOf('boss')).toEqual(rolesForForumRole(S, 'admin'));
		expect(rolesOf('und')).toEqual([`${S}_member`, cr(RU), cr(RA)]);
		expect(stored('/badges/boss')).toEqual({ tags: ['admin', SPONSOR] });
		expect(stored('/badges/und')).toEqual({ tags: [SPONSOR] });
		// what the account holds is what is applied; the undefined role is not the forum's
		expect(stored('/people/boss')).toMatchObject({ applied_custom: [] });
		expect(stored('/people/und')).toMatchObject({ custom_roles: [RA], applied_custom: [RA] });
	});

	it('a record from before custom roles adopts the live roles its account holds that no group gives', async () => {
		account('old', 'member', [cr(RA), cr(RB), cr(RR)]);
		group('gcrew', ['old'], [], null, [RB]);
		db.entries.set('/people/old', { own_role: 'member', tags: [], applied_role: 'member' });
		expect(await recalc(['old'])).toEqual({ failed: [] });
		expect(rolesOf('old')).toEqual([`${S}_member`, cr(RA), cr(RB)]);
		expect(stored('/people/old')).toEqual(memberRecord([RA], [RA, RB]));
	});

	it('without a record: a role a group gives is not adopted as a direct one, a retired one comes off', async () => {
		account('cara', 'member', [cr(RA), cr(RR)]);
		group('gcrew', ['cara'], [], null, [RA]);
		expect(await recalc(['cara'])).toEqual({ failed: [] });
		expect(stored('/people/cara')).toEqual(memberRecord([], [RA]));
		expect(rolesOf('cara')).toEqual([`${S}_member`, cr(RA)]);
	});

	it('reapplyAll also recalculates everyone holding any defined custom role', async () => {
		account('hold', 'member', [cr(RA)]); // found only through the role: no record, badge or group
		account('hret', 'member', [cr(RR)]); // a retired definition is still a definition
		account('hund', 'member', [cr(RU)]); // no definition: not the forum's role
		expect(await reapplyAll()).toEqual({ failed: [], removed: [] });
		const asked = fake.client.query.mock.calls
			.map(([q]) => (q as { search?: string }).search ?? '')
			.filter((x) => x.includes('_cr_'));
		expect(asked).toEqual([`@roles:${[RA, RB, RR, RN].map(cr).join('|')}`]);
		expect(stored('/people/hold')).toEqual(memberRecord([RA], [RA]));
		expect(rolesOf('hret')).toEqual([`${S}_member`]);
		expect(stored('/people/hret')).toEqual(memberRecord([], []));
		expect(stored('/people/hund')).toBeUndefined();
		expect(rolesOf('hund')).toEqual([`${S}_member`, cr(RU)]);
	});

	describe('startingCustom', () => {
		const p = {
			own_role: 'member' as const,
			tags: [],
			applied_role: 'member' as const,
			pending_role: null,
			custom_roles: [] as string[],
			applied_custom: null as string[] | null,
			pending_custom: null as string[] | null
		};
		const g = (custom_roles: string[]) => ({
			key: 'gx',
			name: {},
			description: {},
			members: ['x'],
			tags: [],
			role: null,
			custom_roles
		});

		it('no stored record: what groups (before the change) do not give is direct; applied is held', () => {
			expect(startingCustom(p, null, [RA, RB, RR], [g([RB])], DEFS)).toEqual({
				...p,
				custom_roles: [RA],
				applied_custom: [RA, RB, RR],
				pending_custom: null
			});
			// the groups as they were before: RB came with the account, not with the group joined now
			expect(startingCustom(p, null, [RA, RB], [g([RB])], DEFS, [])).toMatchObject({
				custom_roles: [RA, RB]
			});
		});

		it('held equal to pending: landed; held equal to what record and groups explain: kept', () => {
			const stored = { ...p, custom_roles: [RA], applied_custom: [RA], pending_custom: [RA, RB] };
			expect(startingCustom(stored, stored, [RA, RB], [], DEFS)).toEqual({
				...stored,
				applied_custom: [RA, RB],
				pending_custom: null
			});
			const failed = { ...p, custom_roles: [RA, RB], applied_custom: [RA] };
			expect(startingCustom(failed, failed, [RA], [], DEFS)).toBe(failed); // retried
			const explained = { ...p, custom_roles: [RA], applied_custom: [] };
			expect(startingCustom(explained, explained, [RA, RB], [g([RB])], DEFS)).toBe(explained);
		});

		it('changed outside: additions no group gives join the direct roles, removals leave them', () => {
			const stored = { ...p, custom_roles: [RA], applied_custom: [RA, RB] };
			// RA (direct) and RB (a group's) removed, RN added: RA leaves the direct roles (RB comes
			// back through the group), RN is not live so it is not adopted
			expect(startingCustom(stored, stored, [RN], [g([RB])], DEFS)).toEqual({
				...stored,
				custom_roles: []
			});
			expect(startingCustom(stored, stored, [RA, RB, RN, RR], [g([RB])], DEFS)).toEqual(stored);
			const plain = { ...p, custom_roles: [RA], applied_custom: [RA] };
			expect(startingCustom(plain, plain, [RA, RB], [], DEFS)).toEqual({
				...plain,
				custom_roles: [RA, RB]
			});
		});
	});

	describe('groups and people', () => {
		const G = (over: Partial<Parameters<typeof saveGroup>[0]> = {}) => ({
			key: 'gcrew0001',
			name: { en: 'Crew', ar: 'الطاقم' },
			description: { en: '', ar: '' },
			members: [] as string[],
			tags: [] as string[],
			role: null as 'moderator' | null,
			custom_roles: [] as string[],
			...over
		});

		it('validateGroup refuses a custom role key that is not one', () => {
			expect(validateGroup(G({ custom_roles: [RA, RU, RR] }))).toEqual([]);
			expect(validateGroup(G({ custom_roles: [RA, 'moderator'] }))).toEqual([
				'membertags.err_group_custom_roles'
			]);
		});

		it('a change of custom roles recalculates the members; a group stores them', async () => {
			account('bob', 'member');
			const g = G({ members: ['bob'] });
			await saveGroup(g, null, { mode: 'create' });
			expect(stored('/groups/gcrew0001')).toMatchObject({ custom_roles: [] });
			const withRole = G({ members: ['bob'], custom_roles: [RA] });
			expect(await saveGroup(withRole, g, { mode: 'edit' })).toEqual({ failed: [] });
			expect(stored('/groups/gcrew0001')).toMatchObject({ custom_roles: [RA] });
			expect(await getGroup('gcrew0001')).toEqual(withRole);
			expect(rolesOf('bob')).toEqual([`${S}_member`, cr(RA)]);
			await saveGroup(G({ members: ['bob'] }), withRole, { mode: 'edit' });
			expect(stored('/groups/gcrew0001')).toMatchObject({ custom_roles: [] });
			expect(rolesOf('bob')).toEqual([`${S}_member`]);
		});

		it('a person without a record holding a role keeps it after leaving the group that also gives it (as M-1)', async () => {
			account('cara', 'member', [cr(RA)]);
			const g = G({ members: ['cara'], custom_roles: [RA] });
			await saveGroup(g, null, { mode: 'create' });
			expect(stored('/people/cara')).toMatchObject({ custom_roles: [RA], applied_custom: [RA] });
			await saveGroup(G({ custom_roles: [RA] }), g, { mode: 'edit' });
			expect(rolesOf('cara')).toEqual([`${S}_member`, cr(RA)]);
		});

		it('a person without a record whom the group already gave the role starts without it (least privilege)', async () => {
			account('dina', 'member', [cr(RA)]);
			group('gcrew0001', ['dina'], [], null, [RA]); // her record was lost
			const prev = G({ members: ['dina'], custom_roles: [RA] });
			await saveGroup(G({ custom_roles: [RA] }), prev, { mode: 'edit' });
			expect(rolesOf('dina')).toEqual([`${S}_member`]);
		});

		it('deleteGroup takes its custom roles from its members', async () => {
			account('bob', 'member');
			await saveGroup(G({ members: ['bob'], custom_roles: [RA] }), null, { mode: 'create' });
			expect(rolesOf('bob')).toContain(cr(RA));
			expect(await deleteGroup('gcrew0001')).toEqual({ failed: [] });
			expect(rolesOf('bob')).toEqual([`${S}_member`]);
		});

		it('setDirectCustomRoles gives and takes live roles, and refuses any other without writing', async () => {
			account('bob', 'member');
			for (const bad of [[RR], [RN], [RU], ['moderator']])
				await expect(setDirectCustomRoles('bob', bad)).rejects.toThrow(
					'membertags.err_custom_role'
				);
			await expect(setDirectCustomRoles('nobody', [RA])).rejects.toThrow();
			expect(db.log).toEqual([]);
			expect(await setDirectCustomRoles('bob', [RB, RA, RB])).toEqual({ failed: [] });
			expect(rolesOf('bob')).toEqual([`${S}_member`, cr(RA), cr(RB)]);
			expect(await getPerson('bob')).toEqual({
				own_role: 'member',
				tags: [],
				custom_roles: [RA, RB],
				applied_role: 'member',
				pending_role: null,
				applied_custom: [RA, RB],
				pending_custom: null
			});
			expect(await setDirectCustomRoles('bob', [])).toEqual({ failed: [] });
			expect(rolesOf('bob')).toEqual([`${S}_member`]);
			expect(stored('/people/bob')).toEqual(memberRecord([], []));
		});

		it('setDirectCustomRoles on the caller: recorded, no role write', async () => {
			expect(await setDirectCustomRoles('boss', [RA])).toEqual({ failed: [] });
			expect(rolesOf('boss')).toEqual(rolesForForumRole(S, 'admin'));
			expect(stored('/people/boss')).toMatchObject({ custom_roles: [RA], applied_custom: [] });
		});

		it('setOwnRole keeps the custom roles, and takes the known roles from settings', async () => {
			account('kit', 'member', [cr(RA)]);
			customPerson('kit', [RA], [RA]);
			expect(await setOwnRole('kit', 'moderator')).toEqual({ failed: [] });
			expect(rolesOf('kit')).toEqual([`${S}_member`, `${S}_moderator`, cr(RA)]);
			account('una', 'member', [cr(RU)]);
			await expect(setOwnRole('una', 'moderator')).rejects.toMatchObject({ type: FOREIGN_ROLES });
		});
	});
});
