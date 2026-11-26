/* eslint-disable @typescript-eslint/no-explicit-any */
// Auto-close (round 3, feature 13).
// - What the forum holds, with or without the plugin: the install writes the marker, categories
//   take `auto_close_days` (one of the offered days, or none) and thread schemas the mark; a forum
//   from before auto-close gets both from "Update forum"; staff reopening a closed thread (the
//   app's setLocked) takes the mark away.
// - With Montada's montada_jobs plugin running for ITTEST_SPACE (plugin-on): in a category set to
//   close threads after 30 days, a thread nothing was written in for 40 days is closed with the
//   auto mark and logged by the jobs account, and so is a past event's; a thread with a reply
//   from today, a pinned one, an upcoming event and a thread written today stay open. A thread
//   staff reopen stays open through the next runs (the reopen restarts its days), while one aged
//   since closes.
//
// Threads are aged by moving their dmart timestamps back in the database (dmart stamps every
// write with now and has no API to change it): the test finds the database in the env file of
// the dmart at DMART_URL ($MONTADA_DMART_ENV, else the dev folder's env file whose LISTENING_PORT
// is DMART_URL's) and runs `psql`. Without it, the plugin-on part is skipped.
//
// Plugin-on needs the jobs account's password set on the host, after the forum exists:
//   dev/reset.sh (MONTADA_DMART_HOME=<h>); run this file once (it installs the forum);
//   plugins/install.sh --home <h> --space <ITTEST_SPACE> --dmart-url <DMART_URL> \
//     --dmart-bin <dmart> --backend-env <the env file>; restart dmart with MONTADA_DMART_HOME=<h>;
//   run this file again. ITTEST_PLUGINS=1 makes a missing plugin (or database) a failure.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});

import { montadaStatusOf } from '$lib/dmart/client';
import { createCategory, saveCategoryEdit } from '$lib/forum/admin/categoriesAdmin';
import { setLocked } from '$lib/forum/admin/moderation';
import { probeAutoClose } from '$lib/forum/autoClose';
import { entryRecord } from '$lib/forum/threads';
import { toThread } from '$lib/model/mappers';
import { fetchCategories } from '$lib/forum/settings';
import { autoCloseThreadProps } from '$lib/model/autoClose';
import { jobsAccount } from '$lib/model/names';
import { AUTO_CLOSE_READY } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import { jobsRunning } from '$lib/model/schedule';
import { categorySchema } from '$lib/model/schemas';
import type { Category } from '$lib/model/types';
import { runInstall, updateInput } from '$lib/setup/installer';
import { DMART_URL, resolveSecretsFile } from './env';
import { SPACE, content, freshForum, mk, req, thread, threadBody, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

vi.setConfig({ testTimeout: 150_000 });

const JOBS = jobsAccount(SPACE);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
type U = Awaited<ReturnType<typeof registerUser>>;
const DAY = 86_400_000;

/* ------------------------------------------------------------------ the database */

/** KEY=VALUE settings of an env file. */
function settingsOf(file: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const line of readFileSync(file, 'utf8').split('\n')) {
		const m = /^([A-Z_]+)=["']?([^"'\n]*)["']?\s*$/.exec(line.trim());
		if (m) out[m[1]] = m[2];
	}
	return out;
}

/** The env file of the dmart at DMART_URL, or null. */
function envFile(): string | null {
	const given = process.env.MONTADA_DMART_ENV;
	if (given) return existsSync(given) ? given : null;
	try {
		const port = new URL(DMART_URL).port;
		const dev = dirname(resolveSecretsFile());
		for (const f of readdirSync(dev).filter((n) => n.endsWith('.env'))) {
			const s = settingsOf(join(dev, f));
			if (s.LISTENING_PORT === port && s.DATABASE_NAME) return join(dev, f);
		}
	} catch {
		// no dev folder: no database
	}
	return null;
}

const SAFE = /^[A-Za-z0-9_]+$/;

/**
 * Runs one SQL statement on dmart's database (psql), returning its output. A server out of
 * connections (several test runs share it) is asked again a few times.
 */
async function sql(statement: string): Promise<string> {
	for (let attempt = 1; ; attempt++) {
		try {
			return psql(statement);
		} catch (e) {
			if (attempt >= 10 || !/too many clients|remaining connection slots/i.test(String(e))) throw e;
			await sleep(1_500);
		}
	}
}

function psql(statement: string): string {
	const file = envFile();
	if (!file) throw new Error('no env file for the dmart at DMART_URL');
	const s = settingsOf(file);
	return execFileSync(
		'psql',
		[
			'-h',
			s.DATABASE_HOST || '127.0.0.1',
			'-p',
			s.DATABASE_PORT || '5432',
			'-U',
			s.DATABASE_USERNAME || 'postgres',
			'-d',
			s.DATABASE_NAME,
			'-v',
			'ON_ERROR_STOP=1',
			'-At',
			'-c',
			statement
		],
		{
			env: { ...process.env, PGPASSWORD: s.DATABASE_PASSWORD ?? '' },
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe']
		}
	);
}

/** Moves the threads' (or replies') creation and last change `days` back. */
async function age(subpath: string, shortnames: string[], days: number): Promise<void> {
	if (![SPACE, ...shortnames].every((s) => SAFE.test(s))) throw new Error('unsafe name');
	if (!/^\/[A-Za-z0-9_/]+$/.test(subpath)) throw new Error('unsafe subpath');
	const out = await sql(
		`UPDATE entries SET created_at = created_at - interval '${Math.floor(days)} days', ` +
			`updated_at = updated_at - interval '${Math.floor(days)} days' ` +
			`WHERE space_name = '${SPACE}' AND subpath = '${subpath}' ` +
			`AND shortname IN (${shortnames.map((s) => `'${s}'`).join(',')})`
	);
	expect(out.trim()).toBe(`UPDATE ${shortnames.length}`);
}

async function canAge(): Promise<{ ok: boolean; why: string }> {
	try {
		await sql('SELECT 1');
		return { ok: true, why: '' };
	} catch (e) {
		return { ok: false, why: `can't reach dmart's database: ${String(e).split('\n')[0]}` };
	}
}

/* ------------------------------------------------------------------ the plugin */

/** montada_api's status, as `token` (null when montada_api doesn't answer). */
async function status(token: string) {
	try {
		const res = await api(token).raw('GET', '/montada_api/status');
		return res.ok ? montadaStatusOf(await res.json()) : null;
	} catch {
		return null;
	}
}

async function jobsUp(): Promise<{ ok: boolean; why: string }> {
	try {
		const admin = await adminToken();
		const manifest = await (await api(admin).raw('GET', '/info/manifest')).json();
		if (!(manifest?.attributes?.plugins ?? []).includes('montada_jobs'))
			return { ok: false, why: 'dmart does not run montada_jobs' };
		const s = await status(admin);
		if (s?.space !== SPACE)
			return { ok: false, why: `the plugins serve ${s?.space}, not ${SPACE}` };
		return await canAge();
	} catch (e) {
		return { ok: false, why: String(e) };
	}
}

const probe = await jobsUp();
if (!probe.ok && process.env.ITTEST_PLUGINS)
	throw new Error(`ITTEST_PLUGINS is set but ${probe.why}`);

let admin: string;
let alice: U, bob: U, fa: U;

const cat = (key: string, over: Partial<Category> = {}): Category => ({
	key,
	name: { en: key },
	description: {},
	icon: 'lock',
	color: '#0369a1',
	order: 60,
	parent: null,
	post_types: ['discussion'],
	tier: 'pub',
	...over
});

/** The thread at `subpath`/`sn` as the app maps it, read as `token`. */
async function threadAs(token: string, subpath: string, sn: string) {
	const e = await api(token).entry(`content/${SPACE}${subpath}/${sn}`);
	return toThread(entryRecord(e, subpath));
}

async function storedBody(path: string): Promise<any> {
	const e = await api(admin).entry(`content/${SPACE}/${path}`);
	return e.payload?.body ?? null;
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[alice, bob, fa] = await Promise.all(['itaca', 'itacb', 'itacf'].map((p) => registerUser(p)));
	await grantRoles(alice.shortname, rolesForForumRole(SPACE, 'member'));
	await grantRoles(bob.shortname, rolesForForumRole(SPACE, 'member'));
	await grantRoles(fa.shortname, rolesForForumRole(SPACE, 'admin'));
	useClient(fa.token);
}, 180_000);

afterAll(async () => {
	useClient(null);
	for (const u of [alice, bob, fa])
		if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
});

describe('what the forum holds', () => {
	it('the install writes the marker, categories take the setting and threads the mark', async () => {
		useClient(fa.token);
		expect(await probeAutoClose()).toBe('ready');
		const thread_ = await api(admin).entry(`schema/${SPACE}/schema/thread_discussion`);
		for (const [k, v] of Object.entries(autoCloseThreadProps))
			expect(thread_.payload.body.properties[k]).toEqual(v);

		await createCategory(cat('acform', { auto_close_days: 30 }));
		expect((await fetchCategories()).find((c) => c.key === 'acform')?.auto_close_days).toBe(30);
		// turned off: taken away
		const opened = (await fetchCategories()).find((c) => c.key === 'acform')!;
		await saveCategoryEdit(opened, { ...opened, auto_close_days: null });
		expect((await storedBody('categories/acform')).auto_close_days ?? null).toBeNull();
		// only the offered days
		for (const bad of [8, 0, '30'] as unknown[]) {
			const res = await req(fa.token, 'update', 'content', 'categories', 'acform', {
				payload: {
					content_type: 'json',
					schema_shortname: 'category',
					body: { auto_close_days: bad }
				}
			});
			expect(res.status, String(bad)).toBe('failed');
		}
	});

	it('members never set the mark, on their own threads neither; its days are the offered ones', async () => {
		const sn = await thread(alice.token, 'pub', 'general', 'Mine');
		for (const body of [
			{ closed_reason: 'auto' },
			{ closed_days: 30 },
			{ locked: true, closed_reason: 'auto', closed_days: 99999 }
		]) {
			const res = await req(alice.token, 'patch', 'content', 'c/pub/general', sn, {
				payload: { content_type: 'json', body }
			});
			expect(res.status, JSON.stringify(body)).toBe('failed');
		}
		// nor on a new thread
		const made = await mk(
			alice.token,
			'content',
			'c/pub/general',
			'auto',
			content('thread_discussion', { ...threadBody('Pre-closed'), closed_reason: 'auto' })
		);
		expect(made.status).toBe('failed');
		const stored = await storedBody(`c/pub/general/${sn}`);
		expect(stored).not.toHaveProperty('closed_reason');
		expect(stored).not.toHaveProperty('closed_days');
		// staff (the jobs account is an admin) may, with one of the offered days only
		const odd = await req(admin, 'patch', 'content', 'c/pub/general', sn, {
			payload: { content_type: 'json', body: { closed_days: 99999 } }
		});
		expect(odd.status).toBe('failed');
	});

	it('staff reopening a closed thread takes the auto mark away', async () => {
		const sn = await thread(alice.token, 'pub', 'general', 'Marked');
		const mark = await req(admin, 'patch', 'content', 'c/pub/general', sn, {
			payload: {
				content_type: 'json',
				body: { locked: true, closed_reason: 'auto', closed_days: 30 }
			}
		});
		expect(mark.status, JSON.stringify(mark.error)).toBe('success');
		const t = await threadAs(fa.token, '/c/pub/general', sn);
		expect(t.body).toMatchObject({ locked: true, closed_reason: 'auto', closed_days: 30 });
		useClient(fa.token);
		await setLocked(t, false);
		const after = await storedBody(`c/pub/general/${sn}`);
		expect(after.locked).toBe(false);
		expect(after).not.toHaveProperty('closed_reason');
		expect(after).not.toHaveProperty('closed_days');
		expect(after.title).toBe('Marked');
	});

	it('a forum from before auto-close keeps working and gets it from "Update forum"', async () => {
		// what an older install left: schemas without the setting and the mark, and no marker
		const oldCat: any = structuredClone(categorySchema);
		oldCat.properties.auto_close_days = null;
		const put = await req(admin, 'update', 'schema', 'schema', 'category', {
			payload: { content_type: 'json', schema_shortname: 'meta_schema', body: oldCat }
		});
		expect(put.status, JSON.stringify(put)).toBe('success');
		const t = await api(admin).entry(`schema/${SPACE}/schema/thread_discussion`);
		const oldThread = structuredClone(t.payload.body);
		for (const k of Object.keys(autoCloseThreadProps)) oldThread.properties[k] = null;
		const put2 = await req(admin, 'update', 'schema', 'schema', 'thread_discussion', {
			payload: { content_type: 'json', schema_shortname: 'meta_schema', body: oldThread }
		});
		expect(put2.status, JSON.stringify(put2)).toBe('success');
		expect((await req(admin, 'delete', 'content', 'settings', AUTO_CLOSE_READY, {})).status).toBe(
			'success'
		);

		useClient(fa.token);
		expect(await probeAutoClose()).toBe('needs_update');
		// categories still read and save
		const general = (await fetchCategories()).find((c) => c.key === 'general')!;
		expect(general.auto_close_days).toBeNull();
		await saveCategoryEdit(general, { ...general, description: { en: 'Still saves' } });

		useClient(admin);
		const steps = new Map<string, string>();
		await runInstall(await updateInput(SPACE), (id, s) => {
			if (s !== 'running') steps.set(id, s);
		});
		expect(steps.get('auto_close')).not.toBe('exists');
		const back = await api(admin).entry(`schema/${SPACE}/schema/thread_discussion`);
		for (const [k, v] of Object.entries(autoCloseThreadProps))
			expect(back.payload.body.properties[k]).toEqual(v);
		const catSchema = await api(admin).entry(`schema/${SPACE}/schema/category`);
		expect(catSchema.payload.body.properties.auto_close_days).toEqual(
			categorySchema.properties.auto_close_days
		);
		useClient(fa.token);
		expect(await probeAutoClose()).toBe('ready');
	});
});

(probe.ok ? describe : describe.skip)(
	`montada_jobs closes idle threads (${probe.why || 'running'})`,
	() => {
		const where = '/c/pub/autoclose';
		/** Waits until `check` returns something truthy (polling), or fails after `ms`. */
		async function until<T>(what: string, check: () => Promise<T>, ms = 90_000): Promise<T> {
			for (const end = Date.now() + ms; ;) {
				const v = await check();
				if (v) return v;
				if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
				await sleep(1_000);
			}
		}
		const body = (sn: string) => storedBody(`c/pub/autoclose/${sn}`);
		/**
		 * Starts a new auto-close cycle (an admin's change of the category, keeping `days`) and waits
		 * for the run that made it: every run before it has ended by then.
		 */
		async function nextRun(days: number | null): Promise<void> {
			const from = Date.now();
			await touchCategory(days);
			await until(
				'the next run of montada_jobs',
				async () => {
					const r = (await status(alice.token))?.plugins.montada_jobs?.run;
					return !!r && r.at.getTime() > from;
				},
				100_000
			);
		}
		/** An admin's change of the category: the jobs start a cycle at once. */
		async function touchCategory(days: number | null) {
			useClient(fa.token);
			const c = (await fetchCategories()).find((x) => x.key === 'autoclose')!;
			await saveCategoryEdit(c, {
				...c,
				auto_close_days: days,
				description: { en: `touched ${Date.now()}` }
			});
		}

		let idle: string, busy: string, pinned: string, upcoming: string, past: string, fresh: string;

		beforeAll(async () => {
			await until('a run of montada_jobs on the updated forum', async () =>
				jobsRunning(await status(alice.token), SPACE)
			);
			useClient(fa.token);
			await createCategory(cat('autoclose'));
			const at = (title: string, extra: Record<string, unknown> = {}) =>
				mk(alice.token, 'content', where.slice(1), 'auto', {
					...content('thread_discussion', { ...threadBody(title), ...extra })
				}).then((r) => {
					expect(r.status, JSON.stringify(r.error)).toBe('success');
					return r.records[0].shortname as string;
				});
			const start = Date.now() + 5 * DAY;
			const ev = (s: number) => ({
				start: s,
				end: null,
				tz: 'UTC',
				location: '',
				link: null,
				until: s + 3_600_000
			});
			idle = await at('Idle');
			busy = await at('Busy');
			pinned = await at('Pinned');
			upcoming = await at('Upcoming', { event: ev(start) });
			past = await at('Past event', { event: ev(Date.now() - 39 * DAY) });
			fresh = await at('Fresh');
			const pin = await req(admin, 'patch', 'content', where.slice(1), pinned, {
				payload: { content_type: 'json', body: { pinned: true } }
			});
			expect(pin.status).toBe('success');
			// all but the fresh one nothing was written in for 40 days; then a reply to the busy one
			await age(where, [idle, busy, pinned, upcoming, past], 40);
			const r = await mk(bob.token, 'content', `${where.slice(1)}/${busy}`, 'auto', {
				...content('reply', { body: 'still here', deleted: false })
			});
			expect(r.status, JSON.stringify(r.error)).toBe('success');
		}, 180_000);

		it('closes an idle thread and a past event’s in a 30-day category, marked and logged; leaves the rest open', async () => {
			await touchCategory(30);
			const b = await until('the idle thread closed', async () => {
				const x = await body(idle);
				return x?.locked === true ? x : null;
			});
			expect(b).toMatchObject({ closed_reason: 'auto', closed_days: 30, title: 'Idle' });
			await until('the past event closed', async () => (await body(past))?.locked === true);
			// that pass is over: the others were looked at and stay open
			await nextRun(30);
			for (const sn of [busy, pinned, upcoming, fresh]) {
				const x = await body(sn);
				expect(x.locked ?? false, x.title).toBe(false);
				expect(x).not.toHaveProperty('closed_reason');
			}
			// the moderation log names the jobs account and why
			const log = await api(admin).query({
				space_name: SPACE,
				subpath: '/modlog',
				filter_types: ['content'],
				retrieve_json_payload: true,
				limit: 100
			});
			const entry = (log.records ?? []).find(
				(r: any) => r.attributes.payload.body.target?.shortname === idle
			);
			expect(entry?.attributes.owner_shortname).toBe(JOBS);
			expect(entry?.attributes.payload.body).toMatchObject({
				action: 'lock',
				member: alice.shortname,
				category: 'autoclose',
				detail: { auto: true, days: 30 },
				private: false
			});
			// a member can't reply to it any more (the app's rule; the guard plugin's when installed)
			expect((await threadAs(alice.token, where, idle)).body.locked).toBe(true);
		});

		it('a thread staff reopen stays open through the next runs; one aged since closes', async () => {
			useClient(fa.token);
			await setLocked(await threadAs(fa.token, where, idle), false);
			const reopened = await body(idle);
			expect(reopened.locked).toBe(false);
			expect(reopened).not.toHaveProperty('closed_reason');

			// another thread goes quiet meanwhile, and the category changes: a new cycle at once
			const later = await thread(alice.token, 'pub', 'autoclose', 'Quiet since');
			await age(where, [later], 31);
			await touchCategory(30);
			await until('the quiet thread closed', async () => (await body(later))?.locked === true);
			await nextRun(30);
			const still = await body(idle);
			expect(still.locked).toBe(false);
			expect(still).not.toHaveProperty('closed_reason');
		});

		it('turned off, nothing more closes', async () => {
			const quiet = await thread(alice.token, 'pub', 'autoclose', 'Quiet, but off');
			await age(where, [quiet], 400);
			await nextRun(null);
			await nextRun(null);
			expect((await body(quiet)).locked ?? false).toBe(false);
		});
	}
);
