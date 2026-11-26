/* eslint-disable @typescript-eslint/no-explicit-any */
// The permission matrix (spec §8), proven against the live dev dmart. A refusal must be an
// authorization refusal (a 401/not-found code or an access message, never e.g. a schema error),
// and every refused WRITE is followed by a read-back as the global admin: "refused" means
// "nothing changed", not just "an error came back". A refused READ (refusedRead) is only
// accepted when the global admin reads the very same path: a not-found for a mistyped path
// proves nothing. "Sees nothing" means an empty listing that dmart answered with success
// (list() throws on a failed query).
//
// Beyond create/update/patch/delete, dmart's /managed/request also takes `move` (gated as
// update at the source + create at the destination) and `update_acl` (an update of `acl`),
// and /managed/lock locks an entry for anyone holding `update` on it. Those are rows too.
import { appendFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DmartError, move, patch, remove, update, upload } from '$lib/dmart/client';
import { notifierAccount } from '$lib/model/names';
import { rolesForForumRole } from '$lib/model/permissions';
import {
	SPACE,
	attachments,
	bodyOnly,
	content,
	failure,
	freshForum,
	list,
	mk,
	reaction,
	reply,
	req,
	thread,
	threadBody,
	useClient
} from './forum';
import { adminToken, api, grantRoles, login, registerUser, strongPassword } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
const MEMBER = rolesForForumRole(SPACE, 'member');
const MODERATOR = rolesForForumRole(SPACE, 'moderator');
const ADMIN = rolesForForumRole(SPACE, 'admin');

let admin: string;
let m1: U, m2: U, mod: U, fa: U;
let promoteMe: U, banMe: U, worldly: U, target: U, outsider: U;
const everyone: string[] = [];

async function user(prefix: string, roles: string[] | null): Promise<U> {
	const u = await registerUser(prefix);
	everyone.push(u.shortname);
	if (roles) await grantRoles(u.shortname, roles);
	return u;
}

/** The record as the global admin sees it (bare entry, or a failed envelope). */
const asAdmin = (path: string) => api(admin).entry(path);
const userRecord = (name: string) => asAdmin(`user/management/users/${name}`);
const roleRecord = (name: string) => asAdmin(`role/management/roles/${name}`);
const body = async (subpath: string, shortname: string) =>
	(await asAdmin(`content/${SPACE}/${subpath}/${shortname}`)).payload?.body;
const names = (recs: any[]) => recs.map((r) => r.shortname);
const ok = (res: any) => expect(res.status, JSON.stringify(res.error)).toBe('success');
/** dmart's ways of saying "not you": NOT_ALLOWED, or not-found for what the caller can't read. */
const AUTH_CODES = [401, 220, 404];
const AUTH_MESSAGE = /no \w+ access|not allowed|not permitted|requires a global admin|not found/i;
const refused = (res: any) => {
	const f = failure(res);
	// PERM_TRACE=<file> appends why dmart refused (the "observed" column of the permission matrix)
	if (process.env.PERM_TRACE)
		appendFileSync(
			process.env.PERM_TRACE,
			`${expect.getState().currentTestName} :: ${JSON.stringify(f)}\n`
		);
	expect(res.status, 'expected a refusal').toBe('failed');
	expect(
		AUTH_CODES.includes(f.code as number) || AUTH_MESSAGE.test(f.message),
		`expected an authorization refusal, got ${JSON.stringify(f)}`
	).toBe(true);
};
/**
 * A refused READ of `path` (`<rt>/<space>/<subpath>/<shortname>`) as `token` (anonymous when
 * undefined). dmart answers a record the caller can't read as not found, so the refusal only
 * counts once the global admin has read the same path: the record is there.
 */
const refusedRead = async (token: string | undefined, path: string) => {
	refused(await api(token).entry(path));
	const back = await asAdmin(path);
	expect(back.status, `the global admin must read ${path}: ${JSON.stringify(back.error)}`).not.toBe(
		'failed'
	);
	expect(back.shortname).toBe(path.split('/').at(-1));
};
/** A global-admin read-back proving the record does not exist. */
const absent = (res: any) => {
	expect(res.status, 'expected no such record').toBe('failed');
	expect([220, 404]).toContain(failure(res).code);
};
const titlesIn = async (subpath: string) =>
	(await list(admin, subpath, true)).map((r) => r.attributes?.payload?.body?.title);
/** `/managed/request` move of `from` to `to` ([subpath, shortname]) as `token`. */
const mv = (token: string, rt: string, from: [string, string], to: [string, string]) =>
	req(token, 'move', rt, from[0], from[1], {
		src_subpath: from[0],
		src_shortname: from[1],
		dest_subpath: to[0],
		dest_shortname: to[1]
	});
/** `PUT /managed/lock/…` and `DELETE /managed/lock/…` as `token`; resolve with the envelope. */
const lock = async (token: string, subpath: string, shortname: string) =>
	(await api(token).raw('PUT', `/managed/lock/content/${SPACE}/${subpath}/${shortname}`)).json();
const unlock = async (token: string, subpath: string, shortname: string) =>
	(await api(token).raw('DELETE', `/managed/lock/${SPACE}/${subpath}/${shortname}`)).json();
/** dmart's LOCKED_ENTRY: someone else holds a lock on the entry. */
const lockedBy = (res: any, holder: string) => {
	expect(res.status, 'expected a lock refusal').toBe('failed');
	expect(failure(res)).toEqual({ code: 31, message: `This entry is locked by ${holder}` });
};
const PNG = Uint8Array.from(
	atob(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
	),
	(ch) => ch.charCodeAt(0)
);
const profileBody = (displayname: string) =>
	content('profile', { displayname, bio: '', locale: null });
/** The user's profile exists (created as that user when missing). */
async function ensureProfile(u: U): Promise<void> {
	const path = `content/${SPACE}/profiles/${u.shortname}/profile`;
	if ((await asAdmin(path)).status !== 'failed') return;
	ok(await mk(u.token, 'content', `profiles/${u.shortname}`, 'profile', profileBody(u.shortname)));
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[m1, m2, mod, fa] = await Promise.all([
		user('itm', MEMBER),
		user('itm', MEMBER),
		user('itmod', MODERATOR),
		user('itadm', ADMIN)
	]);
	[promoteMe, banMe, worldly, target, outsider] = await Promise.all([
		user('itpro', MEMBER),
		user('itban', MEMBER),
		user('itwld', [...MEMBER, 'world']),
		user('ittgt', MEMBER),
		// keeps the sign-up default role only: not a member of this forum
		user('itout', null)
	]);
}, 60_000);

afterAll(async () => {
	// Whatever happened above, leave the public role on and drop the throwaway accounts.
	await req(admin, 'update', 'role', 'roles', `${SPACE}_public`, { is_active: true }, 'management');
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, 'management');
});

describe('anonymous', () => {
	it('reads /c/pub/general threads', async () => {
		const t = await thread(m1.token, 'pub', 'general', 'hello world');
		expect(names(await list(undefined, '/c/pub/general', true))).toContain(t);
		const e = await api().entry(`content/${SPACE}/c/pub/general/${t}`);
		expect(e.payload.body.title).toBe('hello world');
	});

	it('cannot read /c/mem', async () => {
		const t = await thread(m1.token, 'mem', 'lounge');
		expect(await list(undefined, '/c/mem')).toEqual([]);
		expect(await list(undefined, '/c/mem/lounge', true)).toEqual([]);
		await refusedRead(undefined, `content/${SPACE}/c/mem/lounge/${t}`);
		// control: a member does see it
		expect(names(await list(m1.token, '/c/mem/lounge', true))).toContain(t);
	});

	it('reads /settings/forum and the categories', async () => {
		const s = await api().entry(`content/${SPACE}/settings/forum`);
		expect(s.shortname).toBe('forum');
		expect(names(await list(undefined, '/categories', true))).toContain('general');
	});

	it('cannot write anything', async () => {
		const res = await api().raw('POST', '/managed/request', {
			request_type: 'create',
			space_name: SPACE,
			records: [
				{
					resource_type: 'content',
					subpath: 'c/pub/general',
					shortname: 'auto',
					attributes: content('thread_discussion', threadBody('anon'))
				}
			]
		});
		expect(res.status).toBe(401);
		expect(await titlesIn('/c/pub/general')).not.toContain('anon');
	});
});

describe('member', () => {
	it('reads the branding: /settings/forum and the categories (signed-in callers lack anonymous’s branding role)', async () => {
		for (const who of [m1, mod]) {
			const s = await api(who.token).entry(`content/${SPACE}/settings/forum`);
			expect(s.shortname, `${who.shortname} reads settings`).toBe('forum');
			expect(s.payload.body).toEqual(
				(await asAdmin(`content/${SPACE}/settings/forum`)).payload.body
			);
			const cats = await list(who.token, '/categories', true);
			expect(names(cats).sort()).toEqual(names(await list(admin, '/categories', true)).sort());
			expect(cats.find((r) => r.shortname === 'general').attributes.payload.body.tier).toBe('pub');
			// and the post-type schemas the composer validates against
			expect(
				(await api(who.token).entry(`schema/${SPACE}/schema/thread_discussion`)).shortname
			).toBe('thread_discussion');
		}
	});

	it('creates a thread in /c/pub/general and replies in /c/mem/<k>', async () => {
		const t = await thread(m1.token, 'pub', 'general');
		expect(names(await list(m2.token, '/c/pub/general', true))).toContain(t);
		const memThread = await thread(m2.token, 'mem', 'lounge');
		const r = await reply(m1.token, `c/mem/lounge/${memThread}`, 'a reply');
		expect(names(await list(m2.token, `/c/mem/lounge/${memThread}`, true))).toEqual([r]);
	});

	it('cannot create in /c/pubstaff, but can react there', async () => {
		refused(
			await mk(
				m1.token,
				'content',
				'c/pubstaff/announcements',
				'auto',
				content('thread_announcement', threadBody('sneaky'))
			)
		);
		const ann = await thread(mod.token, 'pubstaff', 'announcements', 'news', 'announcement');
		expect(names(await list(admin, '/c/pubstaff/announcements', true))).toEqual([ann]);
		ok(await reaction(m1.token, m1.shortname, `c/pubstaff/announcements/${ann}`));
		expect(names(await attachments(m2.token, `/c/pubstaff/announcements/${ann}`, true))).toContain(
			`${m1.shortname}_like`
		);
	});

	it('cannot read or post in /c/staff', async () => {
		const t = await thread(mod.token, 'staff', 'team');
		expect(await list(m1.token, '/c/staff')).toEqual([]);
		await refusedRead(m1.token, `content/${SPACE}/c/staff/team/${t}`);
		refused(
			await mk(
				m1.token,
				'content',
				'c/staff/team',
				'auto',
				content('thread_discussion', threadBody('x'))
			)
		);
		expect(names(await list(admin, '/c/staff/team', true))).toEqual([t]);
		refused(await reaction(m1.token, m1.shortname, `c/staff/team/${t}`));
		expect(await attachments(admin, `/c/staff/team/${t}`, true)).toEqual([]);
	});

	it('patches its own title; its own pinned, and another member’s thread, are refused', async () => {
		const sp = 'c/pub/general';
		const t = await thread(m1.token, 'pub', 'general', 'original');
		ok(await req(m1.token, 'patch', 'content', sp, t, bodyOnly({ title: 'edited' })));
		expect((await body(sp, t)).title).toBe('edited');

		refused(await req(m1.token, 'patch', 'content', sp, t, bodyOnly({ pinned: true })));
		refused(await req(m1.token, 'patch', 'content', sp, t, bodyOnly({ locked: true })));
		expect((await body(sp, t)).pinned).not.toBe(true);
		expect((await body(sp, t)).locked).not.toBe(true);

		refused(await req(m2.token, 'patch', 'content', sp, t, bodyOnly({ title: 'mine now' })));
		expect((await body(sp, t)).title).toBe('edited');
	});

	it('cannot create a thread that is already pinned or locked', async () => {
		for (const flag of ['pinned', 'locked']) {
			const res = await mk(
				m1.token,
				'content',
				'c/pub/general',
				'auto',
				content('thread_discussion', { ...threadBody(`pre-${flag}`), [flag]: true })
			);
			refused(res);
		}
		const titles = (await list(admin, '/c/pub/general', true)).map(
			(r) => r.attributes.payload.body.title
		);
		expect(titles).not.toContain('pre-pinned');
		expect(titles).not.toContain('pre-locked');
	});

	it('must leave pinned/locked out of a create entirely (even false is refused)', async () => {
		refused(
			await mk(
				m1.token,
				'content',
				'c/pub/general',
				'auto',
				content('thread_discussion', { ...threadBody('explicit false'), pinned: false })
			)
		);
		expect(await titlesIn('/c/pub/general')).not.toContain('explicit false');
		// a moderator may set them when creating
		const res = await mk(
			mod.token,
			'content',
			'c/pub/general',
			'auto',
			content('thread_discussion', { ...threadBody('staff pinned'), pinned: true, locked: false })
		);
		ok(res);
		expect((await body('c/pub/general', res.records[0].shortname)).pinned).toBe(true);
	});

	it('cannot hard-delete its own thread, but can soft-delete it', async () => {
		const sp = 'c/pub/general';
		const t = await thread(m1.token, 'pub', 'general', 'doomed');
		refused(await req(m1.token, 'delete', 'content', sp, t));
		expect((await body(sp, t)).title).toBe('doomed');
		ok(await req(m1.token, 'patch', 'content', sp, t, bodyOnly({ deleted: true, body: '' })));
		const after = await body(sp, t);
		expect(after).toMatchObject({ deleted: true, title: 'doomed' });
		expect(after.body ?? '').toBe(''); // dmart 1.7.14 and later leave the cleared body out
	});

	it('its own update may not send a thread schema (401), but a body-only one keeps the stored schema', async () => {
		const sp = 'c/pub/general';
		const t = await thread(m1.token, 'pub', 'general', 'schema bypass');
		const res = await req(
			m1.token,
			'update',
			'content',
			sp,
			t,
			content('thread_discussion', threadBody('rewritten'))
		);
		refused(res);
		expect(failure(res).code).toBe(401);
		expect((await body(sp, t)).title).toBe('schema bypass');
		ok(await req(m1.token, 'update', 'content', sp, t, bodyOnly(threadBody('rewritten'))));
		expect((await body(sp, t)).title).toBe('rewritten');
		expect((await asAdmin(`content/${SPACE}/${sp}/${t}`)).payload.schema_shortname).toBe(
			'thread_discussion'
		);
	});

	it('deletes its own reaction but not another member’s', async () => {
		const t = await thread(m1.token, 'pub', 'general');
		const at = `c/pub/general/${t}`;
		ok(await reaction(m1.token, m1.shortname, at));
		ok(await reaction(m2.token, m2.shortname, at));
		ok(await req(m1.token, 'delete', 'reaction', at, `${m1.shortname}_like`));
		refused(await req(m1.token, 'delete', 'reaction', at, `${m2.shortname}_like`));
		expect(names(await attachments(admin, `/${at}`, true))).toEqual([`${m2.shortname}_like`]);
	});

	it('cannot react in another member’s name', async () => {
		const t = await thread(m1.token, 'pub', 'general');
		const at = `c/pub/general/${t}`;
		ok(await reaction(m2.token, m2.shortname, at));
		// rewriting m2's reaction address as m1 must not take it over or change it
		refused(
			await mk(m1.token, 'reaction', at, `${m2.shortname}_like`, {
				payload: { content_type: 'json', body: { kind: 'hijacked' } }
			})
		);
		const [r] = await attachments(admin, `/${at}`, true);
		expect(r.attributes.owner_shortname).toBe(m2.shortname);
	});

	it('notifies another member, but cannot read their inbox', async () => {
		const inbox = `notifications/${m2.shortname}`;
		const res = await mk(
			m1.token,
			'content',
			inbox,
			'auto',
			content('notification', {
				kind: 'reply',
				actor: m1.shortname,
				target: { subpath: '/c/pub/general', shortname: 'x' },
				excerpt: 'hi',
				read: false
			})
		);
		ok(res);
		const n = res.records[0].shortname;
		expect(await list(m1.token, `/${inbox}`)).toEqual([]);
		await refusedRead(m1.token, `content/${SPACE}/${inbox}/${n}`);
		// control: the recipient reads it, and dmart recorded the real sender
		const mine = await list(m2.token, `/${inbox}`, true);
		expect(names(mine)).toContain(n);
		expect(mine.find((r) => r.shortname === n).attributes.owner_shortname).toBe(m1.shortname);
	});

	it('cannot forge the owner of what it creates', async () => {
		const res = await mk(m1.token, 'content', `notifications/${m2.shortname}`, 'auto', {
			owner_shortname: mod.shortname,
			...content('notification', {
				kind: 'moderation',
				actor: mod.shortname,
				target: { subpath: '/c/pub/general', shortname: 'x' },
				excerpt: 'you are banned',
				read: false
			})
		});
		if (res.status === 'success') {
			const n = res.records[0].shortname;
			const e = await asAdmin(`content/${SPACE}/notifications/${m2.shortname}/${n}`);
			expect(e.owner_shortname).toBe(m1.shortname);
		} else refused(res);
		const inbox = await list(admin, `/notifications/${m2.shortname}`, true);
		expect(inbox.filter((r) => r.attributes.owner_shortname === mod.shortname)).toEqual([]);
	});

	it('cannot create a profile for another user (but can create its own)', async () => {
		const p = content('profile', { displayname: 'x', bio: '', locale: null });
		refused(await mk(m1.token, 'content', `profiles/${m2.shortname}`, 'profile', p));
		absent(await asAdmin(`content/${SPACE}/profiles/${m2.shortname}/profile`));
		ok(await mk(m1.token, 'content', `profiles/${m1.shortname}`, 'profile', p));
	});

	it('files a report but cannot list /reports', async () => {
		ok(
			await mk(
				m1.token,
				'content',
				'reports',
				'auto',
				content('report', {
					target: { subpath: '/c/pub/general', shortname: 'x' },
					reason: 'spam',
					note: '',
					category: 'general',
					private: false,
					status: 'open',
					resolution: null
				})
			)
		);
		expect(await list(m1.token, '/reports')).toEqual([]);
	});

	it('cannot change or delete a notification outside its own inbox, even one it sent', async () => {
		const inbox = `notifications/${m2.shortname}`;
		const res = await mk(
			m1.token,
			'content',
			inbox,
			'auto',
			content('notification', {
				kind: 'reply',
				actor: m1.shortname,
				target: { subpath: '/c/pub/general', shortname: 'x' },
				excerpt: 'hi',
				read: false
			})
		);
		ok(res);
		const n = res.records[0].shortname;
		refused(
			await req(
				m1.token,
				'patch',
				'content',
				inbox,
				n,
				content('notification', { excerpt: 'edited', read: true })
			)
		);
		refused(await req(m1.token, 'delete', 'content', inbox, n));
		expect(await body(inbox, n)).toMatchObject({ excerpt: 'hi', read: false });
		// control: the recipient marks it read, and deletes it
		ok(await req(m2.token, 'patch', 'content', inbox, n, content('notification', { read: true })));
		expect((await body(inbox, n)).read).toBe(true);
		ok(await req(m2.token, 'delete', 'content', inbox, n));
		absent(await asAdmin(`content/${SPACE}/${inbox}/${n}`));
	});

	it('cannot change or delete another member’s profile', async () => {
		await ensureProfile(m2);
		const at = `profiles/${m2.shortname}`;
		refused(
			await req(m1.token, 'patch', 'content', at, 'profile', content('profile', { bio: 'pwned' }))
		);
		refused(await req(m1.token, 'update', 'content', at, 'profile', profileBody('pwned')));
		refused(await req(m1.token, 'delete', 'content', at, 'profile'));
		const b = await body(at, 'profile');
		expect(b.bio).not.toBe('pwned');
		expect(b.displayname).not.toBe('pwned');
		// control: its owner edits it
		ok(await req(m2.token, 'patch', 'content', at, 'profile', content('profile', { bio: 'mine' })));
		expect((await body(at, 'profile')).bio).toBe('mine');
	});

	it('cannot change or delete a report, even its own', async () => {
		const res = await mk(
			m1.token,
			'content',
			'reports',
			'auto',
			content('report', {
				target: { subpath: '/c/pub/general', shortname: 'x' },
				reason: 'spam',
				note: 'first',
				category: 'general',
				private: false,
				status: 'open',
				resolution: null
			})
		);
		ok(res);
		const n = res.records[0].shortname;
		refused(
			await req(
				m1.token,
				'patch',
				'content',
				'reports',
				n,
				content('report', { status: 'resolved', note: 'never mind' })
			)
		);
		refused(await req(m1.token, 'delete', 'content', 'reports', n));
		expect(await body('reports', n)).toMatchObject({ status: 'open', note: 'first' });
	});

	it('cannot lock another member’s thread', async () => {
		const sp = 'c/pub/general';
		const t = await thread(m1.token, 'pub', 'general', 'not yours to lock');
		refused(await lock(m2.token, sp, t));
		// nothing holds it: its author still edits it
		ok(await req(m1.token, 'patch', 'content', sp, t, bodyOnly({ title: 'free' })));
		expect((await body(sp, t)).title).toBe('free');
	});

	it('cannot change settings or categories, or read accounts', async () => {
		refused(
			await req(
				m1.token,
				'patch',
				'content',
				'settings',
				'forum',
				content('forum_settings', { tagline: { en: 'pwned' } })
			)
		);
		expect((await body('settings', 'forum')).tagline?.en).not.toBe('pwned');
		refused(
			await req(
				m1.token,
				'patch',
				'content',
				'categories',
				'general',
				content('category', { tier: 'staff' })
			)
		);
		expect((await body('categories', 'general')).tier).toBe('pub');
		await refusedRead(m1.token, `user/management/users/${m2.shortname}`);
	});
});

describe('tier roots', () => {
	// The installer gives /c/<tier> a folder policy (content_resource_types: ['folder']), so
	// posts can only live in a category; nothing can be posted at the tier itself.
	it('nobody can post content directly at /c/<tier>, with or without a schema', async () => {
		const attempts: [U, string, Record<string, unknown>][] = [
			[m1, 'c/pub', content('thread_discussion', threadBody('at the root'))],
			[m1, 'c/mem', content('thread_discussion', threadBody('at the root'))],
			[m1, 'c/pub', { payload: { content_type: 'json', body: { title: 'schemaless root' } } }],
			[mod, 'c/staff', content('thread_discussion', threadBody('mod at the root'))]
		];
		for (const [who, at, attrs] of attempts) {
			const res = await mk(who.token, 'content', at, 'auto', attrs);
			expect(res.status, `${who.shortname} → ${at}`).toBe('failed');
			expect(failure(res).message).toMatch(/not permitted in this folder/);
		}
		for (const tier of ['pub', 'mem', 'staff'])
			for (const r of await list(admin, `/c/${tier}`, true)) expect(r.resource_type).toBe('folder');
	});
});

describe('moderator', () => {
	it('pins someone else’s thread', async () => {
		const t = await thread(m1.token, 'pub', 'general');
		ok(
			await req(
				mod.token,
				'patch',
				'content',
				'c/pub/general',
				t,
				content('thread_discussion', { pinned: true, locked: true })
			)
		);
		expect(await body('c/pub/general', t)).toMatchObject({ pinned: true, locked: true });
	});

	it('reads and posts in /c/staff', async () => {
		const t = await thread(mod.token, 'staff', 'team', 'staff only');
		expect(names(await list(mod.token, '/c/staff/team', true))).toContain(t);
		const r = await reply(mod.token, `c/staff/team/${t}`);
		expect(names(await list(mod.token, `/c/staff/team/${t}`, true))).toEqual([r]);
	});

	it('deletes someone else’s reply', async () => {
		const t = await thread(m1.token, 'pub', 'general');
		const at = `c/pub/general/${t}`;
		const r = await reply(m2.token, at);
		ok(await req(mod.token, 'delete', 'content', at, r));
		expect(await list(admin, `/${at}`, true)).toEqual([]);
	});

	it('lists /reports', async () => {
		const res = await mk(
			m2.token,
			'content',
			'reports',
			'auto',
			content('report', {
				target: { subpath: '/c/pub/general', shortname: 'y' },
				reason: 'abuse',
				note: '',
				category: 'general',
				private: false,
				status: 'open',
				resolution: null
			})
		);
		ok(res);
		expect(names(await list(mod.token, '/reports', true))).toContain(res.records[0].shortname);
	});

	it('cannot manage accounts, roles or settings', async () => {
		refused(
			await req(
				mod.token,
				'update',
				'user',
				'users',
				m1.shortname,
				{ roles: MODERATOR },
				'management'
			)
		);
		expect((await userRecord(m1.shortname)).roles).toEqual(MEMBER);
		refused(
			await req(
				mod.token,
				'update',
				'role',
				'roles',
				`${SPACE}_public`,
				{ is_active: false },
				'management'
			)
		);
		expect((await roleRecord(`${SPACE}_public`)).is_active).toBe(true);
		refused(
			await req(
				mod.token,
				'patch',
				'content',
				'settings',
				'forum',
				content('forum_settings', { tagline: { en: 'mod' } })
			)
		);
		expect((await body('settings', 'forum')).tagline?.en).not.toBe('mod');
	});
});

describe('moves (dmart gates a move as update at the source + create at the destination)', () => {
	const sp = 'c/pub/general';

	it('a member cannot move or rename its own thread', async () => {
		const t = await thread(m1.token, 'pub', 'general', 'stay put');
		for (const to of [
			['c/pub/movable', t],
			['c/mem/lounge', t],
			[sp, `${t}_x`]
		] as [string, string][]) {
			refused(await mv(m1.token, 'content', [sp, t], to));
			absent(await asAdmin(`content/${SPACE}/${to[0]}/${to[1]}`));
		}
		expect((await body(sp, t)).title).toBe('stay put');
	});

	it('nor its own reply, to another thread (replies are never orphaned)', async () => {
		const [t1, t2] = [
			await thread(m2.token, 'pub', 'general'),
			await thread(m2.token, 'pub', 'general')
		];
		const r = await reply(m1.token, `${sp}/${t1}`, 'mine');
		refused(await mv(m1.token, 'content', [`${sp}/${t1}`, r], [`${sp}/${t2}`, r]));
		expect(names(await list(admin, `/${sp}/${t1}`, true))).toEqual([r]);
		expect(await list(admin, `/${sp}/${t2}`, true)).toEqual([]);
	});

	it('nor its own thread back out of /c/staff after a moderator moved it there', async () => {
		const t = await thread(m1.token, 'pub', 'general', 'quarantined');
		ok(await mv(mod.token, 'content', [sp, t], ['c/staff/team', t]));
		refused(await mv(m1.token, 'content', ['c/staff/team', t], [sp, t]));
		refused(await mv(m1.token, 'content', ['c/staff/team', t], ['c/mem/lounge', t]));
		expect(names(await list(admin, '/c/staff/team', true))).toContain(t);
		absent(await asAdmin(`content/${SPACE}/${sp}/${t}`));
		absent(await asAdmin(`content/${SPACE}/c/mem/lounge/${t}`));
	});

	// dmart refuses every attachment move through /managed/request, whoever asks ("not an entry
	// type", 217): the moderator here proves it is not a permission matter. Pinned so that a
	// dmart that starts moving attachments shows up here (member_interact has no `tags` limit).
	it('nor its own reaction, poll vote or image onto another post (dmart moves no attachment)', async () => {
		const [t1, t2] = [
			await thread(m2.token, 'pub', 'general'),
			await thread(m2.token, 'pub', 'general')
		];
		const [a1, a2] = [`${sp}/${t1}`, `${sp}/${t2}`];
		ok(await reaction(m1.token, m1.shortname, a1));
		ok(
			await mk(m1.token, 'json', a1, `vote_${m1.shortname}`, {
				payload: { content_type: 'json', body: { options: ['a'] } }
			})
		);
		useClient(m1.token);
		const img = await upload('media', a1, 'auto', new File([PNG], 'p.png', { type: 'image/png' }), {
			is_active: true
		});
		const moved: [string, string][] = [
			['reaction', `${m1.shortname}_like`],
			['json', `vote_${m1.shortname}`],
			['media', img.shortname]
		];
		for (const who of [m1, mod])
			for (const [rt, n] of moved) {
				const res = await mv(who.token, rt, [a1, n], [a2, n]);
				expect(res.status, `${who.shortname} moves ${rt}`).toBe('failed');
				expect(failure(res)).toMatchObject({ code: 217 });
				expect(failure(res).message).toMatch(new RegExp(`'${rt}' is not an entry type`));
			}
		expect(names(await attachments(admin, `/${a1}`, true)).sort()).toEqual(
			moved.map(([, n]) => n).sort()
		);
		expect(await attachments(admin, `/${a2}`, true)).toEqual([]);
	});

	// Every member create grant is a possible destination (re-review N1): before `tags` was
	// restricted on member_profile and member_report, these moves all went through.
	it('nor its own posts or inbox notifications into profiles/<me>/… or reports/…', async () => {
		const me = m1.shortname;
		const t = await thread(m1.token, 'pub', 'general', 'not a profile');
		const t2 = await thread(m2.token, 'pub', 'general');
		const r = await reply(m1.token, `${sp}/${t2}`, 'not a report');
		const q = await thread(m1.token, 'pub', 'general', 'quarantined again');
		ok(await mv(mod.token, 'content', [sp, q], ['c/staff/team', q]));
		const sent = await mk(
			mod.token,
			'content',
			`notifications/${me}`,
			'auto',
			content('notification', {
				kind: 'moderation',
				actor: mod.shortname,
				target: { subpath: `/${sp}`, shortname: t },
				excerpt: 'final warning',
				read: false
			})
		);
		ok(sent);
		const n = sent.records[0].shortname;
		const attempts: [[string, string], [string, string]][] = [
			[
				[sp, t],
				[`profiles/${me}`, t]
			],
			[
				[sp, t],
				['reports', t]
			],
			[
				[`${sp}/${t2}`, r],
				[`profiles/${me}`, 'x']
			],
			[
				[`notifications/${me}`, n],
				['reports', 'x']
			],
			[
				['c/staff/team', q],
				[`profiles/${me}`, q]
			]
		];
		for (const [from, to] of attempts) {
			refused(await mv(m1.token, 'content', from, to));
			absent(await asAdmin(`content/${SPACE}/${to[0]}/${to[1]}`));
		}
		// every source is intact
		expect((await body(sp, t)).title).toBe('not a profile');
		expect(names(await list(admin, `/${sp}/${t2}`, true))).toEqual([r]);
		expect(await body(`notifications/${me}`, n)).toMatchObject({
			kind: 'moderation',
			excerpt: 'final warning'
		});
		expect((await body('c/staff/team', q)).title).toBe('quarantined again');
		await refusedRead(undefined, `content/${SPACE}/c/staff/team/${q}`);
		expect(await list(admin, `/profiles/${me}/${q}`, true)).toEqual([]);
	});

	it('control: profile, avatar (also replaced in place) and report creates still work', async () => {
		const u = await user('itmv', MEMBER);
		ok(await mk(u.token, 'content', `profiles/${u.shortname}`, 'profile', profileBody('new')));
		useClient(u.token);
		for (const name of ['a.png', 'b.png'])
			await upload(
				'media',
				`profiles/${u.shortname}/profile`,
				'avatar',
				new File([PNG], name, { type: 'image/png' }),
				{ is_active: true }
			);
		expect(names(await attachments(admin, `/profiles/${u.shortname}/profile`, true))).toEqual([
			'avatar'
		]);
		ok(
			await mk(
				u.token,
				'content',
				'reports',
				'auto',
				content('report', {
					target: { subpath: '/c/pub/general', shortname: 'x' },
					reason: 'spam',
					note: '',
					category: 'general',
					private: false,
					status: 'open',
					resolution: null
				})
			)
		);
	});

	it('nor a notification from its inbox into another member’s (it would keep its sender)', async () => {
		const res = await mk(
			mod.token,
			'content',
			`notifications/${m1.shortname}`,
			'auto',
			content('notification', {
				kind: 'moderation',
				actor: mod.shortname,
				target: { subpath: '/c/pub/general', shortname: 'x' },
				excerpt: 'your post was removed',
				read: false
			})
		);
		ok(res);
		const n = res.records[0].shortname;
		refused(
			await mv(
				m1.token,
				'content',
				[`notifications/${m1.shortname}`, n],
				[`notifications/${m2.shortname}`, n]
			)
		);
		expect(names(await list(admin, `/notifications/${m1.shortname}`, true))).toContain(n);
		absent(await asAdmin(`content/${SPACE}/notifications/${m2.shortname}/${n}`));
	});

	it('member creates are unaffected: thread, reply, reaction, poll vote and image upload', async () => {
		const t = await thread(m1.token, 'pub', 'general', 'still posting');
		const at = `${sp}/${t}`;
		const r = await reply(m2.token, at, 'still replying');
		ok(await reaction(m2.token, m2.shortname, at));
		ok(await reaction(m1.token, m1.shortname, `${at}/${r}`, 'love'));
		ok(
			await mk(m2.token, 'json', at, `vote_${m2.shortname}`, {
				payload: { content_type: 'json', body: { options: ['a'] } }
			})
		);
		useClient(m1.token);
		const img = await upload('media', at, 'auto', new File([PNG], 'p.png', { type: 'image/png' }), {
			is_active: true
		});
		expect(names(await attachments(admin, `/${at}`, true)).sort()).toEqual(
			[`${m2.shortname}_like`, `vote_${m2.shortname}`, img.shortname].sort()
		);
		expect(names(await list(admin, `/${at}`, true))).toEqual([r]);
	});

	it('a moderator still moves threads and replies (members’ included)', async () => {
		const t = await thread(m1.token, 'pub', 'general', 'mod moves me');
		const [t2] = [await thread(m2.token, 'pub', 'general')];
		const r = await reply(m1.token, `${sp}/${t2}`);
		ok(await mv(mod.token, 'content', [sp, t], ['c/pub/movable', t]));
		expect((await body('c/pub/movable', t)).title).toBe('mod moves me');
		useClient(mod.token);
		await move(
			'content',
			{ subpath: `${sp}/${t2}`, shortname: r },
			{ subpath: `c/pub/movable/${t}`, shortname: r }
		);
		expect(names(await list(admin, `/c/pub/movable/${t}`, true))).toEqual([r]);
	});
});

describe('per-entry ACLs (update_acl, or acl on a create)', () => {
	const sp = 'c/pub/general';
	const hideFrom = (who: string) => ({
		acl: [{ user_shortname: who, allowed_actions: [], denied: ['view', 'query'] }]
	});
	const showTo = (who: string) => ({
		acl: [{ user_shortname: who, allowed_actions: ['view', 'query'] }]
	});
	const aclOf = async (path: string) => (await asAdmin(path)).acl ?? [];

	it('a member cannot hide its own thread from a moderator', async () => {
		const t = await thread(m1.token, 'pub', 'general', 'hide me');
		refused(await req(m1.token, 'update_acl', 'content', sp, t, hideFrom(mod.shortname)));
		expect(await aclOf(`content/${SPACE}/${sp}/${t}`)).toEqual([]);
		expect((await api(mod.token).entry(`content/${SPACE}/${sp}/${t}`)).shortname).toBe(t);
		expect(names(await list(mod.token, `/${sp}`, true))).toContain(t);
	});

	it('nor open its own members-only thread to anonymous', async () => {
		const t = await thread(m1.token, 'mem', 'lounge', 'members only');
		refused(await req(m1.token, 'update_acl', 'content', 'c/mem/lounge', t, showTo('anonymous')));
		expect(await aclOf(`content/${SPACE}/c/mem/lounge/${t}`)).toEqual([]);
		await refusedRead(undefined, `content/${SPACE}/c/mem/lounge/${t}`);
	});

	it('nor set one on its reply, its profile or a notification in its inbox', async () => {
		const t = await thread(m2.token, 'pub', 'general');
		const r = await reply(m1.token, `${sp}/${t}`);
		await ensureProfile(m1);
		const sent = await mk(
			m2.token,
			'content',
			`notifications/${m1.shortname}`,
			'auto',
			content('notification', {
				kind: 'reply',
				actor: m2.shortname,
				target: { subpath: `/${sp}`, shortname: t },
				excerpt: 'x',
				read: false
			})
		);
		ok(sent);
		const targets: [string, string][] = [
			[`${sp}/${t}`, r],
			[`profiles/${m1.shortname}`, 'profile'],
			[`notifications/${m1.shortname}`, sent.records[0].shortname]
		];
		for (const [at, n] of targets) {
			refused(await req(m1.token, 'update_acl', 'content', at, n, hideFrom(mod.shortname)));
			expect(await aclOf(`content/${SPACE}/${at}/${n}`), `${at}/${n}`).toEqual([]);
		}
	});

	// Like a move, an update_acl of an attachment is refused for everyone ("not an entry type").
	it('an attachment takes no update_acl at all (dmart: not an entry type)', async () => {
		const t = await thread(m2.token, 'pub', 'general');
		ok(await reaction(m1.token, m1.shortname, `${sp}/${t}`));
		for (const who of [m1, mod]) {
			const res = await req(
				who.token,
				'update_acl',
				'reaction',
				`${sp}/${t}`,
				`${m1.shortname}_like`,
				hideFrom(mod.shortname)
			);
			expect(res.status, who.shortname).toBe('failed');
			expect(failure(res)).toMatchObject({ code: 217 });
		}
		const [like] = await attachments(admin, `/${sp}/${t}`, true);
		expect(like.shortname).toBe(`${m1.shortname}_like`);
		expect(like.attributes.acl ?? []).toEqual([]);
	});

	it('nor create a post, reply or reaction that carries an acl', async () => {
		const t = await thread(m2.token, 'pub', 'general');
		refused(
			await mk(m1.token, 'content', sp, 'auto', {
				...content('thread_discussion', threadBody('acl on create')),
				...hideFrom(mod.shortname)
			})
		);
		expect(await titlesIn(`/${sp}`)).not.toContain('acl on create');
		refused(
			await mk(m1.token, 'content', `${sp}/${t}`, 'auto', {
				...content('reply', { body: 'acl reply', quote_of: null, deleted: false }),
				...showTo('anonymous')
			})
		);
		expect(await list(admin, `/${sp}/${t}`, true)).toEqual([]);
		refused(
			await mk(m1.token, 'reaction', `${sp}/${t}`, `${m1.shortname}_like`, {
				payload: { content_type: 'json', body: { kind: 'like' } },
				...hideFrom(mod.shortname)
			})
		);
		expect(await attachments(admin, `/${sp}/${t}`, true)).toEqual([]);
	});

	it('normal member writes still work: title, soft-delete, reaction, read mark, profile bio', async () => {
		const t = await thread(m1.token, 'pub', 'general', 'plain');
		ok(await req(m1.token, 'patch', 'content', sp, t, bodyOnly({ title: 'plain 2' })));
		ok(await req(m1.token, 'patch', 'content', sp, t, bodyOnly({ deleted: true, body: '' })));
		const soft = await body(sp, t);
		expect(soft).toMatchObject({ title: 'plain 2', deleted: true });
		expect(soft.body ?? '').toBe(''); // dmart 1.7.14 and later leave the cleared body out
		ok(await reaction(m1.token, m1.shortname, `${sp}/${t}`));
		await ensureProfile(m1);
		ok(
			await req(
				m1.token,
				'patch',
				'content',
				`profiles/${m1.shortname}`,
				'profile',
				content('profile', { bio: 'hello' })
			)
		);
		expect((await body(`profiles/${m1.shortname}`, 'profile')).bio).toBe('hello');
		const inbox = `notifications/${m1.shortname}`;
		const sent = await mk(
			m2.token,
			'content',
			inbox,
			'auto',
			content('notification', {
				kind: 'reply',
				actor: m2.shortname,
				target: { subpath: `/${sp}`, shortname: t },
				excerpt: 'x',
				read: false
			})
		);
		ok(sent);
		const n = sent.records[0].shortname;
		ok(await req(m1.token, 'patch', 'content', inbox, n, content('notification', { read: true })));
		expect((await body(inbox, n)).read).toBe(true);
	});
});

describe('entry locks (dmart lets anyone holding update lock an entry, members their own posts)', () => {
	const sp = 'c/pub/general';

	it('a member locks its own thread; a moderator write without force is refused LOCKED_ENTRY', async () => {
		const t = await thread(m1.token, 'pub', 'general', 'locked by its author');
		ok(await lock(m1.token, sp, t));
		lockedBy(
			await req(
				mod.token,
				'patch',
				'content',
				sp,
				t,
				content('thread_discussion', { pinned: true })
			),
			m1.shortname
		);
		lockedBy(await req(mod.token, 'delete', 'content', sp, t), m1.shortname);
		lockedBy(await mv(mod.token, 'content', [sp, t], ['c/pub/movable', t]), m1.shortname);
		expect((await body(sp, t)).pinned).not.toBe(true);
		absent(await asAdmin(`content/${SPACE}/c/pub/movable/${t}`));
		// the client reports it the same way when not forcing
		useClient(mod.token);
		await expect(
			patch('content', sp, t, content('thread_discussion', { pinned: true }))
		).rejects.toMatchObject({ code: 31 });
		expect((await body(sp, t)).pinned).not.toBe(true);
	});

	it('a moderator pins and locks it with force (unlock grant, then one retry)', async () => {
		const t = await thread(m1.token, 'pub', 'general', 'pin me anyway');
		ok(await lock(m1.token, sp, t));
		useClient(mod.token);
		await patch('content', sp, t, content('thread_discussion', { pinned: true, locked: true }), {
			force: true
		});
		expect(await body(sp, t)).toMatchObject({ pinned: true, locked: true });
	});

	it('a moderator moves and hard-deletes member-locked threads and replies with force', async () => {
		const t1 = await thread(m1.token, 'pub', 'general', 'move me anyway');
		const t2 = await thread(m1.token, 'pub', 'general', 'delete me anyway');
		const r = await reply(m2.token, `${sp}/${t2}`);
		ok(await lock(m1.token, sp, t1));
		ok(await lock(m1.token, sp, t2));
		ok(await lock(m2.token, `${sp}/${t2}`, r));
		useClient(mod.token);
		await move(
			'content',
			{ subpath: sp, shortname: t1 },
			{ subpath: 'c/pub/movable', shortname: t1 },
			{ force: true }
		);
		expect((await body('c/pub/movable', t1)).title).toBe('move me anyway');
		await remove('content', `${sp}/${t2}`, r, { force: true });
		expect(await list(admin, `/${sp}/${t2}`, true)).toEqual([]);
		await remove('content', sp, t2, { force: true });
		absent(await asAdmin(`content/${SPACE}/${sp}/${t2}`));
	});

	it('a forum admin forces too', async () => {
		const t = await thread(m1.token, 'pub', 'general', 'admin pins me');
		ok(await lock(m1.token, sp, t));
		useClient(fa.token);
		await update(
			'content',
			sp,
			t,
			content('thread_discussion', { ...threadBody('admin pins me'), pinned: true }),
			{
				force: true
			}
		);
		expect((await body(sp, t)).pinned).toBe(true);
	});

	it('a member cannot release someone else’s lock, even on its own thread (no unlock grant)', async () => {
		const t = await thread(m1.token, 'pub', 'general', 'staff holds this');
		ok(await lock(mod.token, sp, t));
		refused(await unlock(m1.token, sp, t));
		lockedBy(
			await req(m1.token, 'patch', 'content', sp, t, bodyOnly({ title: 'mine' })),
			mod.shortname
		);
		expect((await body(sp, t)).title).toBe('staff holds this');
		// the holder releases it, and its author edits again
		ok(await unlock(mod.token, sp, t));
		ok(await req(m1.token, 'patch', 'content', sp, t, bodyOnly({ title: 'mine' })));
		expect((await body(sp, t)).title).toBe('mine');
	});
});

describe('moderators and folders (view and query only)', () => {
	it('lists the tier and category folders', async () => {
		expect(names(await list(mod.token, '/c/staff'))).toContain('team');
		expect(names(await list(mod.token, '/c/pub'))).toContain('general');
	});

	it('cannot create, update, move or delete a category or tier folder', async () => {
		refused(await mk(mod.token, 'folder', 'c/pub', 'modcat', {}));
		absent(await asAdmin(`folder/${SPACE}/c/pub/modcat`));

		const before = await asAdmin(`folder/${SPACE}/c/pub/general`);
		refused(
			await req(mod.token, 'update', 'folder', 'c/pub', 'general', { displayname: { en: 'pwned' } })
		);
		refused(
			await req(mod.token, 'update', 'folder', 'c/pub', 'general', {
				payload: { content_type: 'json', body: { content_resource_types: ['content', 'folder'] } }
			})
		);
		const after = await asAdmin(`folder/${SPACE}/c/pub/general`);
		expect(after.displayname).toEqual(before.displayname);
		expect(after.payload).toEqual(before.payload);

		// moving the staff tier into /c/pub would publish it in one request
		refused(await mv(mod.token, 'folder', ['c', 'staff'], ['c/pub', 'staff']));
		refused(await mv(mod.token, 'folder', ['c/pub', 'movable3'], ['c/mem', 'movable3']));
		expect(names(await list(admin, '/c', true))).toContain('staff');
		absent(await asAdmin(`folder/${SPACE}/c/pub/staff`));
		absent(await asAdmin(`folder/${SPACE}/c/mem/movable3`));

		refused(await req(mod.token, 'delete', 'folder', 'c/pub', 'movable3'));
		expect(names(await list(admin, '/c/pub', true))).toContain('movable3');
	});
});

describe('forum admin (a non-super user holding ittest_admin)', () => {
	const mgmt = (token: string, type: string, rt: string, name: string, attrs: object) =>
		req(
			token,
			type,
			rt,
			rt === 'user' ? 'users' : rt === 'role' ? 'roles' : 'permissions',
			name,
			attrs as Record<string, unknown>,
			'management'
		);

	it('promotes a member to moderator by setting roles', async () => {
		expect(await list(promoteMe.token, '/c/staff')).toEqual([]);
		ok(await mgmt(fa.token, 'update', 'user', promoteMe.shortname, { roles: MODERATOR }));
		expect((await userRecord(promoteMe.shortname)).roles).toEqual(MODERATOR);
		const t = await thread(mod.token, 'staff', 'team');
		expect(names(await list(promoteMe.token, '/c/staff/team', true))).toContain(t);
	});

	it('bans by setting is_active:false; login then fails, and unbanning restores it', async () => {
		expect((await login(banMe.shortname, banMe.password)).status).toBe('success');
		ok(await mgmt(fa.token, 'update', 'user', banMe.shortname, { is_active: false }));
		expect((await userRecord(banMe.shortname)).is_active).toBe(false);
		const denied = await login(banMe.shortname, banMe.password);
		expect(denied.status).toBe('failed');
		// the existing session dies too (dmart caches users for up to AUTH_CACHE_TTL = 5 s)
		let alive = true;
		for (let i = 0; i < 20 && alive; i++) {
			alive = (await api(banMe.token).raw('GET', '/user/profile')).ok;
			if (alive) await new Promise((r) => setTimeout(r, 500));
		}
		expect(alive).toBe(false);
		ok(await mgmt(fa.token, 'update', 'user', banMe.shortname, { is_active: true }));
		expect((await login(banMe.shortname, banMe.password)).status).toBe('success');
	}, 30_000);

	it('switches the ittest_public role off: anonymous loses /c/pub and profiles, members keep them', async () => {
		const t = await thread(m1.token, 'pub', 'general', 'gated');
		expect(names(await list(undefined, '/c/pub/general', true))).toContain(t);
		await ensureProfile(m2);
		const profile = `content/${SPACE}/profiles/${m2.shortname}/profile`;
		expect((await api().entry(profile)).shortname).toBe('profile');

		ok(await mgmt(fa.token, 'update', 'role', `${SPACE}_public`, { is_active: false }));
		expect((await roleRecord(`${SPACE}_public`)).is_active).toBe(false);
		// the admin can still read the switch (the back-office shows its state)
		expect((await api(fa.token).entry(`role/management/roles/${SPACE}_public`)).is_active).toBe(
			false
		);
		expect(await list(undefined, '/c/pub')).toEqual([]);
		expect(await list(undefined, '/c/pubstaff')).toEqual([]);
		await refusedRead(undefined, `content/${SPACE}/c/pub/general/${t}`);
		await refusedRead(undefined, profile);
		expect(await list(undefined, `/profiles/${m2.shortname}`, true)).toEqual([]);
		expect((await api(m1.token).entry(profile)).shortname).toBe('profile');
		// branding stays public, so the login page can still be branded
		expect((await api().entry(`content/${SPACE}/settings/forum`)).shortname).toBe('forum');
		expect(names(await list(m1.token, '/c/pub/general', true))).toContain(t);
	});

	// The brief expected the forum admin to restore the role here. dmart (since v1.6.7,
	// RequestHandler.ReactivationRefusalAsync) reserves switching a role, group or permission
	// back ON for a global admin, so a forum admin can turn require-login on but not off.
	// This pins that behaviour; see "Verified permission notes" in the spec.
	it('cannot switch ittest_public back on: reactivating a role needs a dmart global admin', async () => {
		const t = await thread(m1.token, 'pub', 'general', 'still gated');
		const pub = `${SPACE}_public`;
		if ((await roleRecord(pub)).is_active !== false)
			ok(await mgmt(fa.token, 'update', 'role', pub, { is_active: false }));

		const res = await mgmt(fa.token, 'update', 'role', pub, { is_active: true });
		refused(res);
		expect(failure(res).message).toMatch(/reactivating a role requires a global admin/);
		expect((await roleRecord(pub)).is_active).toBe(false);
		expect(await list(undefined, '/c/pub')).toEqual([]);

		// the global admin can (this is also what re-running the installer does)
		ok(await req(admin, 'update', 'role', 'roles', pub, { is_active: true }, 'management'));
		expect(names(await list(undefined, '/c/pub/general', true))).toContain(t);
	});

	it('cannot switch any other role (the row filter holds on update)', async () => {
		for (const r of [`${SPACE}_member`, `${SPACE}_branding`, `${SPACE}_admin`, 'super_admin']) {
			refused(await mgmt(fa.token, 'update', 'role', r, { is_active: false }));
			expect((await roleRecord(r)).is_active, r).toBe(true);
		}
		// nor read them
		await refusedRead(fa.token, `role/management/roles/${SPACE}_member`);
	});

	it('cannot change what ittest_public grants or who may grant it', async () => {
		const before = await roleRecord(`${SPACE}_public`);
		refused(
			await mgmt(fa.token, 'update', 'role', `${SPACE}_public`, {
				permissions: [...before.permissions, `${SPACE}_admin_space`]
			})
		);
		refused(
			await mgmt(fa.token, 'update', 'role', `${SPACE}_public`, {
				grantable_by: [`${SPACE}_member`]
			})
		);
		const after = await roleRecord(`${SPACE}_public`);
		expect(after.permissions).toEqual(before.permissions);
		expect(after.grantable_by).toEqual(before.grantable_by);
	});

	it('cannot set roles on a user who also holds a non-forum role, and the error is a DmartError', async () => {
		refused(await mgmt(fa.token, 'update', 'user', worldly.shortname, { roles: MODERATOR }));
		useClient(fa.token);
		await expect(
			update('user', '/users', worldly.shortname, { roles: MODERATOR }, { space: 'management' })
		).rejects.toBeInstanceOf(DmartError);
		expect((await userRecord(worldly.shortname)).roles).toEqual([...MEMBER, 'world']);
	});

	it('the @roles row filter: manages a forum member, but not an account outside the forum', async () => {
		// a member: allowed (and put back)
		ok(await mgmt(fa.token, 'update', 'user', target.shortname, { is_active: false }));
		ok(await mgmt(fa.token, 'update', 'user', target.shortname, { is_active: true }));
		// someone holding only another forum's role: hidden and untouchable
		await refusedRead(fa.token, `user/management/users/${outsider.shortname}`);
		refused(await mgmt(fa.token, 'update', 'user', outsider.shortname, { is_active: false }));
		refused(await mgmt(fa.token, 'update', 'user', outsider.shortname, { roles: MEMBER }));
		const o = await userRecord(outsider.shortname);
		expect(o.is_active).toBe(true);
		expect(o.roles).not.toContain(`${SPACE}_member`);
		// and the listing shows forum members only
		const res = await api(fa.token).query({
			space_name: 'management',
			subpath: '/users',
			filter_types: ['user'],
			limit: 1000
		});
		const seen = names(res.records ?? []);
		expect(seen).toContain(target.shortname);
		expect(seen).not.toContain(outsider.shortname);
		expect(seen).not.toContain('dmart');
	});

	describe('escalation attempts are refused', () => {
		// names a refusal should never create; listed for cleanup in case one regresses
		const fresh = () => {
			const name = `itesc_${strongPassword().slice(3, 9).toLowerCase()}`;
			everyone.push(name);
			return name;
		};

		it('creating a user with roles [super_admin]', async () => {
			for (const roles of [['super_admin'], [...MEMBER, 'super_admin']]) {
				const name = fresh();
				refused(
					await mgmt(fa.token, 'create', 'user', name, { roles, email: `${name}@montada.test` })
				);
				absent(await userRecord(name));
			}
		});

		it('creating a user with type: admin', async () => {
			const name = fresh();
			refused(
				await mgmt(fa.token, 'create', 'user', name, {
					type: 'admin',
					roles: MEMBER,
					email: `${name}@montada.test`
				})
			);
			absent(await userRecord(name));
		});

		it('setting roles that include super_admin on a forum user', async () => {
			refused(
				await mgmt(fa.token, 'update', 'user', target.shortname, {
					roles: [...MEMBER, 'super_admin']
				})
			);
			expect((await userRecord(target.shortname)).roles).toEqual(MEMBER);
		});

		it('updating the email of a forum user', async () => {
			refused(
				await mgmt(fa.token, 'update', 'user', target.shortname, { email: 'evil@montada.test' })
			);
			expect((await userRecord(target.shortname)).email).toBe(target.email);
		});

		it('changing the sign-in or mail fields of a forum user', async () => {
			const fields = [
				'force_password_change',
				'device_id',
				'locked_to_device',
				'mailbox',
				'mail_aliases',
				'services'
			];
			const before = await userRecord(target.shortname);
			for (const attrs of [
				{ force_password_change: true },
				{ device_id: 'itdevice' },
				{ locked_to_device: true },
				{ mailbox: `${target.shortname}@evil.test` },
				{ mail_aliases: ['alias@evil.test'] },
				{ services: ['mail'] }
			])
				refused(await mgmt(fa.token, 'update', 'user', target.shortname, attrs));
			const after = await userRecord(target.shortname);
			for (const k of fields) expect(after[k], k).toEqual(before[k]);
		});

		it('inviting with sign-in fields set', async () => {
			for (const extra of [{ force_password_change: true }, { locked_to_device: true }]) {
				const name = fresh();
				refused(
					await mgmt(fa.token, 'create', 'user', name, {
						roles: MEMBER,
						email: `${name}@montada.test`,
						...extra
					})
				);
				absent(await userRecord(name));
			}
		});

		it('making a forum user an admin account or adding groups', async () => {
			refused(await mgmt(fa.token, 'update', 'user', target.shortname, { type: 'admin' }));
			refused(
				await mgmt(fa.token, 'update', 'user', target.shortname, { groups: ['super_admin'] })
			);
			const t = await userRecord(target.shortname);
			expect(t.type).toBe('web');
			expect(t.groups ?? []).toEqual([]);
		});

		it('viewing or updating dmart (not a forum user)', async () => {
			await refusedRead(fa.token, 'user/management/users/dmart');
			const before = await userRecord('dmart');
			refused(await mgmt(fa.token, 'update', 'user', 'dmart', { displayname: { en: 'pwned' } }));
			refused(await mgmt(fa.token, 'update', 'user', 'dmart', { roles: MEMBER }));
			const after = await userRecord('dmart');
			expect(after.roles).toEqual(before.roles);
			expect(after.displayname).toEqual(before.displayname);
		});

		it('writing permissions or roles', async () => {
			refused(
				await mgmt(fa.token, 'create', 'permission', `${SPACE}_esc`, {
					subpaths: { __all_spaces__: ['__all_subpaths__'] },
					resource_types: [],
					actions: ['view', 'query', 'create', 'update', 'delete'],
					conditions: [],
					restricted_fields: []
				})
			);
			absent(await asAdmin(`permission/management/permissions/${SPACE}_esc`));
			refused(
				await mgmt(fa.token, 'create', 'role', `${SPACE}_esc`, {
					permissions: ['super_manager'],
					grantable_by: [`${SPACE}_admin`]
				})
			);
			absent(await asAdmin(`role/management/roles/${SPACE}_esc`));
			refused(
				await mgmt(fa.token, 'update', 'permission', `${SPACE}_public_read`, {
					actions: ['view', 'query', 'create']
				})
			);
			expect(
				(await asAdmin(`permission/management/permissions/${SPACE}_public_read`)).actions
			).toEqual(['view', 'query']);
		});
	});

	it('invites a member with roles rolesForForumRole(space, "member")', async () => {
		const name = `itinv_${strongPassword().slice(3, 9).toLowerCase()}`;
		everyone.push(name);
		ok(
			await mgmt(fa.token, 'create', 'user', name, {
				roles: MEMBER,
				email: `${name}@montada.test`,
				is_active: true
			})
		);
		const u = await userRecord(name);
		expect(u.roles).toEqual(MEMBER);
		expect(u.type).toBe('web');
		// an invite that would put the account outside the forum is refused (row filter)
		const stray = `itinv_${strongPassword().slice(3, 9).toLowerCase()}`;
		everyone.push(stray);
		refused(
			await mgmt(fa.token, 'create', 'user', stray, {
				roles: [`${SPACE}_moderator`],
				email: `${stray}@montada.test`
			})
		);
		absent(await userRecord(stray));
		refused(
			await mgmt(fa.token, 'create', 'user', stray, { roles: [], email: `${stray}@montada.test` })
		);
		absent(await userRecord(stray));
	});
});

// Daftar §7: a member's read marks and follows are its own, and so are its saved posts and its
// mutes (quick wins §1, §3). Staff read and write none of them: admin_space lists the folders the
// back office manages instead of __all_subpaths__, and no grant but the member's own (and, for
// /follows, the notifier's) reaches /reads, /follows, /saved or /prefs.
describe('reads, follows, saved posts and mutes: private to their member, forum admins and moderators included', () => {
	const FOLDERS = ['reads', 'follows', 'saved', 'prefs'] as const;
	type Folder = (typeof FOLDERS)[number];
	const KEY = 'x';
	const at = (f: Folder, u: U) => `${f}/${u.shortname}`;
	/**
	 * A read record (`seen` = n), a follow record (`following`, or `muted` for n > 1), a saved
	 * record (a thread, or a reply for n > 1) or a mute list (one ignored member, two for n > 1).
	 */
	const rec = (f: Folder, n = 1) =>
		f === 'reads'
			? content('read_record', {
					thread_subpath: '/c/pub/general/t',
					seen: n,
					read_at: new Date().toISOString()
				})
			: f === 'follows'
				? content('follow_record', {
						thread_subpath: '/c/pub/general/t',
						state: n > 1 ? 'muted' : 'following',
						since: new Date().toISOString()
					})
				: f === 'saved'
					? content('saved_record', {
							post_subpath: '/c/pub/general',
							post_shortname: 't',
							kind: n > 1 ? 'reply' : 'thread',
							saved_at: new Date().toISOString()
						})
					: content('mute_list', {
							members: n > 1 ? ['someone', 'another'] : ['someone'],
							categories: []
						});
	const unchanged = (f: Folder) =>
		f === 'reads'
			? { seen: 1 }
			: f === 'follows'
				? { state: 'following' }
				: f === 'saved'
					? { kind: 'thread' }
					: { members: ['someone'] };
	const changed = (f: Folder) =>
		f === 'reads'
			? { seen: 2 }
			: f === 'follows'
				? { state: 'muted' }
				: f === 'saved'
					? { kind: 'reply' }
					: { members: ['someone', 'another'] };
	/** `token`'s listing of `subpath` shows nothing (empty, or refused) where the global admin's does not. */
	const listsNothing = async (token: string, subpath: string) => {
		expect(
			(await list(admin, subpath)).length,
			`the global admin lists ${subpath}`
		).toBeGreaterThan(0);
		const res = await api(token).query({
			space_name: SPACE,
			subpath,
			retrieve_json_payload: true,
			limit: 1000
		});
		if (res.status === 'failed') refused(res);
		else expect(res.records ?? [], `listed under ${subpath}`).toEqual([]);
	};
	/** Every write `token` tries on m2's records is refused, and they are as m2 left them. */
	const writesRefused = async (token: string, f: Folder) => {
		const sub = at(f, m2);
		refused(await mk(token, 'content', sub, 'y', rec(f)));
		absent(await asAdmin(`content/${SPACE}/${sub}/y`));
		refused(await req(token, 'update', 'content', sub, KEY, rec(f, 2)));
		refused(await req(token, 'delete', 'content', sub, KEY));
		expect(await body(sub, KEY)).toMatchObject(unchanged(f));
	};

	beforeAll(async () => {
		// m2's own records, written as m2
		for (const f of FOLDERS) ok(await mk(m2.token, 'content', at(f, m2), KEY, rec(f)));
	});

	it('a member creates, reads, lists, updates and deletes its own records', async () => {
		for (const f of FOLDERS) {
			const sub = at(f, m1);
			ok(await mk(m1.token, 'content', sub, KEY, rec(f)));
			expect((await api(m1.token).entry(`content/${SPACE}/${sub}/${KEY}`)).shortname).toBe(KEY);
			expect(names(await list(m1.token, `/${sub}`, true))).toEqual([KEY]);
			ok(await req(m1.token, 'update', 'content', sub, KEY, rec(f, 2)));
			expect(await body(sub, KEY)).toMatchObject(changed(f));
			ok(await req(m1.token, 'delete', 'content', sub, KEY));
			absent(await asAdmin(`content/${SPACE}/${sub}/${KEY}`));
		}
	});

	it('a member can neither list, read nor write another member’s', async () => {
		for (const f of FOLDERS) {
			// a listing of the whole folder holds its own records at most
			ok(await mk(m1.token, 'content', at(f, m1), 'mine', rec(f)));
			const whole = await api(m1.token).query({ space_name: SPACE, subpath: `/${f}`, limit: 1000 });
			if (whole.status === 'failed') refused(whole);
			else
				for (const r of whole.records ?? [])
					expect(`${r.subpath}/${r.shortname}`.replace(/^\/+/, '')).toMatch(
						new RegExp(`^${at(f, m1)}/`)
					);
			await listsNothing(m1.token, `/${at(f, m2)}`);
			await refusedRead(m1.token, `content/${SPACE}/${at(f, m2)}/${KEY}`);
			await writesRefused(m1.token, f);
		}
	});

	it('a forum admin can neither list, read nor write any member’s', async () => {
		for (const f of FOLDERS) {
			await listsNothing(fa.token, `/${f}`);
			await listsNothing(fa.token, `/${at(f, m2)}`);
			await refusedRead(fa.token, `content/${SPACE}/${at(f, m2)}/${KEY}`);
			await writesRefused(fa.token, f);
		}
	});

	it('nor can a moderator', async () => {
		for (const f of FOLDERS) {
			await listsNothing(mod.token, `/${f}`);
			await listsNothing(mod.token, `/${at(f, m2)}`);
			await refusedRead(mod.token, `content/${SPACE}/${at(f, m2)}/${KEY}`);
			await writesRefused(mod.token, f);
		}
	});

	it('a member moves neither a post into its own folders nor a record out (tags)', async () => {
		const sp = 'c/pub/general';
		const t = await thread(m1.token, 'pub', 'general', 'not a read mark');
		for (const f of FOLDERS) {
			refused(await mv(m1.token, 'content', [sp, t], [at(f, m1), t]));
			absent(await asAdmin(`content/${SPACE}/${at(f, m1)}/${t}`));
		}
		expect((await body(sp, t)).title).toBe('not a read mark');
		const from: [string, string] = [at('reads', m1), 'mv'];
		ok(await mk(m1.token, 'content', from[0], from[1], rec('reads')));
		for (const to of [
			[at('follows', m1), 'mv'],
			[at('saved', m1), 'mv'],
			[at('prefs', m1), 'mv'],
			[at('reads', m2), 'mv'],
			[`profiles/${m1.shortname}`, 'mv'],
			['reports', 'mv'],
			[at('reads', m1), 'mv2']
		] as [string, string][]) {
			refused(await mv(m1.token, 'content', from, to));
			absent(await asAdmin(`content/${SPACE}/${to[0]}/${to[1]}`));
		}
		expect(await body(...from)).toMatchObject(unchanged('reads'));
	});

	// A reply alert names its thread, so reading inboxes would show who follows what.
	it('a forum admin reads and changes no other member’s inbox, and still notifies', async () => {
		const inbox = `notifications/${m2.shortname}`;
		// a moderation notice, as the back office sends one, is still delivered
		const sent = await mk(
			fa.token,
			'content',
			inbox,
			'auto',
			content('notification', {
				kind: 'moderation',
				action: 'pinned',
				actor: fa.shortname,
				target: { subpath: '/c/pub/general', shortname: 'x' },
				excerpt: 'pinned',
				read: false
			})
		);
		ok(sent);
		const n = sent.records[0].shortname;
		expect(names(await list(m2.token, `/${inbox}`, true))).toContain(n);
		// but its sender can't read it back, list that inbox, or change what is in it
		for (const who of [fa, mod]) {
			await listsNothing(who.token, `/${inbox}`);
			await refusedRead(who.token, `content/${SPACE}/${inbox}/${n}`);
			refused(
				await req(who.token, 'patch', 'content', inbox, n, content('notification', { read: true }))
			);
			refused(await req(who.token, 'delete', 'content', inbox, n));
		}
		expect(await body(inbox, n)).toMatchObject({ kind: 'moderation', read: false });
	});

	it('a forum admin cannot grant the notifier role (only a global admin can)', async () => {
		const notifier = notifierAccount(SPACE);
		// the role exists, so a refusal is the privilege floor and not a missing role
		const role = await roleRecord(notifier);
		expect(role.shortname).toBe(notifier);
		expect(role.grantable_by ?? []).toEqual([]);
		refused(
			await req(
				fa.token,
				'update',
				'user',
				'users',
				m2.shortname,
				{ roles: [...MEMBER, notifier] },
				'management'
			)
		);
		expect((await userRecord(m2.shortname)).roles).toEqual(MEMBER);
		// nor invite an account holding it
		const name = `itinv_${strongPassword().slice(3, 9).toLowerCase()}`;
		everyone.push(name);
		refused(
			await req(
				fa.token,
				'create',
				'user',
				'users',
				name,
				{ roles: [...MEMBER, notifier], email: `${name}@montada.test` },
				'management'
			)
		);
		absent(await userRecord(name));
	});
});

// Last, on purpose: should this regress, the forum space is gone for the rest of the file.
describe('forum admin and the space record itself', () => {
	it('cannot update or delete the forum space (admin_space lists only what the back office writes)', async () => {
		const at = `space/${SPACE}/__root__/${SPACE}`;
		const before = await asAdmin(at);
		expect(before.shortname).toBe(SPACE);
		refused(await req(fa.token, 'update', 'space', '/', SPACE, { displayname: { en: 'pwned' } }));
		refused(await req(fa.token, 'update', 'space', '/', SPACE, { is_active: false }));
		refused(await req(fa.token, 'delete', 'space', '/', SPACE));
		const after = await asAdmin(at);
		expect(after.shortname).toBe(SPACE);
		expect(after.is_active).toBe(before.is_active);
		expect(after.displayname).toEqual(before.displayname);
		// control: the forum admin still writes the forum's own records
		ok(
			await req(
				fa.token,
				'patch',
				'content',
				'settings',
				'forum',
				content('forum_settings', { tagline: { en: 'admin was here', ar: 'admin' } })
			)
		);
		expect((await body('settings', 'forum')).tagline.en).toBe('admin was here');
	});
});
