// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
import { spawnSync } from 'node:child_process';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installedPlugins, plugin as api, pushKey } from './lib/api.mjs';
import { PLUGINS } from './lib/registry.mjs';
import {
	STAGING_PREFIX,
	UsageError,
	fillTemplate,
	install,
	makeVapid,
	parseArgs
} from './install.mjs';

let home = '';
const quiet = { log: () => {} };
const read = (...p: string[]) =>
	JSON.parse(readFileSync(join(home, '.dmart', 'plugins', ...p), 'utf8'));
const mode = (...p: string[]) => statSync(join(home, '.dmart', 'plugins', ...p)).mode & 0o777;

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'montada-plugins-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const opts = (o: Record<string, unknown> = {}) => ({
	home,
	space: 'montada',
	dmartUrl: 'http://127.0.0.1:8383',
	...o
});
/**
 * Runs an installed plugin as dmart does (its folder as working directory): the info frame, then
 * one hook (an event it ignores) or one status request. Answers are what it wrote back.
 */
function exchange(name: string, kind: 'hook' | 'request') {
	const dir = join(home, '.dmart/plugins', name);
	const frame =
		kind === 'hook'
			? { type: 'hook', event: { resource_type: 'content' } }
			: { type: 'request', request: { method: 'GET', path: `/${name}/status` } };
	const r = spawnSync(join(dir, name), [], {
		cwd: dir,
		encoding: 'utf8',
		timeout: 20_000,
		input:
			[JSON.stringify({ type: 'info', host: { callbacks: 1 } }), JSON.stringify(frame)].join('\n') +
			'\n'
	});
	const [info, answer] = r.stdout
		.trim()
		.split('\n')
		.filter(Boolean)
		.map((l) => JSON.parse(l));
	return { status: r.status, info, answer, stderr: r.stderr };
}

/** Every plugin, montada_jobs's password included (`dmart passwd` stubbed). */
const installAll = () =>
	install(opts({ dmartBin: '/bin/dmart', backendEnv: '/x.env' }), { ...quiet, passwd: () => {} });

describe('parseArgs', () => {
	it('reads the options, and refuses what is missing or wrong', () => {
		const o = parseArgs([
			'--home',
			'/var/lib/dmart',
			'--space=montada',
			'--dmart-url',
			'http://127.0.0.1:8282/',
			'--origin',
			'https://forum.example.com'
		]);
		expect(o).toMatchObject({
			home: '/var/lib/dmart',
			space: 'montada',
			dmartUrl: 'http://127.0.0.1:8282',
			origin: 'https://forum.example.com',
			dmartBin: null
		});
		expect(() => parseArgs(['--space', 'montada'])).toThrow(UsageError);
		expect(() => parseArgs(['--home', 'h', '--space', 'a/b', '--dmart-url', 'http://x'])).toThrow(
			/space/
		);
		expect(() => parseArgs(['--home', 'h', '--space', 's', '--dmart-url', 'x'])).toThrow(
			/dmart-url/
		);
		expect(() =>
			parseArgs(['--home', 'h', '--space', 's', '--dmart-url', 'http://x', '--bogus', '1'])
		).toThrow(/bogus/);
		expect(() =>
			parseArgs(['--home', 'h', '--space', 's', '--dmart-url', 'http://x', '--only', 'nope'])
		).toThrow(/nope/);
	});
});

describe('config templates', () => {
	it('fill the space in keys and values', () => {
		expect(
			fillTemplate(
				{ bot: '{{notifier}}', subpaths: { '{{space}}': ['c'] }, n: 1 },
				{
					space: 'montada',
					notifier: 'montada_notifier'
				}
			)
		).toEqual({ bot: 'montada_notifier', subpaths: { montada: ['c'] }, n: 1 });
		expect(() => fillTemplate({ a: '{{nope}}' }, {})).toThrow(/nope/);
	});

	it('every registered plugin has a module exporting `plugin` and a config template', async () => {
		for (const p of PLUGINS) {
			const mod = await import(`./lib/${p.module}`);
			expect(mod.plugin?.info?.type, p.name).toMatch(/^(hook|api)$/);
			const config = JSON.parse(
				readFileSync(join(import.meta.dirname, 'config', `${p.name}.json`), 'utf8')
			);
			expect(config.type).toBe(mod.plugin.info.type);
		}
	});
});

describe('install', () => {
	it('writes each plugin folder, runnable as an ES module, and again on a second run', async () => {
		for (let run = 0; run < 2; run++) {
			expect(await installAll()).toEqual(PLUGINS.map((p) => p.name));
		}
		// without dmart's binary, the plugin that signs in with a password of its own is left out
		expect(await install(opts(), quiet)).toEqual(
			PLUGINS.filter((p) => !p.password).map((p) => p.name)
		);
		expect(read('montada_jobs', 'config.json')).toMatchObject({
			type: 'hook',
			listen_time: 'after',
			filters: { subpaths: { montada: ['c', 'scheduled', 'standing', 'categories'] } }
		});
		expect(read('montada_jobs', 'credentials.json').shortname).toBe('montada_jobs');
		expect(mode('montada_jobs', 'credentials.json')).toBe(0o600);
		const follow = read('montada_follow', 'config.json');
		expect(follow).toMatchObject({
			type: 'hook',
			listen_time: 'after',
			bot: 'montada_notifier',
			allow_impersonation: true,
			filters: { subpaths: { montada: ['c'] }, actions: ['create', 'move'] }
		});
		expect(read('montada_guard', 'config.json')).toMatchObject({
			listen_time: 'before',
			filters: { subpaths: { montada: ['c'] }, schema_shortnames: [] }
		});
		// sign-ups: answered before /user/create returns, never redelivered, one at a time
		expect(read('montada_signup', 'config.json')).toMatchObject({
			listen_time: 'after',
			concurrent: false,
			at_most_once: true,
			workers: 1,
			bot: 'montada_notifier',
			filters: {
				subpaths: { management: ['users'] },
				resource_types: ['user'],
				actions: ['create']
			}
		});
		expect(read('montada_api', 'montada.json')).toMatchObject({
			plugin: 'montada_api',
			space: 'montada',
			dmart_url: 'http://127.0.0.1:8383'
		});
		// link previews: a few workers, so one slow site holds one of them only; no host is
		// exempt from the fetch rules unless a test's install names one
		expect(read('montada_api', 'config.json')).toMatchObject({ type: 'api', workers: 3 });
		expect(read('montada_api', 'montada.json')).not.toHaveProperty('preview_hosts');
		expect(existsSync(join(home, '.dmart/plugins/montada_api/lib/netguard.mjs'))).toBe(true);
		expect(read('montada_api', 'package.json').type).toBe('module');
		expect(mode('montada_api', 'montada_api')).toBe(0o755);
		const script = readFileSync(join(home, '.dmart/plugins/montada_api/montada_api'), 'utf8');
		expect(script.split('\n')[0]).toBe(`#!${process.execPath}`);
		expect(existsSync(join(home, '.dmart/plugins/montada_api/lib/protocol.mjs'))).toBe(true);
		expect(existsSync(join(home, '.dmart/plugins/montada_api/lib/follow.test.ts'))).toBe(false);

		// the installed file speaks dmart's protocol: info, then a status request
		const dir = join(home, '.dmart/plugins/montada_api');
		const r = spawnSync(join(dir, 'montada_api'), [], {
			cwd: dir,
			encoding: 'utf8',
			input:
				[
					JSON.stringify({ type: 'info', host: { callbacks: 1 } }),
					JSON.stringify({
						type: 'request',
						request: { method: 'GET', path: '/montada_api/status' }
					})
				].join('\n') + '\n'
		});
		expect(r.status).toBe(0);
		const [info, status] = r.stdout
			.trim()
			.split('\n')
			.map((l) => JSON.parse(l));
		expect(info).toMatchObject({
			type: 'api',
			shortname: 'montada_api',
			routes: [
				{ method: 'GET', path: '/status' },
				{ method: 'GET', path: '/push-key' },
				{ method: 'GET', path: '/preview' }
			]
		});
		expect(status).toEqual({
			status: 'success',
			attributes: {
				space: 'montada',
				plugins: Object.fromEntries(
					PLUGINS.map((p) => [
						p.name,
						{
							active: true,
							version:
								p.name === 'montada_api'
									? '1.2.0'
									: ['montada_push', 'montada_guard'].includes(p.name)
										? '1.1.0'
										: '1.0.0'
						}
					])
				)
			}
		});
	});

	it('a plugin that cannot start still answers dmart, letting every write through', async () => {
		await install(opts(), quiet);
		for (const name of ['montada_guard', 'montada_follow'])
			rmSync(join(home, '.dmart/plugins', name, 'montada.json'));
		const guard = exchange('montada_guard', 'hook');
		expect(guard.info).toMatchObject({ type: 'hook', shortname: 'montada_guard' });
		expect(guard.answer).toEqual({ status: 'ok' });
		expect(guard.stderr).toMatch(/could not start/);
		// an after-hook asks dmart to deliver the event again (once installed whole and restarted)
		expect(exchange('montada_follow', 'hook').answer).toMatchObject({ status: 'error' });
	});

	it('a plugin whose lib/ is missing or half written still answers dmart, as what it is', async () => {
		await installAll();
		const lib = (name: string, ...f: string[]) => join(home, '.dmart/plugins', name, 'lib', ...f);
		// half a file (an install that stopped mid-copy): a syntax error on import
		const proto = readFileSync(lib('montada_guard', 'protocol.mjs'), 'utf8');
		writeFileSync(lib('montada_guard', 'protocol.mjs'), proto.slice(0, proto.length / 2));
		rmSync(lib('montada_follow'), { recursive: true });
		writeFileSync(lib('montada_api', 'registry.mjs'), '');
		writeFileSync(lib('montada_push', 'context.mjs'), 'export const x = 1;\n');
		rmSync(lib('montada_jobs', 'jobs.mjs'));

		// the before-hook never vetoes by accident
		const guard = exchange('montada_guard', 'hook');
		expect(guard.status).toBe(0);
		expect(guard.info).toMatchObject({ type: 'hook', shortname: 'montada_guard' });
		expect(guard.answer).toEqual({ status: 'ok' });
		expect(guard.stderr).toMatch(/montada_guard could not start/);
		// an after-hook dmart redelivers answers an error: its outbox tries the event again later
		const follow = exchange('montada_follow', 'hook');
		expect(follow.info).toMatchObject({ type: 'hook', shortname: 'montada_follow' });
		expect(follow.answer).toMatchObject({ status: 'error' });
		// at most once (no redelivery to ask for) and the jobs' wake-up (no work in it): ok
		expect(exchange('montada_push', 'hook').answer).toEqual({ status: 'ok' });
		expect(exchange('montada_jobs', 'hook').answer).toEqual({ status: 'ok' });
		const api = exchange('montada_api', 'request');
		expect(api.info).toMatchObject({ type: 'api', shortname: 'montada_api' });
		expect(api.answer).toMatchObject({ status: 'failed', error: { code: 503 } });
	});

	it('an install that stops midway leaves the installed folders as they were', async () => {
		await installAll();
		const root = join(home, '.dmart/plugins');
		writeFileSync(join(root, 'montada_jobs', 'state.json'), '{"ok":true}\n');
		const vapid = read('montada_push', 'vapid.json');
		const password = read('montada_jobs', 'credentials.json').password;
		const before = readFileSync(join(root, 'montada_follow', 'lib', 'follow.mjs'), 'utf8');
		let copied = 0;
		const stopping = (from: string, to: string) => {
			if (++copied > 3) throw new Error('the disk is full');
			writeFileSync(to, readFileSync(from, 'utf8').slice(0, 10));
		};
		await expect(
			install(opts({ dmartBin: '/bin/dmart', backendEnv: '/x.env' }), {
				...quiet,
				passwd: () => {},
				copy: stopping
			})
		).rejects.toThrow(/disk is full/);
		// nothing half written is in place, and nothing is left beside it
		expect(readFileSync(join(root, 'montada_follow', 'lib', 'follow.mjs'), 'utf8')).toBe(before);
		expect(readdirSync(root).filter((d) => d.startsWith('.'))).toEqual([]);
		expect(exchange('montada_api', 'request').answer).toMatchObject({ status: 'success' });

		// a run killed mid-copy (its staging folder left), and one killed between its two renames
		// (montada_push moved aside, its new folder not yet in)
		const killed = join(root, `${STAGING_PREFIX}killed`);
		mkdirSync(join(killed, 'montada_follow', 'lib'), { recursive: true });
		writeFileSync(join(killed, 'montada_follow', 'config.json'), '{}');
		renameSync(join(root, 'montada_push'), join(killed, 'montada_push.old'));
		// a folder the host narrowed keeps its mode (and, run as root, its owner)
		chmodSync(join(root, 'montada_jobs'), 0o750);
		const lines: string[] = [];
		await install(opts({ dmartBin: '/bin/dmart', backendEnv: '/x.env' }), {
			log: (l) => lines.push(l),
			passwd: () => {}
		});
		expect(lines.join('\n')).toMatch(/montada_push: put back/);
		expect(readdirSync(root).sort()).toEqual(PLUGINS.map((p) => p.name).sort());
		// what was made once is kept: the VAPID pair (every browser's subscription), the password,
		// the jobs' last run
		expect(read('montada_push', 'vapid.json')).toEqual(vapid);
		expect(read('montada_api', 'vapid.json')).toEqual(vapid);
		expect(read('montada_jobs', 'credentials.json').password).toBe(password);
		expect(read('montada_jobs', 'state.json')).toEqual({ ok: true });
		expect(statSync(join(root, 'montada_jobs')).mode & 0o777).toBe(0o750);
		expect(mode('montada_push', 'vapid.json')).toBe(0o600);
		expect(exchange('montada_api', 'request').answer).toMatchObject({ status: 'success' });
	});

	it('makes one VAPID key pair and keeps it, and sets a plugin account password once', async () => {
		const rows = [{ name: 'montada_api', module: 'api.mjs', vapid: true, password: 'jobs' }];
		const passwd = vi.fn();
		const o = opts({
			dmartBin: '/bin/dmart',
			backendEnv: '/etc/dmart/config.env',
			origin: 'https://f.example'
		});
		await install(o, { ...quiet, passwd, plugins: rows });
		const vapid = read('montada_api', 'vapid.json');
		expect(Buffer.from(vapid.public_key, 'base64url')).toHaveLength(65);
		expect(Buffer.from(vapid.private_key, 'base64url')).toHaveLength(32);
		expect(vapid.subject).toBe('https://f.example');
		expect(mode('montada_api', 'vapid.json')).toBe(0o600);
		const creds = read('montada_api', 'credentials.json');
		expect(creds.shortname).toBe('montada_jobs');
		expect(mode('montada_api', 'credentials.json')).toBe(0o600);
		expect(passwd).toHaveBeenCalledWith({
			dmartBin: '/bin/dmart',
			backendEnv: '/etc/dmart/config.env',
			account: 'montada_jobs',
			password: creds.password
		});

		await install(o, { ...quiet, passwd, plugins: rows });
		expect(read('montada_api', 'vapid.json')).toEqual(vapid);
		expect(read('montada_api', 'credentials.json').password).toBe(creds.password);
	});

	it('skips a plugin whose account dmart cannot set a password for (Update forum first)', async () => {
		const lines: string[] = [];
		const rows = [{ name: 'montada_api', module: 'api.mjs', password: 'jobs' }];
		const passwd = () => {
			throw new Error('user not found');
		};
		const o = opts({ dmartBin: '/bin/dmart', backendEnv: '/x.env' });
		expect(await install(o, { log: (l) => lines.push(l), passwd, plugins: rows })).toEqual([]);
		expect(lines.join('\n')).toMatch(/Update forum.*run this again and restart dmart/);
		expect(existsSync(join(home, '.dmart/plugins/montada_api'))).toBe(false);
		expect(await install(opts(), { log: (l) => lines.push(l), passwd, plugins: rows })).toEqual([]);
		expect(lines.at(-1)).toMatch(/--dmart-bin and --backend-env/);
	});

	it("writes montada_push's config (after-hook on inbox creates, at most once) and the extra push hosts", async () => {
		await install(opts({ pushHosts: ['127.0.0.1'] }), quiet);
		expect(read('montada_push', 'config.json')).toMatchObject({
			type: 'hook',
			listen_time: 'after',
			at_most_once: true,
			capabilities: ['load_entry', 'save_entry'],
			filters: {
				subpaths: { montada: ['notifications'] },
				schema_shortnames: ['notification'],
				actions: ['create']
			}
		});
		expect(read('montada_push', 'montada.json').push_hosts).toEqual(['127.0.0.1']);
		expect(read('montada_api', 'montada.json').push_hosts).toEqual(['127.0.0.1']);
		expect(read('montada_follow', 'montada.json')).not.toHaveProperty('push_hosts');
		expect(mode('montada_push', 'vapid.json')).toBe(0o600);
		await install(opts(), quiet);
		expect(read('montada_push', 'montada.json')).not.toHaveProperty('push_hosts');
		expect(
			parseArgs([
				'--home',
				'/h',
				'--space',
				'm',
				'--dmart-url',
				'http://x',
				'--push-hosts',
				'127.0.0.1, Localhost'
			]).pushHosts
		).toEqual(['127.0.0.1', 'localhost']);
		expect(() =>
			parseArgs([
				'--home',
				'/h',
				'--space',
				'm',
				'--dmart-url',
				'http://x',
				'--push-hosts',
				'http://a:1'
			])
		).toThrow(UsageError);
	});

	it("gives montada_api, and it alone, a test's link preview hosts; none by default", async () => {
		await install(opts({ previewHosts: ['127.0.0.1'] }), quiet);
		expect(read('montada_api', 'montada.json').preview_hosts).toEqual(['127.0.0.1']);
		expect(read('montada_push', 'montada.json')).not.toHaveProperty('preview_hosts');
		expect(read('montada_api', 'montada.json')).not.toHaveProperty('push_hosts');
		await install(opts(), quiet);
		expect(read('montada_api', 'montada.json')).not.toHaveProperty('preview_hosts');
		const args = ['--home', '/h', '--space', 'm', '--dmart-url', 'http://x'];
		expect(parseArgs([...args, '--preview-hosts', '127.0.0.1']).previewHosts).toEqual([
			'127.0.0.1'
		]);
		expect(parseArgs(args)).not.toHaveProperty('previewHosts');
		expect(() => parseArgs([...args, '--preview-hosts', 'http://127.0.0.1:80'])).toThrow(
			UsageError
		);
	});

	it('makes VAPID keys a browser can use (P-256, uncompressed point)', () => {
		const v = makeVapid(null);
		expect(Buffer.from(v.public_key, 'base64url')[0]).toBe(4);
		expect(v.subject).toBeNull();
	});
});

describe('montada_api', () => {
	it('lists the Montada plugins installed for its space, and whether each is on', async () => {
		await install(opts(), quiet);
		const root = join(home, '.dmart', 'plugins');
		const guard = join(root, 'montada_guard', 'config.json');
		writeFileSync(
			guard,
			JSON.stringify({ ...JSON.parse(readFileSync(guard, 'utf8')), is_active: false })
		);
		rmSync(join(root, 'montada_follow', 'montada_follow'));
		expect(installedPlugins(root, 'montada')).toEqual({
			montada_guard: { active: false, version: '1.1.0' },
			montada_push: { active: true, version: '1.1.0' },
			montada_signup: { active: true, version: '1.0.0' },
			montada_api: { active: true, version: '1.2.0' },
			montada_automod: { active: true, version: '1.0.0' },
			montada_seo: { active: true, version: '1.0.0' }
		});
		expect(installedPlugins(root, 'other')).toEqual({});
	});

	it("answers the forum's VAPID public key while montada_push is installed and on", async () => {
		await install(opts(), quiet);
		const root = join(home, '.dmart', 'plugins');
		const ctx = { space: 'montada', dir: join(root, 'montada_api') };
		const key = (await api.request!({ method: 'GET', path: '/montada_api/push-key' }, ctx)) as any;
		const vapid = read('montada_push', 'vapid.json');
		expect(key).toEqual({ status: 'success', attributes: { public_key: vapid.public_key } });
		// both folders hold the same pair
		expect(read('montada_api', 'vapid.json')).toEqual(vapid);
		expect(pushKey(ctx.dir, 'other')).toBeNull();

		const push = join(root, 'montada_push', 'config.json');
		writeFileSync(
			push,
			JSON.stringify({ ...JSON.parse(readFileSync(push, 'utf8')), is_active: false })
		);
		const off = (await api.request!({ method: 'GET', path: '/montada_api/push-key' }, ctx)) as any;
		expect(off.status).toBe('failed');
		expect(off.error.code).toBe(404);
		rmSync(join(root, 'montada_push'), { recursive: true });
		expect(pushKey(ctx.dir, 'montada')).toBeNull();
	});

	it("reports montada_jobs's last run from its state.json: only what the forum needs", async () => {
		await installAll();
		const root = join(home, '.dmart', 'plugins');
		const now = Date.parse('2026-12-09T10:01:00Z');
		writeFileSync(
			join(root, 'montada_jobs', 'state.json'),
			JSON.stringify({
				at: '2026-12-09T10:00:00.000Z',
				ok: true,
				ready: true,
				published: 2,
				error: 'secret'
			})
		);
		expect(installedPlugins(root, 'montada', now).montada_jobs).toEqual({
			active: true,
			version: '1.0.0',
			run: { at: '2026-12-09T10:00:00.000Z', age_ms: 60_000, ok: true, ready: true }
		});
		writeFileSync(join(root, 'montada_jobs', 'state.json'), '{ broken');
		expect(installedPlugins(root, 'montada', now).montada_jobs).toEqual({
			active: true,
			version: '1.0.0'
		});
	});

	it('answers its status route and refuses others', async () => {
		await installAll();
		const ctx = { space: 'montada', dir: join(home, '.dmart', 'plugins', 'montada_api') };
		const ok = (await api.request!({ method: 'GET', path: '/montada_api/status' }, ctx)) as any;
		expect(Object.keys(ok.attributes.plugins)).toEqual(PLUGINS.map((p) => p.name));
		const no = (await api.request!({ method: 'POST', path: '/montada_api/nope' }, ctx)) as any;
		expect(no.status).toBe('failed');
	});
});
