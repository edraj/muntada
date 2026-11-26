// @vitest-environment node
import { createECDH, createPublicKey, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { makeVapid } from '../install.mjs';
import {
	MAX_PLAINTEXT,
	RECORD_SIZE,
	audienceOf,
	decrypt,
	encrypt,
	vapidJwt,
	vapidKeys,
	vapidSigner
} from './webpush.mjs';

const b = (s: string) => Buffer.from(s.replace(/\s+/g, ''), 'base64url');
const b64u = (x: Uint8Array) => Buffer.from(x).toString('base64url');

/** RFC 8291 Appendix A, as printed (base64url; the RFC's line breaks taken out). */
const RFC = {
	plaintext: 'V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24',
	asPublic: `BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIg
		Dll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8`,
	asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
	uaPublic: `BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcx
		aOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4`,
	uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
	salt: 'DGv6ra1nlYgDCS1FRnbzlw',
	auth: 'BTBZMqHH6r4Tts7J_aSIgg',
	ecdhSecret: 'kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs',
	body: `DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml
		mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT
		pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN`
};

describe('RFC 8291 encryption (aes128gcm)', () => {
	it('the example is consistent: its private keys give its public keys and its shared secret', () => {
		const as = createECDH('prime256v1');
		as.setPrivateKey(b(RFC.asPrivate));
		expect(b64u(as.getPublicKey())).toBe(b64u(b(RFC.asPublic)));
		const ua = createECDH('prime256v1');
		ua.setPrivateKey(b(RFC.uaPrivate));
		expect(b64u(ua.getPublicKey())).toBe(b64u(b(RFC.uaPublic)));
		expect(b64u(as.computeSecret(b(RFC.uaPublic)))).toBe(RFC.ecdhSecret);
		expect(b(RFC.plaintext).toString('utf8')).toBe('When I grow up, I want to be a watermelon');
	});

	it("gives the RFC's message body octet for octet, with its salt and sender key", () => {
		const body = encrypt(
			b(RFC.plaintext),
			{ p256dh: RFC.uaPublic.replace(/\s+/g, ''), auth: RFC.auth },
			{ salt: b(RFC.salt), asPrivate: b(RFC.asPrivate) }
		);
		expect(b64u(body)).toBe(RFC.body.replace(/\s+/g, ''));
		// the header: salt, record size 4096, a 65-octet key id that is the sender's public key
		expect(body.readUInt32BE(16)).toBe(RECORD_SIZE);
		expect(body.readUInt8(20)).toBe(65);
		expect(b64u(body.subarray(21, 86))).toBe(b64u(b(RFC.asPublic)));
	});

	it("decrypts the RFC's body with the browser's private key", () => {
		const text = decrypt(b(RFC.body), { uaPrivate: b(RFC.uaPrivate), auth: b(RFC.auth) });
		expect(text.toString('utf8')).toBe('When I grow up, I want to be a watermelon');
	});

	it('uses a new salt and sender key for every message, and the browser reads each', () => {
		const ua = createECDH('prime256v1');
		ua.generateKeys();
		const auth = Buffer.alloc(16, 7);
		const keys = { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) };
		const text = JSON.stringify({ title: 'كارول ردّ على مشاركتك', body: 'مرحبا' });
		const one = encrypt(text, keys);
		const two = encrypt(text, keys);
		expect(one.subarray(0, 16).equals(two.subarray(0, 16))).toBe(false);
		expect(one.subarray(21, 86).equals(two.subarray(21, 86))).toBe(false);
		for (const m of [one, two])
			expect(decrypt(m, { uaPrivate: ua.getPrivateKey(), auth }).toString('utf8')).toBe(text);
		// a wrong secret fails the tag
		expect(() => decrypt(one, { uaPrivate: ua.getPrivateKey(), auth: Buffer.alloc(16) })).toThrow();
	});

	it('refuses keys that are not a P-256 point and a 16-octet secret, and a message too long', () => {
		const ua = createECDH('prime256v1');
		ua.generateKeys();
		const p256dh = b64u(ua.getPublicKey());
		expect(() => encrypt('x', { p256dh: p256dh.slice(4), auth: RFC.auth })).toThrow(/P-256/);
		expect(() => encrypt('x', { p256dh, auth: 'AAAA' })).toThrow(/16 octets/);
		expect(() => encrypt('x', { auth: RFC.auth })).toThrow();
		expect(() => encrypt('x'.repeat(MAX_PLAINTEXT + 1), { p256dh, auth: RFC.auth })).toThrow(
			/at most/
		);
		expect(encrypt('x'.repeat(MAX_PLAINTEXT), { p256dh, auth: RFC.auth }).length).toBeLessThan(
			4096 + 1
		);
	});
});

describe('RFC 8292 VAPID', () => {
	const vapid = makeVapid('https://forum.example');
	const parts = (jwt: string) => jwt.split('.');
	const json = (s: string) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));

	it('signs an ES256 JWT for the push service origin, good for 12 hours, that its key verifies', () => {
		const { privateKey } = vapidKeys(vapid);
		const now = Date.UTC(2026, 11, 9, 12);
		const jwt = vapidJwt({
			audience: audienceOf('https://fcm.googleapis.com/fcm/send/abc:def'),
			subject: 'https://forum.example',
			privateKey,
			now
		});
		const [h, c, s] = parts(jwt);
		expect(json(h)).toEqual({ typ: 'JWT', alg: 'ES256' });
		expect(json(c)).toEqual({
			aud: 'https://fcm.googleapis.com',
			exp: now / 1000 + 12 * 3600,
			sub: 'https://forum.example'
		});
		// JWS ES256: r and s, 32 octets each
		const sig = Buffer.from(s, 'base64url');
		expect(sig).toHaveLength(64);
		const point = Buffer.from(vapid.public_key, 'base64url');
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
			verify('sha256', Buffer.from(`${h}.${c}`), { key: pub, dsaEncoding: 'ieee-p1363' }, sig)
		).toBe(true);
	});

	it('names no subject unless it is a mailto: or https: address', () => {
		const { privateKey } = vapidKeys(vapid);
		for (const subject of [null, '', 'http://127.0.0.1:5173', 'forum.example'])
			expect(
				json(parts(vapidJwt({ audience: 'https://x.example', subject, privateKey, now: 0 }))[1])
			).not.toHaveProperty('sub');
		expect(
			json(
				parts(
					vapidJwt({
						audience: 'https://x.example',
						subject: 'mailto:a@b.example',
						privateKey,
						now: 0
					})
				)[1]
			).sub
		).toBe('mailto:a@b.example');
	});

	it('the signer gives `vapid t=<jwt>, k=<public key>`, one JWT per origin, renewed before it ends', () => {
		let t = Date.UTC(2026, 11, 9);
		const s = vapidSigner(vapid, 'https://forum.example', () => t);
		const a = s.authorization('https://fcm.googleapis.com/fcm/send/1');
		expect(a).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
		expect(a.endsWith(`, k=${vapid.public_key}`)).toBe(true);
		expect(s.authorization('https://fcm.googleapis.com/fcm/send/2')).toBe(a);
		const moz = s.authorization('https://updates.push.services.mozilla.com/wpush/v2/x');
		expect(moz).not.toBe(a);
		expect(json(parts(moz.slice(8, moz.indexOf(',')))[1]).aud).toBe(
			'https://updates.push.services.mozilla.com'
		);
		t += 11.5 * 3600_000;
		expect(s.authorization('https://fcm.googleapis.com/fcm/send/1')).not.toBe(a);
	});

	it('refuses a vapid.json without a usable key', () => {
		expect(() => vapidKeys({ public_key: 'AAAA', private_key: vapid.private_key })).toThrow();
		expect(() => vapidKeys({})).toThrow();
	});
});
