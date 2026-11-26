/* eslint-disable @typescript-eslint/no-explicit-any */
// Bans vs accounts a forum admin must not manage (Task 8 review, security gap). Spec §19 shows
// dmart refuses a ROLE change on an account that holds a role the forum admin can't grant;
// this proves the same for a ban (is_active:false), and for a forum admin banning itself.
// Every refusal is read back as the global admin: "refused" means "still active".
// Also: the moderation tools (moderation.ts) on a thread its author has locked (review A-C1).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Nobody is signed in to the app here (the tests drive dmart with tokens): the session only
// answers moveThread's own check, which dmart's grants make true for these moderators anyway.
vi.mock('$lib/state/session.svelte', () => ({
	session: { user: null, access: { canModerate: () => true } }
}));
import { hardDelete, moveThread, setLocked, setPinned } from '$lib/forum/admin/moderation';
import { toReply, toThread } from '$lib/model/mappers';
import { rolesForForumRole } from '$lib/model/permissions';
import {
	SPACE,
	failure,
	freshForum,
	ittestInput,
	list,
	reply,
	req,
	thread,
	useClient
} from './forum';
import { adminToken, api, grantRoles, login, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
const MEMBER = rolesForForumRole(SPACE, 'member');
const MODERATOR = rolesForForumRole(SPACE, 'moderator');
const ADMIN = rolesForForumRole(SPACE, 'admin');

let admin: string;
let fa: U, plain: U, guarded: U, mod: U, author: U;
const everyone: string[] = [];

async function user(prefix: string, roles: string[]): Promise<U> {
	const u = await registerUser(prefix);
	everyone.push(u.shortname);
	await grantRoles(u.shortname, roles);
	return u;
}

const userRecord = (name: string) => api(admin).entry(`user/management/users/${name}`);
const setActive = (token: string, name: string, active: boolean) =>
	req(token, 'update', 'user', 'users', name, { is_active: active }, 'management');
const ok = (res: any) => expect(res.status, JSON.stringify(res.error)).toBe('success');
const refused = (res: any) => {
	const f = failure(res);
	expect(res.status, 'expected a refusal').toBe('failed');
	expect(
		[401, 220, 404].includes(f.code as number) ||
			/not allowed|requires a global admin|cannot grant|your own account/i.test(f.message),
		`expected an authorization refusal, got ${JSON.stringify(f)}`
	).toBe(true);
};

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[fa, plain, guarded, mod, author] = await Promise.all([
		user('itmoda', ADMIN),
		user('itmodm', MEMBER),
		// a forum member who also holds a role the forum admin cannot grant
		user('itmodg', [...MEMBER, 'world']),
		user('itmodr', MODERATOR),
		// posts and locks below (the ban tests end `plain`'s session)
		user('itmodx', MEMBER)
	]);
}, 60_000);

afterAll(async () => {
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, 'management');
});

describe('forum admin bans', () => {
	it('control: bans and unbans a plain forum member', async () => {
		ok(await setActive(fa.token, plain.shortname, false));
		expect((await userRecord(plain.shortname)).is_active).toBe(false);
		ok(await setActive(fa.token, plain.shortname, true));
		expect((await userRecord(plain.shortname)).is_active).toBe(true);
	});

	it('cannot ban a member who also holds a role it cannot grant', async () => {
		refused(await setActive(fa.token, guarded.shortname, false));
		const rec = await userRecord(guarded.shortname);
		expect(rec.is_active).toBe(true);
		expect(rec.roles).toEqual([...MEMBER, 'world']);
		expect((await login(guarded.shortname, guarded.password)).status).toBe('success');
	});

	it('cannot ban itself', async () => {
		refused(await setActive(fa.token, fa.shortname, false));
		expect((await userRecord(fa.shortname)).is_active).toBe(true);
	});
});

describe('moderation tools on posts their author has locked (review A-C1)', () => {
	const lock = async (token: string, subpath: string, shortname: string) =>
		(await api(token).raw('PUT', `/managed/lock/content/${SPACE}/${subpath}/${shortname}`)).json();
	const threadAt = async (subpath: string, sn: string) =>
		toThread((await list(admin, subpath, true)).find((r) => r.shortname === sn));
	const lounge = ittestInput().categories.find((c) => c.key === 'lounge')!;

	it('a moderator pins, locks and moves a member-locked thread, and deletes a locked reply', async () => {
		const t = await thread(author.token, 'pub', 'general', 'locked by its author');
		const r1 = await reply(author.token, `c/pub/general/${t}`, 'one');
		const r2 = await reply(author.token, `c/pub/general/${t}`, 'two');
		ok(await lock(author.token, 'c/pub/general', t));
		ok(await lock(author.token, `c/pub/general/${t}`, r1));
		ok(await lock(author.token, `c/pub/general/${t}`, r2));
		useClient(mod.token);

		await setPinned(await threadAt('/c/pub/general', t), true);
		await setLocked(await threadAt('/c/pub/general', t), true);
		const body = (await threadAt('/c/pub/general', t)).body;
		expect(body).toMatchObject({ pinned: true, locked: true });

		const rec = (await list(admin, `/c/pub/general/${t}`, true)).find((x) => x.shortname === r2);
		await hardDelete(toReply(rec));
		expect((await list(admin, `/c/pub/general/${t}`, true)).map((x) => x.shortname)).toEqual([r1]);

		// the moderator's grants hold no folder write: moving into an existing category needs none
		ok(await lock(author.token, 'c/pub/general', t));
		await moveThread(await threadAt('/c/pub/general', t), lounge);
		expect((await list(admin, '/c/mem/lounge', true)).map((x) => x.shortname)).toContain(t);
		expect((await list(admin, `/c/mem/lounge/${t}`, true)).map((x) => x.shortname)).toEqual([r1]);
		expect(await list(admin, `/c/pub/general/${t}`)).toEqual([]);
	}, 60_000);
});
