// Slow mode (round 3, feature 12): members can't set a thread's own interval (always), and the
// montada_guard dmart plugin enforcing a category's and a thread's interval (only where the dmart
// at DMART_URL runs it for ITTEST_SPACE: plugins/install.sh --home <h> --space <ITTEST_SPACE>
// --dmart-url <DMART_URL>, then dmart started with MONTADA_DMART_HOME=<h>; ITTEST_PLUGINS=1 makes
// a missing plugin a failure).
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

import { setThreadSlowMode } from '$lib/forum/admin/moderation';
import { createReply } from '$lib/forum/posting';
import { toThread } from '$lib/model/mappers';
import { rolesForForumRole } from '$lib/model/permissions';
import { SlowModeError } from '$lib/model/slowMode';
import type { Thread } from '$lib/model/types';
import { forum } from '$lib/state/forum.svelte';
import {
	SPACE,
	bodyOnly,
	content,
	failure,
	freshForum,
	list,
	mk,
	reply,
	req,
	thread,
	threadBody,
	useClient
} from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

vi.setConfig({ testTimeout: 60_000 });

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Longer than montada_guard trusts a category's entry (its settings' TTL). */
const SETTINGS_TTL = 5_500;

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let mod: U, carol: U, dan: U;

async function user(prefix: string, role: 'member' | 'moderator' = 'member') {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, role));
	return u;
}

/** Sets a category's slow mode as the global admin (its stored body, merged). */
async function setCategorySlow(key: string, seconds: number | null): Promise<void> {
	const e = await api(admin).entry(`content/${SPACE}/categories/${key}`);
	const res = await req(
		admin,
		'update',
		'content',
		'categories',
		key,
		content('category', { ...e.payload.body, slow_mode_seconds: seconds })
	);
	expect(res.status, JSON.stringify(res.error)).toBe('success');
}

/** Whether the dmart under test runs a montada_guard with slow mode for this space. */
async function guardRunning(): Promise<{ ok: boolean; why: string }> {
	try {
		const a = await adminToken();
		const status = await (await api(a).raw('GET', '/montada_api/status')).json();
		if (status?.attributes?.space !== SPACE)
			return { ok: false, why: `the plugins serve ${status?.attributes?.space}, not ${SPACE}` };
		const g = status?.attributes?.plugins?.montada_guard;
		if (!g?.active || g.version < '1.1.0')
			return { ok: false, why: 'dmart does not run montada_guard 1.1.0 or later' };
		return { ok: true, why: '' };
	} catch (e) {
		return { ok: false, why: String(e) };
	}
}

const probe = await guardRunning();
if (!probe.ok && process.env.ITTEST_PLUGINS)
	throw new Error(`ITTEST_PLUGINS is set but ${probe.why}`);

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	// one after another: the shared PostgreSQL may refuse a burst of connections
	mod = await user('itslm', 'moderator');
	carol = await user('itslc');
	dan = await user('itsld');
}, 180_000);

afterAll(() => {
	sess.session.user = null;
	forum.settings = null;
	useClient(null);
});

describe('a thread’s own slow mode: staff only', () => {
	it('a member can neither start a thread with one nor give one to their thread', async () => {
		const made = await mk(carol.token, 'content', 'c/pub/general', 'auto', {
			...content('thread_discussion', { ...threadBody('Sneaky slow'), slow_mode_seconds: 3600 })
		});
		expect(made.status).toBe('failed');
		const t = await thread(carol.token, 'pub', 'general', 'Own thread');
		const patched = await req(
			carol.token,
			'patch',
			'content',
			'c/pub/general',
			t,
			bodyOnly({ slow_mode_seconds: 3600 })
		);
		expect(patched.status, JSON.stringify(failure(patched))).toBe('failed');
		// staff set it from the moderation menu (the same update)
		useClient(mod.token);
		const rec = (await list(admin, '/c/pub/general', true)).find((r) => r.shortname === t);
		await setThreadSlowMode(toThread(rec), 30);
		const stored = await api(admin).entry(`content/${SPACE}/c/pub/general/${t}`);
		expect(stored.payload.body.slow_mode_seconds).toBe(30);
		// and take it off again (null drops the key)
		await setThreadSlowMode(toThread(rec), 0);
		const cleared = await api(admin).entry(`content/${SPACE}/c/pub/general/${t}`);
		expect(cleared.payload.body.slow_mode_seconds).toBeUndefined();
	});

	it('a wiki editor can’t set it either (the wiki grant refuses every key but the text)', async () => {
		const made = await mk(carol.token, 'content', 'c/pub/general', 'auto', {
			...content('thread_discussion', { ...threadBody('Slow wiki'), wiki: true })
		});
		expect(made.status, JSON.stringify(made.error)).toBe('success');
		const w = made.records[0].shortname;
		const text = await req(dan.token, 'patch', 'content', 'c/pub/general', w, {
			payload: { content_type: 'json', body: { body: 'a wiki edit' } }
		});
		expect(text.status, JSON.stringify(text.error)).toBe('success');
		const slow = await req(dan.token, 'patch', 'content', 'c/pub/general', w, {
			payload: { content_type: 'json', body: { body: 'again', slow_mode_seconds: 60 } }
		});
		expect(slow.status).toBe('failed');
	});

	it('the category schema takes only the offered intervals', async () => {
		const e = await api(admin).entry(`content/${SPACE}/categories/movable3`);
		const bad = await req(
			admin,
			'update',
			'content',
			'categories',
			'movable3',
			content('category', { ...e.payload.body, slow_mode_seconds: 45 })
		);
		expect(bad.status).toBe('failed');
	});
});

(probe.ok ? describe : describe.skip)(`montada_guard slow mode (${probe.why || 'running'})`, () => {
	const threadOf = async (folder: string, t: string): Promise<Thread> =>
		toThread((await list(admin, folder, true)).find((r) => r.shortname === t));

	it('a member posts once per interval in a slow category; staff and other members are free', async () => {
		await setCategorySlow('movable', 10);
		await sleep(SETTINGS_TTL);
		const t = await thread(carol.token, 'pub', 'movable', 'Slow category');
		// straight to the API: refused with the seconds left
		const again = await mk(
			carol.token,
			'content',
			`c/pub/movable/${t}`,
			'auto',
			content('reply', { body: 'too soon', quote_of: null, deleted: false })
		);
		expect(again.status).toBe('failed');
		const m = /montada:slow:(\d+)/.exec(failure(again).message);
		expect(m, failure(again).message).not.toBeNull();
		expect(Number(m![1])).toBeGreaterThanOrEqual(1);
		expect(Number(m![1])).toBeLessThanOrEqual(10);
		// through the app: a SlowModeError with the seconds
		useClient(carol.token);
		sess.session.user = { shortname: carol.shortname };
		const err = await createReply(await threadOf('/c/pub/movable', t), {
			body: 'still too soon',
			quoteOf: null
		}).catch((e) => e);
		expect(err).toBeInstanceOf(SlowModeError);
		expect(err.seconds).toBeLessThanOrEqual(10);
		// another member, and staff, post at once (twice for staff)
		await reply(dan.token, `c/pub/movable/${t}`, 'dan is free');
		await reply(mod.token, `c/pub/movable/${t}`, 'staff one');
		await reply(mod.token, `c/pub/movable/${t}`, 'staff two');
		// once the interval has passed, carol posts again
		await sleep(10_500);
		await reply(carol.token, `c/pub/movable/${t}`, 'later');
	});

	it('a thread’s own interval wins, counted among its replies only', async () => {
		await setCategorySlow('movable2', null);
		await sleep(SETTINGS_TTL);
		const slow = await thread(mod.token, 'pub', 'movable2', 'Slow thread');
		const other = await thread(mod.token, 'pub', 'movable2', 'Other thread');
		useClient(mod.token);
		await setThreadSlowMode(await threadOf('/c/pub/movable2', slow), 30);
		await reply(carol.token, `c/pub/movable2/${slow}`, 'first');
		const res = await mk(
			carol.token,
			'content',
			`c/pub/movable2/${slow}`,
			'auto',
			content('reply', { body: 'second', quote_of: null, deleted: false })
		);
		expect(failure(res).message).toMatch(/montada:slow:(\d+)/);
		const left = Number(/montada:slow:(\d+)/.exec(failure(res).message)![1]);
		expect(left).toBeGreaterThan(10);
		expect(left).toBeLessThanOrEqual(30);
		// elsewhere in the category she is free
		await reply(carol.token, `c/pub/movable2/${other}`, 'elsewhere');
		await thread(carol.token, 'pub', 'movable2', 'New thread is free');
	});

	it('nothing is limited in a category without slow mode', async () => {
		const t = await thread(carol.token, 'pub', 'general', 'Fast');
		await reply(carol.token, `c/pub/general/${t}`, 'one');
		await expect(reply(carol.token, `c/pub/general/${t}`, 'two')).resolves.toBeTruthy();
	});
});
