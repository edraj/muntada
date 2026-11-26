/* eslint-disable @typescript-eslint/no-explicit-any */
// The moderation log and moderator notes (feature 9; moderation probe §6), against the live
// dmart: dmart keeps the log staff-only and append-only (nobody but the global admin changes or
// deletes an entry, an entry's author is its owner), hides private entries from built-in
// moderators, and keeps notes staff-only with each author deleting only its own. The app's
// moderation tools add their entries. "Update forum" brings both to a forum without them.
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
import {
	hardDelete,
	moveThread,
	resolveReport,
	setLocked,
	setPinned
} from '$lib/forum/admin/moderation';
import { repairRoles } from '$lib/forum/admin/customRoles';
import { updateSettings } from '$lib/forum/admin/settingsAdmin';
import { setBanned, setForumRoles } from '$lib/forum/admin/users';
import { selfOps } from '$lib/dmart/client';
import { customPermissionName, customRoleName } from '$lib/model/customRoles';
import {
	addNote,
	deleteNote,
	listLog,
	listNotes,
	logAction,
	memberLog,
	probeModLog
} from '$lib/forum/modlog';
import { toThread } from '$lib/model/mappers';
import { buildPermissions, buildRoles, rolesForForumRole } from '$lib/model/permissions';
import { runInstall, updateInput } from '$lib/setup/installer';
import {
	SPACE,
	content,
	failure,
	freshForum,
	ittestInput,
	list,
	mk,
	putCustomRole,
	reply,
	req,
	thread,
	useClient
} from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
const MGMT = 'management';
const MEMBER = rolesForForumRole(SPACE, 'member');
const MODERATOR = rolesForForumRole(SPACE, 'moderator');
const ADMIN = rolesForForumRole(SPACE, 'admin');

let admin: string;
let fa: U, mod: U, mod2: U, alice: U, bob: U;
const everyone: string[] = [];

async function user(prefix: string, roles: string[]): Promise<U> {
	const u = await registerUser(prefix);
	everyone.push(u.shortname);
	await grantRoles(u.shortname, roles);
	return u;
}

const ok = (res: any, what = '') =>
	expect(res.status, `${what} ${JSON.stringify(res.error)}`).toBe('success');
const refused = (res: any) => {
	expect(res.status, 'expected a refusal').toBe('failed');
	expect([401, 220, 404].includes(failure(res).code as number), JSON.stringify(failure(res))).toBe(
		true
	);
};
const entry = (body: Record<string, unknown>) =>
	content('mod_log', {
		action: 'warn',
		member: alice.shortname,
		reason: 'r',
		private: false,
		...body
	});
const logged = async () =>
	(await list(admin, '/modlog', true)).map((r) => ({
		owner: r.attributes.owner_shortname,
		...r.attributes.payload.body
	}));

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[fa, mod, mod2, alice, bob] = await Promise.all([
		user('itlogfa', ADMIN),
		user('itlogm', MODERATOR),
		user('itlogm2', MODERATOR),
		user('itloga', MEMBER),
		user('itlogb', MEMBER)
	]);
}, 120_000);

afterAll(async () => {
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, MGMT);
});

describe('enforced by dmart', () => {
	it('the install leaves the forum ready for the log', async () => {
		useClient(alice.token);
		expect(await probeModLog()).toBe('ready');
	});

	it('members and visitors can neither read nor write the log', async () => {
		ok(await mk(mod.token, 'content', 'modlog', 'auto', entry({})), 'moderator writes');
		refused(await mk(alice.token, 'content', 'modlog', 'auto', entry({})));
		expect(await list(alice.token, '/modlog')).toEqual([]);
		expect(await list(undefined, '/modlog')).toEqual([]);
		const one = (await list(admin, '/modlog', true))[0].shortname;
		expect((await api(alice.token).entry(`content/${SPACE}/modlog/${one}`)).status).toBe('failed');
	});

	it('nobody but the global admin changes or deletes an entry; its author is its owner', async () => {
		const made = await mk(mod.token, 'content', 'modlog', 'auto', {
			...entry({ reason: 'first' }),
			owner_shortname: fa.shortname
		});
		ok(made);
		const sn = made.records[0].shortname;
		expect((await api(admin).entry(`content/${SPACE}/modlog/${sn}`)).owner_shortname).toBe(
			mod.shortname
		);
		for (const token of [mod.token, mod2.token, fa.token]) {
			refused(await req(token, 'update', 'content', 'modlog', sn, entry({ reason: 'changed' })));
			refused(await req(token, 'patch', 'content', 'modlog', sn, entry({ reason: 'changed' })));
			refused(await req(token, 'delete', 'content', 'modlog', sn));
		}
		expect((await api(admin).entry(`content/${SPACE}/modlog/${sn}`)).payload.body.reason).toBe(
			'first'
		);
		// an entry hidden from the other staff by an ACL, or a post moved in, are refused
		refused(
			await mk(mod.token, 'content', 'modlog', 'auto', {
				...entry({}),
				acl: [{ user_shortname: mod2.shortname, denied: ['view', 'query'] }]
			})
		);
		const t = await thread(mod.token, 'pub', 'general', 'not a log entry');
		refused(
			await api(mod.token).request({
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
							dest_subpath: 'modlog',
							dest_shortname: t
						}
					}
				]
			})
		);
		ok(await req(admin, 'delete', 'content', 'modlog', sn), 'the global admin deletes');
	});

	it('private entries are for admins: built-in moderators can neither write nor see them', async () => {
		refused(await mk(mod.token, 'content', 'modlog', 'auto', entry({ private: true })));
		const secret = await mk(
			fa.token,
			'content',
			'modlog',
			'auto',
			entry({ private: true, reason: 'secret' })
		);
		ok(secret, 'an admin writes a private entry');
		const sn = secret.records[0].shortname;
		const seen = (await list(mod.token, '/modlog', true)).map((r) => r.attributes.payload.body);
		expect(seen.length).toBeGreaterThan(0);
		expect(seen.every((b: any) => b.private === false)).toBe(true);
		expect((await api(mod.token).entry(`content/${SPACE}/modlog/${sn}`)).status).toBe('failed');
		expect((await list(fa.token, '/modlog', true)).some((r) => r.shortname === sn)).toBe(true);
	});

	it('notes: staff read and add, each deletes only its own; members see none', async () => {
		useClient(mod.token);
		await addNote(alice.shortname, 'Keeps posting the same link');
		const [n] = await listNotes(alice.shortname);
		expect(n).toMatchObject({ author: mod.shortname, body: 'Keeps posting the same link' });
		useClient(mod2.token);
		expect((await listNotes(alice.shortname)).map((x) => x.shortname)).toEqual([n.shortname]);
		await expect(deleteNote(alice.shortname, n.shortname)).rejects.toBeTruthy();
		refused(
			await req(
				mod2.token,
				'update',
				'content',
				`modnotes/${alice.shortname}`,
				n.shortname,
				content('mod_note', { body: 'x' })
			)
		);
		expect(await list(alice.token, `/modnotes/${alice.shortname}`)).toEqual([]);
		refused(
			await mk(
				alice.token,
				'content',
				`modnotes/${alice.shortname}`,
				'auto',
				content('mod_note', { body: 'x' })
			)
		);
		useClient(mod.token);
		await deleteNote(alice.shortname, n.shortname);
		expect(await listNotes(alice.shortname)).toEqual([]);
	});
});

describe('the app adds its entries', () => {
	it("a moderator's pin, lock, move and delete are each logged once, by them", async () => {
		const sn = await thread(alice.token, 'pub', 'general', 'Logged thread');
		const r = await reply(bob.token, `c/pub/general/${sn}`, 'a reply to delete');
		const t = toThread((await list(admin, '/c/pub/general', true)).find((x) => x.shortname === sn));
		useClient(mod.token);
		await setPinned(t, true);
		await setLocked(t, true);
		const movable = ittestInput().categories.find((c) => c.key === 'movable')!;
		await moveThread(t, movable);
		const moved = toThread(
			(await list(admin, '/c/pub/movable', true)).find((x) => x.shortname === sn)
		);
		const rep = (await list(admin, `/c/pub/movable/${sn}`, true)).find((x) => x.shortname === r);
		await hardDelete({
			uuid: '',
			ref: { subpath: `/c/pub/movable/${sn}`, shortname: r },
			shortname: r,
			thread: moved.ref,
			owner: bob.shortname,
			createdAt: new Date(),
			updatedAt: new Date(),
			body: { body: rep.attributes.payload.body.body, quote_of: null, parent: null, deleted: false }
		});
		const mine = (await logged()).filter(
			(e: any) => e.owner === mod.shortname && e.target?.shortname !== undefined
		);
		const about = mine.filter(
			(e: any) => e.title === 'Logged thread' || e.member === bob.shortname
		);
		expect(about.map((e: any) => e.action)).toEqual(
			expect.arrayContaining(['pin', 'lock', 'move', 'delete'])
		);
		expect(about.find((e: any) => e.action === 'move')).toMatchObject({
			member: alice.shortname,
			category: 'movable',
			detail: { from: 'general', to: 'movable' },
			private: false
		});
		expect(about.find((e: any) => e.action === 'delete')).toMatchObject({
			member: bob.shortname,
			title: 'a reply to delete',
			detail: { kind: 'reply' }
		});
		// filters: by action, moderator and member
		const pins = await listLog({
			action: 'pin',
			moderator: mod.shortname,
			member: alice.shortname
		});
		expect(pins.items.map((e) => e.title)).toEqual(['Logged thread']);
		expect(pins.items[0].actor).toBe(mod.shortname);
		expect(pins.total).toBe(1);
	});

	it('resolving a report is logged', async () => {
		useClient(mod.token);
		await resolveReport(
			{
				shortname: 'nosuchreport',
				target: { subpath: '/c/pub/general', shortname: 'x' },
				reason: 'spam',
				note: '',
				category: 'general',
				private: false,
				status: 'open',
				resolution: null,
				reporter: alice.shortname,
				createdAt: new Date()
			},
			'handled'
		).catch(() => null);
		// the report did not exist: nothing resolved, nothing logged
		expect((await listLog({ action: 'report_resolved' })).items).toEqual([]);
		ok(
			await mk(
				alice.token,
				'content',
				'reports',
				'rep1',
				content('report', {
					target: { subpath: '/c/pub/general', shortname: 'x' },
					reason: 'spam',
					note: '',
					category: 'general',
					private: false
				})
			)
		);
		await resolveReport(
			{
				shortname: 'rep1',
				target: { subpath: '/c/pub/general', shortname: 'x' },
				reason: 'spam',
				note: '',
				category: 'general',
				private: false,
				status: 'open',
				resolution: null,
				reporter: alice.shortname,
				createdAt: new Date()
			},
			'handled'
		);
		const res = (await listLog({ action: 'report_resolved' })).items;
		expect(res).toHaveLength(1);
		expect(res[0]).toMatchObject({ actor: mod.shortname, reason: 'handled' });
	});

	it("an admin's ban and role change are logged; the member's history shows them", async () => {
		useClient(fa.token);
		await setBanned(bob.shortname, true, []);
		await setBanned(bob.shortname, false, []);
		await setForumRoles(bob.shortname, 'moderator', [], []);
		await setForumRoles(bob.shortname, 'member', [], []);
		await logAction({ action: 'warn', member: bob.shortname, reason: 'be kind' });
		useClient(mod.token);
		const history = await memberLog(bob.shortname);
		expect(history.map((e) => e.action)).toEqual([
			'warn',
			'role',
			'role',
			'unban',
			'ban',
			'delete'
		]);
		expect(history[1]).toMatchObject({
			actor: fa.shortname,
			detail: { from: 'moderator', to: 'member' }
		});
		// a member reads none of it (bob's own sessions ended with the ban)
		useClient(alice.token);
		expect(await memberLog(bob.shortname)).toEqual([]);
		expect(await memberLog(alice.shortname)).toEqual([]);
	});
});

describe('custom-role moderators (Moderate power)', () => {
	const KEY = 'rlogmod01';
	let scoped: U;

	it('append their actions in their own categories, and read nothing', async () => {
		const role = await putCustomRole({
			key: KEY,
			name: { en: 'Log mods', ar: 'Log mods' },
			powers: { general: 'moderate' }
		} as never);
		scoped = await user('itlogcr', [...MEMBER, role]);
		// the app's own write, after the action (the session's actor is the role's holder)
		const sn = await thread(alice.token, 'pub', 'general', 'Scoped pin');
		const t = toThread((await list(admin, '/c/pub/general', true)).find((x) => x.shortname === sn));
		useClient(scoped.token);
		await setPinned(t, true);
		const mine = (await logged()).filter((e: any) => e.owner === scoped.shortname);
		expect(mine.map((e: any) => [e.action, e.title, e.category, e.private])).toEqual([
			['pin', 'Scoped pin', 'general', false]
		]);
		// only their categories, never a private entry, no ACL
		ok(
			await mk(
				scoped.token,
				'content',
				'modlog',
				'auto',
				entry({ action: 'pin', category: 'general' })
			),
			'own category'
		);
		refused(
			await mk(
				scoped.token,
				'content',
				'modlog',
				'auto',
				entry({ action: 'pin', category: 'lounge' })
			)
		);
		// only the actions Moderate takes: never the queue's, trust, warnings or suspensions
		for (const action of ['trust_due', 'trust', 'approve', 'reject', 'warn', 'suspend', 'role'])
			refused(
				await mk(
					scoped.token,
					'content',
					'modlog',
					'auto',
					entry({ action, member: scoped.shortname, category: 'general' })
				)
			);
		for (const action of ['unpin', 'lock', 'unlock', 'move', 'delete', 'report_resolved'])
			ok(
				await mk(scoped.token, 'content', 'modlog', 'auto', entry({ action, category: 'general' })),
				action
			);
		refused(
			await mk(
				scoped.token,
				'content',
				'modlog',
				'auto',
				entry({ action: 'pin', category: 'general', private: true })
			)
		);
		refused(
			await mk(scoped.token, 'content', 'modlog', 'auto', {
				...entry({ action: 'pin', category: 'general' }),
				acl: [{ user_shortname: mod.shortname, denied: ['view'] }]
			})
		);
		// no read: not the list, not an entry by name, not even its own
		expect(await list(scoped.token, '/modlog')).toEqual([]);
		const own = (await list(admin, '/modlog', true)).find(
			(r) => r.attributes.owner_shortname === scoped.shortname
		);
		expect((await api(scoped.token).entry(`content/${SPACE}/modlog/${own.shortname}`)).status).toBe(
			'failed'
		);
		const secret = await mk(
			fa.token,
			'content',
			'modlog',
			'auto',
			entry({ action: 'pin', private: true, category: 'general' })
		);
		ok(secret);
		expect(
			(await api(scoped.token).entry(`content/${SPACE}/modlog/${secret.records[0].shortname}`))
				.status
		).toBe('failed');
		// nor change or remove one
		refused(
			await req(
				scoped.token,
				'update',
				'content',
				'modlog',
				own.shortname,
				entry({ action: 'pin', category: 'general', reason: 'x' })
			)
		);
		refused(await req(scoped.token, 'delete', 'content', 'modlog', own.shortname));
	});

	it('Update forum’s custom roles step gives an older custom role the log grant', async () => {
		const p = (power: 'log') => customPermissionName(SPACE, KEY, power);
		const role = customRoleName(SPACE, KEY);
		// an older forum: the role's records from before the log
		const before = await api(admin).entry(`role/${MGMT}/roles/${role}`);
		ok(
			await req(
				admin,
				'update',
				'role',
				'roles',
				role,
				{ permissions: before.permissions.filter((x: string) => x !== p('log')) },
				MGMT
			)
		);
		ok(await req(admin, 'delete', 'permission', 'permissions', p('log'), {}, MGMT));
		refused(
			await mk(
				scoped.token,
				'content',
				'modlog',
				'auto',
				entry({ action: 'pin', category: 'general' })
			),
			'before'
		);
		// the definition the forum keeps, applied, as Apply leaves it
		useClient(admin);
		await updateSettings((st) => ({
			...st,
			custom_roles: [
				{
					key: KEY,
					name: { en: 'Log mods', ar: 'Log mods' },
					description: {},
					powers: { general: 'moderate' },
					applied: { general: 'moderate' }
				}
			]
		}));
		const res = await repairRoles(selfOps);
		expect(res.failed).toEqual([]);
		expect((await api(admin).entry(`role/${MGMT}/roles/${role}`)).permissions).toContain(p('log'));
		expect((await api(admin).entry(`permission/${MGMT}/permissions/${p('log')}`)).actions).toEqual([
			'create'
		]);
		ok(
			await mk(
				scoped.token,
				'content',
				'modlog',
				'auto',
				entry({ action: 'pin', category: 'general' })
			),
			'after'
		);
	});

	it('Update forum narrows an older log grant to the actions the role takes', async () => {
		const p = customPermissionName(SPACE, KEY, 'log');
		const selfDue = entry({ action: 'trust_due', member: scoped.shortname, category: 'general' });
		// the grant as first shipped: its categories, never private, any action
		ok(
			await req(
				admin,
				'update',
				'permission',
				'permissions',
				p,
				{ filter_fields_values: '@payload.body.private:false @payload.body.category:general' },
				MGMT
			)
		);
		ok(await mk(scoped.token, 'content', 'modlog', 'auto', selfDue), 'before');
		useClient(admin);
		expect((await repairRoles(selfOps)).failed).toEqual([]);
		expect(
			(await api(admin).entry(`permission/${MGMT}/permissions/${p}`)).filter_fields_values
		).toContain('@payload.body.action:pin|unpin|lock|unlock|move|delete|report_resolved');
		refused(await mk(scoped.token, 'content', 'modlog', 'auto', selfDue));
		ok(
			await mk(
				scoped.token,
				'content',
				'modlog',
				'auto',
				entry({ action: 'lock', category: 'general' })
			),
			'lock after'
		);
	});
});

describe('Update forum', () => {
	it('brings the log and notes to a forum installed without them', async () => {
		const p = (n: string) => `${SPACE}_${n}`;
		// back to a forum from before the log: no marker, folders, schemas, grants or role entries
		ok(await req(admin, 'delete', 'content', 'settings', 'modlog_ready'));
		for (const r of buildRoles(SPACE).filter(
			(x) => x.shortname === p('moderator') || x.shortname === p('admin')
		))
			ok(
				await req(
					admin,
					'update',
					'role',
					'roles',
					r.shortname,
					{
						permissions: r.permissions.filter(
							(x) => !/_(mod|admin)_log$|_mod_notes(_own)?$/.test(x)
						)
					},
					MGMT
				)
			);
		for (const n of ['mod_log', 'admin_log', 'mod_notes', 'mod_notes_own'])
			ok(await req(admin, 'delete', 'permission', 'permissions', p(n), {}, MGMT), n);
		useClient(mod.token);
		expect(await probeModLog()).toBe('needs_update');
		// a moderator's action still works; its log write is quietly refused
		const sn = await thread(alice.token, 'pub', 'general', 'Before the update');
		const t = toThread((await list(admin, '/c/pub/general', true)).find((x) => x.shortname === sn));
		await setPinned(t, true);
		expect((await logged()).some((e: any) => e.title === 'Before the update')).toBe(false);

		useClient(admin);
		const states = new Map<string, string>();
		await runInstall(await updateInput(SPACE), (id, s) => {
			if (s !== 'running') states.set(id, s);
		});
		expect(states.get('modlog')).toBe('created');
		expect(states.get('permissions')).toBe('created');
		for (const n of ['mod_log', 'admin_log', 'mod_notes', 'mod_notes_own'])
			expect((await api(admin).entry(`permission/${MGMT}/permissions/${p(n)}`)).shortname).toBe(
				p(n)
			);
		const want = buildPermissions(SPACE).find((x) => x.shortname === p('mod_log'))!;
		expect(
			(await api(admin).entry(`permission/${MGMT}/permissions/${p('mod_log')}`))
				.filter_fields_values
		).toBe(want.filter_fields_values);
		useClient(mod.token);
		expect(await probeModLog()).toBe('ready');
		await setPinned(t, false);
		expect(
			(await logged()).some((e: any) => e.title === 'Before the update' && e.action === 'unpin')
		).toBe(true);
	});
});
