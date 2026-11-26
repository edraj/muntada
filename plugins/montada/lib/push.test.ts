// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createECDH } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeVapid } from '../install.mjs';
import {
	MAX_DEVICES,
	PREFS_KEEP_MS,
	alertActor,
	alertUrl,
	clip,
	endpointAllowed,
	plugin,
	pushDevices,
	pushMessage,
	recipientOf,
	resetForTests
} from './push.mjs';
import { decrypt } from './webpush.mjs';

const b64u = (x: Uint8Array) => Buffer.from(x).toString('base64url');

/** A browser's push subscription: its keys, and the private half to read what it gets. */
function browser(endpoint: string) {
	const ua = createECDH('prime256v1');
	ua.generateKeys();
	const auth = Buffer.alloc(16, endpoint.length);
	return {
		device: {
			endpoint,
			keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) },
			label: 'Chrome on Linux',
			created: '2026-12-09T10:00:00.000Z'
		},
		read: (body: Uint8Array) =>
			JSON.parse(decrypt(body, { uaPrivate: ua.getPrivateKey(), auth }).toString('utf8'))
	};
}

const FCM = 'https://fcm.googleapis.com/fcm/send/';

describe('endpointAllowed', () => {
	it("takes the browsers' push services over https, and nothing else unless the install names it", () => {
		for (const ok of [
			`${FCM}abc:def`,
			'https://updates.push.services.mozilla.com/wpush/v2/gAAA',
			'https://web.push.apple.com/QGuP',
			'https://wns2-par02p.notify.windows.com/w/?token=x',
			'https://android.googleapis.com/gcm/send/x',
			'https://jmt17.google.com/fcm/send/x'
		])
			expect(endpointAllowed(ok), ok).toBe(true);
		for (const no of [
			'http://fcm.googleapis.com/fcm/send/x',
			'https://fcm.googleapis.com:8443/fcm/send/x',
			'https://evilfcm.googleapis.com.example/x',
			'https://fcm.googleapis.com.evil.example/x',
			'https://user:pw@fcm.googleapis.com/x',
			'https://127.0.0.1/push',
			'http://127.0.0.1:8383/managed/request',
			'https://forum.example/push',
			'javascript:alert(1)',
			'not a url',
			`${FCM}${'x'.repeat(1100)}`,
			null
		])
			expect(endpointAllowed(no), String(no)).toBe(false);
		expect(endpointAllowed('http://127.0.0.1:4590/push/1', ['127.0.0.1'])).toBe(true);
		expect(endpointAllowed('http://127.0.0.2:4590/push/1', ['127.0.0.1'])).toBe(false);
	});
});

describe('the message', () => {
	const note = (body: Record<string, unknown>, owner = 'carol_x') => ({
		shortname: 'n1',
		owner_shortname: owner,
		payload: { body: { kind: 'reply', read: false, ...body } }
	});

	it('names the actor and the kind in the language asked, with the excerpt and the post', () => {
		const m = pushMessage({
			notification: note({
				kind: 'follow_reply',
				target: { subpath: '/c/pub/general/t1', shortname: 'r1' },
				excerpt: 'Hello there'
			}),
			locale: 'ar',
			actorName: 'كارول',
			space: 'montada'
		});
		expect(m).toEqual({
			title: '⁨كارول⁩ ردّ في موضوع تتابعه',
			body: 'Hello there',
			url: '/t/general/t1#r1',
			tag: 'general/t1',
			lang: 'ar'
		});
	});

	it('cuts the text to 120 characters, without breaking a character in two', () => {
		expect(clip('a'.repeat(120))).toBe('a'.repeat(120));
		const long = clip(`${'😀'.repeat(119)}xyz`);
		expect([...long]).toHaveLength(120);
		expect(long.endsWith('…')).toBe(true);
		expect(long).not.toMatch(/�/);
		expect(clip('  two\n\nlines  ')).toBe('two lines');
		expect(clip(undefined)).toBe('');
	});

	it('carries no words of a staff or private post, except a moderation notice about it', () => {
		for (const tier of ['staff', 'priv']) {
			const target = { subpath: `/c/${tier}/team/t1`, shortname: 'r1' };
			expect(
				pushMessage({
					notification: note({ kind: 'mention', target, excerpt: 'Staff words' }),
					locale: 'en',
					actorName: 'Mod',
					space: 'montada'
				})?.body
			).toBe('');
			expect(
				pushMessage({
					notification: note({ kind: 'moderation', action: 'locked', target, excerpt: 'Yours' }),
					locale: 'en',
					actorName: 'Mod',
					space: 'montada'
				})?.body
			).toBe('Yours');
			// a duplicate mark quotes the member's own thread too
			expect(
				pushMessage({
					notification: note({ kind: 'duplicate', target, excerpt: 'Your question' }),
					locale: 'en',
					actorName: 'Mod',
					space: 'montada'
				})
			).toMatchObject({ title: '⁨Mod⁩ marked your thread as a duplicate', body: 'Your question' });
		}
	});

	it('leads to the thread, the reply, or the inbox when the alert is not about a post', () => {
		expect(alertUrl({ subpath: '/c/mem/lounge', shortname: 't9' })).toBe('/t/lounge/t9');
		expect(alertUrl({ subpath: '/c/pub/عام/t1', shortname: 'r1' })).toBe(
			`/t/${encodeURIComponent('عام')}/t1#r1`
		);
		expect(alertUrl({ subpath: '/profiles/bob', shortname: 'profile' })).toBe('/notifications');
		expect(alertUrl({ subpath: '/c/pub/general/t1', shortname: '../x' })).toBe('/notifications');
		expect(alertUrl(undefined)).toBe('/notifications');
	});

	it("is from the record's owner; the notifier's follow alerts name the replier", () => {
		expect(alertActor(note({ actor: 'mallory' }), 'montada')).toBe('carol_x');
		expect(
			alertActor(note({ kind: 'follow_reply', actor: 'carol_x' }, 'montada_notifier'), 'montada')
		).toBe('carol_x');
		expect(
			alertActor(note({ kind: 'reply', actor: 'carol_x' }, 'montada_notifier'), 'montada')
		).toBe('montada_notifier');
		// a new thread matching a saved search (round 3): its author
		expect(
			alertActor(note({ kind: 'follow_search', actor: 'carol_x' }, 'montada_notifier'), 'montada')
		).toBe('carol_x');
		expect(alertActor(note({ kind: 'follow_search', actor: 'mallory' }), 'montada')).toBe(
			'carol_x'
		);
	});

	it("names a search alert's words in the title", () => {
		const n = note(
			{
				kind: 'follow_search',
				actor: 'carol_x',
				query: 'rice cooker',
				excerpt: 'Which one?',
				target: { subpath: '/c/pub/general', shortname: 't1' }
			},
			'montada_notifier'
		);
		expect(
			pushMessage({ notification: n, locale: 'en', actorName: 'Carol', space: 'montada' })
		).toMatchObject({
			title: '⁨Carol⁩ started a thread matching ‘⁨rice cooker⁩’',
			body: 'Which one?',
			url: '/t/general/t1'
		});
		// one a member wrote into an inbox (member_notify) carries no words of theirs
		const forged = note({ ...n.payload.body, query: 'buy my pills' }, 'mallory');
		expect(
			pushMessage({ notification: forged, locale: 'en', actorName: 'Mallory', space: 'montada' })
				?.title
		).toBe('⁨Mallory⁩ started a thread matching ‘⁨⁩’');
	});

	it('tells of a new thread where the member follows, by what they follow', () => {
		const n = note(
			{
				kind: 'follow_thread',
				via: 'category',
				actor: 'carol_x',
				excerpt: 'New one',
				target: { subpath: '/c/pub/general', shortname: 't2' }
			},
			'montada_notifier'
		);
		expect(
			pushMessage({ notification: n, locale: 'en', actorName: 'Carol', space: 'montada' })
		).toMatchObject({
			title: '⁨Carol⁩ started a thread in a category you follow',
			body: 'New one',
			url: '/t/general/t2'
		});
	});

	it('is about a notification made in an inbox of the forum, nothing else', () => {
		const e = {
			space_name: 'montada',
			subpath: '/notifications/bob_1',
			shortname: 'a1b2c3',
			action_type: 'create',
			resource_type: 'content',
			schema_shortname: 'notification'
		};
		expect(recipientOf(e, 'montada')).toBe('bob_1');
		expect(recipientOf({ ...e, space_name: 'other' }, 'montada')).toBeNull();
		expect(recipientOf({ ...e, action_type: 'update' }, 'montada')).toBeNull();
		expect(recipientOf({ ...e, subpath: '/notifications' }, 'montada')).toBeNull();
		expect(recipientOf({ ...e, subpath: '/notifications/bob/x' }, 'montada')).toBeNull();
		expect(recipientOf({ ...e, schema_shortname: 'report' }, 'montada')).toBeNull();
	});

	it('keeps each device once, with both keys, 10 at most', () => {
		const d = (i: number) => ({ endpoint: `${FCM}${i}`, keys: { p256dh: 'p', auth: 'a' } });
		const many = Array.from({ length: 14 }, (_, i) => d(i));
		expect(pushDevices({ devices: many })).toHaveLength(MAX_DEVICES);
		expect(
			pushDevices({ devices: [d(1), d(1), { endpoint: `${FCM}2`, keys: { p256dh: 'p' } }, 'x'] })
		).toEqual([d(1)]);
		expect(pushDevices(null)).toEqual([]);
	});
});

interface World {
	devices?: any[];
	notification?: Record<string, unknown>;
	owner?: string;
	settings?: Record<string, unknown>;
	ready?: boolean;
	mutes?: { members?: string[]; categories?: string[] };
	locale?: string | null;
	status?: (endpoint: string) => number;
	vapid?: boolean;
	/** The member's notification settings body (none when absent). */
	notify?: any;
	/** Whether "Update forum" wrote the settings' marker (yes unless false). */
	notifyReady?: boolean;
}

let dir = '';
beforeEach(() => {
	resetForTests();
	dir = mkdtempSync(join(tmpdir(), 'montada-push-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A forum as montada_push sees it through its context, recording what it does. */
function world(w: World = {}) {
	if (w.vapid !== false)
		writeFileSync(join(dir, 'vapid.json'), JSON.stringify(makeVapid('https://forum.example')));
	const entries = new Map<string, any>();
	const put = (path: string, e: any) => entries.set(path, e);
	if (w.devices)
		put('/prefs/bob/push', { shortname: 'push', payload: { body: { devices: w.devices } } });
	if (w.ready !== false) put('/settings/push_ready', { shortname: 'push_ready' });
	if (w.mutes) put('/prefs/bob/mutes', { shortname: 'mutes', payload: { body: w.mutes } });
	if (w.notifyReady !== false) put('/settings/notify_prefs_ready', { shortname: 'x' });
	if (w.notify) put('/prefs/bob/notify', { shortname: 'notify', payload: { body: w.notify } });
	put('/profiles/bob/profile', {
		payload: { body: { displayname: 'Bob', locale: w.locale ?? null } }
	});
	put('/profiles/carol/profile', { payload: { body: { displayname: 'Carol C.' } } });
	put('/notifications/bob/n1', {
		shortname: 'n1',
		owner_shortname: w.owner ?? 'carol',
		payload: {
			body: {
				kind: 'reply',
				target: { subpath: '/c/pub/general/t1', shortname: 'r1' },
				excerpt: 'A reply',
				read: false,
				...(w.notification ?? {})
			}
		}
	});
	const loads: string[] = [];
	const saved: any[] = [];
	const posts: { url: string; init: any }[] = [];
	const clock = { now: Date.UTC(2026, 11, 9, 12) };
	const ctx = {
		space: 'montada',
		dir,
		conf: { origin: 'https://forum.example', push_hosts: [] },
		now: () => clock.now,
		log: (msg: string) => void msg,
		loadEntry: async (subpath: string, shortname: string) => {
			loads.push(`${subpath}/${shortname}`);
			return entries.get(`${subpath}/${shortname}`) ?? null;
		},
		settings: async () => ({ default_locale: 'en', features: {}, ...(w.settings ?? {}) }),
		callback: async (op: string, args: any) => {
			if (op !== 'save_entry') throw new Error(`unexpected callback ${op}`);
			saved.push(args.entry);
			entries.set(`${args.entry.subpath ?? '/prefs/bob'}/${args.entry.shortname}`, args.entry);
			return { code: 0 };
		},
		fetch: async (url: string, init: any) => {
			posts.push({ url, init });
			const status = w.status?.(url) ?? 201;
			return { status, arrayBuffer: async () => new ArrayBuffer(0) };
		}
	};
	const event = {
		space_name: 'montada',
		subpath: '/notifications/bob',
		shortname: 'n1',
		action_type: 'create',
		resource_type: 'content',
		schema_shortname: 'notification',
		user_shortname: 'carol'
	};
	return {
		ctx,
		event,
		loads,
		saved,
		posts,
		clock,
		entries,
		run: (e: any = event) => plugin.hook!(e, ctx)
	};
}

describe('montada_push', () => {
	it("sends each of the member's devices the encrypted message, VAPID-signed, and answers ok", async () => {
		const phone = browser(`${FCM}phone`);
		const laptop = browser('https://updates.push.services.mozilla.com/wpush/v2/laptop');
		const w = world({ devices: [phone.device, laptop.device], locale: 'ar' });
		expect(await w.run()).toEqual({ status: 'ok' });
		expect(w.posts.map((p) => p.url).sort()).toEqual(
			[phone.device.endpoint, laptop.device.endpoint].sort()
		);
		for (const p of w.posts) {
			const h = p.init.headers;
			expect(p.init.method).toBe('POST');
			expect(p.init.redirect).toBe('error');
			expect(h['content-encoding']).toBe('aes128gcm');
			expect(h.ttl).toBe('86400');
			expect(h.authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
			const claims = JSON.parse(
				Buffer.from(h.authorization.split('.')[1], 'base64url').toString('utf8')
			);
			expect(claims.aud).toBe(new URL(p.url).origin);
			expect(claims.sub).toBe('https://forum.example');
			const reader = p.url === phone.device.endpoint ? phone : laptop;
			expect(reader.read(p.init.body)).toEqual({
				title: '⁨Carol C.⁩ ردّ على مشاركتك',
				body: 'A reply',
				url: '/t/general/t1#r1',
				tag: 'general/t1',
				lang: 'ar'
			});
		}
		expect(w.saved).toEqual([]);
	});

	it("speaks the forum's language when the member chose none", async () => {
		const phone = browser(`${FCM}phone`);
		const w = world({ devices: [phone.device], settings: { default_locale: 'ar' } });
		await w.run();
		expect(phone.read(w.posts[0].init.body).lang).toBe('ar');
		const w2 = world({ devices: [phone.device], settings: { default_locale: 'en' } });
		await w2.run();
		expect(phone.read(w2.posts[0].init.body).title).toBe('⁨Carol C.⁩ replied to your post');
	});

	it('drops the devices a push service says are gone (404, 410), keeping the others', async () => {
		const gone = browser(`${FCM}gone`);
		const old = browser(`${FCM}old`);
		const ok = browser(`${FCM}ok`);
		const busy = browser(`${FCM}busy`);
		const w = world({
			devices: [gone.device, old.device, ok.device, busy.device],
			status: (u) =>
				u.endsWith('gone') ? 410 : u.endsWith('old') ? 404 : u.endsWith('busy') ? 503 : 201
		});
		expect(await w.run()).toEqual({ status: 'ok' });
		expect(w.posts).toHaveLength(4);
		expect(w.saved).toHaveLength(1);
		expect(w.saved[0].payload.body.devices.map((d: any) => d.endpoint)).toEqual([
			ok.device.endpoint,
			busy.device.endpoint
		]);
		// the rest of the stored device is kept as written
		expect(w.saved[0].payload.body.devices[0]).toEqual(ok.device);
	});

	it('drops a device whose keys are no use, without sending to it', async () => {
		const ok = browser(`${FCM}ok`);
		const bad = { ...browser(`${FCM}bad`).device, keys: { p256dh: 'AAAA', auth: 'AAAA' } };
		const w = world({ devices: [bad, ok.device] });
		await w.run();
		expect(w.posts.map((p) => p.url)).toEqual([ok.device.endpoint]);
		expect(w.saved[0].payload.body.devices).toEqual([ok.device]);
	});

	it('sends nothing to an endpoint that is no push service', async () => {
		const inside = browser('http://127.0.0.1:8383/managed/request');
		const w = world({ devices: [inside.device] });
		const logged: string[] = [];
		w.ctx.log = (m: string) => void logged.push(m);
		await w.run();
		expect(w.posts).toEqual([]);
		// said in dmart's log, so a push service missing from the list shows
		expect(logged).toEqual(['not sending to 127.0.0.1:8383: not a known push service (bob)']);
		w.ctx.conf.push_hosts = ['127.0.0.1'] as never;
		await w.run();
		expect(w.posts).toHaveLength(1);
	});

	it('reads only the devices entry for a member without devices', async () => {
		const w = world({});
		expect(await w.run()).toEqual({ status: 'ok' });
		expect(w.loads).toEqual(['/prefs/bob/push']);
		expect(w.posts).toEqual([]);
	});

	it('does nothing while notifications are off, or before Update forum wrote its marker', async () => {
		const phone = browser(`${FCM}phone`);
		const off = world({
			devices: [phone.device],
			settings: { features: { notifications: false } }
		});
		await off.run();
		expect(off.posts).toEqual([]);
		resetForTests();
		const early = world({ devices: [phone.device], ready: false });
		await early.run();
		expect(early.posts).toEqual([]);
		const keyless = world({ devices: [phone.device], vapid: false });
		resetForTests();
		rmSync(join(dir, 'vapid.json'), { force: true });
		await keyless.run();
		expect(keyless.posts).toEqual([]);
	});

	it('follows the mutes the bell applies: an ignored actor, a muted category; never for moderation', async () => {
		const phone = browser(`${FCM}phone`);
		const ignored = world({
			devices: [phone.device],
			mutes: { members: ['carol'], categories: [] }
		});
		await ignored.run();
		expect(ignored.posts).toEqual([]);
		const muted = world({
			devices: [phone.device],
			mutes: { members: [], categories: ['general'] }
		});
		await muted.run();
		expect(muted.posts).toEqual([]);
		const mod = world({
			devices: [phone.device],
			mutes: { members: ['carol'], categories: ['general'] },
			notification: { kind: 'moderation', action: 'locked' }
		});
		await mod.run();
		expect(phone.read(mod.posts[0].init.body).title).toBe('⁨Carol C.⁩ locked your thread');
		const dup = world({
			devices: [phone.device],
			mutes: { members: ['carol'], categories: ['general'] },
			notification: { kind: 'duplicate' }
		});
		await dup.run();
		expect(phone.read(dup.posts[0].init.body).title).toBe(
			'⁨Carol C.⁩ marked your thread as a duplicate'
		);
	});

	it('sends nothing for a group the member switched off, moderation aside', async () => {
		const phone = browser(`${FCM}phone`);
		const off = {
			off: ['replies', 'other'],
			quiet: { on: false, from: '22:00', to: '07:00', tz: '' }
		};
		const reply = world({ devices: [phone.device], notify: off });
		expect(await reply.run()).toEqual({ status: 'ok' });
		expect(reply.posts).toEqual([]);
		expect(reply.loads).toContain('/prefs/bob/notify');
		resetForTests();
		const published = world({
			devices: [phone.device],
			notify: off,
			notification: { kind: 'moderation', action: 'published_reply' }
		});
		await published.run();
		expect(published.posts).toEqual([]);
		resetForTests();
		const mention = world({
			devices: [phone.device],
			notify: off,
			notification: { kind: 'mention' }
		});
		await mention.run();
		expect(phone.read(mention.posts[0].init.body).title).toBe('⁨Carol C.⁩ mentioned you');
		resetForTests();
		// a member can't switch moderation notices off, even by writing `always` themselves
		const mod = world({
			devices: [phone.device],
			notify: { ...off, off: ['always', 'replies'] },
			notification: { kind: 'moderation', action: 'locked' }
		});
		await mod.run();
		expect(phone.read(mod.posts[0].init.body).title).toBe('⁨Carol C.⁩ locked your thread');
	});

	it('sends nothing during quiet hours in the member’s zone, moderation included', async () => {
		const phone = browser(`${FCM}phone`);
		// it is 12:00 UTC: 15:00 in Baghdad
		const noon = (tz: string) => ({ off: [], quiet: { on: true, from: '11:30', to: '12:30', tz } });
		const utc = world({ devices: [phone.device], notify: noon('UTC') });
		await utc.run();
		expect(utc.posts).toEqual([]);
		resetForTests();
		const mod = world({
			devices: [phone.device],
			notify: noon('UTC'),
			notification: { kind: 'moderation', action: 'warned' }
		});
		await mod.run();
		expect(mod.posts).toEqual([]);
		resetForTests();
		const baghdad = world({ devices: [phone.device], notify: noon('Asia/Baghdad') });
		await baghdad.run();
		expect(baghdad.posts).toHaveLength(1);
		resetForTests();
		const switchedOff = world({
			devices: [phone.device],
			notify: { off: [], quiet: { on: false, from: '11:30', to: '12:30', tz: 'UTC' } }
		});
		await switchedOff.run();
		expect(switchedOff.posts).toHaveLength(1);
	});

	it('reads no settings before Update forum wrote their marker', async () => {
		const phone = browser(`${FCM}phone`);
		const w = world({
			devices: [phone.device],
			notifyReady: false,
			notify: { off: ['replies'], quiet: { on: false, from: '22:00', to: '07:00', tz: '' } }
		});
		await w.run();
		expect(w.posts).toHaveLength(1);
		expect(w.loads).not.toContain('/prefs/bob/notify');
	});

	it('keeps a member’s settings a short while, and sends when they can’t be read', async () => {
		const phone = browser(`${FCM}phone`);
		const w = world({ devices: [phone.device] });
		await w.run();
		expect(w.posts).toHaveLength(1);
		// switched off meanwhile: still sent until the kept settings are old
		w.entries.set('/prefs/bob/notify', {
			shortname: 'notify',
			payload: {
				body: { off: ['replies'], quiet: { on: false, from: '22:00', to: '07:00', tz: '' } }
			}
		});
		w.clock.now += PREFS_KEEP_MS - 1;
		await w.run();
		expect(w.posts).toHaveLength(2);
		expect(w.loads.filter((l) => l === '/prefs/bob/notify')).toHaveLength(1);
		w.clock.now += 1;
		await w.run();
		expect(w.posts).toHaveLength(2);
		expect(w.loads.filter((l) => l === '/prefs/bob/notify')).toHaveLength(2);

		resetForTests();
		const broken = world({ devices: [phone.device] });
		const load = broken.ctx.loadEntry;
		broken.ctx.loadEntry = async (subpath: string, shortname: string) => {
			if (shortname === 'notify') throw new Error('callback timed out');
			return load(subpath, shortname);
		};
		expect(await broken.run()).toEqual({ status: 'ok' });
		expect(broken.posts).toHaveLength(1);
	});

	it('skips an alert already read, another space, and anything but a create in an inbox', async () => {
		const phone = browser(`${FCM}phone`);
		const read = world({ devices: [phone.device], notification: { read: true } });
		await read.run();
		expect(read.posts).toEqual([]);
		const w = world({ devices: [phone.device] });
		await w.run({ ...w.event, space_name: 'other' });
		await w.run({ ...w.event, action_type: 'update' });
		await w.run({ ...w.event, subpath: '/prefs/bob' });
		expect(w.posts).toEqual([]);
		expect(w.loads).toEqual([]);
	});

	it('answers ok when a push service fails or times out (at most once: never a second buzz)', async () => {
		const phone = browser(`${FCM}phone`);
		const w = world({ devices: [phone.device] });
		w.ctx.fetch = async () => {
			throw new Error('timeout');
		};
		expect(await w.run()).toEqual({ status: 'ok' });
		expect(w.saved).toEqual([]);
		expect(plugin.failed!(new Error('x'), 'hook')).toEqual({ status: 'ok' });
	});
});
