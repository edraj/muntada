/* eslint-disable @typescript-eslint/no-explicit-any */
// Auto-moderation (round 3, feature 11): the rules' folder and grants (always), and the
// montada_automod dmart plugin applying them (only where the dmart at DMART_URL runs it for
// ITTEST_SPACE: plugins/install.sh --home <h> --space <ITTEST_SPACE> --dmart-url <DMART_URL>, then
// dmart started with MONTADA_DMART_HOME=<h>; ITTEST_PLUGINS=1 makes a missing plugin a failure).
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const sess = vi.hoisted(() => ({
	session: {
		user: null as { shortname: string } | null,
		isMember: true,
		access: { canReply: () => true, canModerate: () => false, level: () => null }
	}
}));
vi.mock('$lib/state/session.svelte', () => sess);
vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});
vi.mock('$lib/markdown', async (original) => ({
	...(await original<typeof import('$lib/markdown')>()),
	excerpt: (s: string) => s,
	extractMentions: () => []
}));

import { AutomodBlockedError } from '$lib/forum/automod';
import { dmartPasswd } from '../../plugins/montada/install.mjs';
import { createReply, createThread, editPost } from '$lib/forum/posting';
import { AUTOMOD_SHORTNAME } from '$lib/model/automod';
import { defaultSettings } from '$lib/model/defaults';
import { toCategory, toReply, toThread } from '$lib/model/mappers';
import { threadKey } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Category, Thread } from '$lib/model/types';
import { forum } from '$lib/state/forum.svelte';
import { SPACE, content, freshForum, list, mk, reply, req, thread, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

vi.setConfig({ testTimeout: 60_000 });

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Longer than the plugins trust the forum's settings and rules for (context.mjs SETTINGS_TTL_MS). */
const SETTINGS_TTL = 5_500;
const RULES = {
	blocked: ['badword', 'سيئ*', 'buy cheap'],
	held: ['holdme'],
	links_min_posts: 2
};

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let fa: U, mod: U, bob: U, carol: U, newbie: U, old: U;

async function user(prefix: string, role: 'member' | 'moderator' | 'admin' = 'member') {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, role));
	return u;
}

/** An entry as the global admin, null when it isn't there. */
async function entry(subpath: string, shortname: string): Promise<any> {
	const r = await api(admin).raw(
		'GET',
		`/managed/entry/content/${SPACE}/${subpath.replace(/^\/+/, '')}/${shortname}?retrieve_json_payload=true`
	);
	return r.status === 200 ? r.json() : null;
}

const putRules = (token: string, rules: unknown, request: 'create' | 'update' = 'create') =>
	(request === 'create'
		? mk
		: (t: string, rt: string, s: string, n: string, a: any) => req(t, 'update', rt, s, n, a))(
		token,
		'content',
		'automod',
		AUTOMOD_SHORTNAME,
		content('automod', rules as Record<string, unknown>)
	);

/** The pid of a plugin process dmart started from MONTADA_DMART_HOME (null when none runs). */
function pluginPid(name: string): number | null {
	const home = process.env.MONTADA_DMART_HOME;
	if (!home) return null;
	const exe = `${home.replace(/\/+$/, '')}/.dmart/plugins/${name}/${name}`;
	for (const d of readdirSync('/proc')) {
		if (!/^\d+$/.test(d)) continue;
		try {
			if (readFileSync(`/proc/${d}/cmdline`, 'utf8').split('\0').includes(exe)) return Number(d);
		} catch {
			// gone meanwhile
		}
	}
	return null;
}

/** Whether the dmart under test runs montada_automod for this space. */
async function automodRunning(): Promise<{ ok: boolean; why: string }> {
	try {
		const a = await adminToken();
		const status = await (await api(a).raw('GET', '/montada_api/status')).json();
		if (status?.attributes?.space !== SPACE)
			return { ok: false, why: `the plugins serve ${status?.attributes?.space}, not ${SPACE}` };
		if (!status?.attributes?.plugins?.montada_automod?.active)
			return { ok: false, why: 'dmart does not run montada_automod' };
		return { ok: true, why: '' };
	} catch (e) {
		return { ok: false, why: String(e) };
	}
}

const probe = await automodRunning();
if (!probe.ok && process.env.ITTEST_PLUGINS)
	throw new Error(`ITTEST_PLUGINS is set but ${probe.why}`);

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	// one after another: the shared PostgreSQL may refuse a burst of connections
	fa = await user('itamfa', 'admin');
	mod = await user('itammod', 'moderator');
	bob = await user('itamb');
	carol = await user('itamc');
	newbie = await user('itamn');
	old = await user('itamo');
}, 180_000);

afterAll(() => {
	sess.session.user = null;
	forum.settings = null;
	useClient(null);
});

describe('auto-moderation rules: staff data', () => {
	it('a forum admin writes them; moderators read them; members and visitors never do', async () => {
		const res = await putRules(fa.token, RULES);
		expect(res.status, JSON.stringify(res.error)).toBe('success');
		const read = async (token: string | undefined) =>
			(await list(token, 'automod', true)).map((r) => r.shortname);
		expect(await read(mod.token)).toEqual([AUTOMOD_SHORTNAME]);
		expect(await read(carol.token)).toEqual([]);
		expect(await read(undefined)).toEqual([]);
		const direct = await api(carol.token).raw(
			'GET',
			`/managed/entry/content/${SPACE}/automod/${AUTOMOD_SHORTNAME}?retrieve_json_payload=true`
		);
		expect(direct.status).not.toBe(200);
		const anon = await api().raw(
			'GET',
			`/public/entry/content/${SPACE}/automod/${AUTOMOD_SHORTNAME}`
		);
		expect(anon.status).not.toBe(200);
		// a moderator can't change them, a member can't write any
		expect((await putRules(mod.token, { ...RULES, blocked: [] }, 'update')).status).toBe('failed');
		expect((await putRules(carol.token, { ...RULES, blocked: [] }, 'update')).status).toBe(
			'failed'
		);
	});

	it('the schema refuses a malformed rule set', async () => {
		const bad = await putRules(fa.token, { ...RULES, links_min_posts: 99 }, 'update');
		expect(bad.status).toBe('failed');
		const extra = await putRules(fa.token, { ...RULES, other: 1 }, 'update');
		expect(extra.status).toBe('failed');
	});
});

(probe.ok ? describe : describe.skip)(`montada_automod (${probe.why || 'running'})`, () => {
	let general: Category;

	beforeAll(async () => {
		// follow alerts on (montada_follow), the forum's flag the app reads, the rules in place
		const stored = await api(admin).entry(`content/${SPACE}/settings/forum`);
		const body = stored.payload.body;
		const res = await req(
			admin,
			'update',
			'content',
			'settings',
			'forum',
			content('forum_settings', {
				...body,
				features: { ...body.features, follow_alerts: true, automod: true }
			})
		);
		expect(res.status, JSON.stringify(res.error)).toBe('success');
		const put = await putRules(fa.token, RULES, 'update');
		expect(put.status, JSON.stringify(put.error)).toBe('success');
		// `old` has published posts enough for its links to stand
		const t0 = await thread(old.token, 'pub', 'general', 'Old timer');
		await reply(old.token, `c/pub/general/${t0}`, 'one');
		await reply(old.token, `c/pub/general/${t0}`, 'two');
		const settings = defaultSettings({
			name: { en: 'IT', ar: 'IT' },
			locale: 'en',
			preset: 'ocean'
		});
		settings.features.follow_alerts = true;
		settings.features.automod = true;
		forum.settings = settings;
		const cats = await list(admin, '/categories', true);
		general = toCategory(cats.find((c) => c.shortname === 'general'));
		await sleep(SETTINGS_TTL);
	}, 120_000);

	const as = (u: U) => {
		useClient(u.token);
		sess.session.user = { shortname: u.shortname };
	};
	const threadOf = async (t: string): Promise<Thread> =>
		toThread((await list(admin, '/c/pub/general', true)).find((r) => r.shortname === t));

	it('removes a new reply with a blocked word before the create answers; the app says so', async () => {
		const t = await thread(bob.token, 'pub', 'general', 'Automod blocked');
		// straight to dmart's API: success, and the reply is already gone
		const res = await mk(
			carol.token,
			'content',
			`c/pub/general/${t}`,
			'auto',
			content('reply', { body: 'what a BadWord!', quote_of: null, deleted: false })
		);
		expect(res.status).toBe('success');
		const sn = res.records[0].shortname;
		expect(await entry(`c/pub/general/${t}`, sn)).toBeNull();
		expect(await entry(`pending/${carol.shortname}/general/${t}`, sn)).toBeNull();
		// through the app: refused, so the composer keeps the draft
		as(carol);
		await expect(
			createReply(await threadOf(t), { body: 'another badword here', quoteOf: null })
		).rejects.toBeInstanceOf(AutomodBlockedError);
		const left = await list(admin, `/c/pub/general/${t}`, true);
		expect(left).toEqual([]);
		// and the thread's owner hears of none of it (montada_follow finds nothing)
		await sleep(2500);
		const alerts = (await list(admin, `/notifications/${bob.shortname}`, true)).filter((n) =>
			n.attributes.payload.body.target?.subpath?.includes(t)
		);
		expect(alerts).toEqual([]);
	});

	it('matches Arabic whatever its diacritics and letter forms, a prefix and a phrase', async () => {
		as(carol);
		for (const text of ['هذا سيِّئةٌ جدًا', 'Buy  CHEAP pills']) {
			await expect(
				createThread({
					category: general,
					postType: forum.settings!.post_types.find((p) => p.key === 'discussion')!,
					title: 'Automod words',
					body: text,
					tags: [],
					fields: {},
					poll: null
				})
			).rejects.toBeInstanceOf(AutomodBlockedError);
		}
		// whole words only: "badwords" isn't "badword"
		const ok = await thread(carol.token, 'pub', 'general', 'Talking about badwords');
		expect(await entry('c/pub/general', ok)).not.toBeNull();
	});

	it('sends a post with a held word to the approval queue, with the reason for staff', async () => {
		const t = await thread(bob.token, 'pub', 'general', 'Automod held');
		as(carol);
		const r = await createReply(await threadOf(t), { body: 'please holdme now', quoteOf: null });
		expect(r.waiting).toBe(true);
		expect(r.held).toBe(true);
		expect(r.post.ref.subpath).toBe(`/pending/${carol.shortname}/general/${t}`);
		const waiting = await entry(`pending/${carol.shortname}/general/${t}`, r.post.shortname);
		expect(waiting.owner_shortname).toBe(carol.shortname);
		expect(waiting.payload.body).toMatchObject({ body: 'please holdme now', held: 'words' });
		expect(await entry(`c/pub/general/${t}`, r.post.shortname)).toBeNull();
		// no alert for it either
		await sleep(2500);
		const uuid = waiting.uuid;
		const alerts = (await list(admin, `/notifications/${bob.shortname}`, true)).filter(
			(n) => n.shortname === `fr_${threadKey({ uuid })}`
		);
		expect(alerts).toEqual([]);
	});

	it('holds links from members with fewer than N posts, not from the others', async () => {
		const t = await thread(bob.token, 'pub', 'general', 'Automod links');
		as(newbie);
		const r = await createReply(await threadOf(t), {
			body: 'look: https://example.com/x',
			quoteOf: null
		});
		expect(r.held).toBe(true);
		const w = await entry(`pending/${newbie.shortname}/general/${t}`, r.post.shortname);
		expect(w.payload.body.held).toBe('links');
		as(old);
		const kept = await createReply(await threadOf(t), {
			body: 'look: https://example.com/y',
			quoteOf: null
		});
		expect(kept.held).toBeFalsy();
		expect(await entry(`c/pub/general/${t}`, kept.post.shortname)).not.toBeNull();
	});

	it('lets staff write anything', async () => {
		const t = await thread(bob.token, 'pub', 'general', 'Automod staff');
		for (const u of [mod, fa]) {
			const sn = await reply(u.token, `c/pub/general/${t}`, 'a badword and holdme and https://x.y');
			expect(await entry(`c/pub/general/${t}`, sn)).not.toBeNull();
		}
	});

	it('undoes an edit that brings a blocked word; the app says so; other edits stand', async () => {
		const t = await thread(bob.token, 'pub', 'general', 'Automod edits');
		const sn = await reply(carol.token, `c/pub/general/${t}`, 'kind words');
		const rec = (await list(admin, `/c/pub/general/${t}`, true)).find((r) => r.shortname === sn);
		const r = toReply(rec);
		as(carol);
		await expect(editPost(r, { body: 'now a badword' })).rejects.toBeInstanceOf(
			AutomodBlockedError
		);
		expect((await entry(`c/pub/general/${t}`, sn)).payload.body.body).toBe('kind words');
		// straight to the API too
		const raw = await req(carol.token, 'patch', 'content', `c/pub/general/${t}`, sn, {
			payload: { content_type: 'json', body: { body: 'sneaky badword' } }
		});
		expect(raw.status).toBe('success');
		expect((await entry(`c/pub/general/${t}`, sn)).payload.body.body).toBe('kind words');
		// a clean edit stands
		const fresh = toReply(
			(await list(admin, `/c/pub/general/${t}`, true)).find((x) => x.shortname === sn)
		);
		await editPost(fresh, { body: 'kinder words' });
		expect((await entry(`c/pub/general/${t}`, sn)).payload.body.body).toBe('kinder words');
	});

	it('an update that leaves the text alone stands, whatever the text already holds', async () => {
		const t = await thread(carol.token, 'pub', 'general', 'Automod old words');
		// staff may write the word (they aren't checked)
		const byStaff = await req(mod.token, 'patch', 'content', 'c/pub/general', t, {
			payload: { content_type: 'json', body: { body: 'a badword quoted by staff' } }
		});
		expect(byStaff.status, JSON.stringify(byStaff.error)).toBe('success');
		// the author then changes only the tags: the text is not this update's doing
		const tags = await req(carol.token, 'patch', 'content', 'c/pub/general', t, {
			payload: { content_type: 'json', body: { tags: ['news'] } }
		});
		expect(tags.status, JSON.stringify(tags.error)).toBe('success');
		const stored = (await entry('c/pub/general', t)).payload.body;
		expect(stored.body).toBe('a badword quoted by staff');
		expect(stored.tags).toEqual(['news']);
		// and an edit of the text that keeps the old word, adding none, stands too
		const kept = await req(carol.token, 'patch', 'content', 'c/pub/general', t, {
			payload: { content_type: 'json', body: { body: 'a badword quoted by staff, and more' } }
		});
		expect(kept.status).toBe('success');
		expect((await entry('c/pub/general', t)).payload.body.body).toBe(
			'a badword quoted by staff, and more'
		);
	});

	it('a clean reply still alerts the thread owner (montada_follow runs after it)', async () => {
		const t = await thread(bob.token, 'pub', 'general', 'Automod clean');
		as(carol);
		const { post } = await createReply(await threadOf(t), { body: 'all fine here', quoteOf: null });
		const e = await entry(`c/pub/general/${t}`, post.shortname);
		const name = `fr_${threadKey({ uuid: e.uuid })}`;
		let found = null;
		for (const until = Date.now() + 15_000; !found && Date.now() < until; await sleep(300))
			found = (await list(admin, `/notifications/${bob.shortname}`, true)).find(
				(n) => n.shortname === name
			);
		expect(found).not.toBeNull();
	});

	it('judges a post made deleted, and one shown again by clearing the flag as new', async () => {
		const t = await thread(bob.token, 'pub', 'general', 'Automod deleted flag');
		const make = (body: string) =>
			mk(
				carol.token,
				'content',
				`c/pub/general/${t}`,
				'auto',
				content('reply', { body, quote_of: null, deleted: true })
			);
		// made deleted with a blocked word, to be shown later: removed all the same
		const hidden = await make('a hidden badword');
		expect(hidden.status, JSON.stringify(hidden.error)).toBe('success');
		const gone = hidden.records[0].shortname;
		expect(await entry(`c/pub/general/${t}`, gone)).toBeNull();
		// made deleted and clean, edited (still deleted) to a held word: edits check blocked words
		// only, so it stays; clearing `deleted` then counts as a new post, held for review
		const clean = await make('nothing to see');
		const sn = clean.records[0].shortname;
		expect(await entry(`c/pub/general/${t}`, sn)).not.toBeNull();
		const edit = await req(carol.token, 'patch', 'content', `c/pub/general/${t}`, sn, {
			payload: { content_type: 'json', body: { body: 'please holdme now' } }
		});
		expect(edit.status, JSON.stringify(edit.error)).toBe('success');
		expect(await entry(`c/pub/general/${t}`, sn)).not.toBeNull();
		const shown = await req(carol.token, 'patch', 'content', `c/pub/general/${t}`, sn, {
			payload: { content_type: 'json', body: { deleted: null } }
		});
		expect(shown.status, JSON.stringify(shown.error)).toBe('success');
		expect(await entry(`c/pub/general/${t}`, sn)).toBeNull();
		const waiting = await entry(`pending/${carol.shortname}/general/${t}`, sn);
		expect(waiting?.payload.body).toMatchObject({ body: 'please holdme now', held: 'words' });
	});

	it('removes posts still after `dmart passwd` revoked its tokens (a 401: a new token)', async (ctx) => {
		const home = process.env.MONTADA_DMART_HOME;
		const bin = process.env.DMART_BIN;
		const env = process.env.BACKEND_ENV;
		if (!home || !bin || !env) {
			ctx.skip('MONTADA_DMART_HOME, DMART_BIN or BACKEND_ENV unset: the passwd test is skipped');
			return;
		}
		const t = await thread(bob.token, 'pub', 'general', 'Automod after passwd');
		// the plugin holds a token of the jobs account (this removal made sure of it)
		const first = await reply(carol.token, `c/pub/general/${t}`, 'a badword first');
		expect(await entry(`c/pub/general/${t}`, first)).toBeNull();
		// what plugins/install.sh does on every run: the same password again, which ends the
		// account's sessions, the plugin's cached token with them
		const cred = JSON.parse(
			readFileSync(`${home}/.dmart/plugins/montada_jobs/credentials.json`, 'utf8')
		);
		dmartPasswd({
			dmartBin: bin,
			backendEnv: env,
			account: cred.shortname,
			password: cred.password
		});
		const again = await reply(carol.token, `c/pub/general/${t}`, 'a badword after passwd');
		expect(await entry(`c/pub/general/${t}`, again)).toBeNull();
		const held = await reply(carol.token, `c/pub/general/${t}`, 'holdme after passwd');
		expect(await entry(`c/pub/general/${t}`, held)).toBeNull();
		expect(await entry(`pending/${carol.shortname}/general/${t}`, held)).not.toBeNull();
	});

	it('a killed plugin process comes back with the next post, and judges it', async (ctx) => {
		if (!process.env.MONTADA_DMART_HOME) {
			ctx.skip('MONTADA_DMART_HOME is not set: the kill test is skipped');
			return;
		}
		const before = pluginPid('montada_automod');
		expect(before, 'the montada_automod process').not.toBeNull();
		process.kill(before!, 'SIGKILL');
		for (let i = 0; i < 50 && pluginPid('montada_automod') === before; i++) await sleep(100);
		const t = await thread(bob.token, 'pub', 'general', 'Automod after kill');
		const sn = await reply(carol.token, `c/pub/general/${t}`, 'a badword after the kill');
		expect(await entry(`c/pub/general/${t}`, sn)).toBeNull();
		const after = pluginPid('montada_automod');
		expect(after).not.toBeNull();
		expect(after).not.toBe(before);
		const clean = await reply(carol.token, `c/pub/general/${t}`, 'clean after the kill');
		expect(await entry(`c/pub/general/${t}`, clean)).not.toBeNull();
	});

	it('with the rules emptied, nothing is checked', async () => {
		const put = await putRules(
			fa.token,
			{ blocked: [], held: [], links_min_posts: null },
			'update'
		);
		expect(put.status).toBe('success');
		await sleep(SETTINGS_TTL);
		const t = await thread(bob.token, 'pub', 'general', 'Automod off');
		const sn = await reply(carol.token, `c/pub/general/${t}`, 'badword holdme https://x.y');
		expect(await entry(`c/pub/general/${t}`, sn)).not.toBeNull();
		await putRules(fa.token, RULES, 'update');
	});
});
