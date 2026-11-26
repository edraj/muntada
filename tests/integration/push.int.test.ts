/* eslint-disable @typescript-eslint/no-explicit-any */
// Phone notifications (round 2, feature 12) with Montada's dmart plugins, driven for real:
// montada_api answers the forum's VAPID key, and montada_push sends each new alert of a member's
// inbox to their devices. A local HTTP server stands in for the browsers' push services: each
// message it gets is decrypted here with the subscription's private key, as a browser would.
//
// Starts nothing itself: the dmart at DMART_URL must run the plugins for ITTEST_SPACE, installed
// with the test server's host allowed:
//   plugins/install.sh --home <h> --space <ITTEST_SPACE> --dmart-url <DMART_URL> \
//     --push-hosts 127.0.0.1
//   MONTADA_DMART_HOME=<h> dev/start-dmart.sh (or dev/reset.sh) with that dmart's env file
// Without them this file skips itself (the usual plugin-less run); ITTEST_PLUGINS=1 makes that a
// failure.
import { createECDH, createPublicKey, verify } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { decrypt } from '../../plugins/montada/lib/webpush.mjs';
import { fetchDevices, saveDevices } from '$lib/forum/push';
import { rolesForForumRole } from '$lib/model/permissions';
import { withDevice, withoutDevice } from '$lib/model/push';
import { SPACE, content, failure, freshForum, mk, req, reply, thread, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

vi.setConfig({ testTimeout: 60_000 });

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const b64u = (x: Uint8Array) => Buffer.from(x).toString('base64url');

/** Whether the dmart under test runs montada_push and montada_api for this space. */
async function pushRunning(): Promise<{ ok: boolean; why: string }> {
	try {
		const admin = await adminToken();
		const manifest = await (await api(admin).raw('GET', '/info/manifest')).json();
		const loaded: string[] = manifest?.attributes?.plugins ?? [];
		const missing = ['montada_push', 'montada_api'].filter((p) => !loaded.includes(p));
		if (missing.length) return { ok: false, why: `dmart does not run ${missing.join(', ')}` };
		const status = await (await api(admin).raw('GET', '/montada_api/status')).json();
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

/** What the stand-in push service received. */
interface Got {
	path: string;
	headers: IncomingMessage['headers'];
	body: Buffer;
}

let server: Server;
let origin = '';
const got: Got[] = [];
/** The status the push service answers a path with (201 unless set). */
const answers = new Map<string, number>();

/** A browser's subscription on the stand-in push service, and how it reads a message. */
function device(name: string, host = '127.0.0.1') {
	const ua = createECDH('prime256v1');
	ua.generateKeys();
	const auth = Buffer.from(`auth-${name}`.padEnd(16, '!').slice(0, 16));
	const port = new URL(origin).port;
	return {
		path: `/push/${name}`,
		stored: {
			endpoint: `http://${host}:${port}/push/${name}`,
			keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) },
			label: `Test ${name}`,
			created: new Date().toISOString()
		},
		read: (body: Buffer) =>
			JSON.parse(decrypt(body, { uaPrivate: ua.getPrivateKey(), auth }).toString('utf8'))
	};
}

/** The messages for `path` once `n` arrived (fewer after `ms`). */
async function messages(path: string, n = 1, ms = 15_000): Promise<Got[]> {
	for (const until = Date.now() + ms; ;) {
		const mine = got.filter((g) => g.path === path);
		if (mine.length >= n || Date.now() > until) return mine;
		await sleep(200);
	}
}

/**
 * The first message to `d` that `match` takes, decrypted, with what came with it (null after
 * `ms`). Other alerts may reach the same device meanwhile (a follow alert from a test before).
 */
async function received(
	d: ReturnType<typeof device>,
	match: (m: any) => boolean,
	ms = 15_000
): Promise<{ got: Got; msg: any } | null> {
	for (const until = Date.now() + ms; ;) {
		for (const g of got.filter((x) => x.path === d.path)) {
			const msg = d.read(g.body);
			if (match(msg)) return { got: g, msg };
		}
		if (Date.now() > until) return null;
		await sleep(200);
	}
}

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let bob: U, carol: U, dave: U;
let t = '';
let r = '';

async function member(prefix: string, displayname: string, locale: 'en' | 'ar' | null) {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	const res = await mk(
		u.token,
		'content',
		`profiles/${u.shortname}`,
		'profile',
		content('profile', { displayname, bio: '', locale })
	);
	expect(res.status, JSON.stringify(res.error)).toBe('success');
	return u;
}

/** Stores `devices` as `u`'s phone notification devices (as the notifications page does). */
async function storeDevices(u: U, devices: unknown[]) {
	const existing = await api(admin).entry(`content/${SPACE}/prefs/${u.shortname}/push`);
	const res =
		existing?.shortname === 'push'
			? await req(u.token, 'update', 'content', `prefs/${u.shortname}`, 'push', {
					...content('push_devices', { devices })
				})
			: await mk(u.token, 'content', `prefs/${u.shortname}`, 'push', {
					...content('push_devices', { devices })
				});
	expect(res.status, JSON.stringify(res.error)).toBe('success');
}

/** An alert in `to`'s inbox, made by `from` as the app's client makes one. */
async function alert(from: U, to: U, body: Record<string, unknown> = {}) {
	const res = await mk(
		from.token,
		'content',
		`notifications/${to.shortname}`,
		'auto',
		content('notification', {
			kind: 'reply',
			actor: from.shortname,
			target: { subpath: `/c/pub/general/${t}`, shortname: r },
			excerpt: 'Carol says hello',
			read: false,
			...body
		})
	);
	expect(res.status, JSON.stringify(res.error)).toBe('success');
}

const storedDevices = async (u: U) =>
	((await api(admin).entry(`content/${SPACE}/prefs/${u.shortname}/push`))?.payload?.body?.devices ??
		[]) as any[];

(probe.ok ? describe : describe.skip)(`phone notifications (${probe.why || 'running'})`, () => {
	beforeAll(async () => {
		server = createServer((q, s) => {
			const chunks: Buffer[] = [];
			q.on('data', (c) => chunks.push(c));
			q.on('end', () => {
				const path = q.url ?? '';
				got.push({ path, headers: q.headers, body: Buffer.concat(chunks) });
				s.statusCode = answers.get(path) ?? 201;
				s.end();
			});
		});
		await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
		origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

		admin = await adminToken();
		await freshForum();
		[bob, carol, dave] = await Promise.all([
			member('itqb', 'Bob R2', 'ar'),
			member('itqc', 'Carol R2', null),
			member('itqd', 'Dave R2', 'en')
		]);
		t = await thread(bob.token, 'pub', 'general', 'Push thread');
		r = await reply(carol.token, `c/pub/general/${t}`, 'Carol says hello');
	}, 180_000);

	afterAll(async () => {
		await new Promise<void>((ok) => (server ? server.close(() => ok()) : ok()));
	});

	it("montada_api gives a member the forum's VAPID key; a visitor gets nothing", async () => {
		const res = await (await api(bob.token).raw('GET', '/montada_api/push-key')).json();
		expect(res.status).toBe('success');
		const key = Buffer.from(res.attributes.public_key, 'base64url');
		expect(key).toHaveLength(65);
		expect(key[0]).toBe(4);
		expect((await api().raw('GET', '/montada_api/push-key')).status).toBe(401);
	});

	it("an alert reaches the member's device encrypted for it, VAPID-signed, in their language", async () => {
		const phone = device('bob-phone');
		await storeDevices(bob, [phone.stored]);
		await alert(carol, bob);
		const hit = await received(phone, (x) => String(x.title).endsWith('ردّ على مشاركتك'));
		expect(hit, 'a push message').not.toBeNull();
		const m = hit!.got;
		expect(m.headers['content-encoding']).toBe('aes128gcm');
		expect(m.headers['content-type']).toBe('application/octet-stream');
		expect(Number(m.headers.ttl)).toBeGreaterThan(0);
		expect(hit!.msg).toEqual({
			title: '⁨Carol R2⁩ ردّ على مشاركتك',
			body: 'Carol says hello',
			url: `/t/general/${t}#${r}`,
			tag: `general/${t}`,
			lang: 'ar'
		});

		// the authorization: an ES256 JWT for this push service, signed by the key the browser got
		const auth = String(m.headers.authorization);
		const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(auth) ?? [];
		const key = (await (await api(bob.token).raw('GET', '/montada_api/push-key')).json()).attributes
			.public_key;
		expect(k).toBe(key);
		const [h, c, s] = jwt.split('.');
		expect(JSON.parse(Buffer.from(c, 'base64url').toString()).aud).toBe(origin);
		const point = Buffer.from(key, 'base64url');
		const pub = createPublicKey({
			key: {
				kty: 'EC',
				crv: 'P-256',
				x: b64u(point.subarray(1, 33)),
				y: b64u(point.subarray(33))
			},
			format: 'jwk'
		});
		expect(
			verify(
				'sha256',
				Buffer.from(`${h}.${c}`),
				{ key: pub, dsaEncoding: 'ieee-p1363' },
				Buffer.from(s, 'base64url')
			)
		).toBe(true);
	});

	it('a device its push service says is gone (410) leaves the entry; the others stay', async () => {
		const laptop = device('bob-laptop');
		const old = device('bob-old');
		answers.set(old.path, 410);
		await storeDevices(bob, [old.stored, laptop.stored]);
		await alert(carol, bob, { kind: 'mention', excerpt: 'Hi @bob' });
		expect((await messages(old.path)).length).toBeGreaterThanOrEqual(1);
		expect(
			await received(laptop, (x) => x.title === '⁨Carol R2⁩ أشار إليك'),
			'the mention'
		).not.toBeNull();
		let left: any[] = [];
		for (let i = 0; i < 50; i++) {
			left = await storedDevices(bob);
			if (left.length === 1) break;
			await sleep(200);
		}
		expect(left.map((d) => d.endpoint)).toEqual([laptop.stored.endpoint]);
		// the rest of the stored device is kept as the member wrote it
		expect(left[0]).toMatchObject({ label: 'Test bob-laptop', keys: laptop.stored.keys });
	});

	it("a search alert (round 3) names the saved search's words in the title, the follow plugin's only", async () => {
		const tablet = device('bob-tablet');
		await storeDevices(bob, [tablet.stored]);
		// one a member writes into an inbox (member_notify) carries no words of theirs
		await alert(carol, bob, {
			kind: 'follow_search',
			target: { subpath: '/c/pub/general', shortname: t },
			excerpt: 'Push thread',
			query: 'buy my pills'
		});
		const forged = await received(tablet, (x) => String(x.title).includes('بدأ موضوعًا يطابق'));
		expect(forged?.msg).toEqual({
			title: '⁨Carol R2⁩ بدأ موضوعًا يطابق بحثك «⁨⁩»',
			body: 'Push thread',
			url: `/t/general/${t}`,
			tag: `general/${t}`,
			lang: 'ar'
		});
		// the follow plugin's own alert for a saved search: its words
		const stored = await api(admin).entry(`content/${SPACE}/settings/forum`);
		const body = stored.payload.body;
		const follow = (on: boolean) =>
			req(
				admin,
				'update',
				'content',
				'settings',
				'forum',
				content('forum_settings', { ...body, features: { ...body.features, follow_alerts: on } })
			);
		expect((await follow(true)).status).toBe('success');
		try {
			const saved = await mk(
				bob.token,
				'content',
				`follows/${bob.shortname}`,
				'fs_0',
				content('follow_record', {
					kind: 'search',
					query: 'رز  بسمتي',
					state: 'following',
					since: new Date().toISOString()
				})
			);
			expect(saved.status, JSON.stringify(saved.error)).toBe('success');
			await sleep(5_500); // the plugins trust the forum's settings for 5 s
			const t2 = await thread(carol.token, 'pub', 'general', 'رز بسمتي للطبخ');
			const hit = await received(tablet, (x) => String(x.title).includes('«⁨رز بسمتي⁩»'));
			expect(hit?.msg).toEqual({
				title: '⁨Carol R2⁩ بدأ موضوعًا يطابق بحثك «⁨رز بسمتي⁩»',
				body: 'رز بسمتي للطبخ',
				url: `/t/general/${t2}`,
				tag: `general/${t2}`,
				lang: 'ar'
			});
		} finally {
			await follow(false);
			await req(bob.token, 'delete', 'content', `follows/${bob.shortname}`, 'fs_0', {});
			await sleep(5_500);
		}
	});

	it('nothing for a member who ignores the actor, and nothing to a host that is no push service', async () => {
		const phone = device('dave-phone');
		const inside = device('dave-inside', 'localhost');
		await storeDevices(dave, [inside.stored, phone.stored]);
		const muted = await mk(
			dave.token,
			'content',
			`prefs/${dave.shortname}`,
			'mutes',
			content('mute_list', { members: [carol.shortname], categories: [] })
		);
		expect(muted.status, JSON.stringify(muted.error)).toBe('success');
		await alert(carol, dave);
		// a moderation notice goes through the mutes (as on the bell)
		await alert(carol, dave, { kind: 'moderation', action: 'locked', excerpt: 'Your thread' });
		const hit = await received(phone, (x) => x.title === '⁨Carol R2⁩ locked your thread');
		expect(hit?.msg.lang).toBe('en');
		await sleep(1000);
		// the reply alert from the ignored member never came
		expect(got.filter((g) => g.path === phone.path).map((g) => phone.read(g.body).title)).toEqual([
			'⁨Carol R2⁩ locked your thread'
		]);
		expect(got.filter((g) => g.path === inside.path)).toHaveLength(0);
	});

	it("keeps a member's devices private, and takes 10 at most with an http(s) endpoint", async () => {
		const read = await api(carol.token).entry(`content/${SPACE}/prefs/${bob.shortname}/push`);
		expect(read.status).toBe('failed');
		const write = await req(carol.token, 'update', 'content', `prefs/${bob.shortname}`, 'push', {
			...content('push_devices', { devices: [] })
		});
		expect(write.status).toBe('failed');
		const eleven = Array.from({ length: 11 }, (_, i) => device(`many${i}`).stored);
		const tooMany = await req(bob.token, 'update', 'content', `prefs/${bob.shortname}`, 'push', {
			...content('push_devices', { devices: eleven })
		});
		expect(tooMany.status, 'eleven devices').toBe('failed');
		const script = await req(bob.token, 'update', 'content', `prefs/${bob.shortname}`, 'push', {
			...content('push_devices', {
				devices: [{ ...eleven[0], endpoint: 'javascript:alert(1)' }]
			})
		});
		expect(script.status, JSON.stringify(failure(script))).toBe('failed');
	});

	it("the app's writes keep several devices, take one out, and remove the entry with the last", async () => {
		useClient(carol.token);
		try {
			const [a, b] = [device('carol-a').stored, device('carol-b').stored];
			expect(await fetchDevices(carol.shortname)).toEqual({ list: [], exists: false });
			await saveDevices(carol.shortname, [a], false);
			const one = await fetchDevices(carol.shortname);
			expect(one).toEqual({ list: [a], exists: true });
			await saveDevices(carol.shortname, withDevice(one.list, b), true);
			expect((await fetchDevices(carol.shortname)).list).toEqual([a, b]);
			// dmart replaces the array on a patch: the device taken out is gone
			await saveDevices(carol.shortname, withoutDevice([a, b], a.endpoint), true);
			expect((await fetchDevices(carol.shortname)).list).toEqual([b]);
			await saveDevices(carol.shortname, [], true);
			expect(await fetchDevices(carol.shortname)).toEqual({ list: [], exists: false });
		} finally {
			useClient(null);
		}
	});

	it('the install made the schema and the marker', async () => {
		const a = api(admin);
		expect((await a.entry(`schema/${SPACE}/schema/push_devices`)).shortname).toBe('push_devices');
		expect((await a.entry(`content/${SPACE}/settings/push_ready`)).shortname).toBe('push_ready');
	});
});
