// Fetching from the open internet on a member's say-so (link previews) without letting them reach
// what sits behind the server: its own loopback, the LAN, a cloud's metadata address.
//
// - Only http and https, only ports 80 and 443, no user or password in the address.
// - The host is resolved (every address dns.lookup gives) and refused when any address is not a
//   public unicast one: private, loopback, link-local, CGNAT, multicast, unique-local,
//   unspecified, documentation and the like, in IPv4 and IPv6, IPv4-mapped IPv6 judged by its
//   IPv4 address. An address written in the URL is judged the same way.
// - The request then connects to an address that was checked (a `lookup` that answers with it),
//   so a second DNS answer can't swap in another one; the Host header and TLS name stay the
//   URL's own host.
// - Redirects are followed by hand, each new address checked again from the start, at most
//   `maxRedirects` of them.
// - One deadline covers everything (DNS, every hop, the body); bodies are capped in bytes after
//   decompression.
// - Hosts named in `allowHosts` skip the address and port rules: a test's stand-in site on
//   127.0.0.1. Nothing is allowed by default.
import { lookup as dnsLookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import zlib from 'node:zlib';

/** Why a fetch was refused or failed (for the log; the member is told nothing more). */
export class FetchRefused extends Error {
	/** @param {string} why */
	constructor(why) {
		super(why);
		this.name = 'FetchRefused';
	}
}

/** A dotted-quad IPv4 address as an unsigned 32-bit number; null when it is not one. */
export function parseIPv4(/** @type {string} */ s) {
	const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
	if (!m) return null;
	let n = 0;
	for (let i = 1; i <= 4; i++) {
		const part = m[i];
		if (part.length > 1 && part[0] === '0') return null; // no octal look-alikes
		const v = Number(part);
		if (v > 255) return null;
		n = n * 256 + v;
	}
	return n;
}

/**
 * An IPv6 address (`::` shorthand, an IPv4 tail, a `%zone` dropped, brackets allowed) as its 8
 * 16-bit groups; null when it is not one.
 * @param {string} s @returns {number[] | null}
 */
export function parseIPv6(s) {
	let t = s.trim();
	if (t.startsWith('[') && t.endsWith(']')) t = t.slice(1, -1);
	const zone = t.indexOf('%');
	if (zone >= 0) t = t.slice(0, zone);
	if (!t || !/^[0-9a-fA-F:.]+$/.test(t)) return null;
	/** @type {number[]} */
	let tail = [];
	const lastColon = t.lastIndexOf(':');
	if (t.includes('.')) {
		const v4 = parseIPv4(t.slice(lastColon + 1));
		if (v4 === null) return null;
		tail = [Math.floor(v4 / 65536), v4 % 65536];
		t = t.slice(0, lastColon + 1) + '0:0';
	}
	const halves = t.split('::');
	if (halves.length > 2) return null;
	const groups = (/** @type {string} */ h) => (h ? h.split(':') : []);
	const head = groups(halves[0]);
	const rest = halves.length === 2 ? groups(halves[1]) : [];
	if ([...head, ...rest].some((g) => !/^[0-9a-fA-F]{1,4}$/.test(g))) return null;
	const missing = 8 - head.length - rest.length;
	if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
	const out = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest].map((g) =>
		parseInt(g, 16)
	);
	if (tail.length) out.splice(6, 2, tail[0], tail[1]);
	return out.length === 8 ? out : null;
}

/** IPv4 ranges never fetched from: [first address, prefix length]. */
const V4_BLOCKED = /** @type {const} */ ([
	['0.0.0.0', 8], // "this network", the unspecified address
	['10.0.0.0', 8], // private
	['100.64.0.0', 10], // carrier-grade NAT
	['127.0.0.0', 8], // loopback
	['169.254.0.0', 16], // link-local (cloud metadata services)
	['172.16.0.0', 12], // private
	['192.0.0.0', 24], // IETF protocol assignments
	['192.0.2.0', 24], // documentation
	['192.88.99.0', 24], // 6to4 relays
	['192.168.0.0', 16], // private
	['198.18.0.0', 15], // benchmarking
	['198.51.100.0', 24], // documentation
	['203.0.113.0', 24], // documentation
	['224.0.0.0', 4], // multicast
	['240.0.0.0', 4] // reserved, broadcast
]);

const V4_RANGES = V4_BLOCKED.map(([a, bits]) => {
	const size = 2 ** (32 - bits);
	const first = /** @type {number} */ (parseIPv4(a));
	return { first, last: first + size - 1 };
});

/** Whether an IPv4 address (as parseIPv4 gives it) is a public unicast one. */
function publicV4(/** @type {number} */ n) {
	return !V4_RANGES.some((r) => n >= r.first && n <= r.last);
}

/**
 * IPv6 ranges inside global unicast (2000::/3) never fetched from: [groups, prefix length].
 * Everything outside 2000::/3 is refused anyway (unspecified, loopback, IPv4-compatible, NAT64,
 * discard, unique-local, link-local, site-local, multicast).
 */
const V6_BLOCKED = /** @type {const} */ ([
	[[0x2001, 0x0000], 23], // IETF protocol assignments (Teredo, ORCHID, benchmarking…)
	[[0x2001, 0x0db8], 32], // documentation
	[[0x2002, 0x0000], 16], // 6to4 (an IPv4 address inside)
	[[0x3fff, 0x0000], 20] // documentation
]);

/** Whether the first `bits` bits of `g` equal those of `prefix` (both 16-bit groups). */
function inPrefix(/** @type {number[]} */ g, /** @type {readonly number[]} */ prefix, bits = 0) {
	for (let i = 0; bits > 0; i++, bits -= 16) {
		const mask = bits >= 16 ? 0xffff : (0xffff << (16 - bits)) & 0xffff;
		if (((g[i] ?? 0) & mask) !== ((prefix[i] ?? 0) & mask)) return false;
	}
	return true;
}

/**
 * Whether `ip` (IPv4 or IPv6 text) is an address the server may fetch from: public unicast only.
 * An IPv4-mapped IPv6 address (`::ffff:a.b.c.d`, in either spelling) is judged by its IPv4
 * address. Anything that doesn't parse is not.
 * @param {string} ip
 */
export function publicAddress(ip) {
	if (typeof ip !== 'string') return false;
	const v4 = parseIPv4(ip);
	if (v4 !== null) return publicV4(v4);
	const g = parseIPv6(ip);
	if (!g) return false;
	if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return publicV4(g[6] * 65536 + g[7]);
	if (!inPrefix(g, [0x2000], 3)) return false;
	return !V6_BLOCKED.some(([prefix, bits]) => inPrefix(g, prefix, bits));
}

/**
 * @typedef {object} FetchRules
 * @property {number} deadline epoch ms by which the whole fetch (DNS, redirects, body) is done
 * @property {number} maxBytes the most bytes of the body read (after decompression)
 * @property {boolean} [truncate] read up to maxBytes and stop (a page's head is enough), rather
 *   than fail on a bigger body (a picture cut short is no picture)
 * @property {readonly string[]} types the content types (no parameters) the answer may have
 * @property {number} [maxRedirects] 3 unless said
 * @property {string} userAgent
 * @property {string} [accept] the Accept header
 * @property {readonly string[]} [allowHosts] hosts exempt from the address and port rules (tests)
 * @property {(host: string) => Promise<{ address: string, family: number }[]>} [resolve] the
 *   resolver (default: dns.lookup with every address)
 * @property {(ip: string) => boolean} [addressOk] default publicAddress
 * @property {() => number} [now]
 */

/**
 * @typedef {object} Fetched
 * @property {string} url the address the body came from (after redirects)
 * @property {string} type its content type, lowercase, no parameters
 * @property {string | null} charset the content type's charset parameter
 * @property {Buffer} body
 * @property {boolean} truncated whether the body was cut at maxBytes
 */

const REDIRECTS = [301, 302, 303, 307, 308];

/** @param {string} host @returns {Promise<{ address: string, family: number }[]>} */
function systemResolve(host) {
	return new Promise((resolve, reject) =>
		dnsLookup(host, { all: true, verbatim: true }, (err, list) =>
			err ? reject(err) : resolve(/** @type {any} */ (list))
		)
	);
}

/** `p`, or a FetchRefused once `deadline` passes (the work itself may go on, unheard). */
function before(/** @type {Promise<any>} */ p, /** @type {number} */ deadline, now = Date.now) {
	const left = deadline - now();
	if (left <= 0) return Promise.reject(new FetchRefused('out of time'));
	/** @type {NodeJS.Timeout | undefined} */
	let timer;
	return Promise.race([
		p,
		new Promise((_, reject) => {
			timer = setTimeout(() => reject(new FetchRefused('out of time')), left);
		})
	]).finally(() => clearTimeout(timer));
}

/**
 * Where a URL may be fetched from: its parts once the scheme, port, credentials and addresses
 * passed (every hop goes through here).
 * @param {string} raw @param {FetchRules} rules
 */
export async function checkTarget(raw, rules) {
	const now = rules.now ?? Date.now;
	let u;
	try {
		u = new URL(raw);
	} catch {
		throw new FetchRefused('not a URL');
	}
	if (u.protocol !== 'http:' && u.protocol !== 'https:')
		throw new FetchRefused(`scheme ${u.protocol}`);
	if (u.username || u.password) throw new FetchRefused('credentials in the URL');
	const hostname = u.hostname.toLowerCase();
	const host =
		hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
	if (!host) throw new FetchRefused('no host');
	const exempt = (rules.allowHosts ?? []).some((h) => h.toLowerCase() === hostname);
	const port = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
	if (!exempt && port !== 80 && port !== 443) throw new FetchRefused(`port ${port}`);
	/** @type {{ address: string, family: number }[]} */
	let addresses;
	const literal = isIP(host);
	if (literal) addresses = [{ address: host, family: literal }];
	else {
		try {
			addresses = await before((rules.resolve ?? systemResolve)(host), rules.deadline, now);
		} catch (e) {
			throw e instanceof FetchRefused ? e : new FetchRefused(`no address for ${host}`);
		}
	}
	addresses = (Array.isArray(addresses) ? addresses : []).filter(
		(a) => typeof a?.address === 'string' && isIP(a.address)
	);
	if (!addresses.length) throw new FetchRefused(`no address for ${host}`);
	if (!exempt) {
		const ok = rules.addressOk ?? publicAddress;
		const bad = addresses.find((a) => !ok(a.address));
		if (bad) throw new FetchRefused(`${host} has a non-public address ${bad.address}`);
	}
	return {
		url: u,
		host,
		port,
		literal: literal !== 0,
		addresses: addresses.map((a) => ({ address: a.address, family: isIP(a.address) }))
	};
}

/**
 * One GET to a checked target: the request (to destroy it on time) and its response (body not
 * read yet).
 * @param {Awaited<ReturnType<typeof checkTarget>>} t @param {FetchRules} rules
 * @returns {{ req: http.ClientRequest, response: Promise<http.IncomingMessage> }}
 */
function request(t, rules) {
	const mod = t.url.protocol === 'https:' ? https : http;
	const pinned = t.addresses;
	/** @type {http.ClientRequest} */
	let req;
	const response = new Promise((resolve, reject) => {
		req = mod.request({
			protocol: t.url.protocol,
			hostname: t.host,
			port: t.port,
			path: `${t.url.pathname}${t.url.search}`,
			method: 'GET',
			agent: false,
			// the address checked, never a second DNS answer (no lookup at all for a literal)
			lookup: (_host, opts, cb) => {
				const o = /** @type {any} */ (opts);
				if (o?.all) cb(null, pinned);
				else cb(null, pinned[0].address, pinned[0].family);
			},
			...(t.url.protocol === 'https:' && !t.literal ? { servername: t.host } : {}),
			headers: {
				'user-agent': rules.userAgent,
				accept: rules.accept ?? '*/*',
				'accept-encoding': 'gzip, deflate, br',
				'accept-language': 'ar, en;q=0.8, *;q=0.5'
			}
		});
		req.on('response', resolve);
		req.on('error', reject);
		req.end();
	});
	// @ts-expect-error assigned in the executor, which runs at once
	return { req, response };
}

/**
 * The decoded body stream of a response (gzip, deflate, br), or null for one it can't decode.
 * `limit`: the most it may give (also the decoder's own `maxOutputLength`).
 * @param {http.IncomingMessage} res @param {number} limit
 */
function decoded(res, limit) {
	const enc = String(res.headers['content-encoding'] ?? '')
		.trim()
		.toLowerCase();
	if (!enc || enc === 'identity') return res;
	// a chunk of slack: the reader cuts at `limit` itself, and tears the decoder down there
	const opts = { maxOutputLength: Math.max(1, limit) + 64 * 1024 };
	const z =
		enc === 'gzip' || enc === 'x-gzip'
			? zlib.createGunzip(opts)
			: enc === 'deflate'
				? zlib.createInflate(opts)
				: enc === 'br'
					? zlib.createBrotliDecompress(opts)
					: null;
	if (!z) return null;
	res.pipe(z);
	res.on('error', (e) => z.destroy(e));
	return z;
}

/** How long an exit waits for a stream it destroyed to close (its decoder's last chunk). */
const TEARDOWN_MS = 1_000;

/**
 * Destroys `s` (an answer, or its decoder: a decoder left alone keeps inflating what it holds,
 * gigabytes from a few kilobytes) and resolves once it closed, or after TEARDOWN_MS.
 * @param {import('node:stream').Readable} s
 */
function tornDown(s) {
	return new Promise((resolve) => {
		if (s.closed) return resolve(undefined);
		const t = setTimeout(resolve, TEARDOWN_MS);
		t.unref?.();
		s.once('close', () => {
			clearTimeout(t);
			resolve(undefined);
		});
		s.destroy();
	});
}

/**
 * GETs `url` within `rules` (see the module's header): the body, its type and where it came
 * from. Rejects with FetchRefused for anything refused or failed.
 * @param {string} url @param {FetchRules} rules @returns {Promise<Fetched>}
 */
export async function safeFetch(url, rules) {
	const now = rules.now ?? Date.now;
	const maxRedirects = rules.maxRedirects ?? 3;
	let current = url;
	for (let hop = 0; ; hop++) {
		const t = await checkTarget(current, rules);
		const left = rules.deadline - now();
		if (left <= 0) throw new FetchRefused('out of time');
		const { req, response } = request(t, rules);
		// out of time: the request goes, whatever it is waiting for (connect, headers, body)
		const timer = setTimeout(() => req.destroy(new FetchRefused('out of time')), left);
		try {
			const res = await response.catch((e) => {
				throw e instanceof FetchRefused ? e : new FetchRefused(`${t.host}: ${String(e)}`);
			});
			const status = res.statusCode ?? 0;
			if (REDIRECTS.includes(status)) {
				res.resume();
				req.destroy();
				const loc = res.headers.location;
				if (typeof loc !== 'string' || !loc) throw new FetchRefused(`${status} without a Location`);
				if (hop >= maxRedirects) throw new FetchRefused('too many redirects');
				try {
					current = new URL(loc, t.url).href;
				} catch {
					throw new FetchRefused('a redirect to no URL');
				}
				continue;
			}
			if (status < 200 || status > 299) {
				req.destroy();
				res.destroy();
				throw new FetchRefused(`${t.host} answered ${status}`);
			}
			const [mime, ...params] = String(res.headers['content-type'] ?? '')
				.toLowerCase()
				.split(';')
				.map((s) => s.trim());
			if (!rules.types.includes(mime)) {
				req.destroy();
				res.destroy();
				throw new FetchRefused(`${t.host} sent ${mime || 'no type'}`);
			}
			const charset =
				params
					.map((p) => /^charset\s*=\s*"?([^";\s]+)"?$/.exec(p)?.[1])
					.find((c) => typeof c === 'string') ?? null;
			const length = Number(res.headers['content-length']);
			if (!rules.truncate && Number.isFinite(length) && length > rules.maxBytes) {
				req.destroy();
				res.destroy();
				throw new FetchRefused(`${t.host} sent ${length} bytes`);
			}
			const stream = decoded(res, rules.maxBytes);
			if (!stream) {
				req.destroy();
				res.destroy();
				throw new FetchRefused(`${t.host} sent an encoding it can't read`);
			}
			const body = await new Promise((resolve, reject) => {
				/** @type {Buffer[]} */
				const parts = [];
				let size = 0;
				let done = false;
				/**
				 * Every exit: the request, the answer and its decoder torn down first, so nothing
				 * goes on inflating (or holds the member's busy mark) after the fetch answered.
				 * @param {() => void} then
				 */
				const end = (then) => {
					if (done) return;
					done = true;
					req.destroy();
					Promise.all([tornDown(res), stream === res ? null : tornDown(stream)]).then(then);
				};
				const refused = (/** @type {unknown} */ e) =>
					e instanceof FetchRefused ? e : new FetchRefused(`${t.host}: ${String(e)}`);
				stream.on('data', (/** @type {Buffer} */ chunk) => {
					if (done) return;
					const room = rules.maxBytes - size;
					if (chunk.length > room) {
						if (!rules.truncate) {
							end(() =>
								reject(new FetchRefused(`${t.host} sent more than ${rules.maxBytes} bytes`))
							);
							return;
						}
						parts.push(chunk.subarray(0, room));
						size += room;
						end(() => resolve({ body: Buffer.concat(parts), truncated: true }));
						return;
					}
					parts.push(chunk);
					size += chunk.length;
				});
				stream.on('end', () =>
					end(() => resolve({ body: Buffer.concat(parts), truncated: false }))
				);
				stream.on('error', (e) => end(() => reject(refused(e))));
				res.on('close', () => {
					if (done || res.complete) return;
					end(() => reject(new FetchRefused(`${t.host}: the answer stopped`)));
				});
				req.on('error', (e) => end(() => reject(refused(e))));
			});
			return {
				url: t.url.href,
				type: mime,
				charset,
				body: /** @type {any} */ (body).body,
				truncated: /** @type {any} */ (body).truncated
			};
		} finally {
			clearTimeout(timer);
		}
	}
}
