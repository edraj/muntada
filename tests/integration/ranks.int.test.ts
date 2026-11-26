/* eslint-disable @typescript-eslint/no-explicit-any */
// Earned ranks against the live dmart (src/lib/forum/ranks.ts, src/lib/model/ranks.ts): a member's
// points are their live threads and replies plus 10 per answer someone else accepted, read for
// every author at once (one aggregation and one joined search per scope), for a member and a
// visitor alike; the forum admin saves a ladder and a visitor reads it with the settings; the
// schema refuses an 11-rung ladder; and a forum from before ranks (old schema, no marker) reads
// as "needs update" with ranks off, keeps saving its other settings, and gets both from
// "Update forum" without its stored settings changing. The joined search pages after its join:
// a member with more than two pages of replies, a few of them accepted and far apart, gets them
// all (a join that filtered each page after its limit would stop the paging at the first).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});

// the real client, with its queries recorded
vi.mock('$lib/dmart/client', async (orig) => {
	const real = await orig<typeof import('$lib/dmart/client')>();
	return { ...real, query: vi.fn(real.query) };
});

import { query } from '$lib/dmart/client';
import { updateSettings } from '$lib/forum/admin/settingsAdmin';
import { forgetPostCounts } from '$lib/forum/postCounts';
import {
	ACCEPTED_PAGE,
	acceptedCounts,
	cachedPoints,
	forgetAcceptedCounts,
	primeRanks,
	probeRanks
} from '$lib/forum/ranks';
import { fetchSettings } from '$lib/forum/settings';
import { NOT_DELETED } from '$lib/forum/threads';
import { RANKS_READY } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import { defaultLadder, rankFor, ranksShown } from '$lib/model/ranks';
import { forumSettingsSchema } from '$lib/model/schemas';
import { runInstall, updateInput } from '$lib/setup/installer';
import { SPACE, bodyOnly, content, freshForum, reply, req, thread, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let fa: U, ann: U, bob: U, cat: U;
/** The paging case's member (its own describe makes them). */
let dan: U | undefined;
const SCOPES = ['/c/pub', '/c/mem'];
const QA = ['thread_question'];

async function member(prefix: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	return u;
}

/** A body patch as the post's owner: what posting.ts's patchBody sends. */
async function patchBody(
	token: string,
	subpath: string,
	shortname: string,
	body: Record<string, unknown>
): Promise<void> {
	const res = await req(token, 'update', 'content', subpath, shortname, bodyOnly(body));
	expect(res.status, JSON.stringify(res.error ?? '')).toBe('success');
}

/** `asker` asks in pub/qa, `answerer` answers, and `asker` accepts that answer. */
async function acceptedAnswer(asker: U, answerer: U, title: string) {
	const q = await thread(asker.token, 'pub', 'qa', title, 'question');
	const a = await reply(answerer.token, `c/pub/qa/${q}`, 'answer');
	await patchBody(asker.token, 'c/pub/qa', q, { accepted_reply: a });
	return { q, a };
}

/** A light update of the stored settings body as `token` (dmart merges `body` in). */
function patchSettings(token: string, body: Record<string, unknown>) {
	return req(token, 'update', 'content', 'settings', 'forum', {
		payload: { content_type: 'json', schema_shortname: 'forum_settings', body }
	});
}

async function storedBody(): Promise<any> {
	const e = await api(await adminToken()).entry(`content/${SPACE}/settings/forum`);
	return e.payload?.body ?? e.attributes?.payload?.body;
}

/** The queries `run` sent. */
async function counted<T>(run: () => Promise<T>): Promise<{ out: T; queries: any[] }> {
	vi.mocked(query).mockClear();
	const out = await run();
	return { out, queries: vi.mocked(query).mock.calls.map(([q]) => q) };
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[fa, ann, bob, cat] = await Promise.all([
		registerUser('itrkfa'),
		member('itrka'),
		member('itrkb'),
		member('itrkc')
	]);
	await grantRoles(fa.shortname, rolesForForumRole(SPACE, 'admin'));
	// ann: a discussion with a reply of her own, a reply in the members' lounge, an answer bob
	// accepted, and her own question whose accepted answer is her own (it earns nothing):
	// 6 posts, 1 accepted answer: 16 points
	const d = await thread(ann.token, 'pub', 'general', 'ann talks');
	await reply(ann.token, `c/pub/general/${d}`);
	const lounge = await thread(bob.token, 'mem', 'lounge', 'bob lounges');
	await reply(ann.token, `c/mem/lounge/${lounge}`);
	await acceptedAnswer(bob, ann, 'bob asks');
	await acceptedAnswer(ann, ann, 'ann asks herself');
	// bob: 3 threads (lounge, 2 questions), 1 reply: 4 posts; cat: an accepted answer she then
	// deleted (it counts as neither a post nor an answer), and one on a question bob deleted
	// (still her live reply: 1 post, no answer)
	const gone = await acceptedAnswer(bob, cat, 'bob asks again');
	await patchBody(cat.token, `c/pub/qa/${gone.q}`, gone.a, { deleted: true, body: '' });
	const dropped = await acceptedAnswer(bob, cat, 'bob asks a third time');
	await patchBody(bob.token, 'c/pub/qa', dropped.q, { deleted: true, body: '' });
	await reply(bob.token, `c/pub/general/${d}`);
}, 180_000);

afterAll(async () => {
	for (const u of [fa, ann, bob, cat, dan])
		if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
});

describe('earned ranks', () => {
	it('counts accepted answers for every author at once, in one search per scope', async () => {
		useClient(bob.token);
		const users = [ann.shortname, bob.shortname, cat.shortname];
		const { out, queries } = await counted(() => acceptedCounts(users, SCOPES, QA));
		expect(out).toEqual(
			new Map([
				[ann.shortname, 1],
				[bob.shortname, 0],
				[cat.shortname, 0]
			])
		);
		expect(queries).toHaveLength(SCOPES.length);
	});

	it('a visitor counts the public answers alike', async () => {
		useClient(null);
		expect(await acceptedCounts([ann.shortname], ['/c/pub'], QA)).toEqual(
			new Map([[ann.shortname, 1]])
		);
	});

	it('points: live posts plus 10 per accepted answer, one batch of each per scope', async () => {
		useClient(bob.token);
		forgetPostCounts();
		forgetAcceptedCounts();
		vi.mocked(query).mockClear();
		primeRanks([ann.shortname, bob.shortname, cat.shortname], SCOPES, QA, bob.shortname);
		await vi.waitFor(() => {
			expect(cachedPoints(ann.shortname)).toBe(16);
			expect(cachedPoints(bob.shortname)).toBe(4);
			expect(cachedPoints(cat.shortname)).toBe(1);
		});
		// an aggregation (posts) and a joined search (answers) per scope, for all three
		expect(vi.mocked(query)).toHaveBeenCalledTimes(2 * SCOPES.length);
		expect(rankFor(16, defaultLadder())?.name.en).toBe('Member');

		// a visitor reads the public scope only: the lounge's thread and reply are left out
		useClient(null);
		primeRanks([ann.shortname], ['/c/pub'], QA, null);
		await vi.waitFor(() => expect(cachedPoints(ann.shortname)).toBe(15));
	});

	it('the forum admin turns ranks on; a visitor reads them with the settings', async () => {
		useClient(fa.token);
		expect(await probeRanks()).toBe('ready');
		const ranks = { on: true, ladder: defaultLadder() };
		const saved = await updateSettings((s) => ({ ...s, ranks }));
		expect(saved.ranks).toEqual(ranks);
		useClient(null);
		const read = await fetchSettings();
		expect(read?.ranks).toEqual(ranks);
		expect(ranksShown(read?.ranks)).toBe(true);
	});

	it('the schema refuses an 11-rung ladder, an unknown key and a fraction of a point', async () => {
		const eleven = Array.from({ length: 11 }, (_, i) => ({ name: { en: `R${i}` }, min: i }));
		for (const bad of [
			{ on: true, ladder: eleven },
			{ on: true, ladder: defaultLadder(), colour: 'red' },
			{ on: true, ladder: [{ name: { en: 'Half' }, min: 0.5 }] }
		]) {
			const res = await patchSettings(fa.token, { ranks: bad });
			expect(res.status, JSON.stringify(bad).slice(0, 60)).toBe('failed');
		}
		expect((await storedBody()).ranks.ladder).toHaveLength(5);
	});

	it('a member cannot write the settings', async () => {
		const res = await patchSettings(ann.token, { ranks: { on: false, ladder: [] } });
		expect(res.status).toBe('failed');
		expect((await storedBody()).ranks.on).toBe(true);
	});

	it('a forum from before ranks: off and "needs update", saves its settings, and "Update forum" brings them', async () => {
		const root = await adminToken();
		// what an older install left: the settings schema without `ranks`, no marker, and a body
		// that never had them
		const old: any = structuredClone(forumSettingsSchema);
		delete old.properties.ranks;
		const put = await req(root, 'update', 'schema', 'schema', 'forum_settings', {
			payload: { content_type: 'json', schema_shortname: 'meta_schema', body: old }
		});
		expect(put.status, JSON.stringify(put)).toBe('success');
		const del = await req(root, 'delete', 'content', 'settings', RANKS_READY, {});
		expect(del.status, JSON.stringify(del)).toBe('success');
		const body = await storedBody();
		// dmart merges an update into the stored body: a null takes the key out
		body.ranks = null;
		const reset = await req(root, 'update', 'content', 'settings', 'forum', {
			payload: { content_type: 'json', schema_shortname: 'forum_settings', body }
		});
		expect(reset.status, JSON.stringify(reset)).toBe('success');

		useClient(fa.token);
		expect(await probeRanks()).toBe('needs_update');
		// readers: no ranks to show, so no page reads any points
		useClient(null);
		const read = await fetchSettings();
		expect(read?.ranks).toBeNull();
		expect(ranksShown(read?.ranks)).toBe(false);
		// the admin's other cards keep saving (what is stored for ranks stays none)
		useClient(fa.token);
		const tagline = { en: 'Still saving', ar: 'ما زال يحفظ' };
		await updateSettings((s) => ({ ...s, tagline }));
		expect((await storedBody()).tagline).toEqual(tagline);

		useClient(root);
		await runInstall(await updateInput(SPACE), () => {});
		useClient(fa.token);
		expect(await probeRanks()).toBe('ready');
		const schema = await api(root).entry(`schema/${SPACE}/schema/forum_settings`);
		const sb = schema.payload?.body ?? schema.attributes?.payload?.body;
		expect(sb.properties.ranks.properties.ladder.maxItems).toBe(10);
		const after = await storedBody();
		expect(after.ranks ?? null).toBeNull();
		expect(after.tagline).toEqual(tagline);
		// and now the ladder saves
		const saved = await updateSettings((s) => ({
			...s,
			ranks: { on: true, ladder: defaultLadder() }
		}));
		expect(saved.ranks?.on).toBe(true);
	});
});

/** `n` replies by `token` under the thread at `sub`, 50 to a request (in that order). */
async function manyReplies(token: string, sub: string, n: number): Promise<void> {
	for (let i = 0; i < n; i += 50) {
		const res = await api(token).request({
			request_type: 'create',
			space_name: SPACE,
			records: Array.from({ length: Math.min(50, n - i) }, () => ({
				resource_type: 'content',
				subpath: sub,
				shortname: 'auto',
				attributes: {
					is_active: true,
					...content('reply', { body: 'more', quote_of: null, deleted: false })
				}
			}))
		});
		expect(res.status, JSON.stringify(res.error ?? '')).toBe('success');
	}
}

describe('accepted answers past a page of replies', () => {
	/** dan's three accepted answers, oldest first. */
	const answers: string[] = [];

	beforeAll(async () => {
		dan = await member('itrkd');
		// dan: 10 replies, an answer bob accepts, a page of replies, another, a page, the third,
		// 5 more: the three sit on three different pages of dan's replies, oldest first
		const d = await thread(dan.token, 'pub', 'general', 'dan talks a lot');
		const sub = `c/pub/general/${d}`;
		await manyReplies(dan.token, sub, 10);
		answers.push((await acceptedAnswer(bob, dan, 'bob asks dan')).a);
		await manyReplies(dan.token, sub, ACCEPTED_PAGE);
		answers.push((await acceptedAnswer(bob, dan, 'bob asks dan again')).a);
		await manyReplies(dan.token, sub, ACCEPTED_PAGE);
		answers.push((await acceptedAnswer(bob, dan, 'bob asks dan once more')).a);
		await manyReplies(dan.token, sub, 5);
	}, 300_000);

	it('the join filters before the page: every accepted answer counts, not those of the first page', async () => {
		const u = dan!;
		useClient(u.token);
		// the control: without the join, the same search pages through full pages of dan's
		// replies, each accepted answer on a page of its own
		const pages: string[][] = [];
		for (let page = 0; page < 3; page++) {
			const { records } = await query({
				type: 'search',
				subpath: '/c/pub',
				filter_types: ['content'],
				filter_schema_names: ['reply'],
				search: `@owner_shortname:${u.shortname} ${NOT_DELETED}`,
				sort_by: 'created_at',
				sort_type: 'ascending',
				limit: ACCEPTED_PAGE,
				offset: page * ACCEPTED_PAGE,
				retrieve_total: false
			});
			pages.push(records.map((r) => r.shortname));
		}
		// 10 + 1 + ACCEPTED_PAGE + 1 + ACCEPTED_PAGE + 1 + 5 replies: 18 on the third page
		expect(pages.map((p) => p.length)).toEqual([ACCEPTED_PAGE, ACCEPTED_PAGE, 18]);
		expect(answers.map((a) => pages.findIndex((p) => p.includes(a)))).toEqual([0, 1, 2]);

		// the joined search: one page holding the three (a join applied after the limit would
		// have left the first page's one, short of a full page, and the paging would stop there)
		const { out, queries } = await counted(() => acceptedCounts([u.shortname], ['/c/pub'], QA));
		expect(out).toEqual(new Map([[u.shortname, 3]]));
		expect(queries).toHaveLength(1);
		const [answered] = await Promise.all(vi.mocked(query).mock.results.map((r) => r.value));
		expect(answered.records.map((r: any) => r.shortname).sort()).toEqual([...answers].sort());
	});
});
