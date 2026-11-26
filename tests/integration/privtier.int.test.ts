/* eslint-disable @typescript-eslint/no-explicit-any */
// The private tier: /c/priv is reached by the forum admin only through the base roles, and
// moderators' grants stop at the five shared tiers. Default `ittest` space.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Category } from '$lib/model/types';
import { runInstall } from '$lib/setup/installer';
import {
	SPACE,
	content,
	freshForum,
	ittestInput,
	list,
	mk,
	reply,
	req,
	thread,
	threadBody,
	useClient
} from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let member: U, mod: U, fa: U;
let secret: string;
const everyone: string[] = [];

async function user(prefix: string, roles: string[]): Promise<U> {
	const u = await registerUser(prefix);
	everyone.push(u.shortname);
	await grantRoles(u.shortname, roles);
	return u;
}

const founders: Category = {
	key: 'founders',
	name: { en: 'Founders', ar: 'المؤسسون' },
	description: {},
	icon: 'message-square',
	color: '#0369a1',
	order: 20,
	parent: null,
	post_types: ['discussion'],
	tier: 'priv'
};
const names = (recs: any[]) => recs.map((r) => r.shortname);
const ok = (res: any) => expect(res.status, JSON.stringify(res.error)).toBe('success');

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	useClient(admin);
	const input = ittestInput();
	await runInstall({ ...input, categories: [founders] }, () => {});
	[member, mod, fa] = await Promise.all([
		user('itpm', rolesForForumRole(SPACE, 'member')),
		user('itpmod', rolesForForumRole(SPACE, 'moderator')),
		user('itpadm', rolesForForumRole(SPACE, 'admin'))
	]);
	secret = await thread(fa.token, 'priv', 'founders', 'secret');
}, 60_000);

afterAll(async () => {
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, 'management');
});

describe('the private tier', () => {
	it('a member, a built-in moderator and a visitor neither list /c/priv/founders nor read a thread there by name', async () => {
		for (const token of [member.token, mod.token, undefined]) {
			expect(await list(token, '/c/priv/founders', true)).toEqual([]);
			const got = await api(token).entry(`content/${SPACE}/c/priv/founders/${secret}`);
			expect(got.status).toBe('failed');
		}
	});

	it('the forum admin lists, reads and posts in /c/priv/founders', async () => {
		expect(names(await list(fa.token, '/c/priv/founders', true))).toContain(secret);
		const got = await api(fa.token).entry(`content/${SPACE}/c/priv/founders/${secret}`);
		expect(got.shortname).toBe(secret);
		const t2 = await thread(fa.token, 'priv', 'founders', 'second');
		const r = await reply(fa.token, `c/priv/founders/${t2}`);
		expect(names(await list(fa.token, `/c/priv/founders/${t2}`, true))).toEqual([r]);
	});

	it('a built-in moderator still pins, locks, moves and deletes in c/staff/team and lists /reports', async () => {
		const t = await thread(fa.token, 'staff', 'team', 'staff thread');
		ok(
			await req(
				mod.token,
				'patch',
				'content',
				'c/staff/team',
				t,
				content('thread_discussion', { pinned: true, locked: true })
			)
		);
		const stored = await api(admin).entry(`content/${SPACE}/c/staff/team/${t}`);
		expect(stored.payload.body).toMatchObject({ pinned: true, locked: true });
		ok(
			await req(mod.token, 'move', 'content', 'c/staff/team', t, {
				src_subpath: 'c/staff/team',
				src_shortname: t,
				dest_subpath: 'c/pub/movable',
				dest_shortname: t
			})
		);
		const gone = await mk(
			fa.token,
			'content',
			'c/staff/team',
			'del',
			content('thread_discussion', threadBody('x'))
		);
		ok(gone);
		ok(await req(mod.token, 'delete', 'content', 'c/staff/team', 'del'));
		// a fresh forum has no reports and an unpermitted query answers empty: file one first
		const filed = await mk(
			member.token,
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
		ok(filed);
		expect(names(await list(mod.token, '/reports', true))).toContain(filed.records[0].shortname);
	});
});
