/* eslint-disable @typescript-eslint/no-explicit-any */
// Montada's own dmart plugins (plugins/montada), driven for real: follow alerts (montada_follow),
// new-thread alerts for followed categories and tags (montada_follow, round 2), locked threads
// refusing replies (montada_guard), sign-ups held to the forum's sign-up mode and invite links
// (montada_signup) and the status route (montada_api).
//
// Starts nothing itself: the dmart at DMART_URL must run the plugins for ITTEST_SPACE:
//   plugins/install.sh --home <h> --space <ITTEST_SPACE> --dmart-url <DMART_URL>
//   MONTADA_DMART_HOME=<h> dev/start-dmart.sh (or dev/reset.sh) with that dmart's env file
// Without them this file skips itself (the usual plugin-less run); ITTEST_PLUGINS=1 makes that a
// failure. The test that kills the guard needs MONTADA_DMART_HOME=<h> to find its process.
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// The app's session, driven by hand: whoever `session.user` names is the member posting.
const sess = vi.hoisted(() => ({
	session: {
		user: null as { shortname: string } | null,
		isMember: true,
		access: { canReply: () => true, canModerate: () => false }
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
// excerpts and mentions need a DOM; this suite reads the plugin's own excerpts
vi.mock('$lib/markdown', async (original) => ({
	...(await original<typeof import('$lib/markdown')>()),
	excerpt: (s: string) => s,
	extractMentions: () => []
}));

import { activateAccount, listForumUsers } from '$lib/forum/admin/users';
import { checkInvite } from '$lib/forum/invites';
import { createReply } from '$lib/forum/posting';
import { followTopicKey } from '$lib/model/followTopics';
import { searchAlertKey } from '$lib/model/searchAlerts';
import { toThread } from '$lib/model/mappers';
import { defaultSettings } from '$lib/model/defaults';
import { notifierAccount } from '$lib/model/names';
import { INVITES_READY, threadKey } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Thread } from '$lib/model/types';
import { forum } from '$lib/state/forum.svelte';
import { DMART_URL, loadDevSecrets } from './env';
import {
	SPACE,
	bodyOnly,
	content,
	failure,
	freshForum,
	list,
	mk,
	putCustomRole,
	reply,
	req,
	thread,
	threadBody,
	useClient
} from './forum';
import { adminToken, api, grantRoles, login, registerUser, strongPassword } from './http';

// alerts arrive after the write's answer (an after-hook): tests poll for them
vi.setConfig({ testTimeout: 60_000 });

// montada_jobs, which needs a password of its own, has its own probe (scheduled.int.test.ts)
const PLUGINS = [
	'montada_follow',
	'montada_guard',
	'montada_push',
	'montada_signup',
	'montada_api'
];
const NOTIFIER = notifierAccount(SPACE);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Longer than the plugins trust the forum's settings for (lib/context.mjs SETTINGS_TTL_MS). */
const SETTINGS_TTL = 5_500;

/** Whether the dmart under test runs these plugins for this space. */
async function pluginsRunning(): Promise<{ ok: boolean; why: string }> {
	try {
		const admin = await adminToken();
		const manifest = await (await api(admin).raw('GET', '/info/manifest')).json();
		const loaded: string[] = manifest?.attributes?.plugins ?? [];
		const missing = PLUGINS.filter((p) => !loaded.includes(p));
		if (missing.length) return { ok: false, why: `dmart does not run ${missing.join(', ')}` };
		const status = await (await api(admin).raw('GET', '/montada_api/status')).json();
		if (status?.attributes?.space !== SPACE)
			return { ok: false, why: `the plugins serve ${status?.attributes?.space}, not ${SPACE}` };
		return { ok: true, why: '' };
	} catch (e) {
		return { ok: false, why: String(e) };
	}
}

const probe = await pluginsRunning();
if (!probe.ok && process.env.ITTEST_PLUGINS)
	throw new Error(`ITTEST_PLUGINS is set but ${probe.why}`);

const { session } = sess;
type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let alice: U, bob: U, carol: U, dan: U, eve: U, frank: U, gus: U, mod: U, mod2: U, crm: U, fa: U;
const ROLE_KEY = 'rplugin01';

async function user(prefix: string, role: 'member' | 'moderator' = 'member'): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, role));
	return u;
}

/** The forum's stored settings changed by `change`, as the global admin. */
async function changeSettings(change: (body: any) => any): Promise<void> {
	const stored = await api(admin).entry(`content/${SPACE}/settings/forum`);
	const res = await req(
		admin,
		'update',
		'content',
		'settings',
		'forum',
		content('forum_settings', change(stored.payload.body))
	);
	expect(res.status, JSON.stringify(res.error)).toBe('success');
}

const setFollowAlerts = (on: boolean) =>
	changeSettings((b) => ({ ...b, features: { ...b.features, follow_alerts: on } }));

/** A record in a folder by shortname, as the global admin (null when missing). */
async function recordOf(subpath: string, shortname: string, exact = true): Promise<any> {
	return (await list(admin, subpath, exact)).find((r) => r.shortname === shortname) ?? null;
}

async function uuidOf(subpath: string, shortname: string): Promise<string> {
	const r = await recordOf(subpath, shortname);
	if (!r?.uuid) throw new Error(`no ${subpath}/${shortname}`);
	return r.uuid;
}

/** `user`'s notifications, as the global admin. */
const inbox = (user: U) => list(admin, `/notifications/${user.shortname}`, true);

/** The follow alert of `replyUuid` in `user`'s inbox, once it arrives (null after `ms`). */
async function alertFor(user: U, replyUuid: string, ms = 15_000): Promise<any> {
	const name = `fr_${threadKey({ uuid: replyUuid })}`;
	for (const until = Date.now() + ms; ;) {
		const found = (await inbox(user)).find((n) => n.shortname === name);
		if (found || Date.now() > until) return found ?? null;
		await sleep(300);
	}
}

async function follow(u: U, tier: string, cat: string, t: string, state = 'following') {
	const key = threadKey({ uuid: await uuidOf(`/c/${tier}/${cat}`, t) });
	const res = await mk(
		u.token,
		'content',
		`follows/${u.shortname}`,
		key,
		content('follow_record', {
			thread_subpath: `/c/${tier}/${cat}/${t}`,
			state,
			since: new Date().toISOString()
		})
	);
	expect(res.status, JSON.stringify(res.error)).toBe('success');
}

async function mute(u: U, body: { members: string[]; categories: string[] }) {
	const res = await mk(
		u.token,
		'content',
		`prefs/${u.shortname}`,
		'mutes',
		content('mute_list', body)
	);
	expect(res.status, JSON.stringify(res.error)).toBe('success');
}

/** A reply as `u` through the API; resolves with its uuid. */
async function replied(u: U, tier: string, cat: string, t: string, text = 'A reply') {
	const r = await reply(u.token, `c/${tier}/${cat}/${t}`, text);
	return { shortname: r, uuid: await uuidOf(`/c/${tier}/${cat}/${t}`, r) };
}

const setSignup = (mode: 'open' | 'invite' | 'closed') =>
	changeSettings((b) => ({ ...b, access: { ...b.access, signup: mode } }));

let signupSeq = 0;
/**
 * Signs up through dmart as the sign-up page does (/user/create with the emailed code), with
 * `invite` in the account's payload when given. Resolves with dmart's answer, the name and
 * password; never signs in.
 */
async function signUp(invite?: string) {
	const { mockOtp } = loadDevSecrets();
	const shortname = `itsu${Date.now().toString(36)}${signupSeq++}`;
	const email = `${shortname}@montada.test`;
	const password = strongPassword();
	const otp = await (
		await api().raw('POST', '/user/otp-request', { purpose: 'register', email })
	).json();
	expect(otp.status).toBe('success');
	const res = await (
		await api().raw('POST', '/user/create', {
			shortname,
			attributes: {
				email,
				password,
				email_otp: mockOtp,
				displayname: shortname,
				...(invite ? { payload: { content_type: 'json', body: { invite } } } : {})
			}
		})
	).json();
	return { res, shortname, password };
}

/** The account as the global admin reads it. */
const account = async (name: string) => api(admin).entry(`user/management/users/${name}`);

/** An invite as the forum's admins store it (written here by the global admin). */
async function makeInvite(body: Record<string, unknown>): Promise<string> {
	const code = randomBytes(15).toString('hex');
	const res = await mk(admin, 'content', 'invites', code, content('invite', body));
	expect(res.status, JSON.stringify(res)).toBe('success');
	return code;
}

/** The invite's uses as the sign-up page counts them (a visitor's read). */
async function usesOf(code: string): Promise<string[]> {
	const res = await api().raw(
		'GET',
		`/public/entry/content/${SPACE}/invites/${code}?retrieve_json_payload=true&retrieve_attachments=true`
	);
	const e = await res.json();
	const recs = e.attachments?.json ?? [];
	return [
		...new Set(
			recs.map((r: any) =>
				r.attributes.owner_shortname === NOTIFIER ? r.shortname : r.attributes.owner_shortname
			)
		)
	].sort() as string[];
}

/** Expects `name` locked by montada_signup for `reason`: dead token, sign-in "locked". */
async function expectLocked(s: Awaited<ReturnType<typeof signUp>>, reason: string): Promise<void> {
	// dmart still answers with a token, already dead
	expect(s.res.status, JSON.stringify(s.res)).toBe('success');
	const token = s.res.records?.[0]?.attributes?.access_token;
	expect(typeof token).toBe('string');
	expect((await api(token).raw('GET', '/user/profile')).status).toBe(401);
	const signIn = await login(s.shortname, s.password);
	expect(signIn.status).toBe('failed');
	expect(signIn.error?.code).toBe(110);
	const row = await account(s.shortname);
	expect(row.is_active).toBe(false);
	expect(row.payload?.body?.signup_lock?.reason).toBe(reason);
}

/** Expects `name` untouched: active, signs in. */
async function expectActive(s: Awaited<ReturnType<typeof signUp>>): Promise<void> {
	expect(s.res.status, JSON.stringify(s.res)).toBe('success');
	expect((await login(s.shortname, s.password)).status).toBe('success');
	const row = await account(s.shortname);
	expect(row.is_active).toBe(true);
	expect(row.payload?.body?.signup_lock).toBeUndefined();
}

/** The pid of a plugin process dmart started from MONTADA_DMART_HOME (null when none runs). */
function pluginPid(name: string): number | null {
	const home = process.env.MONTADA_DMART_HOME;
	if (!home) return null;
	const exe = `${home.replace(/\/+$/, '')}/.dmart/plugins/${name}/${name}`;
	for (const d of readdirSync('/proc')) {
		if (!/^\d+$/.test(d)) continue;
		try {
			const argv = readFileSync(`/proc/${d}/cmdline`, 'utf8').split('\0');
			if (argv.includes(exe)) return Number(d);
		} catch {
			// gone meanwhile
		}
	}
	return null;
}

(probe.ok ? describe : describe.skip)(`Montada's plugins (${probe.why || 'running'})`, () => {
	beforeAll(async () => {
		admin = await adminToken();
		await freshForum();
		[alice, bob, carol, dan, eve, frank, gus, crm] = await Promise.all(
			['itpa', 'itpb', 'itpc', 'itpd', 'itpe', 'itpf', 'itpg', 'itpr'].map((p) => user(p))
		);
		[mod, mod2] = await Promise.all([user('itpm', 'moderator'), user('itpn', 'moderator')]);
		fa = await registerUser('itpfa');
		await grantRoles(fa.shortname, rolesForForumRole(SPACE, 'admin'));
		// a custom role with Moderate on `general`, applied (what Apply on the Roles page leaves)
		const role = await putCustomRole({
			key: ROLE_KEY,
			name: { en: 'Helpers', ar: 'Helpers' },
			powers: { general: 'moderate' }
		});
		await grantRoles(crm.shortname, [...rolesForForumRole(SPACE, 'member'), role]);
		await changeSettings((b) => ({
			...b,
			features: { ...b.features, follow_alerts: true },
			custom_roles: [
				{
					key: ROLE_KEY,
					name: { en: 'Helpers', ar: 'Helpers' },
					description: {},
					powers: { general: 'moderate' },
					applied: { general: 'moderate' }
				}
			]
		}));
		await sleep(SETTINGS_TTL);
	}, 180_000);

	afterAll(() => {
		session.user = null;
		forum.settings = null;
	});

	describe('montada_api', () => {
		it('tells a member which plugins run for this space; a visitor gets nothing', async () => {
			const res = await (await api(gus.token).raw('GET', '/montada_api/status')).json();
			expect(res.status).toBe('success');
			expect(res.attributes.space).toBe(SPACE);
			for (const p of PLUGINS) expect(res.attributes.plugins[p]).toMatchObject({ active: true });
			expect((await api().raw('GET', '/montada_api/status')).status).toBe(401);
		});

		it("dmart's manifest lists them for a global admin (what Update forum's check reads)", async () => {
			const manifest = await (await api(admin).raw('GET', '/info/manifest')).json();
			expect(manifest.attributes.plugins).toEqual(expect.arrayContaining(PLUGINS));
		});

		it('answers a browser (CORS) as dmart’s own routes do', async () => {
			const origin = process.env.ITTEST_ORIGIN ?? 'http://127.0.0.1:4286';
			const get = (path: string) =>
				fetch(`${DMART_URL}${path}`, { headers: { origin, authorization: `Bearer ${gus.token}` } });
			const [plugin, core] = await Promise.all([get('/montada_api/status'), get('/user/profile')]);
			expect(plugin.status).toBe(200);
			expect(plugin.headers.get('access-control-allow-origin')).toBe(
				core.headers.get('access-control-allow-origin')
			);
		});
	});

	describe('follow alerts', () => {
		it('reach followers and the owner, never the replier or a muted thread; the replier follows', async () => {
			const t = await thread(alice.token, 'pub', 'general', 'Plugin alerts');
			await follow(bob, 'pub', 'general', t);
			await follow(dan, 'pub', 'general', t, 'muted');
			const r = await replied(carol, 'pub', 'general', t, 'Hello ||secret|| **there**');

			const toBob = await alertFor(bob, r.uuid);
			expect(toBob?.attributes.owner_shortname).toBe(NOTIFIER);
			expect(toBob?.attributes.payload.body).toMatchObject({
				kind: 'follow_reply',
				actor: carol.shortname,
				target: { subpath: `/c/pub/general/${t}`, shortname: r.shortname },
				excerpt: 'Hello ░░░░ there'
			});
			expect(await alertFor(alice, r.uuid)).not.toBeNull();
			// after the positives: nothing for the replier or the member who muted the thread
			expect(await inbox(carol)).toEqual([]);
			expect(await inbox(dan)).toEqual([]);

			const key = threadKey({ uuid: await uuidOf('/c/pub/general', t) });
			const followed = await recordOf(`/follows/${carol.shortname}`, key);
			expect(followed?.attributes.payload.body).toMatchObject({
				thread_subpath: `/c/pub/general/${t}`,
				state: 'following'
			});
			// the bot made it, in the replier's own folder: they may still mute (or drop) it
			const muted = await req(
				carol.token,
				'patch',
				'content',
				`follows/${carol.shortname}`,
				key,
				bodyOnly({ state: 'muted' })
			);
			expect(muted.status, JSON.stringify(muted.error)).toBe('success');

			const status = await api(admin).entry(`content/${SPACE}/settings/follow_status`);
			const sent = Date.parse(status?.payload?.body?.last_sent_at ?? '');
			expect(Date.now() - sent).toBeLessThan(10 * 60_000);
		});

		it("a reply made through the app leaves the owner's alert to the plugin: one notice, no duplicate", async () => {
			const t = await thread(alice.token, 'pub', 'general', 'Plugin app reply');
			const rec = await recordOf('/c/pub/general', t);
			const th: Thread = toThread(rec);
			const settings = defaultSettings({
				name: { en: 'IT', ar: 'IT' },
				locale: 'en',
				preset: 'ocean'
			});
			settings.features.follow_alerts = true;
			forum.settings = settings;
			useClient(carol.token);
			session.user = { shortname: carol.shortname };
			const { post } = await createReply(th, { body: 'Through the app', quoteOf: null });
			const uuid = await uuidOf(`/c/pub/general/${t}`, post.shortname);
			expect(await alertFor(alice, uuid)).not.toBeNull();
			await sleep(1000);
			const about = (await inbox(alice)).filter(
				(n) => n.attributes.payload.body.target?.shortname === post.shortname
			);
			expect(about.map((n) => n.attributes.payload.body.kind)).toEqual(['follow_reply']);
		});

		it('tell the followers of a reply approved from the approval queue (moved in), naming its author', async () => {
			const t = await thread(alice.token, 'pub', 'general', 'Plugin queue');
			// dmart's move event names the record's schema (reply), as its create would: the guard's
			// `schema_shortnames: ["reply"]` and this plugin both see the approval
			await follow(bob, 'pub', 'general', t);
			const waiting = `pending/${carol.shortname}/general/${t}`;
			const made = await mk(
				carol.token,
				'content',
				waiting,
				'auto',
				content('reply', { body: 'Waited in the queue', quote_of: null, deleted: false })
			);
			expect(made.status, JSON.stringify(made.error)).toBe('success');
			const sn = made.records[0].shortname;
			const uuid = await uuidOf(`/${waiting}`, sn);
			const moved = await api(mod.token).request({
				request_type: 'move',
				space_name: SPACE,
				records: [
					{
						resource_type: 'content',
						subpath: waiting,
						shortname: sn,
						attributes: {
							src_subpath: waiting,
							src_shortname: sn,
							dest_subpath: `c/pub/general/${t}`,
							dest_shortname: sn
						}
					}
				]
			});
			expect(moved.status, JSON.stringify(moved.error)).toBe('success');
			for (const u of [bob, alice]) {
				const alert = await alertFor(u, uuid);
				expect(alert?.attributes.payload.body).toMatchObject({
					kind: 'follow_reply',
					actor: carol.shortname,
					target: { subpath: `/c/pub/general/${t}`, shortname: sn }
				});
			}
			expect(await alertFor(mod, uuid, 0)).toBeNull();
			expect(await alertFor(carol, uuid, 0)).toBeNull();
		});

		it('reach more followers than one delivery checks, over dmart’s redeliveries', async () => {
			const t = await thread(alice.token, 'pub', 'general', 'Plugin crowd');
			const key = threadKey({ uuid: await uuidOf('/c/pub/general', t) });
			// accounts that never signed up: the public tier needs no read check, and dmart takes
			// follow records and alerts in any member's folder from those it lets write there
			const run = Date.now().toString(36);
			const crowd = Array.from(
				{ length: 105 },
				(_, i) => `crowd${run}_${String(i).padStart(3, '0')}`
			);
			const made = await api(admin).request({
				request_type: 'create',
				space_name: SPACE,
				records: crowd.map((m) => ({
					resource_type: 'content',
					subpath: `follows/${m}`,
					shortname: key,
					attributes: {
						is_active: true,
						...content('follow_record', {
							thread_subpath: `/c/pub/general/${t}`,
							state: 'following',
							since: new Date().toISOString()
						})
					}
				}))
			});
			expect(made.status, JSON.stringify(made.error)).toBe('success');
			const r = await replied(carol, 'pub', 'general', t);
			const name = `fr_${threadKey({ uuid: r.uuid })}`;
			const sent = async () => {
				const res = await api(admin).query({
					space_name: SPACE,
					subpath: '/notifications',
					filter_shortnames: [name],
					limit: 500
				});
				return (res.records ?? []).map((x: any) => x.subpath.split('/').pop()).sort();
			};
			// the first delivery checks 100 (the crowd sorts first) and asks dmart to deliver again,
			// which its outbox does after 30 s
			const until = Date.now() + 90_000;
			let got: string[] = await sent();
			while (got.length < crowd.length + 1 && Date.now() < until) {
				await sleep(1000);
				got = await sent();
			}
			expect(got).toEqual([...crowd, alice.shortname].sort());
		}, 120_000);

		it('skip members who ignore the replier or muted the category', async () => {
			const t = await thread(alice.token, 'pub', 'general', 'Plugin mutes');
			for (const u of [bob, eve, frank]) await follow(u, 'pub', 'general', t);
			await mute(eve, { members: [carol.shortname], categories: [] });
			await mute(frank, { members: [], categories: ['general'] });
			const r = await replied(carol, 'pub', 'general', t);
			expect(await alertFor(bob, r.uuid)).not.toBeNull();
			expect(await alertFor(eve, r.uuid, 0)).toBeNull();
			expect(await alertFor(frank, r.uuid, 0)).toBeNull();
		});

		it('skip followers who can no longer read the thread (asked as them)', async () => {
			const t = await thread(mod.token, 'staff', 'team', 'Plugin staff only');
			// gus once followed it (say, before the category moved to the staff tier)
			await follow(gus, 'staff', 'team', t);
			await follow(mod2, 'staff', 'team', t);
			const r = await replied(mod, 'staff', 'team', t, 'Staff words');
			const toMod2 = await alertFor(mod2, r.uuid);
			expect(toMod2).not.toBeNull();
			// staff text never travels (dmart leaves the empty excerpt out of its answer)
			expect(toMod2.attributes.payload.body.excerpt ?? '').toBe('');
			expect(await alertFor(gus, r.uuid, 0)).toBeNull();
			expect(await alertFor(mod, r.uuid, 0)).toBeNull(); // the owner replied
		});
	});

	describe('new threads in followed categories and tags', () => {
		/** `u` follows a category (its key) or a tag, as the app writes it. */
		async function followTopic(u: U, kind: 'category' | 'tag', target: string) {
			const res = await mk(
				u.token,
				'content',
				`follows/${u.shortname}`,
				followTopicKey(kind, target),
				content('follow_record', {
					kind,
					target,
					state: 'following',
					since: new Date().toISOString()
				})
			);
			expect(res.status, JSON.stringify(res.error)).toBe('success');
		}

		/** A thread with tags as `u`; resolves with its shortname and uuid. */
		async function started(u: U, tier: string, cat: string, title: string, tags: string[] = []) {
			const res = await mk(
				u.token,
				'content',
				`c/${tier}/${cat}`,
				'auto',
				content('thread_discussion', { ...threadBody(title), tags })
			);
			expect(res.status, JSON.stringify(res.error)).toBe('success');
			const shortname = res.records[0].shortname;
			return { shortname, uuid: await uuidOf(`/c/${tier}/${cat}`, shortname) };
		}

		/** The new-thread alert of `threadUuid` in `user`'s inbox, once it arrives (null after `ms`). */
		async function threadAlert(user: U, threadUuid: string, ms = 15_000): Promise<any> {
			const name = `ft_${threadKey({ uuid: threadUuid })}`;
			for (const until = Date.now() + ms; ;) {
				const found = (await inbox(user)).find((n) => n.shortname === name);
				if (found || Date.now() > until) return found ?? null;
				await sleep(300);
			}
		}

		let topicAuthor: U, catFan: U, tagFan: U, bothFan: U, ignorer: U, outsider: U;
		beforeAll(async () => {
			[topicAuthor, catFan, tagFan, bothFan, ignorer, outsider] = await Promise.all(
				['itpta', 'itptc', 'itptt', 'itptb', 'itpti', 'itpto'].map((p) => user(p))
			);
			await followTopic(catFan, 'category', 'general');
			await followTopic(tagFan, 'tag', 'road-trips');
			await followTopic(bothFan, 'category', 'general');
			await followTopic(bothFan, 'tag', 'road-trips');
			await followTopic(topicAuthor, 'category', 'general');
			await followTopic(ignorer, 'category', 'general');
			await mute(ignorer, { members: [topicAuthor.shortname], categories: [] });
			// a staff category: a member follows it (say, from before it moved there), staff too
			await followTopic(outsider, 'category', 'team');
			await followTopic(mod2, 'category', 'team');
		}, 60_000);

		it('alert the category and tag followers once each, naming the author; never the author or who ignores them', async () => {
			const t = await started(topicAuthor, 'pub', 'general', 'Weekend   plans', [
				'road-trips',
				'c++'
			]);
			const toCat = await threadAlert(catFan, t.uuid);
			expect(toCat?.attributes.owner_shortname).toBe(NOTIFIER);
			expect(toCat?.attributes.payload.body).toMatchObject({
				kind: 'follow_thread',
				actor: topicAuthor.shortname,
				target: { subpath: '/c/pub/general', shortname: t.shortname },
				excerpt: 'Weekend plans',
				via: 'category'
			});
			const toTag = await threadAlert(tagFan, t.uuid);
			expect(toTag?.attributes.payload.body.via).toBe('tag');
			const both = (await inbox(bothFan)).filter(
				(n) => n.attributes.payload.body.kind === 'follow_thread'
			);
			expect(both.map((n) => n.attributes.payload.body.via)).toEqual(['category']);
			expect(await threadAlert(topicAuthor, t.uuid, 0)).toBeNull();
			expect(await threadAlert(ignorer, t.uuid, 0)).toBeNull();
		});

		it('tell only followers who can read the category (asked as them); staff titles never travel', async () => {
			const t = await started(mod, 'staff', 'team', 'Staff only plans');
			const toMod2 = await threadAlert(mod2, t.uuid);
			expect(toMod2).not.toBeNull();
			expect(toMod2.attributes.payload.body.excerpt ?? '').toBe('');
			expect(await threadAlert(outsider, t.uuid, 0)).toBeNull();
		});

		it('tell of a thread approved from the approval queue (moved in), naming its author', async () => {
			const waiting = `pending/${tagFan.shortname}/general`;
			const made = await mk(
				tagFan.token,
				'content',
				waiting,
				'auto',
				content('thread_discussion', { ...threadBody('Queued plans'), tags: ['road-trips'] })
			);
			expect(made.status, JSON.stringify(made.error)).toBe('success');
			const sn = made.records[0].shortname;
			const uuid = await uuidOf(`/${waiting}`, sn);
			const moved = await api(mod.token).request({
				request_type: 'move',
				space_name: SPACE,
				records: [
					{
						resource_type: 'content',
						subpath: waiting,
						shortname: sn,
						attributes: {
							src_subpath: waiting,
							src_shortname: sn,
							dest_subpath: 'c/pub/general',
							dest_shortname: sn
						}
					}
				]
			});
			expect(moved.status, JSON.stringify(moved.error)).toBe('success');
			const toCat = await threadAlert(catFan, uuid);
			expect(toCat?.attributes.payload.body).toMatchObject({
				kind: 'follow_thread',
				actor: tagFan.shortname,
				target: { subpath: '/c/pub/general', shortname: sn }
			});
			expect(await threadAlert(tagFan, uuid, 0)).toBeNull();
		});

		it('write nothing before Update forum brought the marker, and carry on once it is back', async () => {
			const marker = await api(admin).entry(`content/${SPACE}/settings/follow_topics_ready`);
			expect(marker.shortname).toBe('follow_topics_ready');
			const gone = await req(admin, 'delete', 'content', 'settings', 'follow_topics_ready', {});
			expect(gone.status, JSON.stringify(gone.error)).toBe('success');
			const putBack = async () => {
				const back = await mk(admin, 'content', 'settings', 'follow_topics_ready', {
					payload: { content_type: 'json', body: { follows: 'category_tag' } }
				});
				expect(back.status, JSON.stringify(back.error)).toBe('success');
			};
			const quiet = await sleep(SETTINGS_TTL)
				.then(() => started(topicAuthor, 'pub', 'general', 'Before the update'))
				.finally(putBack);
			await sleep(SETTINGS_TTL);
			const loud = await started(topicAuthor, 'pub', 'general', 'After the update');
			expect(await threadAlert(catFan, loud.uuid)).not.toBeNull();
			// the plugin has seen the earlier one by now, and wrote nothing for it
			expect(await threadAlert(catFan, quiet.uuid, 0)).toBeNull();
		}, 60_000);

		describe('and saved searches (round 3)', () => {
			/** The slots each member has used so far (the app takes the first free one). */
			const used = new Map<string, Set<string>>();
			/** `u` saves a search, as the app writes it (or under `name`); resolves with its name. */
			async function saveSearch(
				u: U,
				body: { query: string; category?: string; tag?: string },
				since = new Date().toISOString(),
				as?: string
			) {
				const mine = used.get(u.shortname) ?? new Set<string>();
				used.set(u.shortname, mine);
				const name = as ?? searchAlertKey(mine);
				if (!name) throw new Error(`${u.shortname} has no free slot`);
				mine.add(name);
				const res = await mk(
					u.token,
					'content',
					`follows/${u.shortname}`,
					name,
					content('follow_record', { kind: 'search', state: 'following', since, ...body })
				);
				expect(res.status, JSON.stringify(res.error)).toBe('success');
				return name;
			}

			let seeker: U, picky: U, muter: U, seekMod: U, crowd: U;
			let crowdFirst = '';
			beforeAll(async () => {
				[seeker, picky, muter, crowd] = await Promise.all(
					['itpsa', 'itpsp', 'itpsm', 'itpsc'].map((p) => user(p))
				);
				seekMod = await user('itpsn', 'moderator');
				await saveSearch(seeker, { query: 'إسطنبول رحلة' });
				await saveSearch(picky, { query: 'rice', category: 'general' });
				await saveSearch(picky, { query: 'cooker', tag: 'kitchen-tools' });
				// a category follower (catFan follows general) whose search matches too
				await saveSearch(catFan, { query: 'اسطنبول' });
				await saveSearch(muter, { query: 'اسطنبول' });
				await mute(muter, { members: [topicAuthor.shortname], categories: [] });
				await saveSearch(topicAuthor, { query: 'اسطنبول' });
				// staff: a moderator and a member search the same words
				await saveSearch(seekMod, { query: 'budget' });
				await saveSearch(outsider, { query: 'budget' });
				// ten searches in the member's slots that match nothing, and more under other names,
				// straight to dmart, that would
				for (let i = 0; i < 10; i++) {
					const name = await saveSearch(
						crowd,
						{ query: `nothing${'z'.repeat(i)}` },
						new Date(Date.UTC(2026, 0, 1 + i)).toISOString()
					);
					if (i === 0) crowdFirst = name;
				}
				for (const name of ['fs_10', 'fs_0123456789abcdef', 'crowded'])
					await saveSearch(crowd, { query: 'crowded' }, undefined, name);
			}, 60_000);

			it('alert the members a saved search matches, normalized as search does; one alert per thread', async () => {
				const t = await started(topicAuthor, 'pub', 'general', 'رحلةٌ إلى إسطنبول', ['road-trips']);
				const toSeeker = await threadAlert(seeker, t.uuid);
				expect(toSeeker?.attributes.owner_shortname).toBe(NOTIFIER);
				expect(toSeeker?.attributes.payload.body).toMatchObject({
					kind: 'follow_search',
					actor: topicAuthor.shortname,
					target: { subpath: '/c/pub/general', shortname: t.shortname },
					excerpt: 'رحلةٌ إلى إسطنبول',
					query: 'إسطنبول رحلة'
				});
				// the category follow wins: one alert, about the category
				const toFan = await threadAlert(catFan, t.uuid);
				expect(toFan?.attributes.payload.body).toMatchObject({
					kind: 'follow_thread',
					via: 'category'
				});
				const fans = (await inbox(catFan)).filter(
					(n) => n.attributes.payload.body.target?.shortname === t.shortname
				);
				expect(fans).toHaveLength(1);
				// who ignores the author, the author, and a search that doesn't match: nothing
				expect(await threadAlert(muter, t.uuid, 0)).toBeNull();
				expect(await threadAlert(topicAuthor, t.uuid, 0)).toBeNull();
				expect(await threadAlert(picky, t.uuid, 0)).toBeNull();
			});

			it("respect a search's category and tag", async () => {
				// one after another: the plugin takes them in this order, so by the time the last
				// alert is in, the ones before it were judged
				const there = await started(topicAuthor, 'pub', 'movable', 'Rice elsewhere');
				const untagged = await started(topicAuthor, 'pub', 'movable', 'Another cooker');
				const here = await started(topicAuthor, 'pub', 'general', 'Rice and beans');
				const tagged = await started(topicAuthor, 'pub', 'movable', 'A cooker', ['kitchen-tools']);
				expect((await threadAlert(picky, here.uuid))?.attributes.payload.body.query).toBe('rice');
				expect((await threadAlert(picky, tagged.uuid))?.attributes.payload.body.query).toBe(
					'cooker'
				);
				expect(await threadAlert(picky, there.uuid, 0)).toBeNull();
				expect(await threadAlert(picky, untagged.uuid, 0)).toBeNull();
			});

			it('tell only searchers who can read the thread (asked as them); staff titles never travel', async () => {
				const t = await started(mod, 'staff', 'team', 'Budget for next year');
				const toMod = await threadAlert(seekMod, t.uuid);
				expect(toMod?.attributes.payload.body).toMatchObject({
					kind: 'follow_search',
					query: 'budget'
				});
				// dmart keeps no empty string
				expect(toMod.attributes.payload.body.excerpt ?? '').toBe('');
				expect(await threadAlert(outsider, t.uuid, 0)).toBeNull();
			});

			it("read a member's ten slots only, and see a removed or saved one at once", async () => {
				const t = await started(topicAuthor, 'pub', 'general', 'A crowded room');
				// the category's follower is told, so the plugin has judged it: the searches under
				// other names are not read
				expect(await threadAlert(catFan, t.uuid)).not.toBeNull();
				expect(await threadAlert(crowd, t.uuid, 0)).toBeNull();
				const gone = await req(
					crowd.token,
					'delete',
					'content',
					`follows/${crowd.shortname}`,
					crowdFirst,
					{}
				);
				expect(gone.status, JSON.stringify(gone.error)).toBe('success');
				used.get(crowd.shortname)!.delete(crowdFirst);
				expect(await saveSearch(crowd, { query: 'crowded' })).toBe(crowdFirst);
				const now = await started(topicAuthor, 'pub', 'general', 'Still crowded');
				expect((await threadAlert(crowd, now.uuid))?.attributes.payload.body.query).toBe('crowded');
			});

			it('write no search alert before Update forum brought its marker, and carry on once it is back', async () => {
				const gone = await req(admin, 'delete', 'content', 'settings', 'search_alerts_ready', {});
				expect(gone.status, JSON.stringify(gone.error)).toBe('success');
				const putBack = async () => {
					const back = await mk(admin, 'content', 'settings', 'search_alerts_ready', {
						payload: { content_type: 'json', body: { follows: 'search' } }
					});
					expect(back.status, JSON.stringify(back.error)).toBe('success');
				};
				let quiet: Awaited<ReturnType<typeof started>>;
				try {
					await sleep(SETTINGS_TTL);
					quiet = await started(topicAuthor, 'pub', 'general', 'Quiet إسطنبول رحلة');
					// judged (the category's follower is told) before the marker is back
					expect(await threadAlert(catFan, quiet.uuid)).not.toBeNull();
				} finally {
					await putBack();
				}
				await sleep(SETTINGS_TTL);
				const loud = await started(topicAuthor, 'pub', 'general', 'Loud رحلة to إسطنبول');
				expect(await threadAlert(seeker, loud.uuid)).not.toBeNull();
				expect(await threadAlert(seeker, quiet.uuid, 0)).toBeNull();
			}, 60_000);
		});
	});

	describe('locked threads', () => {
		let t: string;
		beforeAll(async () => {
			t = await thread(alice.token, 'pub', 'general', 'Plugin locked');
			const res = await req(
				mod.token,
				'patch',
				'content',
				'c/pub/general',
				t,
				bodyOnly({ locked: true })
			);
			expect(res.status, JSON.stringify(res.error)).toBe('success');
		});

		it("refuse a member's API reply, with dmart's 400 and the guard's reason", async () => {
			for (const u of [carol, alice]) {
				const res = await mk(
					u.token,
					'content',
					`c/pub/general/${t}`,
					'auto',
					content('reply', { body: 'let me in', quote_of: null, deleted: false })
				);
				expect(res.http).toBe(400);
				expect(failure(res).message).toMatch(/plugin rejected create: thread is locked/);
			}
		});

		it('take replies from those who moderate the category: moderators and a custom role at Moderate', async () => {
			await expect(replied(mod, 'pub', 'general', t, 'A moderator answers')).resolves.toBeTruthy();
			await expect(replied(crm, 'pub', 'general', t, 'A helper answers')).resolves.toBeTruthy();
		});

		it('fail open: with the guard process killed, the next reply still posts (and is judged)', async () => {
			if (!process.env.MONTADA_DMART_HOME) {
				console.warn('MONTADA_DMART_HOME is not set: the guard kill test is skipped');
				return;
			}
			const before = pluginPid('montada_guard');
			expect(before, 'the guard process').not.toBeNull();
			process.kill(before!, 'SIGKILL');
			for (let i = 0; i < 50 && pluginPid('montada_guard') === before; i++) await sleep(100);
			const open = await thread(alice.token, 'pub', 'general', 'Plugin after kill');
			await expect(replied(carol, 'pub', 'general', open, 'still posts')).resolves.toBeTruthy();
			const after = pluginPid('montada_guard');
			expect(after).not.toBeNull();
			expect(after).not.toBe(before);
			// the new process judges as the old one did
			const res = await mk(
				carol.token,
				'content',
				`c/pub/general/${t}`,
				'auto',
				content('reply', { body: 'again', quote_of: null, deleted: false })
			);
			expect(failure(res).message).toMatch(/thread is locked/);
		});
	});

	describe('while follow_alerts is off', () => {
		it('the plugins do nothing: no alert, and a locked thread takes the reply', async () => {
			const t = await thread(alice.token, 'pub', 'general', 'Plugin off');
			await follow(bob, 'pub', 'general', t);
			const locked = await thread(alice.token, 'pub', 'general', 'Plugin off locked');
			await req(mod.token, 'patch', 'content', 'c/pub/general', locked, bodyOnly({ locked: true }));
			await setFollowAlerts(false);
			try {
				await sleep(SETTINGS_TTL);
				const quiet = await replied(carol, 'pub', 'general', t, 'while off');
				await expect(
					replied(carol, 'pub', 'general', locked, 'locked but off')
				).resolves.toBeTruthy();
				await setFollowAlerts(true);
				await sleep(SETTINGS_TTL);
				// a later reply is alerted, so the plugin has seen the earlier one by now
				const loud = await replied(carol, 'pub', 'general', t, 'on again');
				expect(await alertFor(bob, loud.uuid)).not.toBeNull();
				expect(await alertFor(bob, quiet.uuid, 0)).toBeNull();
			} finally {
				await setFollowAlerts(true);
			}
		}, 60_000);
	});

	describe('sign-ups (montada_signup)', () => {
		afterAll(async () => {
			// every other suite signs members up in the open
			await setSignup('open');
		});

		it('invite mode: a wrong, expired, used-up or revoked code (or none) locks the new account', async () => {
			const used = await makeInvite({ max_uses: 1 });
			await setSignup('invite');
			await expectActive(await signUp(used));
			const expired = await makeInvite({ max_uses: 5, expires_at: Date.now() - 1000 });
			const revoked = await makeInvite({ max_uses: 5, revoked: true, revoked_at: Date.now() });
			await expectLocked(await signUp(randomBytes(15).toString('hex')), 'unknown_code');
			await expectLocked(await signUp(expired), 'expired');
			await expectLocked(await signUp(used), 'used_up');
			await expectLocked(await signUp(revoked), 'revoked');
			await expectLocked(await signUp(), 'no_code');
			await expectLocked(await signUp('NOT-A-CODE'), 'no_code');
			// a locked sign-up counts no use
			expect(await usesOf(used)).toHaveLength(1);
		});

		it('a good code works and counts each sign-up once, with the member’s own record too', async () => {
			const code = await makeInvite({ max_uses: 2, expires_at: Date.now() + 60_000 });
			await setSignup('invite');
			const first = await signUp(code);
			await expectActive(first);
			// the plugin's record (as the notifier, named after the member) is there before the answer
			expect(await usesOf(code)).toEqual([first.shortname]);
			const stored = await api(admin).entry(`content/${SPACE}/invites/${code}`);
			expect(
				(stored.attachments?.json ?? []).map((r: any) => [
					r.shortname,
					r.attributes.owner_shortname
				])
			).toEqual([[first.shortname, NOTIFIER]]);
			// the sign-up page then writes the member's own: still one use (this throwaway forum's
			// member role is given by hand: a sign-up gets dmart's USER_CREATE_DEFAULT_ROLE)
			await grantRoles(first.shortname, rolesForForumRole(SPACE, 'member'));
			const tok = (await login(first.shortname, first.password)).records[0].attributes.access_token;
			const own = await mk(tok, 'json', `invites/${code}`, 'auto', {
				payload: { content_type: 'json', body: { at: Date.now() } }
			});
			expect(own.status, JSON.stringify(own)).toBe('success');
			expect(await usesOf(code)).toEqual([first.shortname]);
			useClient(null);
			expect(await checkInvite(code)).toBe('valid');

			const second = await signUp(code);
			await expectActive(second);
			expect(await checkInvite(code)).toBe('used_up');
			await expectLocked(await signUp(code), 'used_up');
			expect(await usesOf(code)).toEqual([first.shortname, second.shortname].sort());
		});

		it('closed mode locks every self-registration, code or not', async () => {
			const code = await makeInvite({ max_uses: 5 });
			await setSignup('closed');
			await expectLocked(await signUp(), 'closed');
			await expectLocked(await signUp(code), 'closed');
			expect(await usesOf(code)).toEqual([]);
		});

		it('accounts an admin makes are never touched, in invite or closed mode', async () => {
			for (const mode of ['invite', 'closed'] as const) {
				await setSignup(mode);
				// the global admin, and the forum admin through the Users page's Invite
				const byRoot = `itsuroot${mode}${Date.now().toString(36)}`;
				const r1 = await req(
					admin,
					'create',
					'user',
					'users',
					byRoot,
					{ is_active: true, email: `${byRoot}@montada.test`, roles: [`${SPACE}_member`] },
					'management'
				);
				expect(r1.status, JSON.stringify(r1)).toBe('success');
				const byFa = `itsufa${mode}${Date.now().toString(36)}`;
				const r2 = await req(
					fa.token,
					'create',
					'user',
					'users',
					byFa,
					{ is_active: true, email: `${byFa}@montada.test`, roles: [`${SPACE}_member`] },
					'management'
				);
				expect(r2.status, JSON.stringify(r2)).toBe('success');
				for (const n of [byRoot, byFa]) expect((await account(n)).is_active, n).toBe(true);
			}
		});

		it('open mode: any code, or none, is left alone and nothing is counted', async () => {
			const code = await makeInvite({ max_uses: 1, revoked: true });
			await setSignup('open');
			await expectActive(await signUp());
			await expectActive(await signUp(code));
			await expectActive(await signUp(randomBytes(15).toString('hex')));
			expect(await usesOf(code)).toEqual([]);
		});

		it('a forum admin sees why an account was locked and lets it in; it signs in with its password', async () => {
			await setSignup('invite');
			const s = await signUp();
			await expectLocked(s, 'no_code');
			// dmart gives a sign-up USER_CREATE_DEFAULT_ROLE (montada_member here): on a real forum
			// that is <space>_member; this throwaway forum's role is given by hand
			await grantRoles(s.shortname, rolesForForumRole(SPACE, 'member'));
			useClient(fa.token);
			session.user = { shortname: fa.shortname };
			const row = (await listForumUsers({ search: s.shortname })).items.find(
				(u) => u.shortname === s.shortname
			);
			expect(row).toMatchObject({ banned: true, signupLock: 'no_code' });
			await activateAccount(s.shortname, []);
			expect((await login(s.shortname, s.password)).status).toBe('success');
			const after = await account(s.shortname);
			expect(after.is_active).toBe(true);
			expect(after.payload?.body?.signup_lock).toBeUndefined();
			session.user = null;
		});

		it('does nothing before "Update forum" has written the invites marker', async () => {
			await setSignup('closed');
			const del = await req(admin, 'delete', 'content', 'settings', INVITES_READY, {});
			expect(del.status, JSON.stringify(del)).toBe('success');
			try {
				await expectActive(await signUp());
			} finally {
				const back = await mk(admin, 'content', 'settings', INVITES_READY, {
					payload: { content_type: 'json', body: { feature: 'invites' } }
				});
				expect(back.status, JSON.stringify(back)).toBe('success');
			}
			await expectLocked(await signUp(), 'closed');
		});
	});

	describe('the notifier account', () => {
		it('cannot sign in with a password', async () => {
			for (const password of ['', 'Wrong-pass-123', 'Mt9aaaaaaaaaaaaaaaaaaaa']) {
				const res = await login(NOTIFIER, password);
				expect(res.status).toBe('failed');
				expect(res.records?.[0]?.attributes?.access_token).toBeUndefined();
			}
			const account = await api(admin).entry(`user/management/users/${NOTIFIER}`);
			expect(account.type).toBe('bot');
		});

		it('is no member: no profile, so neither the members directory nor the mention picker lists it', async () => {
			// it has written alerts and follows by now
			expect((await inbox(bob)).some((n) => n.attributes.owner_shortname === NOTIFIER)).toBe(true);
			const profile = await api(admin).entry(`content/${SPACE}/profiles/${NOTIFIER}/profile`);
			expect(profile.status).toBe('failed');
			// the mention picker's query (posting.ts suggestUsers) and the directory's (members.ts)
			const picker = await api(gus.token).query({
				space_name: SPACE,
				subpath: '/profiles',
				filter_types: ['content'],
				filter_schema_names: ['profile'],
				search: `@owner_shortname:${NOTIFIER.slice(0, 8)}* or @payload.body.displayname:*${NOTIFIER.slice(0, 8)}*`,
				limit: 50
			});
			expect(picker.status).toBe('success');
			expect((picker.records ?? []).map((r: any) => r.attributes?.owner_shortname)).not.toContain(
				NOTIFIER
			);
			const directory = await api(gus.token).query({
				space_name: SPACE,
				subpath: '/profiles',
				filter_types: ['content'],
				filter_schema_names: ['profile'],
				search: '-@tags:unlisted',
				limit: 1000
			});
			const names = (directory.records ?? []).map((r: any) => r.subpath.split('/').pop());
			expect(names).not.toContain(NOTIFIER);
		});
	});
});
