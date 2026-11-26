/* eslint-disable @typescript-eslint/no-explicit-any */
// Scheduled posts and suspensions that end on time (round 2, feature 13).
// - What dmart enforces, with or without the plugin: a member's /scheduled/<me> folder is its own
//   (nobody else reads it, staff neither; nothing moves in or out of it by a member's hand), the
//   jobs account's staging folder is its own, the jobs account is out of a forum admin's sight,
//   and no one signs in as it before the host sets its password.
// - With Montada's montada_jobs plugin running for ITTEST_SPACE (plugin-on): a thread due in a
//   few seconds appears in its category, dated when it was published, with its picture and its
//   author; "Publish now" publishes at once; a newcomer's goes to the approval queue; one whose
//   category is gone is marked; a suspension ending in a few seconds is lifted as an admin's
//   liftSuspension(…, { expired: true }) does.
// - Without it (plugin-off): the status says the jobs don't run, a due thread just waits, and
//   posting works as before.
//
// Plugin-on needs the jobs account's password set on the host, after the forum exists:
//   dev/reset.sh (MONTADA_DMART_HOME=<h>); run this file once (it installs the forum);
//   plugins/install.sh --home <h> --space <ITTEST_SPACE> --dmart-url <DMART_URL> \
//     --dmart-bin <dmart> --backend-env <the env file>; restart dmart with MONTADA_DMART_HOME=<h>;
//   run this file again. ITTEST_PLUGINS=1 makes a missing plugin a failure.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '$lib/model/defaults';
import { jobsAccount } from '$lib/model/names';
import { rolesForForumRole } from '$lib/model/permissions';
import { jobsRunning } from '$lib/model/schedule';
import { montadaStatusOf } from '$lib/dmart/client';
import { runInstall } from '$lib/setup/installer';
import { DMART_URL } from './env';
import {
	SPACE,
	content,
	dropSpace,
	failure,
	freshForum,
	ittestInput,
	list,
	mk,
	req,
	thread,
	threadBody,
	useClient
} from './forum';
import { adminToken, api, grantRoles, login, registerUser, strongPassword } from './http';

vi.setConfig({ testTimeout: 120_000 });

const JOBS = jobsAccount(SPACE);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
type U = Awaited<ReturnType<typeof registerUser>>;

const PNG = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
	'base64'
);

/** Uploads a one-pixel picture as a media attachment of the post at `postPath`. */
async function upload(token: string, postPath: string): Promise<any> {
	const fd = new FormData();
	fd.append('space_name', SPACE);
	fd.append(
		'request_record',
		new Blob(
			[
				JSON.stringify({
					resource_type: 'media',
					subpath: postPath,
					shortname: 'auto',
					attributes: { is_active: true }
				})
			],
			{ type: 'application/json' }
		)
	);
	fd.append('payload_file', new Blob([PNG], { type: 'image/png' }), 'image.png');
	const res = await fetch(`${DMART_URL}/managed/resource_with_payload`, {
		method: 'POST',
		headers: { authorization: `Bearer ${token}` },
		body: fd
	});
	return res.json();
}

/** A move request as `token`. */
const move = (token: string, from: string, to: string, name: string) =>
	api(token).request({
		request_type: 'move',
		space_name: SPACE,
		records: [
			{
				resource_type: 'content',
				subpath: from,
				shortname: name,
				attributes: {
					src_subpath: from,
					src_shortname: name,
					dest_subpath: to,
					dest_shortname: name
				}
			}
		]
	});

/** A scheduled thread as `u` (what "Publish later" writes); resolves with its shortname. */
async function schedule(
	u: U,
	category: string,
	publishAt: number,
	title = 'Later'
): Promise<string> {
	const res = await mk(
		u.token,
		'content',
		`scheduled/${u.shortname}/${category}`,
		'auto',
		content('thread_discussion', { ...threadBody(title), publish_at: publishAt })
	);
	expect(res.status, JSON.stringify(res.error)).toBe('success');
	return res.records[0].shortname;
}

/** dmart's naive wall-clock date (the host's zone) as epoch ms. */
const msOf = (s: string) => new Date(s.replace(/(\.\d{3})\d+/, '$1')).getTime();

/** montada_api's status, as `token` (null when montada_api doesn't answer). */
async function status(token: string) {
	try {
		const res = await api(token).raw('GET', '/montada_api/status');
		return res.ok ? montadaStatusOf(await res.json()) : null;
	} catch {
		return null;
	}
}

/**
 * Whether montada_jobs runs for this space: installed for it (dmart's manifest), then, waited for
 * up to ~75 s, a recent run that signed in and found the forum updated.
 */
async function jobsUp(): Promise<{ ok: boolean; why: string }> {
	try {
		const admin = await adminToken();
		const manifest = await (await api(admin).raw('GET', '/info/manifest')).json();
		if (!(manifest?.attributes?.plugins ?? []).includes('montada_jobs'))
			return { ok: false, why: 'dmart does not run montada_jobs' };
		const s = await status(admin);
		if (s?.space !== SPACE)
			return { ok: false, why: `the plugins serve ${s?.space}, not ${SPACE}` };
		return { ok: true, why: '' };
	} catch (e) {
		return { ok: false, why: String(e) };
	}
}

const probe = await jobsUp();
if (!probe.ok && process.env.ITTEST_PLUGINS)
	throw new Error(`ITTEST_PLUGINS is set but ${probe.why}`);

let admin: string;
let alice: U, bob: U, fa: U;

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[alice, bob, fa] = await Promise.all(['itsa', 'itsb', 'itsf'].map((p) => registerUser(p)));
	await grantRoles(alice.shortname, rolesForForumRole(SPACE, 'member'));
	await grantRoles(bob.shortname, rolesForForumRole(SPACE, 'member'));
	await grantRoles(fa.shortname, rolesForForumRole(SPACE, 'admin'));
}, 180_000);

describe('what dmart enforces', () => {
	it('the forum has the scheduled folder, its marker and the thread schemas’ publish fields', async () => {
		const marker = await api(admin).entry(`content/${SPACE}/settings/scheduled_ready`);
		expect(marker.shortname).toBe('scheduled_ready');
		const schema = await api(admin).entry(`schema/${SPACE}/schema/thread_discussion`);
		expect(schema.payload.body.properties.publish_at).toBeDefined();
		expect(schema.payload.body.properties.publish_failed).toBeDefined();
	});

	it('a member’s scheduled thread is its own: no other member, visitor or staff member reads it', async () => {
		const sn = await schedule(alice, 'general', Date.now() + 3_600_000, 'Mine only');
		const path = `content/${SPACE}/scheduled/${alice.shortname}/general/${sn}`;
		expect((await api(alice.token).entry(path)).shortname).toBe(sn);
		expect(
			(await list(alice.token, `/scheduled/${alice.shortname}`)).map((r) => r.shortname)
		).toContain(sn);
		expect((await api(bob.token).entry(path)).status).toBe('failed');
		expect(await list(bob.token, '/scheduled')).toEqual([]);
		expect(await list(bob.token, `/scheduled/${alice.shortname}`)).toEqual([]);
		// a forum admin neither: scheduled threads are drafts
		expect((await api(fa.token).entry(path)).status).toBe('failed');
		expect(await list(fa.token, `/scheduled/${alice.shortname}`)).toEqual([]);
		expect((await api().entry(path)).status).toBe('failed');
		// the author changes and deletes it
		const later = await req(
			alice.token,
			'patch',
			'content',
			`scheduled/${alice.shortname}/general`,
			sn,
			{
				payload: { content_type: 'json', body: { publish_at: Date.now() + 7_200_000 } }
			}
		);
		expect(later.status, JSON.stringify(later.error)).toBe('success');
		const gone = await req(
			alice.token,
			'delete',
			'content',
			`scheduled/${alice.shortname}/general`,
			sn
		);
		expect(gone.status, JSON.stringify(gone.error)).toBe('success');
	});

	it('a forum without the folder (not updated yet) answers a member’s read of it with nothing, not a failure', async () => {
		// what "Your data" reads (yourData.ts): an empty list, never an unreadable part
		const res = await api(bob.token).query({
			space_name: SPACE,
			subpath: `/scheduled_not_here/${bob.shortname}`,
			filter_types: ['content'],
			retrieve_json_payload: true,
			limit: 10
		});
		expect(res.status).toBe('success');
		expect(res.records ?? []).toEqual([]);
	});

	it('nothing moves in or out by a member’s hand, and no one else writes there', async () => {
		const sn = await schedule(alice, 'general', Date.now() + 3_600_000);
		const own = `scheduled/${alice.shortname}/general`;
		// publishing early by moving it: refused
		expect(failure(await move(alice.token, own, 'c/pub/general', sn)).message).toMatch(
			/no move access/
		);
		// taking another's
		expect(
			failure(await move(bob.token, own, `scheduled/${bob.shortname}/general`, sn)).message
		).toMatch(/no move access/);
		// moving a live thread in (out of sight)
		const live = await thread(alice.token, 'pub', 'general', 'Live');
		expect(failure(await move(alice.token, 'c/pub/general', own, live)).message).toMatch(
			/no move access/
		);
		// writing into another member's folder, or the jobs account's
		for (const where of [
			`scheduled/${bob.shortname}/general`,
			`scheduled/${JOBS}/${alice.shortname}`
		]) {
			const r = await mk(
				alice.token,
				'content',
				where,
				'auto',
				content('thread_discussion', threadBody('x'))
			);
			expect(r.status, where).toBe('failed');
		}
		// no tags (a move's way in), no pin, no reply schema
		const tagged = await mk(alice.token, 'content', own, 'auto', {
			tags: ['x'],
			...content('thread_discussion', threadBody('tagged'))
		});
		expect(tagged.status).toBe('failed');
		const pinned = await mk(
			alice.token,
			'content',
			own,
			'auto',
			content('thread_discussion', { ...threadBody('p'), pinned: true })
		);
		expect(pinned.status).toBe('failed');
		const asReply = await mk(
			alice.token,
			'content',
			own,
			'auto',
			content('reply', { body: 'r', deleted: false })
		);
		expect(asReply.status).toBe('failed');
		// a picture on its own scheduled thread: fine
		const pic = await upload(alice.token, `${own}/${sn}`);
		expect(pic.status, JSON.stringify(pic.error)).toBe('success');
	});

	it('the jobs account is a bot out of a forum admin’s sight, and holds no password until the host sets one', async () => {
		const acc = await api(admin).query({
			space_name: 'management',
			subpath: '/users',
			filter_types: ['user'],
			filter_shortnames: [JOBS],
			limit: 1
		});
		expect(acc.records[0].attributes).toMatchObject({
			type: 'bot',
			roles: [`${SPACE}_admin`, JOBS]
		});
		const seen = await api(fa.token).query({
			space_name: 'management',
			subpath: '/users',
			filter_types: ['user'],
			filter_shortnames: [JOBS],
			limit: 1
		});
		expect(seen.records ?? []).toEqual([]);

		// a forum installed just now: its jobs account exists, and no one signs in as it
		const other = `${SPACE}z`;
		try {
			useClient(admin);
			await runInstall(
				{
					...ittestInput(),
					space: other,
					settings: defaultSettings({ name: { en: 'Z' }, locale: 'en', preset: 'ocean' })
				},
				() => {}
			);
			const z = await api(admin).query({
				space_name: 'management',
				subpath: '/users',
				filter_types: ['user'],
				filter_shortnames: [jobsAccount(other)],
				limit: 1
			});
			expect(z.records[0].attributes.type).toBe('bot');
			for (const pw of [strongPassword(), '', 'x'])
				expect((await login(jobsAccount(other), pw)).status).toBe('failed');
		} finally {
			await dropSpace(other);
		}
	});
});

(probe.ok ? describe : describe.skip)(`montada_jobs (${probe.why || 'running'})`, () => {
	/** Waits until `check` returns something truthy (polling), or fails after `ms`. */
	async function until<T>(what: string, check: () => Promise<T>, ms = 90_000): Promise<T> {
		for (const end = Date.now() + ms; ;) {
			const v = await check();
			if (v) return v;
			if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
			await sleep(1_000);
		}
	}

	beforeAll(async () => {
		// the freshly installed forum: the jobs see it at their next run (a scheduled write wakes them)
		await schedule(alice, 'general', Date.now() + 86_400_000, 'Wake up');
		await until('a run of montada_jobs on the updated forum', async () =>
			jobsRunning(await status(alice.token), SPACE)
		);
	}, 120_000);

	it('montada_api says the jobs run (what shows "Publish later")', async () => {
		const s = await status(alice.token);
		expect(s?.plugins.montada_jobs?.run).toMatchObject({ ok: true, ready: true });
	});

	it('a thread due in a few seconds appears in its category, dated when it was published, with its picture', async () => {
		const due = Date.now() + 12_000;
		const sn = await schedule(alice, 'general', due, 'On time');
		const own = `scheduled/${alice.shortname}/general`;
		const pic = await upload(alice.token, `${own}/${sn}`);
		const att = pic.records[0].shortname;
		const written = msOf(
			(await api(alice.token).entry(`content/${SPACE}/${own}/${sn}`)).created_at
		);
		// not before its time
		await sleep(4_000);
		expect((await api().entry(`content/${SPACE}/c/pub/general/${sn}`)).status).toBe('failed');

		const pub = await until('the published thread', async () => {
			const e = await api().entry(`content/${SPACE}/c/pub/general/${sn}`);
			return e.shortname ? e : null;
		});
		const created = msOf(pub.created_at);
		expect(pub.owner_shortname).toBe(alice.shortname);
		expect(pub.payload.body.title).toBe('On time');
		expect(pub.payload.body).not.toHaveProperty('publish_at');
		// dated when it was published (lists and feeds order by created_at), not when written
		expect(created).toBeGreaterThanOrEqual(due - 1_000);
		expect(created).toBeLessThan(due + 70_000);
		expect(created - written).toBeGreaterThan(8_000);
		// newest in its category's listing
		const listing = await api().query({
			space_name: SPACE,
			subpath: '/c/pub/general',
			exact_subpath: true,
			filter_types: ['content'],
			sort_by: 'created_at',
			sort_type: 'descending',
			limit: 1
		});
		expect(listing.records[0].shortname).toBe(sn);
		// its picture came along, readable by a visitor
		expect((pub.attachments?.media ?? []).map((m: any) => m.shortname)).toEqual([att]);
		const file = await api().raw(
			'GET',
			`/public/payload/media/${SPACE}/c/pub/general/${sn}/${att}.png`
		);
		expect(file.status).toBe(200);
		// the scheduled one, and the staging copy, are gone; the author edits the published one
		expect((await api(alice.token).entry(`content/${SPACE}/${own}/${sn}`)).status).toBe('failed');
		expect(await list(admin, `/scheduled/${JOBS}`)).toEqual([]);
		const edit = await req(alice.token, 'patch', 'content', 'c/pub/general', sn, {
			payload: { content_type: 'json', body: { body: 'edited' } }
		});
		expect(edit.status, JSON.stringify(edit.error)).toBe('success');
	});

	it('"Publish now" publishes within seconds (the write wakes the jobs)', async () => {
		const sn = await schedule(alice, 'general', Date.now() + 3_600_000, 'Now please');
		const r = await req(
			alice.token,
			'patch',
			'content',
			`scheduled/${alice.shortname}/general`,
			sn,
			{
				payload: { content_type: 'json', body: { publish_at: Date.now() - 60_000 } }
			}
		);
		expect(r.status).toBe('success');
		const t0 = Date.now();
		await until(
			'the thread published now',
			async () => (await api().entry(`content/${SPACE}/c/pub/general/${sn}`)).shortname,
			30_000
		);
		expect(Date.now() - t0).toBeLessThan(30_000);
	});

	it('an old copy in the jobs folder is never published: the author’s text goes out, dated then', async () => {
		const sn = await schedule(alice, 'general', Date.now() + 3_600_000, 'The real one');
		// a copy left there (a run that stopped), with other text, made before the publish
		const planted = await mk(
			admin,
			'content',
			`scheduled/${JOBS}/${alice.shortname}`,
			sn,
			content('thread_discussion', threadBody('A stale copy'))
		);
		expect(planted.status, JSON.stringify(planted.error)).toBe('success');
		await sleep(1_500);
		const from = Date.now();
		const r = await req(
			alice.token,
			'patch',
			'content',
			`scheduled/${alice.shortname}/general`,
			sn,
			{
				payload: { content_type: 'json', body: { publish_at: Date.now() - 60_000 } }
			}
		);
		expect(r.status).toBe('success');
		const pub = await until('the published thread', async () => {
			const e = await api().entry(`content/${SPACE}/c/pub/general/${sn}`);
			return e.shortname ? e : null;
		});
		expect(pub.payload.body.title).toBe('The real one');
		expect(pub.owner_shortname).toBe(alice.shortname);
		expect(msOf(pub.created_at)).toBeGreaterThanOrEqual(from - 1_000);
		expect(await list(admin, `/scheduled/${JOBS}`)).toEqual([]);
	});

	it('one it can’t publish is marked with why, and waits', async () => {
		const sn = await schedule(alice, 'nosuchcat', Date.now() - 1_000, 'Lost');
		const e = await until('the failed mark', async () => {
			const x = await api(alice.token).entry(
				`content/${SPACE}/scheduled/${alice.shortname}/nosuchcat/${sn}`
			);
			return x.payload?.body?.publish_failed === true ? x : null;
		});
		expect(e.payload.body.publish_error).toBe('category_gone');
	});

	it('a member’s records the jobs can’t publish never hold up another member’s due thread', async () => {
		// what a member can write by hand in its own folder that sorts first and is no scheduled
		// thread: one outside /scheduled/<me>/<category> (above it, or deeper), or one without a
		// schema whose time is no whole number (dmart's search finds it due)
		const junk = await registerUser('itsj');
		await grantRoles(junk.shortname, rolesForForumRole(SPACE, 'member'));
		const own = `scheduled/${junk.shortname}`;
		const made: { subpath: string; shortname: string }[] = [];
		for (let i = 0; i < 25; i++) {
			const [subpath, attributes] =
				i % 3 === 0
					? [own, content('thread_discussion', { ...threadBody('Junk'), publish_at: i + 1 })]
					: i % 3 === 1
						? [
								`${own}/general/deeper`,
								content('thread_discussion', { ...threadBody('Junk'), publish_at: i + 1 })
							]
						: [
								`${own}/general`,
								{ payload: { content_type: 'json', body: { title: 'Junk', publish_at: i + 1.5 } } }
							];
			const res = await mk(junk.token, 'content', subpath, 'auto', attributes);
			expect(res.status, JSON.stringify(res.error)).toBe('success');
			made.push({ subpath, shortname: res.records[0].shortname });
		}
		const sn = await schedule(alice, 'general', Date.now() - 1_000, 'Not held up');
		await until(
			'the thread published past the junk',
			async () => (await api().entry(`content/${SPACE}/c/pub/general/${sn}`)).shortname
		);
		// each is marked, so its author sees why and the next runs read past it
		for (const m of made) {
			const e = await api(junk.token).entry(`content/${SPACE}/${m.subpath}/${m.shortname}`);
			expect(e.payload?.body, `${m.subpath}/${m.shortname}`).toMatchObject({
				publish_failed: true,
				publish_error: 'malformed'
			});
		}
	});

	it('a newcomer’s due thread goes to the approval queue', async () => {
		const stored = await api(admin).entry(`content/${SPACE}/settings/forum`);
		const body = stored.payload.body;
		const set = (on: boolean) =>
			req(
				admin,
				'update',
				'content',
				'settings',
				'forum',
				content('forum_settings', {
					...body,
					features: { ...body.features, review_new: on }
				})
			);
		expect((await set(true)).status).toBe('success');
		try {
			const sn = await schedule(bob, 'general', Date.now() - 1_000, 'Waits for review');
			await until(
				'the queued thread',
				async () =>
					(await api(admin).entry(`content/${SPACE}/pending/${bob.shortname}/general/${sn}`))
						.shortname
			);
			expect((await api().entry(`content/${SPACE}/c/pub/general/${sn}`)).status).toBe('failed');
		} finally {
			await set(false);
		}
	});

	it('in a category with slow mode, a thread due too soon after its author’s last post waits its turn', async () => {
		const stored = await api(admin).entry(`content/${SPACE}/categories/movable`);
		const body = stored.payload.body;
		const set = (seconds: number | null) =>
			req(
				admin,
				'update',
				'content',
				'categories',
				'movable',
				content('category', { ...body, slow_mode_seconds: seconds })
			);
		expect((await set(30)).status).toBe('success');
		try {
			const first = await thread(alice.token, 'pub', 'movable', 'Posted just now');
			const posted = msOf(
				(await api(admin).entry(`content/${SPACE}/c/pub/movable/${first}`)).created_at
			);
			const sn = await schedule(alice, 'movable', Date.now() - 1_000, 'Spaced out');
			const own = `scheduled/${alice.shortname}/movable`;
			// a run looks at it at once (the write wakes the jobs), and leaves it: too soon
			await sleep(8_000);
			expect((await api().entry(`content/${SPACE}/c/pub/movable/${sn}`)).status).toBe('failed');
			const waiting = await api(alice.token).entry(`content/${SPACE}/${own}/${sn}`);
			expect(waiting.payload.body).not.toHaveProperty('publish_failed');
			// published once the interval is over, never before
			const pub = await until('the spaced-out thread', async () => {
				const e = await api().entry(`content/${SPACE}/c/pub/movable/${sn}`);
				return e.shortname ? e : null;
			});
			expect(msOf(pub.created_at) - posted).toBeGreaterThanOrEqual(29_000);
		} finally {
			await set(null);
		}
	});

	it('a suspension ending in a few seconds is lifted: roles back, record gone, logged, told', async () => {
		const sus = await registerUser('itss');
		await grantRoles(sus.shortname, [`${SPACE}_suspended`]);
		const until_ = Date.now() + 10_000;
		const rec = await req(admin, 'create', 'content', `standing/${sus.shortname}`, 'suspension', {
			is_active: true,
			...content('suspension', {
				until: until_,
				reason: 'cool down',
				roles: [`${SPACE}_member`, `${SPACE}_trusted`],
				since: Date.now()
			})
		});
		expect(rec.status, JSON.stringify(rec.error)).toBe('success');
		const roles = async () =>
			(
				await api(admin).query({
					space_name: 'management',
					subpath: '/users',
					filter_types: ['user'],
					filter_shortnames: [sus.shortname],
					limit: 1
				})
			).records[0].attributes.roles as string[];
		await sleep(3_000);
		expect(await roles()).toEqual([`${SPACE}_suspended`]);
		await until('the lift', async () => !(await roles()).includes(`${SPACE}_suspended`));
		expect(Date.now()).toBeGreaterThanOrEqual(until_);
		expect((await roles()).sort()).toEqual([`${SPACE}_member`, `${SPACE}_trusted`].sort());
		expect(
			(await api(admin).entry(`content/${SPACE}/standing/${sus.shortname}/suspension`)).status
		).toBe('failed');
		const log = (await list(admin, '/modlog', true)).find(
			(r) => r.attributes.payload.body.member === sus.shortname
		);
		expect(log.attributes.owner_shortname).toBe(JOBS);
		expect(log.attributes.payload.body).toMatchObject({
			action: 'unsuspend',
			detail: { expired: true }
		});
		const inbox = await list(admin, `/notifications/${sus.shortname}`, true);
		expect(inbox.map((r) => r.attributes.payload.body)).toEqual([
			expect.objectContaining({ kind: 'moderation', action: 'unsuspended' })
		]);
	});
});

(probe.ok ? describe.skip : describe)('without montada_jobs', () => {
	it('the status says the jobs don’t run, so "Publish later" stays hidden', async () => {
		expect(jobsRunning(await status(alice.token), SPACE)).toBe(false);
	});

	it('a due scheduled thread just waits, and posting works as before', async () => {
		const sn = await schedule(alice, 'general', Date.now() - 1_000, 'Waits');
		await sleep(3_000);
		expect(
			(await api(alice.token).entry(`content/${SPACE}/scheduled/${alice.shortname}/general/${sn}`))
				.shortname
		).toBe(sn);
		expect((await api().entry(`content/${SPACE}/c/pub/general/${sn}`)).status).toBe('failed');
		await thread(alice.token, 'pub', 'general', 'Posted now');
	});
});

afterAll(() => {
	useClient(null);
});
