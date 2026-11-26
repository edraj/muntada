// Web Push with Node's own crypto, for montada_push: a message encrypted for one browser
// subscription (RFC 8291, the aes128gcm content coding of RFC 8188, one record) and the
// VAPID authorization a push service asks of the sender (RFC 8292: an ES256 JWT naming the
// push service's origin, and the public key the subscription was made with).
import {
	createCipheriv,
	createDecipheriv,
	createECDH,
	createPrivateKey,
	hkdfSync,
	randomBytes,
	sign
} from 'node:crypto';

/** The record size written in the header: the whole message fits one record. */
export const RECORD_SIZE = 4096;
/** The most a push message may carry before encryption (RFC 8291 §4: 4096 octets in all). */
export const MAX_PLAINTEXT = 3993;
/** How long a VAPID token is good for (RFC 8292 §2: at most 24 hours). */
export const JWT_TTL_S = 12 * 3600;

const b64u = (/** @type {Uint8Array} */ b) => Buffer.from(b).toString('base64url');
const unb64u = (/** @type {unknown} */ s) => Buffer.from(String(s ?? ''), 'base64url');

/** HKDF-SHA-256 (RFC 5869), extract then expand. */
function hkdf(
	/** @type {Uint8Array} */ salt,
	/** @type {Uint8Array} */ ikm,
	/** @type {Uint8Array} */ info,
	/** @type {number} */ length
) {
	return Buffer.from(hkdfSync('sha256', ikm, salt, info, length));
}

/** The browser's keys of a subscription, checked: a P-256 point and a 16-octet secret. */
export function subscriptionKeys(/** @type {{ p256dh?: unknown, auth?: unknown }} */ keys) {
	const uaPublic = unb64u(keys?.p256dh);
	const auth = unb64u(keys?.auth);
	if (uaPublic.length !== 65 || uaPublic[0] !== 4)
		throw new Error('the subscription key is not an uncompressed P-256 point');
	if (auth.length !== 16) throw new Error('the subscription secret is not 16 octets');
	return { uaPublic, auth };
}

/**
 * The key and nonce of one message (RFC 8291 §3.3, §3.4; RFC 8188 §2.2, §2.3).
 * @param {{ ecdhSecret: Buffer, auth: Buffer, uaPublic: Buffer, asPublic: Buffer, salt: Buffer }} k
 */
function contentKeys(k) {
	const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), k.uaPublic, k.asPublic]);
	const ikm = hkdf(k.auth, k.ecdhSecret, keyInfo, 32);
	return {
		cek: hkdf(k.salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
		nonce: hkdf(k.salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12)
	};
}

/**
 * `plaintext` encrypted for a subscription's keys (base64url `p256dh` and `auth`): the message
 * body to POST, a header (salt, record size, the sender's one-time public key) then one record
 * (the text, the last-record delimiter 0x02, the GCM tag). `o` fixes the salt and the sender's
 * key (the RFC's example); otherwise both are new for every message.
 * @param {string | Uint8Array} plaintext
 * @param {{ p256dh?: unknown, auth?: unknown }} keys
 * @param {{ salt?: Uint8Array, asPrivate?: Uint8Array }} [o]
 * @returns {Buffer}
 */
export function encrypt(plaintext, keys, o = {}) {
	const { uaPublic, auth } = subscriptionKeys(keys);
	const text = typeof plaintext === 'string' ? Buffer.from(plaintext, 'utf8') : plaintext;
	if (text.length > MAX_PLAINTEXT)
		throw new Error(`a push message carries at most ${MAX_PLAINTEXT} octets`);
	const ecdh = createECDH('prime256v1');
	if (o.asPrivate) ecdh.setPrivateKey(Buffer.from(o.asPrivate));
	else ecdh.generateKeys();
	const asPublic = ecdh.getPublicKey();
	const salt = o.salt ? Buffer.from(o.salt) : randomBytes(16);
	const { cek, nonce } = contentKeys({
		ecdhSecret: ecdh.computeSecret(uaPublic),
		auth,
		uaPublic,
		asPublic,
		salt
	});
	const cipher = createCipheriv('aes-128-gcm', cek, nonce);
	const record = Buffer.concat([
		cipher.update(Buffer.concat([text, Buffer.from([2])])),
		cipher.final(),
		cipher.getAuthTag()
	]);
	const header = Buffer.alloc(21);
	salt.copy(header, 0);
	header.writeUInt32BE(RECORD_SIZE, 16);
	header.writeUInt8(asPublic.length, 20);
	return Buffer.concat([header, asPublic, record]);
}

/**
 * What a browser does with a message (tests, and the integration test's stand-in push service):
 * decrypts `body` with the subscription's private key. Throws on anything that doesn't check.
 * @param {Uint8Array} body
 * @param {{ uaPrivate: Uint8Array, auth: Uint8Array }} k
 * @returns {Buffer}
 */
export function decrypt(body, k) {
	const b = Buffer.from(body);
	const salt = b.subarray(0, 16);
	const idlen = b.readUInt8(20);
	const asPublic = b.subarray(21, 21 + idlen);
	const record = b.subarray(21 + idlen);
	const ecdh = createECDH('prime256v1');
	ecdh.setPrivateKey(Buffer.from(k.uaPrivate));
	const { cek, nonce } = contentKeys({
		ecdhSecret: ecdh.computeSecret(asPublic),
		auth: Buffer.from(k.auth),
		uaPublic: ecdh.getPublicKey(),
		asPublic,
		salt
	});
	const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
	decipher.setAuthTag(record.subarray(record.length - 16));
	const padded = Buffer.concat([
		decipher.update(record.subarray(0, record.length - 16)),
		decipher.final()
	]);
	// the text ends at the last non-zero octet, the delimiter (2: the last record)
	let end = padded.length - 1;
	while (end >= 0 && padded[end] === 0) end--;
	if (end < 0 || padded[end] !== 2) throw new Error('not the last record');
	return padded.subarray(0, end);
}

/**
 * The forum's VAPID keys (vapid.json: the public key as an uncompressed point, the private key
 * as its scalar, both base64url) as a signing key and the `k` of the authorization.
 * @param {{ public_key?: unknown, private_key?: unknown }} v
 */
export function vapidKeys(v) {
	const point = unb64u(v?.public_key);
	if (point.length !== 65 || point[0] !== 4) throw new Error('vapid.json has no usable public key');
	const privateKey = createPrivateKey({
		key: {
			kty: 'EC',
			crv: 'P-256',
			d: String(v?.private_key ?? ''),
			x: b64u(point.subarray(1, 33)),
			y: b64u(point.subarray(33))
		},
		format: 'jwk'
	});
	return { privateKey, publicKey: b64u(point) };
}

/**
 * A VAPID JWT (RFC 8292 §2): ES256 over `{typ, alg}.{aud, exp, sub?}`, the signature as JWS
 * wants it (r and s, 32 octets each, not DER). `sub` is left out unless it is a mailto: or
 * https: address (push services refuse anything else).
 * @param {{ audience: string, subject?: string | null, privateKey: import('node:crypto').KeyObject,
 *   now: number, ttlS?: number }} o
 */
export function vapidJwt(o) {
	const header = { typ: 'JWT', alg: 'ES256' };
	/** @type {Record<string, unknown>} */
	const claims = { aud: o.audience, exp: Math.floor(o.now / 1000) + (o.ttlS ?? JWT_TTL_S) };
	if (o.subject && /^(mailto:|https:\/\/)/i.test(o.subject)) claims.sub = o.subject;
	const input = `${b64u(Buffer.from(JSON.stringify(header)))}.${b64u(Buffer.from(JSON.stringify(claims)))}`;
	const sig = sign('sha256', Buffer.from(input), { key: o.privateKey, dsaEncoding: 'ieee-p1363' });
	return `${input}.${b64u(sig)}`;
}

/** The origin a push endpoint's JWT names (`aud`). */
export const audienceOf = (/** @type {string} */ endpoint) => new URL(endpoint).origin;

/**
 * A sender of VAPID authorizations for one key pair: one JWT per push service origin, made
 * again an hour before it ends.
 * @param {{ public_key?: unknown, private_key?: unknown }} vapid
 * @param {string | null} subject
 * @param {() => number} [now]
 */
export function vapidSigner(vapid, subject, now = Date.now) {
	const keys = vapidKeys(vapid);
	/** @type {Map<string, { jwt: string, until: number }>} */
	const made = new Map();
	return {
		publicKey: keys.publicKey,
		/** The Authorization header for a POST to `endpoint`. @param {string} endpoint */
		authorization(endpoint) {
			const aud = audienceOf(endpoint);
			const t = now();
			let m = made.get(aud);
			if (!m || m.until - 3600_000 < t) {
				m = {
					jwt: vapidJwt({ audience: aud, subject, privateKey: keys.privateKey, now: t }),
					until: t + JWT_TTL_S * 1000
				};
				made.set(aud, m);
				if (made.size > 50) made.delete(/** @type {string} */ (made.keys().next().value));
			}
			return `vapid t=${m.jwt}, k=${keys.publicKey}`;
		}
	};
}
