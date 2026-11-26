// A thread is a record with a thread schema (Task 2b). dmart's folder policy checks a schema only
// when the entry declares one, so a holder of a Reply-only custom role can create a schema-less
// record in a category. The forum must never show it as a thread, a count or a search hit.
import { appendFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { threadCounts } from '$lib/forum/categoryCounts';
import { activeToday, topWeekPage, latestPinnedFirst } from '$lib/forum/lists';
import { searchPosts } from '$lib/forum/search';
import { getThread, latestThreads, listThreads } from '$lib/forum/threads';
import { newKey } from '$lib/forum/badges/keys';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Category } from '$lib/model/types';
import { runInstall } from '$lib/setup/installer';
import {
	SPACE,
	dropAllCustomRoles,
	freshForum,
	ittestInput,
	mk,
	putCustomRole,
	reply,
	req,
	thread,
	threadBody,
	useClient
} from './forum';
import { adminToken, grantRoles, registerUser } from './http';

// the snippet needs a DOM; no part of this suite looks at it
vi.mock('$lib/markdown', () => ({ excerpt: (s: string) => s }));

type U = Awaited<ReturnType<typeof registerUser>>;
const CAT: Category = {
	key: 'vip_room',
	name: { en: 'VIP', ar: 'VIP' },
	description: {},
	icon: 'message-square',
	color: '#0369a1',
	order: 30,
	parent: null,
	post_types: ['discussion'],
	tier: 'priv'
};
const JUNK_WORD = 'zzjunkrecord';
const REAL_WORD = 'zzrealthread';
const REPLY_WORD = 'zzrealreply';
const SP = 'c/priv/vip_room';

let admin: string;
let holder: U, fa: U;
const everyone: string[] = [];
let realThread: string;
let junk: string | null = null;
let junkAnswer = '';

async function user(prefix: string, roles: string[]): Promise<U> {
	const u = await registerUser(prefix);
	everyone.push(u.shortname);
	await grantRoles(u.shortname, roles);
	return u;
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	useClient(admin);
	await runInstall({ ...ittestInput(), categories: [CAT] }, () => {});
	holder = await user('itts_h', rolesForForumRole(SPACE, 'member'));
	fa = await user('itts_a', rolesForForumRole(SPACE, 'admin'));
	const role = await putCustomRole({
		key: newKey('r'),
		name: { en: 'Reply only', ar: 'رد فقط' },
		powers: { vip_room: 'reply' }
	});
	await grantRoles(holder.shortname, [...rolesForForumRole(SPACE, 'member'), role]);
	realThread = await thread(fa.token, 'priv', 'vip_room', REAL_WORD);
	await reply(holder.token, `${SP}/${realThread}`, REPLY_WORD);
	// the holder starts a "thread" without a schema
	const res = await mk(holder.token, 'content', SP, 'auto', {
		payload: { content_type: 'json', body: threadBody(JUNK_WORD) }
	});
	junkAnswer = JSON.stringify(res.status === 'success' ? 'created' : (res.error ?? res));
	if (process.env.PERM_TRACE)
		appendFileSync(process.env.PERM_TRACE, `threadschema :: schema-less create -> ${junkAnswer}\n`);
	if (res.status === 'success') junk = res.records[0].shortname;
}, 90_000);

afterAll(async () => {
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, 'management');
	await dropAllCustomRoles();
}, 60_000);

// Forum-wide reads (counts, lists) query the person's scopes: the whole private tier for the
// admin, the category alone for the holder (accessFor's category scope).
describe.each([
	['the forum admin', () => fa.token, '/c/priv'],
	['the Reply holder', () => holder.token, `/${SP}`]
])('as %s', (_who, token, scope) => {
	const needJunk = (ctx: { skip: (m: string) => void }) => {
		if (!junk)
			ctx.skip(`dmart refused the schema-less create now (${junkAnswer}); nothing to hide`);
	};

	it('the real thread shows everywhere (positive control)', async () => {
		useClient(token());
		const { threads, total } = await listThreads(CAT);
		expect(threads.map((t) => t.shortname)).toEqual([realThread]);
		expect(total).toBe(1);
		expect((await threadCounts([scope])).get('/c/priv/vip_room')).toBe(1);
		const { hits } = await searchPosts(REAL_WORD, { scopes: ['/c/priv/vip_room'] });
		expect(hits.map((h) => h.thread.shortname)).toEqual([realThread]);
		const { hits: replyHits } = await searchPosts(REPLY_WORD, { scopes: ['/c/priv/vip_room'] });
		expect(replyHits.map((h) => h.kind)).toEqual(['reply']);
		expect((await getThread(CAT, realThread))?.postType).toBe('discussion');
	});

	it('a schema-less record is no thread, count, search hit or list item', async (ctx) => {
		needJunk(ctx);
		useClient(token());
		const { pinned, threads, total } = await listThreads(CAT);
		expect([...pinned, ...threads].map((t) => t.shortname)).not.toContain(junk);
		expect(total).toBe(1);
		expect((await searchPosts(JUNK_WORD, { scopes: ['/c/priv/vip_room'] })).hits).toEqual([]);
		expect(await getThread(CAT, junk!)).toBeNull();
		expect((await threadCounts([scope])).get('/c/priv/vip_room')).toBe(1);
		expect((await searchPosts(JUNK_WORD, { scopes: [scope] })).hits).toEqual([]);
		const shown = (xs: { thread: { shortname: string } }[]) => xs.map((x) => x.thread.shortname);
		expect(shown(await latestThreads([scope]))).toEqual([realThread]);
		expect(shown(await topWeekPage([scope])).filter((n) => n === junk)).toEqual([]);
		expect(shown((await latestPinnedFirst([scope])).items ?? [])).not.toContain(junk);
		expect((await activeToday([scope])).get('vip_room') ?? 0).toBeLessThanOrEqual(1);
	});
});
