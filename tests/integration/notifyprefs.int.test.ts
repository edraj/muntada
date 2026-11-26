/* eslint-disable @typescript-eslint/no-explicit-any */
// Notification settings (round 3, feature 6): a member's `/prefs/<member>/notify`, private to
// them, kept to its schema, written by the app's own functions. With Montada's dmart plugins
// (as push.int.test.ts: montada_push and montada_api installed for ITTEST_SPACE with
// `--push-hosts 127.0.0.1`), montada_push sends nothing for a group switched off and nothing
// during quiet hours, while the alert stays in the inbox. Without the plugins that part skips
// itself; ITTEST_PLUGINS=1 makes that a failure.
import { createECDH } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { decrypt } from '../../plugins/montada/lib/webpush.mjs';
import { fetchNotifyPrefs, saveNotifyPrefs } from '$lib/forum/notifyPrefs';
import { rolesForForumRole } from '$lib/model/permissions';
import { DEFAULT_NOTIFY_PREFS, inboxClauses, withGroup, withQuiet } from '$lib/model/notifyPrefs';
import { SPACE, content, failure, freshForum, mk, req, reply, thread, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

vi.setConfig({ testTimeout: 60_000 });

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const b64u = (x: Uint8Array) => Buffer.from(x).toString('base64url');

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let bob: U, carol: U;
let t = '';
let r = '';

async function member(prefix: string, displayname: string) {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	const res = await mk(
		u.token,
		'content',
		`profiles/${u.shortname}`,
		'profile',
		content('profile', { displayname, bio: '', locale: 'en' })
	);
	expect(res.status, JSON.stringify(res.error)).toBe('success');
	return u;
}

const QUIET_OFF = { on: false, from: '22:00', to: '07:00', tz: '' };

/** Stores `body` as `u`'s notification settings, as a create (the entry is new). */
async function storePrefs(u: U, body: Record<string, unknown>) {
	const res = await mk(u.token, 'content', `prefs/${u.shortname}`, 'notify', {
		...content('notify_prefs', body)
	});
	expect(res.status, JSON.stringify(res.error)).toBe('success');
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[bob, carol] = await Promise.all([member('itnb', 'Bob R3'), member('itnc', 'Carol R3')]);
	t = await thread(bob.token, 'pub', 'general', 'Notify thread');
	r = await reply(carol.token, `c/pub/general/${t}`, 'Carol says hello');
}, 180_000);

describe('notification settings', () => {
	it('the install made the schema and the marker', async () => {
		const a = api(admin);
		expect((await a.entry(`schema/${SPACE}/schema/notify_prefs`)).shortname).toBe('notify_prefs');
		expect((await a.entry(`content/${SPACE}/settings/notify_prefs_ready`)).shortname).toBe(
			'notify_prefs_ready'
		);
	});

	it("the app's writes create, update and switch a group back on", async () => {
		useClient(carol.token);
		try {
			expect(await fetchNotifyPrefs(carol.shortname)).toEqual({
				prefs: DEFAULT_NOTIFY_PREFS,
				exists: false
			});
			const off = withGroup(withGroup(DEFAULT_NOTIFY_PREFS, 'follows', false), 'mentions', false);
			await saveNotifyPrefs(carol.shortname, off, false);
			expect(await fetchNotifyPrefs(carol.shortname)).toEqual({ prefs: off, exists: true });
			const quiet = withQuiet(withGroup(off, 'follows', true), {
				on: true,
				from: '23:15',
				to: '06:45',
				tz: 'Asia/Baghdad'
			});
			await saveNotifyPrefs(carol.shortname, quiet, true);
			// dmart replaces the array on an update: the group switched back on is gone from it
			expect(await fetchNotifyPrefs(carol.shortname)).toEqual({ prefs: quiet, exists: true });
			const none = withQuiet(withGroup(quiet, 'mentions', true), { on: false });
			await saveNotifyPrefs(carol.shortname, none, true);
			expect((await fetchNotifyPrefs(carol.shortname)).prefs).toEqual(none);
			// dmart stores no empty list: the update's `off: []` took the stored one away
			const raw = await api(carol.token).entry(`content/${SPACE}/prefs/${carol.shortname}/notify`);
			expect(raw.payload.body).toEqual({
				quiet: { on: false, from: '23:15', to: '06:45', tz: 'Asia/Baghdad' }
			});
		} finally {
			useClient(null);
		}
	});

	it("keeps a member's settings private: no other member or visitor reads or writes them", async () => {
		const read = await api(bob.token).entry(`content/${SPACE}/prefs/${carol.shortname}/notify`);
		expect(read.status).toBe('failed');
		const visitor = await api().entry(`content/${SPACE}/prefs/${carol.shortname}/notify`);
		expect(visitor.status).toBe('failed');
		const write = await req(bob.token, 'update', 'content', `prefs/${carol.shortname}`, 'notify', {
			...content('notify_prefs', { off: ['replies'], quiet: QUIET_OFF })
		});
		expect(write.status).toBe('failed');
		const make = await mk(bob.token, 'content', `prefs/${carol.shortname}`, 'notify2', {
			...content('notify_prefs', { off: [], quiet: QUIET_OFF })
		});
		expect(make.status).toBe('failed');
	});

	it("leaves a switched-off group out of the inbox's count and pages in dmart, however many pile up", async () => {
		const dana = await member('itng', 'Dana R3');
		const note = (kind: string, action?: string) => ({
			resource_type: 'content',
			subpath: `notifications/${dana.shortname}`,
			shortname: 'auto',
			attributes: content('notification', {
				kind,
				...(action ? { action } : {}),
				actor: carol.shortname,
				target: { subpath: `/c/pub/general/${t}`, shortname: r },
				excerpt: '',
				read: false
			})
		});
		// more replies than the bell's client-side scan (UNREAD_SCAN, 100) reads
		const res = await api(carol.token).request({
			space_name: SPACE,
			request_type: 'create',
			records: [
				...Array.from({ length: 105 }, () => note('reply')),
				note('moderation', 'published_reply'),
				note('mention'),
				note('moderation', 'locked')
			]
		});
		expect(res.status, JSON.stringify(failure(res))).toBe('success');
		const inbox = (search: string, limit = 1) =>
			api(dana.token).query({
				space_name: SPACE,
				subpath: `notifications/${dana.shortname}`,
				exact_subpath: true,
				filter_types: ['content'],
				filter_schema_names: ['notification'],
				search,
				sort_by: 'created_at',
				sort_type: 'descending',
				limit,
				retrieve_total: true,
				retrieve_json_payload: true
			});
		const off = inboxClauses(withGroup(DEFAULT_NOTIFY_PREFS, 'replies', false));
		expect((await inbox('@payload.body.read:false')).attributes.total).toBe(108);
		const left = await inbox(`@payload.body.read:false ${off}`, 20);
		expect(left.attributes.total).toBe(2);
		const kinds = left.records.map(
			(x: any) => `${x.attributes.payload.body.kind}:${x.attributes.payload.body.action ?? ''}`
		);
		expect(kinds.sort()).toEqual(['mention:', 'moderation:locked']);
		// Other off too: only the kinds the map names, which is all of them here
		const both = inboxClauses(
			withGroup(withGroup(DEFAULT_NOTIFY_PREFS, 'replies', false), 'other', false)
		);
		expect((await inbox(`@payload.body.read:false ${both}`)).attributes.total).toBe(2);
	});

	it('takes only well-formed settings', async () => {
		const bad: [string, Record<string, unknown>][] = [
			['a group name with a space', { off: ['Bad name'], quiet: QUIET_OFF }],
			['33 groups', { off: Array.from({ length: 33 }, () => 'replies'), quiet: QUIET_OFF }],
			['no quiet hours', { off: [] }],
			['a time past midnight', { off: [], quiet: { ...QUIET_OFF, from: '24:00' } }],
			['a time without its colon', { off: [], quiet: { ...QUIET_OFF, to: '0700' } }],
			['a zone with markup', { off: [], quiet: { ...QUIET_OFF, tz: '<b>x</b>' } }],
			['a quiet switch as text', { off: [], quiet: { ...QUIET_OFF, on: 'yes' } }]
		];
		for (const [why, body] of bad) {
			const res = await mk(bob.token, 'content', `prefs/${bob.shortname}`, 'notify', {
				...content('notify_prefs', body)
			});
			expect(res.status, `${why}: ${JSON.stringify(failure(res))}`).toBe('failed');
		}
		// and nothing of them was kept
		const left = await api(admin).entry(`content/${SPACE}/prefs/${bob.shortname}/notify`);
		expect(left.status).toBe('failed');
	});
});

// ── with montada_push ───────────────────────────────────────────────────────────────────────

/** Whether the dmart under test runs montada_push and montada_api for this space. */
async function pushRunning(): Promise<{ ok: boolean; why: string }> {
	try {
		const a = await adminToken();
		const manifest = await (await api(a).raw('GET', '/info/manifest')).json();
		const loaded: string[] = manifest?.attributes?.plugins ?? [];
		const missing = ['montada_push', 'montada_api'].filter((p) => !loaded.includes(p));
		if (missing.length) return { ok: false, why: `dmart does not run ${missing.join(', ')}` };
		const status = await (await api(a).raw('GET', '/montada_api/status')).json();
		if (status?.attributes?.space !== SPACE)
			return { ok: false, why: `the plugins serve ${status?.attributes?.space}, not ${SPACE}` };
		return { ok: true, why: '' };
	} catch (e) {
		return { ok: false, why: String(e) };
	}
}

const probe = await pushRunning();
if (!probe.ok && process.env.ITTEST_PLUGINS)
	throw new Error(`ITTEST_PLUGINS is set but ${probe.why}`);

(probe.ok ? describe : describe.skip)(
	`notification settings with montada_push (${probe.why || 'running'})`,
	() => {
		let server: Server;
		let origin = '';
		const got: { path: string; body: Buffer }[] = [];

		beforeAll(async () => {
			server = createServer((q, s) => {
				const chunks: Buffer[] = [];
				q.on('data', (c) => chunks.push(c));
				q.on('end', () => {
					got.push({ path: q.url ?? '', body: Buffer.concat(chunks) });
					s.statusCode = 201;
					s.end();
				});
			});
			await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
			origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		});
		afterAll(async () => {
			await new Promise<void>((ok) => (server ? server.close(() => ok()) : ok()));
		});

		/** A browser's subscription on the stand-in push service, and how it reads a message. */
		function device(name: string) {
			const ua = createECDH('prime256v1');
			ua.generateKeys();
			const auth = Buffer.from(`auth-${name}`.padEnd(16, '!').slice(0, 16));
			return {
				path: `/push/${name}`,
				stored: {
					endpoint: `${origin}/push/${name}`,
					keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) },
					label: `Test ${name}`,
					created: new Date().toISOString()
				},
				titles: () =>
					got
						.filter((g) => g.path === `/push/${name}`)
						.map(
							(g) =>
								JSON.parse(
									decrypt(g.body, { uaPrivate: ua.getPrivateKey(), auth }).toString('utf8')
								).title as string
						)
			};
		}

		/** The titles `d` got once one ends with `last` (null after `ms`). */
		async function until(d: ReturnType<typeof device>, last: string, ms = 15_000) {
			for (const end = Date.now() + ms; ;) {
				const titles = d.titles();
				if (titles.some((x) => x.endsWith(last))) return titles;
				if (Date.now() > end) return null;
				await sleep(200);
			}
		}

		/** A member with one device and the given settings, stored before any alert reaches them. */
		async function memberWith(prefix: string, prefs: Record<string, unknown>) {
			const u = await member(prefix, `Member ${prefix}`);
			const d = device(u.shortname);
			const res = await mk(u.token, 'content', `prefs/${u.shortname}`, 'push', {
				...content('push_devices', { devices: [d.stored] })
			});
			expect(res.status, JSON.stringify(res.error)).toBe('success');
			await storePrefs(u, prefs);
			return { u, d };
		}

		/** An alert in `to`'s inbox from Carol, as the app's client makes one. */
		async function alert(to: U, body: Record<string, unknown> = {}): Promise<void> {
			const res = await mk(
				carol.token,
				'content',
				`notifications/${to.shortname}`,
				'auto',
				content('notification', {
					kind: 'reply',
					actor: carol.shortname,
					target: { subpath: `/c/pub/general/${t}`, shortname: r },
					excerpt: 'Carol says hello',
					read: false,
					...body
				})
			);
			expect(res.status, JSON.stringify(res.error)).toBe('success');
		}

		const unread = async (u: U) =>
			(
				await api(u.token).query({
					type: 'search',
					space_name: SPACE,
					subpath: `notifications/${u.shortname}`,
					exact_subpath: true,
					filter_types: ['content'],
					search: '@payload.body.read:false',
					limit: 50,
					retrieve_json_payload: true
				})
			).records?.map((x: any) => x.attributes.payload.body.kind) ?? [];

		it('sends nothing for a group switched off; other groups and moderation still go', async () => {
			const { u, d } = await memberWith('itnd', { off: ['replies'], quiet: QUIET_OFF });
			await alert(u); // a reply: switched off
			await alert(u, { kind: 'moderation', action: 'published_reply', excerpt: 'Queued' });
			await alert(u, { kind: 'mention', excerpt: 'Hi @you' });
			await alert(u, { kind: 'moderation', action: 'locked', excerpt: 'Your thread' });
			// the later alerts arrive, so the earlier ones were judged by then
			expect(await until(d, 'mentioned you'), 'the mention').not.toBeNull();
			expect(await until(d, 'locked your thread'), 'the moderation notice').not.toBeNull();
			await sleep(1000);
			expect(d.titles().sort()).toEqual(
				['⁨Carol R3⁩ locked your thread', '⁨Carol R3⁩ mentioned you'].sort()
			);
			// hidden, not stopped: every alert is in the inbox
			expect((await unread(u)).sort()).toEqual(['mention', 'moderation', 'moderation', 'reply']);
		});

		it('sends nothing during quiet hours, moderation included; outside them it sends', async () => {
			// quiet from an hour ago to an hour from now, in UTC (across midnight when it has to)
			const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
			const now = Date.now();
			const around = {
				on: true,
				from: hhmm(now - 3_600_000),
				to: hhmm(now + 3_600_000),
				tz: 'UTC'
			};
			const quiet = await memberWith('itne', { off: [], quiet: around });
			// the same hours, but switched off: the positive control on the same plugin run
			const awake = await memberWith('itnf', { off: [], quiet: { ...around, on: false } });
			await alert(quiet.u, { kind: 'moderation', action: 'warned', excerpt: 'Be kind' });
			await alert(quiet.u);
			await alert(awake.u);
			expect(await until(awake.d, 'replied to your post'), 'outside quiet hours').not.toBeNull();
			await sleep(1500);
			expect(quiet.d.titles()).toEqual([]);
			// the alerts wait in the inbox; nothing is sent later
			expect((await unread(quiet.u)).sort()).toEqual(['moderation', 'reply']);
		});
	}
);
