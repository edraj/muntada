// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { constants as zlibConstants, createBrotliCompress, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	FetchRefused,
	checkTarget,
	parseIPv4,
	parseIPv6,
	publicAddress,
	safeFetch
} from './netguard.mjs';

describe('parseIPv4 / parseIPv6', () => {
	it('reads dotted quads, and nothing looser', () => {
		expect(parseIPv4('1.2.3.4')).toBe(0x01020304);
		expect(parseIPv4('255.255.255.255')).toBe(0xffffffff);
		for (const s of ['256.1.1.1', '1.2.3', '1.2.3.4.5', '01.2.3.4', '0x7f.0.0.1', '', ' 1.2.3.4'])
			expect(parseIPv4(s)).toBeNull();
	});

	it('reads IPv6 in every spelling: shorthand, an IPv4 tail, brackets, a zone', () => {
		expect(parseIPv6('::')).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
		expect(parseIPv6('::1')).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
		expect(parseIPv6('[2001:db8::1]')).toEqual([0x2001, 0xdb8, 0, 0, 0, 0, 0, 1]);
		expect(parseIPv6('fe80::1%eth0')).toEqual([0xfe80, 0, 0, 0, 0, 0, 0, 1]);
		expect(parseIPv6('::ffff:127.0.0.1')).toEqual([0, 0, 0, 0, 0, 0xffff, 0x7f00, 1]);
		expect(parseIPv6('0:0:0:0:0:ffff:7f00:1')).toEqual([0, 0, 0, 0, 0, 0xffff, 0x7f00, 1]);
		expect(parseIPv6('2606:4700:4700::1111')).toEqual([0x2606, 0x4700, 0x4700, 0, 0, 0, 0, 0x1111]);
		for (const s of [
			'1::2::3',
			'12345::',
			'1:2:3:4:5:6:7:8:9',
			'g::1',
			'1.2.3.4::',
			'::ffff:1.2.3'
		])
			expect(parseIPv6(s)).toBeNull();
	});
});

describe('publicAddress', () => {
	it('lets public unicast addresses through', () => {
		for (const ip of [
			'1.1.1.1',
			'8.8.8.8',
			'93.184.216.34',
			'100.63.255.255', // just below CGNAT
			'100.128.0.0', // just above it
			'172.15.255.255',
			'172.32.0.0',
			'192.169.0.1',
			'223.255.255.255',
			'2606:4700:4700::1111',
			'2a00:1450:4001:80b::200e',
			'::ffff:8.8.8.8', // a mapped public IPv4
			'::ffff:808:808'
		])
			expect(publicAddress(ip), ip).toBe(true);
	});

	it('refuses private, loopback, link-local, CGNAT, multicast, reserved and unspecified IPv4', () => {
		for (const ip of [
			'0.0.0.0',
			'0.1.2.3',
			'10.0.0.1',
			'10.255.255.255',
			'100.64.0.1', // CGNAT
			'100.127.255.255',
			'127.0.0.1',
			'127.255.255.254',
			'169.254.169.254', // cloud metadata
			'172.16.0.1',
			'172.31.255.255',
			'192.0.0.8',
			'192.0.2.1',
			'192.88.99.1',
			'192.168.1.1',
			'198.18.0.1',
			'198.19.255.255',
			'198.51.100.7',
			'203.0.113.9',
			'224.0.0.1', // multicast
			'239.255.255.250',
			'240.0.0.1',
			'255.255.255.255'
		])
			expect(publicAddress(ip), ip).toBe(false);
	});

	it('refuses IPv6 loopback, unspecified, unique-local, link-local, multicast and the like', () => {
		for (const ip of [
			'::',
			'::1',
			'[::1]',
			'fc00::1', // unique-local
			'fd12:3456:789a::1',
			'fe80::1', // link-local
			'fe80::1%eth0',
			'febf::1',
			'fec0::1', // site-local
			'ff02::1', // multicast
			'ff05::2',
			'64:ff9b::7f00:1', // NAT64
			'64:ff9b:1::1',
			'100::1', // discard
			'::7f00:1', // IPv4-compatible
			'2001::1', // Teredo
			'2001:10::1', // ORCHID
			'2001:db8::1', // documentation
			'2002:7f00:1::1', // 6to4
			'3fff::1'
		])
			expect(publicAddress(ip), ip).toBe(false);
	});

	it('judges IPv4-mapped IPv6 by its IPv4 address, in either spelling', () => {
		for (const ip of [
			'::ffff:127.0.0.1',
			'::ffff:7f00:1',
			'0:0:0:0:0:ffff:7f00:0001',
			'::FFFF:10.0.0.1',
			'::ffff:a9fe:a9fe', // 169.254.169.254
			'::ffff:192.168.0.1',
			'::ffff:100.64.0.1',
			'::ffff:0.0.0.0'
		])
			expect(publicAddress(ip), ip).toBe(false);
	});

	it('refuses what is no address', () => {
		for (const ip of ['', 'localhost', 'example.com', '1.2.3', 'not:an:ip', undefined as any])
			expect(publicAddress(ip), String(ip)).toBe(false);
	});
});

describe('checkTarget', () => {
	const deadline = () => Date.now() + 5_000;
	const resolver =
		(map: Record<string, string[]>) =>
		async (host: string): Promise<{ address: string; family: number }[]> =>
			(map[host] ?? []).map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
	const base = { maxBytes: 10, types: [], userAgent: 't' };

	it('takes http and https on ports 80 and 443 to public addresses', async () => {
		const resolve = resolver({ 'example.com': ['93.184.216.34', '2606:2800:220:1::1'] });
		for (const url of [
			'https://example.com/a?b=1',
			'http://example.com/',
			'https://example.com:443/',
			'http://example.com:80/',
			'https://example.com:80/'
		]) {
			const t = await checkTarget(url, { ...base, deadline: deadline(), resolve });
			expect(t.host).toBe('example.com');
			expect(t.addresses).toHaveLength(2);
		}
	});

	it('refuses other schemes, ports, credentials, and hosts with any non-public address', async () => {
		const resolve = resolver({
			'example.com': ['93.184.216.34'],
			'mixed.test': ['93.184.216.34', '10.0.0.5'],
			'inside.test': ['127.0.0.1'],
			'v6inside.test': ['::1'],
			'mapped.test': ['::ffff:169.254.169.254']
		});
		for (const url of [
			'ftp://example.com/',
			'file:///etc/passwd',
			'gopher://example.com/',
			'data:text/html,hi',
			'https://example.com:8443/',
			'http://example.com:22/',
			'https://user:pw@example.com/',
			'https://mixed.test/',
			'https://inside.test/',
			'https://v6inside.test/',
			'https://mapped.test/',
			'https://nowhere.test/', // no address
			'http://127.0.0.1/',
			'http://[::1]/',
			'http://[::ffff:127.0.0.1]/',
			'http://2130706433/', // 127.0.0.1, as the URL parser reads it
			'http://0x7f.1/',
			'http://127.1/',
			'http://169.254.169.254/latest/meta-data/',
			'http://[fd00::1]/',
			'not a url'
		])
			await expect(
				checkTarget(url, { ...base, deadline: deadline(), resolve }),
				url
			).rejects.toBeInstanceOf(FetchRefused);
	});

	it('lets a host the install named through on any port (tests), and only that host', async () => {
		const rules = { ...base, deadline: deadline(), allowHosts: ['127.0.0.1'] };
		expect((await checkTarget('http://127.0.0.1:4000/x', rules)).addresses).toEqual([
			{ address: '127.0.0.1', family: 4 }
		]);
		await expect(checkTarget('http://127.0.0.2:4000/x', rules)).rejects.toBeInstanceOf(
			FetchRefused
		);
		await expect(
			checkTarget('http://localhost:4000/x', {
				...rules,
				resolve: resolver({ localhost: ['127.0.0.1'] })
			})
		).rejects.toBeInstanceOf(FetchRefused);
	});

	it('gives up on a resolver that outlasts the deadline', async () => {
		const slow = () => new Promise<never>(() => {});
		const at = Date.now();
		await expect(
			checkTarget('https://slow.test/', { ...base, deadline: Date.now() + 200, resolve: slow })
		).rejects.toThrow(/out of time/);
		expect(Date.now() - at).toBeLessThan(2_000);
	});
});

/** 1 GB of zeros in about 190 KB of brotli, which arrives whole long before the cap is reached. */
async function makeBomb(): Promise<Buffer> {
	const c = createBrotliCompress({ params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 1 } });
	const parts: Buffer[] = [];
	c.on('data', (d: Buffer) => parts.push(d));
	const zeros = Buffer.alloc(1 << 20);
	for (let i = 0; i < 1024; i++) c.write(zeros);
	c.end();
	await new Promise((r) => c.on('end', r));
	return Buffer.concat(parts);
}
let bomb: Buffer = Buffer.alloc(0);

describe('safeFetch (a local site, allowed by name as tests do)', () => {
	let server: Server;
	let port = 0;
	const seen: { url: string; host: string | undefined; ua: string | undefined }[] = [];
	const routes: Record<string, (q: IncomingMessage, s: ServerResponse) => void> = {
		'/page': (_q, s) => {
			s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
			s.end('<title>Hi</title>');
		},
		'/big': (_q, s) => {
			s.writeHead(200, { 'content-type': 'text/html' });
			s.end('x'.repeat(5000));
		},
		'/gzip': (_q, s) => {
			s.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
			s.end(gzipSync('y'.repeat(100_000)));
		},
		'/bomb': (_q, s) => {
			s.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'br' });
			s.end(bomb);
		},
		'/json': (_q, s) => {
			s.writeHead(200, { 'content-type': 'application/json' });
			s.end('{}');
		},
		'/missing': (_q, s) => {
			s.writeHead(404, { 'content-type': 'text/html' });
			s.end('no');
		},
		'/slow': (_q, s) => {
			s.writeHead(200, { 'content-type': 'text/html' });
			s.write('<title>');
			// never ends
		},
		'/hang': () => {
			// no answer at all
		},
		'/to-page': (_q, s) => {
			s.writeHead(302, { location: '/page' });
			s.end();
		},
		'/loop': (_q, s) => {
			s.writeHead(301, { location: '/loop' });
			s.end();
		},
		'/to-inside': (_q, s) => {
			s.writeHead(302, { location: 'http://localhost/page' });
			s.end();
		},
		'/to-metadata': (_q, s) => {
			s.writeHead(307, { location: 'http://169.254.169.254/latest/meta-data/' });
			s.end();
		},
		'/to-file': (_q, s) => {
			s.writeHead(302, { location: 'file:///etc/passwd' });
			s.end();
		}
	};

	beforeAll(async () => {
		bomb = await makeBomb();
		server = createServer((q, s) => {
			seen.push({ url: q.url ?? '', host: q.headers.host, ua: q.headers['user-agent'] });
			const route = routes[(q.url ?? '').split('?')[0]];
			if (route) route(q, s);
			else {
				s.writeHead(404);
				s.end();
			}
		});
		await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
		port = (server.address() as AddressInfo).port;
	});
	afterAll(() => {
		server.closeAllConnections();
		server.close();
	});

	const rules = (o: Record<string, unknown> = {}) => ({
		deadline: Date.now() + 3_000,
		maxBytes: 1000,
		truncate: true,
		types: ['text/html'],
		userAgent: 'MontadaTest/1',
		allowHosts: ['127.0.0.1'],
		...o
	});
	const at = (p: string) => `http://127.0.0.1:${port}${p}`;

	it('fetches a page with a plain User-Agent, and says what it is', async () => {
		const r = await safeFetch(at('/page'), rules());
		expect(r).toMatchObject({
			url: at('/page'),
			type: 'text/html',
			charset: 'utf-8',
			truncated: false
		});
		expect(r.body.toString()).toBe('<title>Hi</title>');
		expect(seen.at(-1)).toMatchObject({ ua: 'MontadaTest/1', host: `127.0.0.1:${port}` });
	});

	it('follows a redirect, and refuses a loop past three', async () => {
		expect((await safeFetch(at('/to-page'), rules())).url).toBe(at('/page'));
		const before = seen.length;
		await expect(safeFetch(at('/loop'), rules())).rejects.toThrow(/too many redirects/);
		expect(seen.length - before).toBe(4); // the first ask and three redirects
	});

	it('checks every redirect again: a redirect to an inside address is never followed', async () => {
		const before = seen.length;
		await expect(
			safeFetch(
				at('/to-inside'),
				rules({ resolve: async () => [{ address: '127.0.0.1', family: 4 }] })
			)
		).rejects.toThrow(/non-public address/);
		await expect(safeFetch(at('/to-metadata'), rules())).rejects.toThrow(/non-public address/);
		await expect(safeFetch(at('/to-file'), rules())).rejects.toThrow(/scheme file/);
		// only the redirecting pages were asked
		expect(seen.slice(before).map((s) => s.url)).toEqual([
			'/to-inside',
			'/to-metadata',
			'/to-file'
		]);
	});

	it('connects to the address it checked, sending the URL host as Host', async () => {
		let asked = 0;
		const r = await safeFetch(`http://site.test:${port}/page`, {
			...rules({ allowHosts: [] }),
			resolve: async () => {
				asked++;
				return [{ address: '127.0.0.1', family: 4 }];
			},
			addressOk: (ip: string) => ip === '127.0.0.1',
			// a port other than 80/443 is the test site's: allowed for this host only by name
			allowHosts: ['site.test']
		});
		expect(r.body.toString()).toBe('<title>Hi</title>');
		expect(asked).toBe(1);
		expect(seen.at(-1)?.host).toBe(`site.test:${port}`);
	});

	it('cuts a page at maxBytes, or refuses a body that is too big when it may not be cut', async () => {
		const cut = await safeFetch(at('/big'), rules());
		expect(cut.body.length).toBe(1000);
		expect(cut.truncated).toBe(true);
		await expect(safeFetch(at('/big'), rules({ truncate: false }))).rejects.toThrow(
			/5000 bytes|more than/
		);
	});

	it('caps the decompressed size, not the wire size', async () => {
		const r = await safeFetch(at('/gzip'), rules());
		expect(r.body.length).toBe(1000);
		expect(r.body.toString()).toBe('y'.repeat(1000));
		await expect(safeFetch(at('/gzip'), rules({ truncate: false }))).rejects.toThrow(/more than/);
	});

	it('tears the decoder down at the cap: a compression bomb inflates no further', async () => {
		const cap = 32 << 20;
		const idleCpu = async () => {
			const from = process.cpuUsage();
			await new Promise((r) => setTimeout(r, 400));
			const used = process.cpuUsage(from);
			return (used.user + used.system) / 1000;
		};
		const cut = await safeFetch(at('/bomb'), rules({ maxBytes: cap }));
		expect(cut.truncated).toBe(true);
		expect(cut.body.length).toBe(cap);
		// once answered, nothing goes on inflating the rest (most of a second of CPU)
		expect(await idleCpu()).toBeLessThan(150);
		await expect(safeFetch(at('/bomb'), rules({ maxBytes: cap, truncate: false }))).rejects.toThrow(
			/more than/
		);
		expect(await idleCpu()).toBeLessThan(150);
	});

	it('refuses an answer of another type, or not 2xx', async () => {
		await expect(safeFetch(at('/json'), rules())).rejects.toThrow(/application\/json/);
		await expect(safeFetch(at('/missing'), rules())).rejects.toThrow(/answered 404/);
	});

	it('stops at the deadline: a body that never ends, a server that never answers', async () => {
		for (const p of ['/slow', '/hang']) {
			const t = Date.now();
			await expect(safeFetch(at(p), rules({ deadline: Date.now() + 300 }))).rejects.toThrow();
			expect(Date.now() - t).toBeLessThan(2_000);
		}
	});

	it('refuses the local site without the test allowance', async () => {
		const before = seen.length;
		await expect(safeFetch(at('/page'), rules({ allowHosts: [] }))).rejects.toBeInstanceOf(
			FetchRefused
		);
		expect(seen.length).toBe(before);
	});
});
