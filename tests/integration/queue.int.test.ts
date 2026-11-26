/* eslint-disable @typescript-eslint/no-explicit-any */
// The approval queue (feature 8; moderation probe §5), against the live dmart. With the queue off,
// nothing changes: members post as before. Turned on (as the dmart global admin, as the admin's
// settings card does through the server-admin prompt), every member the forum had is trusted and
// posts directly; a newcomer's direct posts are refused, and its waiting posts are readable only
// by it and staff; it can't approve its own; staff approve (the move keeps author, uuid and date)
// or reject; enough approvals trust it. "Update forum" keeps a queue that is on, and brings the
// queue to a forum without it.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const me = vi.hoisted(() => ({
	session: {
		user: null as { shortname: string } | null,
		access: { canModerate: () => true }
	}
}));
vi.mock('$lib/state/session.svelte', () => me);
vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});
import { selfOps, type DmartOps } from '$lib/dmart/client';
import { currentSettings, updateSettings } from '$lib/forum/admin/settingsAdmin';
import { eventsPage, listRsvps } from '$lib/forum/events';
import { membersPage } from '$lib/forum/members';
import { memberLog } from '$lib/forum/modlog';
import {
	ApproveError,
	applyQueue,
	approve,
	listWaiting,
	myWaiting,
	probeQueue,
	queueSetting,
	reject,
	removeMalformed,
	sweepTrustDue,
	trustEveryone,
	writeMemberRole,
	type QueueSave
} from '$lib/forum/queue';
import { storedEvent } from '$lib/model/event';
import { buildRoles, rolesForForumRole } from '$lib/model/permissions';
import type { Category } from '$lib/model/types';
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
	req,
	thread,
	threadBody,
	useClient
} from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
const MGMT = 'management';
const MEMBER = rolesForForumRole(SPACE, 'member');
const MODERATOR = rolesForForumRole(SPACE, 'moderator');
const ADMIN = rolesForForumRole(SPACE, 'admin');
const TRUSTED = `${SPACE}_trusted`;

let admin: string;
let fa: U, mod: U, old: U, other: U, nu: U, nu2: U;
const everyone: string[] = [];
const cats = ittestInput().categories;
const general = cats.find((c) => c.key === 'general')! as Category;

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
const reply = (text: string) => content('reply', { body: text, quote_of: null, deleted: false });
function as(u: U): void {
	useClient(u.token);
	me.session.user = { shortname: u.shortname };
}
const moveReq = (token: string, from: string, sn: string, to: string) =>
	api(token).request({
		request_type: 'move',
		space_name: SPACE,
		records: [
			{
				resource_type: 'content',
				subpath: from,
				shortname: sn,
				attributes: { src_subpath: from, src_shortname: sn, dest_subpath: to, dest_shortname: sn }
			}
		]
	});
const known: string[] = [];
const opts = (isAdmin: boolean, posts = 1) => ({
	category: general,
	canModerate: () => true,
	posts,
	isAdmin,
	known
});

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[fa, mod, old, other] = await Promise.all([
		user('itqfa', ADMIN),
		user('itqm', MODERATOR),
		user('itqold', MEMBER),
		user('itqo', MEMBER)
	]);
}, 120_000);

afterAll(async () => {
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, MGMT);
});

describe('with the queue off (the default)', () => {
	it('nothing changes: a member posts threads and replies directly, as before', async () => {
		useClient(old.token);
		expect(await probeQueue()).toBe('ready');
		const member = await api(admin).entry(`role/${MGMT}/roles/${SPACE}_member`);
		expect(member.permissions).toEqual(
			buildRoles(SPACE).find((r) => r.shortname === `${SPACE}_member`)!.permissions
		);
		expect(member.permissions).toEqual(
			expect.arrayContaining([`${SPACE}_member_post`, `${SPACE}_member_reply`])
		);
		const t = await thread(old.token, 'pub', 'general', 'queue off');
		ok(await mk(old.token, 'content', `c/pub/general/${t}`, 'auto', reply('a reply')), 'reply');
		ok(
			await mk(
				other.token,
				'content',
				'c/mem/lounge',
				'auto',
				content('thread_discussion', threadBody('members'))
			),
			'members-only thread'
		);
	});
});

describe('with the queue on', () => {
	it('turning it on trusts every member first, then the member role stops creating posts', async () => {
		useClient(admin);
		me.session.user = { shortname: 'dmart' };
		expect(await trustEveryone(selfOps)).toBeGreaterThanOrEqual(4);
		await writeMemberRole(selfOps, true);
		await updateSettings((s) => ({
			...s,
			features: { ...s.features, review_new: true, review_posts: 2 }
		}));
		for (const u of [fa, mod, old, other]) expect(await rolesOf(u.shortname)).toContain(TRUSTED);
		// members from before post directly, staff too
		ok(
			await mk(
				old.token,
				'content',
				'c/pub/general',
				'auto',
				content('thread_discussion', threadBody('old timer'))
			),
			'old'
		);
		ok(
			await mk(
				mod.token,
				'content',
				'c/pub/general',
				'auto',
				content('thread_discussion', threadBody('mod'))
			),
			'mod'
		);
		// a newcomer (signed up now, member role only)
		nu = await user('itqnu', MEMBER);
		nu2 = await user('itqnu2', MEMBER);
		refused(
			await mk(
				nu.token,
				'content',
				'c/pub/general',
				'auto',
				content('thread_discussion', threadBody('direct'))
			),
			'newcomer thread'
		);
		const t = await thread(old.token, 'pub', 'general', 'host');
		refused(
			await mk(nu.token, 'content', `c/pub/general/${t}`, 'auto', reply('direct')),
			'newcomer reply'
		);
		ok(
			await mk(nu.token, 'reaction', `c/pub/general/${t}`, `${nu.shortname}_like`, {
				payload: { content_type: 'json', body: { kind: 'like' } }
			}),
			'newcomer reacts'
		);
	});

	it('a waiting post is read by its author and staff only; its author can’t approve it', async () => {
		const res = await mk(
			nu.token,
			'content',
			`pending/${nu.shortname}/general`,
			'auto',
			content('thread_discussion', threadBody('Waiting thread'))
		);
		ok(res, 'waiting thread');
		const sn = res.records[0].shortname;
		as(nu);
		expect((await myWaiting(nu.shortname, 'general', null)).map((w) => w.title)).toEqual([
			'Waiting thread'
		]);
		for (const token of [other.token, nu2.token, undefined]) {
			expect(await list(token, '/pending')).toEqual([]);
			expect(
				(await api(token).entry(`content/${SPACE}/pending/${nu.shortname}/general/${sn}`)).status ??
					'read'
			).toBe('failed');
		}
		refused(
			await moveReq(nu.token, `pending/${nu.shortname}/general`, sn, 'c/pub/general'),
			'self-approval'
		);
		refused(
			await mk(
				nu.token,
				'content',
				`pending/${other.shortname}/general`,
				'auto',
				content('thread_discussion', threadBody('x'))
			),
			'someone else’s folder'
		);
		as(mod);
		const queue = await listWaiting();
		expect(queue.items.map((w) => [w.author, w.kind, w.title])).toEqual([
			[nu.shortname, 'thread', 'Waiting thread']
		]);
	});

	it('a moderator approves: the post moves into place with its author, uuid and date; ready to trust is logged', async () => {
		as(mod);
		const [w] = (await listWaiting()).items;
		const before = await api(admin).entry(`content/${SPACE}/${w.ref.subpath}/${w.ref.shortname}`);
		// a lock its author holds does not stop the review (mod_pending's unlock)
		ok(
			await (
				await api(nu.token).raw(
					'PUT',
					`/managed/lock/content/${SPACE}/${w.ref.subpath.replace(/^\//, '')}/${w.shortname}`
				)
			).json(),
			'author locks'
		);
		const res = await approve(w, opts(false, 1));
		expect(res.ref).toEqual({ subpath: '/c/pub/general', shortname: w.shortname });
		expect(res.trusted).toBe('due');
		const after = await api(admin).entry(`content/${SPACE}/c/pub/general/${w.shortname}`);
		expect({ uuid: after.uuid, owner: after.owner_shortname, created: after.created_at }).toEqual({
			uuid: before.uuid,
			owner: nu.shortname,
			created: before.created_at
		});
		expect(
			(await list(other.token, '/c/pub/general', true)).some((r) => r.shortname === w.shortname)
		).toBe(true);
		const inbox = (await list(admin, `/notifications/${nu.shortname}`, true)).map(
			(r) => r.attributes.payload.body
		);
		expect(inbox).toEqual([
			expect.objectContaining({ kind: 'moderation', action: 'approved', excerpt: 'Waiting thread' })
		]);
		expect((await memberLog(nu.shortname)).map((e) => e.action)).toEqual(['approve']);
		// moderators can't change roles: the trust waits for an admin's browser
		expect(await rolesOf(nu.shortname)).not.toContain(TRUSTED);
		as(fa);
		expect(await sweepTrustDue(known, 1)).toEqual([nu.shortname]);
		expect(await rolesOf(nu.shortname)).toContain(TRUSTED);
		ok(
			await mk(
				nu.token,
				'content',
				'c/pub/general',
				'auto',
				content('thread_discussion', threadBody('trusted now'))
			),
			'posts directly'
		);
	});

	it('a moderator’s forged log entries trust nobody: trust rests on live posts', async () => {
		const sock = await user('itqsock', MEMBER);
		const sock2 = await user('itqsock2', MEMBER);
		// a moderator writes the log entries the app would, with no post behind them
		for (const action of ['approve', 'approve', 'trust_due'])
			ok(
				await mk(
					mod.token,
					'content',
					'modlog',
					'auto',
					content('mod_log', { action, member: sock.shortname, private: false })
				),
				`forged ${action}`
			);
		as(fa);
		expect(await sweepTrustDue(known, 2)).toEqual([]);
		expect(await rolesOf(sock.shortname)).not.toContain(TRUSTED);
		// an admin approving one real post, a forged approval beside it: one live post of two
		ok(
			await mk(
				mod.token,
				'content',
				'modlog',
				'auto',
				content('mod_log', { action: 'approve', member: sock2.shortname, private: false })
			),
			'forged approve'
		);
		const res = await mk(
			sock2.token,
			'content',
			`pending/${sock2.shortname}/general`,
			'auto',
			content('thread_discussion', threadBody('one real post'))
		);
		ok(res);
		const [w] = (await listWaiting()).items.filter((x) => x.author === sock2.shortname);
		expect((await approve(w, opts(true, 2))).trusted).toBe(false);
		expect(await rolesOf(sock2.shortname)).not.toContain(TRUSTED);
	});

	it('a flood of records the queue can’t publish never hides a real post; staff delete them', async () => {
		const junk = await user('itqjunk', MEMBER);
		const nuR = await user('itqreal', MEMBER);
		const mine = `pending/${junk.shortname}`;
		// a thread schema in the wrong place, 55 times, then other shapes the app never writes
		for (let i = 0; i < 55; i++)
			ok(
				await mk(
					junk.token,
					'content',
					mine,
					'auto',
					content('thread_discussion', threadBody(`j${i}`))
				),
				`junk ${i}`
			);
		ok(
			await mk(
				junk.token,
				'content',
				`${mine}/general/t/a/b`,
				'auto',
				content('thread_discussion', threadBody('deep'))
			),
			'too deep'
		);
		ok(
			await mk(junk.token, 'content', `${mine}/general`, 'auto', {
				payload: { content_type: 'json', body: threadBody('no schema') }
			}),
			'no schema'
		);
		const real = await mk(
			nuR.token,
			'content',
			`pending/${nuR.shortname}/general`,
			'auto',
			content('thread_discussion', threadBody('A real question'))
		);
		ok(real, 'real post');
		as(mod);
		const list1 = await listWaiting();
		expect(list1.items.filter((w) => w.author === nuR.shortname).map((w) => w.title)).toEqual([
			'A real question'
		]);
		const bad = list1.malformed.filter((w) => w.author === junk.shortname);
		expect(bad).toHaveLength(57);
		expect(new Set(bad.map((w) => w.problem))).toEqual(new Set(['place', 'schema']));
		await expect(approve(bad[0], opts(false))).rejects.toMatchObject({ reason: 'malformed' });
		// the junk goes, the real post stays and is approved as any other
		await removeMalformed(bad);
		expect(await list(admin, `/${mine}`)).toEqual([]);
		const list2 = await listWaiting();
		expect(list2.malformed.filter((w) => w.author === junk.shortname)).toEqual([]);
		const [w] = list2.items.filter((x) => x.author === nuR.shortname);
		expect((await approve(w, opts(false, 9))).ref.subpath).toBe('/c/pub/general');
		const removed = (await memberLog(junk.shortname)).find((e) => e.action === 'reject');
		expect(removed).toMatchObject({ actor: mod.shortname, detail: { malformed: 57 } });
		// the author's own view never lists what isn't a post
		ok(
			await mk(junk.token, 'content', `${mine}/general`, 'auto', {
				payload: { content_type: 'json', body: threadBody('again') }
			})
		);
		as(junk);
		expect(await myWaiting(junk.shortname, 'general', null)).toEqual([]);
	});

	it('a custom role’s Moderate can’t make its holder trusted, whatever it writes or posts', async () => {
		const KEY = 'rqselftr1';
		const role = await putCustomRole({
			key: KEY,
			name: { en: 'Scoped', ar: 'Scoped' },
			powers: { general: 'moderate' }
		} as never);
		const holder = await user('itqself', [...MEMBER, role]);
		// its own "ready to be trusted" entry: refused (it logs only what Moderate does)
		refused(
			await mk(
				holder.token,
				'content',
				'modlog',
				'auto',
				content('mod_log', {
					action: 'trust_due',
					member: holder.shortname,
					category: 'general',
					private: false
				})
			),
			'self-nomination'
		);
		// its role posts directly in its category: live posts of its own
		for (const t of ['one', 'two'])
			ok(
				await mk(
					holder.token,
					'content',
					'c/pub/general',
					'auto',
					content('thread_discussion', threadBody(`direct ${t}`))
				),
				`direct ${t}`
			);
		// an entry for it from someone who isn't built-in staff (the dmart administrator here)
		ok(
			await mk(
				admin,
				'content',
				'modlog',
				'auto',
				content('mod_log', { action: 'trust_due', member: holder.shortname, private: false })
			),
			'outsider entry'
		);
		as(fa);
		expect(await sweepTrustDue([KEY], 2)).not.toContain(holder.shortname);
		expect(await rolesOf(holder.shortname)).not.toContain(TRUSTED);
		// a built-in moderator's entry is heeded (with the live posts there)
		ok(
			await mk(
				mod.token,
				'content',
				'modlog',
				'auto',
				content('mod_log', { action: 'trust_due', member: holder.shortname, private: false })
			),
			'moderator entry'
		);
		expect(await sweepTrustDue([KEY], 2)).toContain(holder.shortname);
		expect(await rolesOf(holder.shortname)).toContain(TRUSTED);
	});

	it('a waiting post may use only the post types’ thread schemas and replies', async () => {
		const nu8 = await user('itqnu8', MEMBER);
		const at = `pending/${nu8.shortname}/general`;
		refused(
			await mk(nu8.token, 'content', at, 'auto', content('profile', { displayname: 'x', bio: '' })),
			'profile schema'
		);
		refused(
			await mk(nu8.token, 'content', at, 'auto', content('mod_note', { body: 'x' })),
			'mod_note schema'
		);
		refused(
			await mk(
				nu8.token,
				'content',
				at,
				'auto',
				content('notification', {
					kind: 'mention',
					actor: 'x',
					target: { subpath: 'x', shortname: 'x' }
				})
			),
			'notification schema'
		);
		ok(
			await mk(
				nu8.token,
				'content',
				at,
				'auto',
				content('thread_question', threadBody('a question'))
			),
			'thread schema'
		);
		ok(await mk(nu8.token, 'content', `${at}/t1`, 'auto', reply('a reply')), 'reply schema');
		// a record without a schema is no post: the queue never offers it
		ok(await mk(nu8.token, 'content', at, 'noschema', {}), 'no schema');
		as(mod);
		const mine = (await listWaiting()).items.filter((w) => w.author === nu8.shortname);
		expect(mine.map((w) => w.schema).sort()).toEqual(['reply', 'thread_question']);
	});

	it('an approved reply alerts the thread owner and the mentioned; a changed one is refused until seen again', async () => {
		const nu9 = await user('itqnu9', MEMBER);
		ok(
			await mk(
				other.token,
				'content',
				`profiles/${other.shortname}`,
				'profile',
				content('profile', { displayname: 'Other', bio: '' })
			),
			'profile'
		);
		const host = await thread(old.token, 'pub', 'general', 'alerts host');
		const at = `pending/${nu9.shortname}/general/${host}`;
		const made = await mk(nu9.token, 'content', at, 'auto', reply(`thanks @${other.shortname}`));
		ok(made);
		as(mod);
		let [w] = (await listWaiting()).items.filter((x) => x.author === nu9.shortname);
		// its author edits it after the reviewer opened it: refused, nothing moved
		ok(
			await req(nu9.token, 'patch', 'content', at, w.shortname, {
				payload: { content_type: 'json', body: { body: 'edited @x' } }
			}),
			'author edit'
		);
		await expect(approve(w, opts(false, 9))).rejects.toMatchObject({ reason: 'changed' });
		expect((await list(admin, `/c/pub/general/${host}`, true)).length).toBe(0);
		// shown again, it goes through, and reads as an approval in the inboxes
		[w] = (await listWaiting()).items.filter((x) => x.author === nu9.shortname);
		ok(
			await req(nu9.token, 'patch', 'content', at, w.shortname, {
				payload: { content_type: 'json', body: { body: `thanks @${other.shortname}` } }
			}),
			'author edit back'
		);
		[w] = (await listWaiting()).items.filter((x) => x.author === nu9.shortname);
		await approve(w, opts(false, 9));
		const inbox = async (u: U) =>
			(await list(admin, `/notifications/${u.shortname}`, true)).map((r) => ({
				action: r.attributes.payload.body.action,
				actor: r.attributes.owner_shortname,
				target: r.attributes.payload.body.target.shortname
			}));
		expect(await inbox(old)).toContainEqual({
			action: 'published_reply',
			actor: mod.shortname,
			target: w.shortname
		});
		expect(await inbox(other)).toContainEqual({
			action: 'published_mention',
			actor: mod.shortname,
			target: w.shortname
		});
	});

	it('a trusted member can’t move its own backlog out of its waiting folder', async () => {
		const res = await mk(
			nu.token,
			'content',
			`pending/${nu.shortname}/general`,
			'auto',
			content('thread_discussion', threadBody('backlog'))
		);
		ok(res);
		refused(
			await moveReq(
				nu.token,
				`pending/${nu.shortname}/general`,
				res.records[0].shortname,
				'c/pub/general'
			),
			'own move'
		);
		ok(
			await req(
				nu.token,
				'delete',
				'content',
				`pending/${nu.shortname}/general`,
				res.records[0].shortname
			),
			'withdraw'
		);
	});

	it('an admin’s approval of the Nth post trusts at once; replies wait and land under their thread', async () => {
		const host = await thread(old.token, 'pub', 'general', 'replies host');
		const r1 = await mk(
			nu2.token,
			'content',
			`pending/${nu2.shortname}/general/${host}`,
			'auto',
			reply('first waiting reply')
		);
		const r2 = await mk(
			nu2.token,
			'content',
			`pending/${nu2.shortname}/general/${host}`,
			'auto',
			reply('second waiting reply')
		);
		ok(r1);
		ok(r2);
		as(fa);
		const waiting = (await listWaiting()).items.filter((w) => w.author === nu2.shortname);
		expect(waiting.map((w) => [w.kind, w.thread])).toEqual([
			['reply', host],
			['reply', host]
		]);
		expect((await approve(waiting[0], opts(true, 2))).trusted).toBe(false);
		expect((await approve(waiting[1], opts(true, 2))).trusted).toBe(true);
		expect(await rolesOf(nu2.shortname)).toContain(TRUSTED);
		const replies = (await list(other.token, `/c/pub/general/${host}`, true)).map(
			(r) => r.attributes.owner_shortname
		);
		expect(replies).toEqual([nu2.shortname, nu2.shortname]);
		expect((await memberLog(nu2.shortname)).map((e) => e.action)).toEqual([
			'trust',
			'approve',
			'approve'
		]);
	});

	it('reject deletes the post, tells the author and logs the reason; bad destinations are refused', async () => {
		const nu3 = await user('itqnu3', MEMBER);
		const res = await mk(
			nu3.token,
			'content',
			`pending/${nu3.shortname}/general`,
			'auto',
			content('thread_discussion', threadBody('Rejected one'))
		);
		ok(res);
		as(mod);
		const [w] = (await listWaiting()).items.filter((x) => x.author === nu3.shortname);
		await reject(w, 'Off topic');
		expect(await myWaiting(nu3.shortname, 'general', null)).toEqual([]);
		expect((await list(admin, `/pending/${nu3.shortname}`)).length).toBe(0);
		const inbox = (await list(admin, `/notifications/${nu3.shortname}`, true)).map(
			(r) => r.attributes.payload.body
		);
		expect(inbox).toEqual([expect.objectContaining({ action: 'rejected', excerpt: 'Off topic' })]);
		expect((await memberLog(nu3.shortname))[0]).toMatchObject({
			action: 'reject',
			reason: 'Off topic'
		});
		// a reply under a locked thread, a thread into a staff-start category: refused, still waiting
		const host = await thread(old.token, 'pub', 'general', 'to be locked');
		ok(
			await mk(
				nu3.token,
				'content',
				`pending/${nu3.shortname}/general/${host}`,
				'auto',
				reply('late')
			)
		);
		ok(
			await req(mod.token, 'patch', 'content', 'c/pub/general', host, {
				payload: { content_type: 'json', body: { locked: true } }
			}),
			'lock'
		);
		const [late] = (await listWaiting()).items.filter((x) => x.author === nu3.shortname);
		await expect(approve(late, opts(false))).rejects.toMatchObject({ reason: 'thread_closed' });
		const ann = cats.find((c) => c.key === 'announcements')! as Category;
		ok(
			await mk(
				nu3.token,
				'content',
				`pending/${nu3.shortname}/announcements`,
				'auto',
				content('thread_announcement', threadBody('sneaky'))
			)
		);
		const [sneaky] = (await listWaiting()).items.filter((x) => x.category === 'announcements');
		await expect(approve(sneaky, { ...opts(false), category: ann })).rejects.toBeInstanceOf(
			ApproveError
		);
		expect((await listWaiting()).items.filter((x) => x.author === nu3.shortname)).toHaveLength(2);
	});

	it('events: a newcomer’s thread with an event waits, then shows on /events once approved; it RSVPs to others', async () => {
		const nu6 = await user('itqnu6', MEMBER);
		const start = Date.now() + 2 * 86_400_000;
		const event = storedEvent({ start, end: null, tz: 'UTC', location: 'Park', link: null });
		const made = await mk(
			nu6.token,
			'content',
			`pending/${nu6.shortname}/general`,
			'auto',
			content('thread_discussion', { ...threadBody('Newcomer meetup'), event })
		);
		ok(made, 'waiting event thread');
		const sn = made.records[0].shortname;
		as(other);
		expect(
			(await eventsPage(['/c/pub', '/c/mem'], { tab: 'upcoming' })).items.map((x) => x.shortname)
		).not.toContain(sn);
		as(mod);
		const [w] = (await listWaiting()).items.filter((x) => x.author === nu6.shortname);
		await approve(w, opts(false, 3));
		as(other);
		const listed = (await eventsPage(['/c/pub', '/c/mem'], { tab: 'upcoming' })).items.find(
			(x) => x.shortname === sn
		);
		expect(listed?.owner).toBe(nu6.shortname);
		expect(listed?.body.event).toMatchObject({ start, location: 'Park' });
		// a newcomer answers someone else's event (reacting and voting stay theirs)
		const host = await mk(
			old.token,
			'content',
			'c/pub/general',
			'auto',
			content('thread_discussion', { ...threadBody('Old timer event'), event })
		);
		ok(host);
		const hsn = host.records[0].shortname;
		ok(
			await mk(nu6.token, 'json', `c/pub/general/${hsn}`, 'rsvp_nu6a', {
				payload: { content_type: 'json', body: { rsvp: 'going' } }
			}),
			'newcomer RSVP'
		);
		as(old);
		expect(
			(await listRsvps({ subpath: '/c/pub/general', shortname: hsn })).map((r) => r.owner)
		).toEqual([nu6.shortname]);
		// the members directory reads for a newcomer (its own profile listed among them)
		ok(
			await mk(
				nu6.token,
				'content',
				`profiles/${nu6.shortname}`,
				'profile',
				content('profile', { displayname: 'Nu Six', bio: '' })
			),
			'profile'
		);
		as(nu6);
		expect((await membersPage({ sort: 'newest' })).rows.map((r) => r.user)).toContain(
			nu6.shortname
		);
	});

	it('"Update forum" keeps a queue that is on', async () => {
		useClient(admin);
		await runInstall(await updateInput(SPACE), () => {});
		const member = await api(admin).entry(`role/${MGMT}/roles/${SPACE}_member`);
		expect(member.permissions).not.toContain(`${SPACE}_member_post`);
		expect(member.permissions).not.toContain(`${SPACE}_member_reply`);
		// a re-run with default input (as dev:seed passes) leaves it on too: the stored setting wins
		await runInstall(ittestInput(), () => {});
		expect(
			(await api(admin).entry(`role/${MGMT}/roles/${SPACE}_member`)).permissions
		).not.toContain(`${SPACE}_member_post`);
		const nu4 = await user('itqnu4', MEMBER);
		refused(
			await mk(
				nu4.token,
				'content',
				'c/pub/general',
				'auto',
				content('thread_discussion', threadBody('still queued'))
			),
			'after update'
		);
	});

	it('turning it off: members post directly again, the trusted untouched', async () => {
		useClient(admin);
		await writeMemberRole(selfOps, false);
		await updateSettings((s) => ({ ...s, features: { ...s.features, review_new: false } }));
		const nu5 = await user('itqnu5', MEMBER);
		ok(
			await mk(
				nu5.token,
				'content',
				'c/pub/general',
				'auto',
				content('thread_discussion', threadBody('queue off again'))
			),
			'direct'
		);
		expect(await rolesOf(old.shortname)).toContain(TRUSTED);
	});
});

describe('an interrupted turn-on or turn-off', () => {
	it('is marked unfinished, never blocks members on Update forum, and finishes when run again', async () => {
		useClient(admin);
		const save: QueueSave = (f) =>
			updateSettings((st) => ({ ...st, features: { ...st.features, ...f } })).then(() => {});
		// the member role's write refused part-way through a turn-on
		const failing: DmartOps = {
			...selfOps,
			update: (async (...a: Parameters<DmartOps['update']>) => {
				if (a[0] === 'role') throw new Error('refused part-way');
				return selfOps.update(...a);
			}) as DmartOps['update']
		};
		await expect(applyQueue(failing, true, 3, save)).rejects.toThrow('refused part-way');
		let st = await currentSettings();
		expect(queueSetting(st)).toMatchObject({ on: true, applying: 'on', enforced: false });
		// Update forum keeps the member role's grants while it is unfinished
		await runInstall(await updateInput(SPACE), () => {});
		const member = () => api(admin).entry(`role/${MGMT}/roles/${SPACE}_member`);
		expect((await member()).permissions).toContain(`${SPACE}_member_post`);
		const nu7 = await user('itqnu7', MEMBER);
		ok(
			await mk(
				nu7.token,
				'content',
				'c/pub/general',
				'auto',
				content('thread_discussion', threadBody('still open'))
			),
			'still posts'
		);
		// run again: done
		await applyQueue(selfOps, true, 3, save);
		st = await currentSettings();
		expect(queueSetting(st)).toMatchObject({ on: true, applying: null, enforced: true });
		expect((await member()).permissions).not.toContain(`${SPACE}_member_post`);
		// an interrupted turn-off leaves the grants on, and its setting marked
		await expect(
			applyQueue(
				{
					...selfOps,
					update: (async () => {
						throw new Error('down');
					}) as DmartOps['update']
				},
				false,
				3,
				save
			)
		).rejects.toThrow('down');
		expect(queueSetting(await currentSettings())).toMatchObject({
			on: true,
			applying: 'off',
			enforced: false
		});
		await runInstall(await updateInput(SPACE), () => {});
		expect((await member()).permissions).toContain(`${SPACE}_member_post`);
		await applyQueue(selfOps, false, 3, save);
		expect(queueSetting(await currentSettings())).toMatchObject({ on: false, applying: null });
	});
});

describe('Update forum', () => {
	it('brings the queue to a forum installed without it, and changes nothing for members', async () => {
		const p = (n: string) => `${SPACE}_${n}`;
		ok(await req(admin, 'delete', 'content', 'settings', 'queue_ready'));
		const v1 = (r: string) =>
			buildRoles(SPACE)
				.find((x) => x.shortname === p(r))!
				.permissions.filter((x) => !/_(member|mod)_pending$/.test(x));
		for (const r of ['member', 'moderator'])
			ok(await req(admin, 'update', 'role', 'roles', p(r), { permissions: v1(r) }, MGMT), r);
		ok(await req(admin, 'delete', 'role', 'roles', TRUSTED, {}, MGMT), 'trusted role');
		for (const n of ['member_pending', 'mod_pending'])
			ok(await req(admin, 'delete', 'permission', 'permissions', p(n), {}, MGMT), n);
		useClient(other.token);
		expect(await probeQueue()).toBe('needs_update');
		ok(
			await mk(
				other.token,
				'content',
				'c/pub/general',
				'auto',
				content('thread_discussion', threadBody('before update'))
			),
			'posts before'
		);
		useClient(admin);
		await runInstall(await updateInput(SPACE), () => {});
		useClient(other.token);
		expect(await probeQueue()).toBe('ready');
		ok(
			await mk(
				other.token,
				'content',
				'c/pub/general',
				'auto',
				content('thread_discussion', threadBody('after update'))
			),
			'posts after'
		);
		expect((await api(admin).entry(`role/${MGMT}/roles/${TRUSTED}`)).permissions).toEqual([
			p('member_post'),
			p('member_reply'),
			p('member_wiki'),
			p('member_wiki_log')
		]);
	});
});
