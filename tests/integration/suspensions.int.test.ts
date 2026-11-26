/* eslint-disable @typescript-eslint/no-explicit-any */
// Warnings and suspensions (feature 7; moderation probe §1–4, §7), against the live dmart. The
// enforcement is dmart's: a suspended member's own token, the same one it had before, is refused
// every write (post, reply, react, vote, edit, report, notify, profile) and keeps its reads and
// its own private folders; a moderator can't suspend (dmart refuses it any account write); a
// lift gives back exactly the forum roles taken off. The app's services write the record first,
// log, notify, and the expiry sweep lifts what has ended. "Update forum" brings it all to a
// forum without it.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// the acting staff member (the notices' actor; never the account acted on)
const me = vi.hoisted(() => ({
	session: {
		user: null as { shortname: string } | null,
		access: { canModerate: () => true }
	}
}));
vi.mock('$lib/state/session.svelte', () => me);
// a role write that reaches dmart but whose answer is lost (the write landed; the caller saw a
// failure): armed per test, it fires once
const fault = vi.hoisted(() => ({ afterUserWrite: false }));
vi.mock('$lib/dmart/client', async (importOriginal) => {
	const m = await importOriginal<typeof import('$lib/dmart/client')>();
	return {
		...m,
		update: async (...args: Parameters<typeof m.update>) => {
			await m.update(...args);
			if (fault.afterUserWrite && args[0] === 'user') {
				fault.afterUserWrite = false;
				throw new Error('the answer was lost');
			}
		}
	};
});
vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});
import { forumAccounts, listForumUsers, setForumRoles } from '$lib/forum/admin/users';
import { eventsPage, listRsvps } from '$lib/forum/events';
import { membersPage } from '$lib/forum/members';
import { storedEvent } from '$lib/model/event';
import { listLog, memberLog } from '$lib/forum/modlog';
import {
	getSuspension,
	liftSuspension,
	listSuspensions,
	probeSuspensions,
	suspendMember,
	sweepExpired,
	warnMember
} from '$lib/forum/suspensions';
import { buildPermissions, buildRoles, rolesForForumRole } from '$lib/model/permissions';
import { runInstall, updateInput } from '$lib/setup/installer';
import {
	SPACE,
	content,
	failure,
	freshForum,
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
import { adminToken, api, grantRoles, login, registerUser, tokenOf } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
const MGMT = 'management';
const MEMBER = rolesForForumRole(SPACE, 'member');
const MODERATOR = rolesForForumRole(SPACE, 'moderator');
const ADMIN = rolesForForumRole(SPACE, 'admin');
const SUSPENDED = `${SPACE}_suspended`;

let admin: string;
let fa: U, mod: U, sam: U, tom: U, kim: U;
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
	expect(res.status, `expected a refusal: ${what}`).toBe('failed');
	expect(
		[401, 220, 404].includes(failure(res).code as number),
		`${what} ${JSON.stringify(failure(res))}`
	).toBe(true);
};
const rolesOf = async (name: string) =>
	(await api(admin).entry(`user/${MGMT}/users/${name}`)).roles as string[];
const inbox = async (u: U) =>
	(await list(admin, `/notifications/${u.shortname}`, true)).map((r) => r.attributes.payload.body);
const in1h = () => Date.now() + 60 * 60 * 1000;
/** Acts as `u`: the client's token and the session's user. */
function as(u: U): void {
	useClient(u.token);
	me.session.user = { shortname: u.shortname };
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[fa, mod, sam, tom, kim] = await Promise.all([
		user('itsusfa', ADMIN),
		user('itsusm', MODERATOR),
		user('itsuss', MEMBER),
		user('itsust', MEMBER),
		user('itsusk', MEMBER)
	]);
}, 120_000);

afterAll(async () => {
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, MGMT);
});

describe('a suspended member, through dmart', () => {
	let t: string;
	let r: string;

	it('is suspended by an admin: the record first, then the roles; it is warned of both', async () => {
		t = await thread(sam.token, 'pub', 'general', 'Before the suspension');
		r = await reply(tom.token, `c/pub/general/${t}`, 'a reply sam will want to react to');
		ok(await reaction(sam.token, sam.shortname, `c/pub/general/${t}`, 'like'), 'react before');
		as(fa);
		const until = in1h();
		await suspendMember(sam.shortname, until, 'Spamming links', []);
		expect(await rolesOf(sam.shortname)).toEqual([SUSPENDED]);
		const rec = await getSuspension(sam.shortname);
		expect(rec).toMatchObject({ until, reason: 'Spamming links', roles: MEMBER });
		expect((await inbox(sam)).find((n: any) => n.action === 'suspended')).toMatchObject({
			kind: 'moderation',
			excerpt: 'Spamming links',
			until
		});
		const [entry] = (await listLog({ action: 'suspend', member: sam.shortname })).items;
		expect(entry).toMatchObject({
			actor: fa.shortname,
			reason: 'Spamming links',
			detail: { until }
		});
	});

	it('is refused every write with the token it already had', async () => {
		const sub = `c/pub/general/${t}`;
		refused(
			await mk(
				sam.token,
				'content',
				'c/pub/general',
				'auto',
				content('thread_discussion', threadBody('x'))
			),
			'thread'
		);
		refused(
			await mk(
				sam.token,
				'content',
				'c/mem/lounge',
				'auto',
				content('thread_discussion', threadBody('x'))
			),
			'members-only thread'
		);
		refused(
			await mk(
				sam.token,
				'content',
				sub,
				'auto',
				content('reply', { body: 'r', quote_of: null, deleted: false })
			),
			'reply'
		);
		refused(await reaction(sam.token, sam.shortname, `${sub}/${r}`, 'love'), 'react');
		refused(await req(sam.token, 'delete', 'reaction', sub, `${sam.shortname}_like`), 'un-react');
		refused(
			await mk(sam.token, 'json', sub, `vote_${sam.shortname}`, {
				payload: { content_type: 'json', body: { options: ['a'] } }
			}),
			'vote'
		);
		refused(
			await req(sam.token, 'patch', 'content', 'c/pub/general', t, {
				payload: { content_type: 'json', body: { body: 'edited' } }
			}),
			'edit'
		);
		refused(
			await mk(
				sam.token,
				'content',
				'reports',
				'auto',
				content('report', {
					target: { subpath: sub, shortname: r },
					reason: 'spam',
					category: 'general',
					private: false
				})
			),
			'report'
		);
		refused(
			await mk(
				sam.token,
				'content',
				`notifications/${tom.shortname}`,
				'auto',
				content('notification', {
					kind: 'mention',
					actor: sam.shortname,
					target: { subpath: 'c/pub/general', shortname: t },
					excerpt: 'x',
					read: false
				})
			),
			'notify'
		);
		refused(
			await req(sam.token, 'patch', 'content', `profiles/${sam.shortname}`, 'profile', {
				payload: { content_type: 'json', body: { bio: 'buy now' } }
			}),
			'profile'
		);
		refused(
			await mk(
				sam.token,
				'content',
				`standing/${sam.shortname}`,
				'x',
				content('suspension', { until: 1, reason: 'x', roles: [] })
			),
			'own record'
		);
		// nothing changed
		expect(
			(await list(admin, '/c/pub/general', true)).filter(
				(x) => x.shortname !== t && x.attributes.owner_shortname === sam.shortname
			)
		).toEqual([]);
	});

	it('keeps reading, its own folders, its inbox, presence and its own record', async () => {
		expect((await list(sam.token, '/c/pub/general', true)).some((x) => x.shortname === t)).toBe(
			true
		);
		const lounge = await thread(tom.token, 'mem', 'lounge', 'members only');
		expect(
			(await api(sam.token).raw('GET', `/managed/entry/content/${SPACE}/c/mem/lounge/${lounge}`))
				.status
		).toBe(200);
		const now = new Date().toISOString();
		ok(
			await mk(
				sam.token,
				'content',
				`reads/${sam.shortname}`,
				'k1',
				content('read_record', { thread_subpath: `c/pub/general/${t}`, seen: 1, read_at: now })
			),
			'read mark'
		);
		ok(
			await mk(
				sam.token,
				'content',
				`follows/${sam.shortname}`,
				'k1',
				content('follow_record', {
					thread_subpath: `c/pub/general/${t}`,
					state: 'following',
					since: now
				})
			),
			'follow'
		);
		ok(
			await mk(
				sam.token,
				'content',
				`saved/${sam.shortname}`,
				'k1',
				content('saved_record', {
					post_subpath: 'c/pub/general',
					post_shortname: t,
					kind: 'thread',
					saved_at: now
				})
			),
			'save'
		);
		ok(
			await mk(
				sam.token,
				'content',
				`prefs/${sam.shortname}`,
				'mutes',
				content('mute_list', { members: [], categories: [] })
			),
			'mutes'
		);
		const notice = (await list(sam.token, `/notifications/${sam.shortname}`, true))[0];
		ok(
			await req(sam.token, 'patch', 'content', `notifications/${sam.shortname}`, notice.shortname, {
				payload: { content_type: 'json', body: { read: true } }
			}),
			'mark read'
		);
		ok(await mk(sam.token, 'content', `profiles/${sam.shortname}`, 'presence', {}), 'presence');
		ok(
			await req(sam.token, 'update', 'content', `profiles/${sam.shortname}`, 'presence', {
				is_active: true
			}),
			'heartbeat'
		);
		as(sam);
		expect((await getSuspension(sam.shortname))?.reason).toBe('Spamming links');
		expect(await getSuspension(tom.shortname)).toBeNull();
		expect(await listSuspensions()).toEqual([]);
	});

	it('stays in the forum admin’s reach: listed, refused a role change, banned and unbanned', async () => {
		as(fa);
		const page = await listForumUsers({ search: sam.shortname });
		expect(page.items.find((u) => u.shortname === sam.shortname)).toMatchObject({
			suspended: true,
			role: 'member'
		});
		await expect(setForumRoles(sam.shortname, 'moderator', [], [])).rejects.toMatchObject({
			type: 'suspended'
		});
		ok(
			await req(fa.token, 'update', 'user', 'users', sam.shortname, { is_active: false }, MGMT),
			'ban'
		);
		ok(
			await req(fa.token, 'update', 'user', 'users', sam.shortname, { is_active: true }, MGMT),
			'unban'
		);
		// a ban ends the account's sessions: sign in again
		sam.token = tokenOf(await login(sam.shortname, sam.password));
		expect(await rolesOf(sam.shortname)).toEqual([SUSPENDED]);
	});

	it('a moderator can warn, but not suspend or lift: dmart refuses it the account', async () => {
		as(mod);
		await warnMember(kim.shortname, 'Please stay on topic', {
			ref: { subpath: '/c/pub/general', shortname: t },
			title: 'Before the suspension'
		});
		expect((await inbox(kim)).find((n: any) => n.action === 'warned')).toMatchObject({
			excerpt: 'Please stay on topic',
			target: { shortname: t }
		});
		expect((await memberLog(kim.shortname))[0]).toMatchObject({
			action: 'warn',
			actor: mod.shortname,
			reason: 'Please stay on topic'
		});
		await expect(suspendMember(kim.shortname, in1h(), 'x', [])).rejects.toBeTruthy();
		refused(
			await req(mod.token, 'update', 'user', 'users', kim.shortname, { roles: [SUSPENDED] }, MGMT),
			'moderator role change'
		);
		expect(await rolesOf(kim.shortname)).toEqual(MEMBER);
		// a moderator reads who is suspended, never writes the record
		expect((await listSuspensions()).map((x) => x.user)).toEqual([
			kim.shortname === sam.shortname ? '' : sam.shortname
		]);
		refused(
			await req(mod.token, 'delete', 'content', `standing/${sam.shortname}`, 'suspension'),
			'moderator lift'
		);
		// members read no one else's record, nor the list
		as(tom);
		expect(await getSuspension(sam.shortname)).toBeNull();
		expect(await listSuspensions()).toEqual([]);
	});

	it('is lifted by an admin: the same token posts again at once', async () => {
		as(fa);
		await liftSuspension(sam.shortname, []);
		expect(await rolesOf(sam.shortname)).toEqual(MEMBER);
		expect(await getSuspension(sam.shortname)).toBeNull();
		ok(
			await mk(
				sam.token,
				'content',
				'c/pub/general',
				'auto',
				content('thread_discussion', threadBody('back'))
			),
			'posts again'
		);
		expect((await inbox(sam)).some((n: any) => n.action === 'unsuspended')).toBe(true);
		expect((await memberLog(sam.shortname)).map((e) => e.action).slice(0, 2)).toEqual([
			'unsuspend',
			'suspend'
		]);
	});
});

describe('exact restore and expiry', () => {
	it('gives a moderator back its ladder and custom role, and nothing the record adds', async () => {
		const cr = await putCustomRole({
			key: 'rsusp0001',
			name: { en: 'Helpers' },
			powers: { general: 'start' }
		} as any);
		await grantRoles(tom.shortname, [...MODERATOR, cr]);
		as(fa);
		await suspendMember(tom.shortname, in1h(), 'Cooling off', ['rsusp0001']);
		expect(await rolesOf(tom.shortname)).toEqual([SUSPENDED]);
		// a record tampered to name more (only admins write it; restore takes forum roles only)
		ok(
			await req(
				admin,
				'update',
				'content',
				`standing/${tom.shortname}`,
				'suspension',
				content('suspension', {
					until: in1h(),
					reason: 'x',
					roles: [...MODERATOR, cr, 'world', `${SPACE}_notifier`]
				})
			)
		);
		await liftSuspension(tom.shortname, ['rsusp0001']);
		expect([...(await rolesOf(tom.shortname))].sort()).toEqual([...MODERATOR, cr].sort());
		await grantRoles(tom.shortname, MEMBER);
	});

	it('the member tags bookkeeping leaves a suspended account alone', async () => {
		as(fa);
		await suspendMember(kim.shortname, in1h(), 'x', []);
		const { recalc } = await import('$lib/forum/admin/bookkeeping');
		expect((await recalc([kim.shortname])).failed).toEqual([]);
		expect(await rolesOf(kim.shortname)).toEqual([SUSPENDED]);
		await liftSuspension(kim.shortname, []);
	});

	it('the sweep lifts only what has ended', async () => {
		as(fa);
		await suspendMember(kim.shortname, Date.now() + 2000, 'short', []);
		await suspendMember(tom.shortname, in1h(), 'long', []);
		expect(await sweepExpired([], new Date())).toEqual([]);
		const lifted = await sweepExpired([], new Date(Date.now() + 5000));
		expect(lifted).toEqual([kim.shortname]);
		expect(await rolesOf(kim.shortname)).toEqual(MEMBER);
		expect(await rolesOf(tom.shortname)).toEqual([SUSPENDED]);
		expect((await memberLog(kim.shortname))[0]).toMatchObject({
			action: 'unsuspend',
			detail: { expired: true }
		});
		await liftSuspension(tom.shortname, []);
		expect(await forumAccounts([tom.shortname])).toBeTruthy();
	});

	it('lists suspensions by their end, soonest first, not by name or by when they were written', async () => {
		as(fa);
		const now = Date.now();
		// written kim, tom, sam; named kim < sam < tom; ending sam, tom, kim
		await suspendMember(kim.shortname, now + 3 * 3600_000, 'last to end', []);
		await suspendMember(tom.shortname, now + 2 * 3600_000, 'second', []);
		await suspendMember(sam.shortname, now + 1 * 3600_000, 'first to end', []);
		const ours = new Set([kim.shortname, tom.shortname, sam.shortname]);
		expect((await listSuspensions()).filter((s) => ours.has(s.user)).map((s) => s.user)).toEqual([
			sam.shortname,
			tom.shortname,
			kim.shortname
		]);
		for (const u of [kim, tom, sam]) await liftSuspension(u.shortname, []);
	});

	it('a role write that landed with its answer lost keeps the record, so the lift gives the roles back', async () => {
		as(fa);
		fault.afterUserWrite = true;
		await expect(suspendMember(tom.shortname, in1h(), 'lost answer', [])).rejects.toThrow(
			'the answer was lost'
		);
		expect(await rolesOf(tom.shortname)).toEqual([SUSPENDED]);
		expect(await getSuspension(tom.shortname)).toMatchObject({ roles: MEMBER });
		await liftSuspension(tom.shortname, []);
		expect(await rolesOf(tom.shortname)).toEqual(MEMBER);
	});

	it('an expired lift reads the end again: one not over yet stays', async () => {
		as(fa);
		await suspendMember(kim.shortname, in1h(), 'still on', []);
		expect(await liftSuspension(kim.shortname, [], { expired: true })).toBe(false);
		expect(await rolesOf(kim.shortname)).toEqual([SUSPENDED]);
		expect(await getSuspension(kim.shortname)).toMatchObject({ reason: 'still on' });
		expect(await liftSuspension(kim.shortname, [])).toBe(true);
		expect(await rolesOf(kim.shortname)).toEqual(MEMBER);
	});
});

describe('a suspension whose record is gone', () => {
	it('is refused a lift and a re-suspension; setting its roles on the users page ends it', async () => {
		as(fa);
		await suspendMember(kim.shortname, in1h(), 'record will vanish', []);
		ok(
			await req(admin, 'delete', 'content', `standing/${kim.shortname}`, 'suspension'),
			'record gone'
		);
		await expect(liftSuspension(kim.shortname, [])).rejects.toMatchObject({
			type: 'record_missing'
		});
		await expect(suspendMember(kim.shortname, in1h(), 'again', [])).rejects.toMatchObject({
			type: 'record_missing'
		});
		expect(await rolesOf(kim.shortname)).toEqual([SUSPENDED]);
		await setForumRoles(kim.shortname, 'member', [], []);
		expect(await rolesOf(kim.shortname)).toEqual(MEMBER);
	});

	it('while the record is there, the users page may not change the roles', async () => {
		as(fa);
		await suspendMember(kim.shortname, in1h(), 'held', []);
		await expect(setForumRoles(kim.shortname, 'moderator', [], [])).rejects.toMatchObject({
			type: 'suspended'
		});
		await liftSuspension(kim.shortname, []);
		expect(await rolesOf(kim.shortname)).toEqual(MEMBER);
	});
});

describe('with the merged features (events, members directory)', () => {
	it('a suspended member reads events, RSVPs and the members directory, and may not RSVP', async () => {
		const start = Date.now() + 3 * 86_400_000;
		const event = storedEvent({ start, end: null, tz: 'UTC', location: 'Hall', link: null });
		const made = await mk(
			tom.token,
			'content',
			'c/pub/general',
			'auto',
			content('thread_discussion', { ...threadBody('Picnic'), event })
		);
		ok(made, 'event thread');
		const t = made.records[0].shortname;
		const at = `c/pub/general/${t}`;
		const rsvp = (answer: string) => ({
			payload: { content_type: 'json', body: { rsvp: answer } }
		});
		ok(await mk(tom.token, 'json', at, 'rsvp_tom1', rsvp('going')), 'member RSVP');
		ok(await mk(sam.token, 'json', at, 'rsvp_sam1', rsvp('maybe')), 'sam RSVPs before');
		// a profile the members directory lists (the app makes one at a first sign-in)
		ok(
			await mk(
				tom.token,
				'content',
				`profiles/${tom.shortname}`,
				'profile',
				content('profile', { displayname: 'Tom', bio: '' })
			),
			'profile'
		);
		as(fa);
		await suspendMember(sam.shortname, in1h(), 'Events check', []);

		as(sam);
		// the /events page, a thread's RSVPs and the members page read as before
		const page = await eventsPage(['/c/pub', '/c/mem'], { tab: 'upcoming' });
		expect(page.items.map((x) => x.shortname)).toContain(t);
		expect(
			(await listRsvps({ subpath: '/c/pub/general', shortname: t })).map((r) => r.owner).sort()
		).toEqual([sam.shortname, tom.shortname].sort());
		expect((await membersPage({ sort: 'newest' })).rows.map((r) => r.user)).toContain(
			tom.shortname
		);
		// no RSVP: not a new one, not a change, not a withdrawal
		refused(await mk(sam.token, 'json', at, 'rsvp_sam2', rsvp('going')), 'new RSVP');
		refused(await req(sam.token, 'update', 'json', at, 'rsvp_sam1', rsvp('going')), 'changed RSVP');
		refused(await req(sam.token, 'delete', 'json', at, 'rsvp_sam1'), 'withdrawn RSVP');
		// nor the event itself on its own thread
		refused(
			await req(sam.token, 'patch', 'content', 'c/pub/general', t, {
				payload: { content_type: 'json', body: { event: null } }
			}),
			'event edit'
		);
		as(fa);
		await liftSuspension(sam.shortname, []);
	});
});

describe('Update forum', () => {
	it('brings suspensions to a forum installed without them', async () => {
		const p = (n: string) => `${SPACE}_${n}`;
		ok(await req(admin, 'delete', 'content', 'settings', 'suspensions_ready'));
		ok(await req(admin, 'delete', 'role', 'roles', SUSPENDED, {}, MGMT), 'role');
		for (const n of ['suspended_presence', 'suspended_standing', 'mod_standing'])
			ok(await req(admin, 'delete', 'permission', 'permissions', p(n), {}, MGMT), n);
		const users = buildPermissions(SPACE).find((x) => x.shortname === p('admin_users'))!;
		ok(
			await req(
				admin,
				'update',
				'permission',
				'permissions',
				p('admin_users'),
				{ filter_fields_values: `@roles:${SPACE}_member` },
				MGMT
			)
		);
		as(sam);
		expect(await probeSuspensions()).toBe('needs_update');
		as(fa);
		// before the update: dmart refuses the swap (the forum admin's row filter), nothing written
		await expect(suspendMember(sam.shortname, in1h(), 'x', [])).rejects.toBeTruthy();
		expect(await rolesOf(sam.shortname)).toEqual(MEMBER);

		useClient(admin);
		await runInstall(await updateInput(SPACE), () => {});
		const role = await api(admin).entry(`role/${MGMT}/roles/${SUSPENDED}`);
		expect(role.permissions).toEqual(
			buildRoles(SPACE).find((r) => r.shortname === SUSPENDED)!.permissions
		);
		expect(
			(await api(admin).entry(`permission/${MGMT}/permissions/${p('admin_users')}`))
				.filter_fields_values
		).toBe(users.filter_fields_values);
		as(sam);
		expect(await probeSuspensions()).toBe('ready');
		as(fa);
		await suspendMember(sam.shortname, in1h(), 'after the update', []);
		expect(await rolesOf(sam.shortname)).toEqual([SUSPENDED]);
		await liftSuspension(sam.shortname, []);
	});
});
