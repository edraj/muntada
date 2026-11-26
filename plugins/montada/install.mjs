#!/usr/bin/env node
// Installs Montada's dmart plugins (lib/registry.mjs) for one forum space into
// <home>/.dmart/plugins, where a dmart running with that $HOME loads them at its next start.
// plugins/install.sh runs it; see its header for the options. Safe to run again: each plugin's
// folder is rewritten from this checkout, and what was made once is kept (the VAPID key pair, a
// plugin account's password, montada_jobs's last run). Safe to run while dmart runs: each folder
// is written whole in a staging folder first and then put in place by renames, so dmart never
// starts a plugin from a half-copied one (and a run that stopped midway leaves the old one).
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import {
	chmodSync,
	chownSync,
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isShortname, notifierAccount } from './lib/forum.mjs';
import { PLUGINS } from './lib/registry.mjs';

const SRC = dirname(fileURLToPath(import.meta.url));

/**
 * @typedef {object} InstallOptions
 * @property {string} home the $HOME of the account dmart runs as
 * @property {string} space the forum's space
 * @property {string} dmartUrl where the plugins reach dmart's REST API
 * @property {string | null} [dmartBin] dmart's binary (`dmart passwd`, for plugin passwords)
 * @property {string | null} [backendEnv] dmart's config.env (for `dmart passwd`)
 * @property {string | null} [origin] the forum's public address (https://…)
 * @property {string} [node] the node that runs the plugins (default: the one running this)
 * @property {string[]} [only] install only these plugins
 * @property {string[]} [pushHosts] hosts montada_push may also send to, besides the push
 *   services' own (any scheme and port: a test's stand-in push service)
 * @property {string[]} [previewHosts] hosts montada_api may fetch link previews from although
 *   their addresses are not public, on any port (a test's stand-in site on 127.0.0.1)
 * @property {string | null} [seoInvalidateUrl] montada-serve `/_seo/invalidate` endpoint (montada_seo)
 * @property {string | null} [seoInvalidateSecret] shared secret for `/_seo/invalidate` (montada_seo)
 * @property {string | null} [indexnowUrl] override IndexNow endpoint for tests (montada_seo)
 */

const USAGE = `usage: plugins/install.sh --home <dmart's HOME> --space <forum space> --dmart-url <url>
                          [--dmart-bin <dmart>] [--backend-env <config.env>] [--origin <url>]
                          [--node <node>] [--only <plugin>[,<plugin>…]]
                          [--push-hosts <host>[,<host>…]] [--preview-hosts <host>[,<host>…]]
                          [--seo-invalidate-url <url>] [--seo-invalidate-secret <secret>]
                          [--indexnow-url <url>]`;

/** @param {string[]} argv @returns {InstallOptions} */
export function parseArgs(argv) {
	/** @type {Record<string, string>} */
	const a = {};
	for (let i = 0; i < argv.length; i++) {
		const k = argv[i];
		if (k === '-h' || k === '--help') throw new UsageError(USAGE);
		const m = /^--([a-z-]+)(?:=(.*))?$/.exec(k);
		if (!m) throw new UsageError(`unknown argument ${k}\n${USAGE}`);
		const v = m[2] ?? argv[++i];
		if (v === undefined) throw new UsageError(`--${m[1]} needs a value\n${USAGE}`);
		a[m[1]] = v;
	}
	const known = [
		'home',
		'space',
		'dmart-url',
		'dmart-bin',
		'backend-env',
		'origin',
		'node',
		'only',
		'push-hosts',
		'preview-hosts',
		'seo-invalidate-url',
		'seo-invalidate-secret',
		'indexnow-url'
	];
	for (const k of Object.keys(a))
		if (!known.includes(k)) throw new UsageError(`unknown option --${k}\n${USAGE}`);
	if (!a.home) throw new UsageError(`--home is required\n${USAGE}`);
	if (!a.space || !isShortname(a.space))
		throw new UsageError(`--space needs a space name\n${USAGE}`);
	if (!/^https?:\/\/[^\s/]+/.test(a['dmart-url'] ?? ''))
		throw new UsageError(`--dmart-url needs an http(s) address\n${USAGE}`);
	if (a.origin !== undefined && !/^https?:\/\/[^\s/]+/.test(a.origin))
		throw new UsageError(`--origin needs an http(s) address\n${USAGE}`);
	if (a['seo-invalidate-url'] !== undefined && !/^https?:\/\/[^\s/]+/.test(a['seo-invalidate-url']))
		throw new UsageError(`--seo-invalidate-url needs an http(s) address\n${USAGE}`);
	if (a['indexnow-url'] !== undefined && !/^https?:\/\/[^\s/]+/.test(a['indexnow-url']))
		throw new UsageError(`--indexnow-url needs an http(s) address\n${USAGE}`);
	const only = a.only
		? a.only
				.split(',')
				.map((s) => s.trim())
				.filter(Boolean)
		: undefined;
	for (const n of only ?? [])
		if (!PLUGINS.some((p) => p.name === n))
			throw new UsageError(`no Montada plugin is called ${n}`);
	const hostList = (/** @type {string} */ option) => {
		const list = (a[option] ?? '')
			.split(',')
			.map((s) => s.trim().toLowerCase())
			.filter(Boolean);
		for (const h of list)
			if (!/^[a-z0-9.-]+$|^\[[0-9a-f:]+\]$/.test(h))
				throw new UsageError(`--${option} takes host names (no scheme or port): ${h}`);
		return list;
	};
	const pushHosts = hostList('push-hosts');
	const previewHosts = hostList('preview-hosts');
	return {
		home: resolve(a.home),
		space: a.space,
		dmartUrl: a['dmart-url'].replace(/\/+$/, ''),
		dmartBin: a['dmart-bin'] ?? null,
		backendEnv: a['backend-env'] ? resolve(a['backend-env']) : null,
		origin: a.origin ? a.origin.replace(/\/+$/, '') : null,
		node: a.node,
		only,
		...(pushHosts.length ? { pushHosts } : {}),
		...(previewHosts.length ? { previewHosts } : {}),
		...(a['seo-invalidate-url'] ? { seoInvalidateUrl: a['seo-invalidate-url'].trim() } : {}),
		...(a['seo-invalidate-secret']
			? { seoInvalidateSecret: a['seo-invalidate-secret'].trim() }
			: {}),
		...(a['indexnow-url'] ? { indexnowUrl: a['indexnow-url'].trim() } : {})
	};
}

export class UsageError extends Error {}

/**
 * `template` (a parsed config/<name>.json) with `{{name}}` filled in, in keys and string values.
 * @param {unknown} template @param {Record<string, string>} vars @returns {unknown}
 */
export function fillTemplate(template, vars) {
	const fill = (/** @type {string} */ s) =>
		s.replace(/\{\{(\w+)\}\}/g, (m, k) => {
			if (!(k in vars)) throw new Error(`no value for ${m} in a config template`);
			return vars[k];
		});
	const walk = (/** @type {unknown} */ v) => {
		if (typeof v === 'string') return fill(v);
		if (Array.isArray(v)) return v.map(walk);
		if (v && typeof v === 'object')
			return Object.fromEntries(Object.entries(v).map(([k, x]) => [fill(k), walk(x)]));
		return v;
	};
	return walk(template);
}

const b64url = (/** @type {Buffer} */ b) => b.toString('base64url');

/**
 * A VAPID key pair (RFC 8292): P-256, the public key as the uncompressed point and the private
 * key as its scalar, both base64url (what browsers and Web Push libraries take).
 * @param {string | null} subject
 */
export function makeVapid(subject) {
	const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
	const jwk = privateKey.export({ format: 'jwk' });
	const pub = publicKey.export({ format: 'jwk' });
	const point = Buffer.concat([
		Buffer.from([4]),
		Buffer.from(/** @type {string} */ (pub.x), 'base64url'),
		Buffer.from(/** @type {string} */ (pub.y), 'base64url')
	]);
	return {
		public_key: b64url(point),
		private_key: /** @type {string} */ (jwk.d),
		subject: subject ?? null,
		created_at: new Date().toISOString()
	};
}

/** @param {string} file @param {unknown} data @param {number} mode */
function writeJson(file, data, mode = 0o644) {
	writeFileSync(file, JSON.stringify(data, null, '\t') + '\n', { mode });
	chmodSync(file, mode);
}

/** @param {string} file */
function readJson(file) {
	try {
		return JSON.parse(readFileSync(file, 'utf8'));
	} catch {
		return null;
	}
}

/**
 * Sets `account`'s password on the host (`dmart passwd`, reading it from stdin). Throws with
 * dmart's words when it refuses (for one, the account does not exist yet).
 * @param {{ dmartBin: string, backendEnv: string, account: string, password: string }} p
 */
export function dmartPasswd(p) {
	const r = spawnSync(p.dmartBin, ['passwd', p.account], {
		input: `${p.password}\n${p.password}\n`,
		env: { ...process.env, BACKEND_ENV: p.backendEnv },
		encoding: 'utf8',
		timeout: 60_000
	});
	if (r.error) throw r.error;
	const out = `${r.stdout ?? ''}\n${r.stderr ?? ''}`.trim();
	if (r.status !== 0 || /not found|no such user|does not exist|error/i.test(out))
		throw new Error(out.split('\n').slice(-3).join(' ') || `exit ${r.status}`);
}

/**
 * Where an install writes a plugin's folder before it goes in place: a folder inside dmart's
 * plugins folder (one file system, so the rename is atomic), named so it holds no config.json
 * itself. dmart loads every folder directly in its plugins folder that holds a config.json, never
 * one nested deeper.
 */
export const STAGING_PREFIX = '.montada-install-';

/**
 * Cleans up after an install that stopped midway: a plugin folder it had moved aside and not yet
 * replaced goes back in place (with what was made once: the VAPID pair, a password), and what it
 * was writing goes.
 * @param {string} root @param {(line: string) => void} log
 */
function recover(root, log) {
	for (const d of readdirSync(root)) {
		if (!d.startsWith(STAGING_PREFIX)) continue;
		const stage = join(root, d);
		for (const f of readdirSync(stage)) {
			const m = /^(.+)\.old$/.exec(f);
			if (!m || existsSync(join(root, m[1]))) continue;
			renameSync(join(stage, f), join(root, m[1]));
			log(`${m[1]}: put back the folder an earlier install had left aside`);
		}
		rmSync(stage, { recursive: true, force: true });
	}
}

/**
 * Gives the new folder `fresh` what the old one `dir` had: its mode, and, for an install run as
 * root, the owner of the folder and of each file both hold (a dmart run as another account,
 * whose folder and files were handed to it, keeps reading its password and writing its state).
 * @param {string} dir @param {string} fresh
 */
function keepAccess(dir, fresh) {
	const st = statSync(dir);
	chmodSync(fresh, st.mode & 0o7777);
	if (typeof process.getuid !== 'function' || process.getuid() !== 0) return;
	chownSync(fresh, st.uid, st.gid);
	for (const f of readdirSync(fresh)) {
		if (!existsSync(join(dir, f))) continue;
		const s = statSync(join(dir, f));
		chownSync(join(fresh, f), s.uid, s.gid);
	}
}

/**
 * Puts the folder written at `fresh` in place of `dir`: the old one is moved aside (`aside`, in
 * the staging folder), the new one in, then the old one goes. Two renames, back to back (a
 * folder can't be renamed over a full one); a failed second one puts the old one back.
 * @param {string} fresh @param {string} dir @param {string} aside
 */
function swapIn(fresh, dir, aside) {
	const had = existsSync(dir);
	if (had) renameSync(dir, aside);
	try {
		renameSync(fresh, dir);
	} catch (e) {
		if (had) renameSync(aside, dir);
		throw e;
	}
	if (had) rmSync(aside, { recursive: true, force: true });
}

/**
 * Installs the plugins; returns one line per plugin of what was done.
 * @param {InstallOptions} o
 * @param {{ passwd?: typeof dmartPasswd, log?: (line: string) => void,
 *   plugins?: readonly import("./lib/registry.mjs").PluginRow[],
 *   copy?: (from: string, to: string) => void }} [deps] `plugins`: the registry (tests); `copy`
 *   copies one lib/ file (tests: an install that stops midway)
 */
export async function install(o, deps = {}) {
	const passwd = deps.passwd ?? dmartPasswd;
	const log = deps.log ?? ((line) => console.log(line));
	const copy = deps.copy ?? copyFileSync;
	const root = join(o.home, '.dmart', 'plugins');
	mkdirSync(root, { recursive: true });
	recover(root, log);
	const node = o.node ?? process.execPath;
	if (!isAbsolute(node)) throw new UsageError('--node needs an absolute path');
	const script = readFileSync(join(SRC, 'montada.mjs'), 'utf8').replace(/^#!.*\n/, `#!${node}\n`);
	const libs = readdirSync(join(SRC, 'lib')).filter(
		(f) => f.endsWith('.mjs') && !/\.test\.|\.testkit\./.test(f)
	);
	const registry = deps.plugins ?? PLUGINS;
	const rows = registry.filter((p) => !o.only || o.only.includes(p.name));

	// one VAPID key pair for the forum: kept from any folder that has one
	let vapid = null;
	if (rows.some((p) => p.vapid)) {
		for (const p of registry.filter((x) => x.vapid)) {
			const v = readJson(join(root, p.name, 'vapid.json'));
			if (v?.public_key && v?.private_key) {
				vapid = v;
				break;
			}
		}
		vapid ??= makeVapid(o.origin ?? null);
	}

	/** @type {string[]} */
	const done = [];
	const stage = mkdtempSync(join(root, STAGING_PREFIX));
	try {
		for (const p of rows) {
			if (await installOne(p)) done.push(p.name);
		}
	} finally {
		rmSync(stage, { recursive: true, force: true });
	}
	return done;

	/**
	 * Writes one plugin's folder in the staging folder, then puts it in place; false when skipped.
	 * @param {import("./lib/registry.mjs").PluginRow} p
	 */
	async function installOne(p) {
		const dir = join(root, p.name);
		/** @type {{ shortname: string, password: string } | null} */
		let credentials = null;
		if (p.password) {
			const account = `${o.space}_${p.password}`;
			const kept = readJson(join(dir, 'credentials.json'));
			const password =
				kept?.shortname === account && typeof kept?.password === 'string'
					? kept.password
					: `Mt${randomBytes(18).toString('base64url')}9`;
			if (!o.dmartBin || !o.backendEnv) {
				log(
					`${p.name}: skipped: it needs --dmart-bin and --backend-env to set ${account}'s password`
				);
				return false;
			}
			try {
				passwd({ dmartBin: o.dmartBin, backendEnv: o.backendEnv, account, password });
			} catch (e) {
				log(
					`${p.name}: skipped: dmart could not set the password of ${account} (${String(
						/** @type {Error} */ (e).message ?? e
					)}). If the account doesn't exist yet, run "Update forum" at /setup, then run this again and restart dmart.`
				);
				return false;
			}
			credentials = { shortname: account, password };
		}

		const { VERSION } = await import(pathToFileURL(join(SRC, 'lib', p.module)).href);
		const template = JSON.parse(readFileSync(join(SRC, 'config', `${p.name}.json`), 'utf8'));
		const config = fillTemplate(template, {
			space: o.space,
			notifier: notifierAccount(o.space),
			origin: o.origin ?? ''
		});

		const tmp = join(stage, p.name);
		mkdirSync(join(tmp, 'lib'), { recursive: true });
		// what the install doesn't write is kept: montada_jobs's state.json (and the VAPID pair and
		// a password, written again below as they were)
		if (existsSync(dir))
			for (const f of readdirSync(dir, { withFileTypes: true })) {
				if (!f.isFile()) continue;
				copyFileSync(join(dir, f.name), join(tmp, f.name));
				chmodSync(join(tmp, f.name), statSync(join(dir, f.name)).mode & 0o777);
			}
		for (const f of libs) copy(join(SRC, 'lib', f), join(tmp, 'lib', f));
		writeJson(join(tmp, 'package.json'), { private: true, type: 'module' });
		writeFileSync(join(tmp, p.name), script, { mode: 0o755 });
		chmodSync(join(tmp, p.name), 0o755);
		writeJson(join(tmp, 'config.json'), config);
		const seoExtras = p.seo
			? {
					...(o.seoInvalidateUrl ? { seo_invalidate_url: o.seoInvalidateUrl } : {}),
					...(o.seoInvalidateSecret ? { seo_invalidate_secret: o.seoInvalidateSecret } : {}),
					...(o.indexnowUrl ? { indexnow_url: o.indexnowUrl } : {})
				}
			: {};
		writeJson(
			join(tmp, 'montada.json'),
			{
				plugin: p.name,
				space: o.space,
				dmart_url: o.dmartUrl,
				origin: o.origin ?? null,
				bot:
					typeof (/** @type {any} */ (config).bot) === 'string'
						? /** @type {any} */ (config).bot
						: null,
				version: typeof VERSION === 'string' ? VERSION : null,
				...(p.vapid && o.pushHosts?.length ? { push_hosts: o.pushHosts } : {}),
				...(p.previews && o.previewHosts?.length ? { preview_hosts: o.previewHosts } : {}),
				...seoExtras
			},
			p.seo && o.seoInvalidateSecret ? 0o600 : 0o644
		);
		if (p.vapid && vapid) writeJson(join(tmp, 'vapid.json'), vapid, 0o600);
		if (credentials)
			writeJson(join(tmp, 'credentials.json'), { ...credentials, dmart_url: o.dmartUrl }, 0o600);
		if (existsSync(dir)) keepAccess(dir, tmp);
		swapIn(tmp, dir, join(stage, `${p.name}.old`));
		log(`${p.name}: installed in ${dir}`);
		return true;
	}
}

const invoked = (() => {
	try {
		return import.meta.url === pathToFileURL(realpathSync(process.argv[1] ?? '')).href;
	} catch {
		return false;
	}
})();
if (invoked) {
	try {
		const o = parseArgs(process.argv.slice(2));
		const done = await install(o);
		const root = join(o.home, '.dmart', 'plugins');
		console.log(
			done.length
				? `\n${done.length} plugin(s) in ${root} for the space ${o.space}.\nRestart dmart: it loads plugins only when it starts.`
				: '\nNothing installed.'
		);
		if (!existsSync(root)) process.exitCode = 1;
	} catch (e) {
		console.error(e instanceof UsageError ? e.message : `install failed: ${String(e)}`);
		process.exitCode = e instanceof UsageError ? 2 : 1;
	}
}
