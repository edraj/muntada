// What every Montada plugin gets with an exchange: its settings (montada.json, written by the
// install), the forum's stored settings (read through dmart, cached), a token for its bot and a
// small REST client that writes as that bot, so schemas, permissions and live updates apply.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** How long the forum's settings are trusted, unless montada.json says otherwise. */
export const SETTINGS_TTL_MS = 5_000;
/** A bot token is renewed when less than this is left of it (get_token's last 600 s). */
const TOKEN_MARGIN_MS = 60_000;
/** One REST call may take this long (dmart kills a plugin that is silent for 30 s). */
export const REST_TIMEOUT_MS = 5_000;

/**
 * @typedef {object} PluginConf
 * @property {string} plugin
 * @property {string} space
 * @property {string} dmart_url
 * @property {string} bot the account the plugin's writes are made as (config.json `bot`)
 * @property {string | null} [origin]
 * @property {string} [version]
 * @property {number} [settings_ttl_ms]
 * @property {string[]} [preview_hosts] hosts montada_api may fetch link previews from although
 *   they are not public (a test install's `--preview-hosts`; never in production)
 */

/** @param {string} dir @returns {PluginConf} */
export function readConf(dir) {
	const c = JSON.parse(readFileSync(join(dir, 'montada.json'), 'utf8'));
	if (typeof c?.space !== 'string' || !c.space) throw new Error('montada.json names no space');
	if (typeof c?.dmart_url !== 'string' || !c.dmart_url)
		throw new Error('montada.json names no dmart_url');
	return { ...c, dmart_url: c.dmart_url.replace(/\/+$/, '') };
}

/**
 * What dmart's answer to a failed request says, flattened: the record-level failure inside its
 * 430 envelope, else the top-level error.
 * @param {any} j
 */
export function failureOf(j) {
	const f = j?.error?.info?.[0]?.failed?.[0];
	if (f) return { code: f.error_code, message: String(f.error ?? '') };
	return { code: j?.error?.code, message: String(j?.error?.message ?? '') };
}

/**
 * Whether a refused create says the record is there already (dmart 1.8.2: `entry exists`,
 * error_code 400): a redelivered event (or the client that wrote the same deterministic record)
 * got there first, which counts as done.
 * @param {any} j
 */
export function alreadyExists(j) {
	const f = failureOf(j);
	return /entry exists|already exist/i.test(f.message);
}

/**
 * @param {{ conf: PluginConf, dir: string,
 *   callback: (op: string, args?: Record<string, unknown>) => Promise<any>,
 *   fetch?: typeof fetch, now?: () => number, log?: (msg: string) => void }} o
 */
export function createContext(o) {
	const { conf, callback } = o;
	const doFetch = o.fetch ?? fetch;
	const now = o.now ?? Date.now;
	// dmart puts the plugin's name before each line it reads from stderr
	const log = o.log ?? ((msg) => process.stderr.write(`${msg}\n`));
	const ttl = typeof conf.settings_ttl_ms === 'number' ? conf.settings_ttl_ms : SETTINGS_TTL_MS;
	const space = conf.space;

	/** @type {{ at: number, body: any } | null} */
	let settingsCache = null;
	/** @type {Map<string, { at: number, found: boolean }>} */
	const markerCache = new Map();
	/** @type {{ token: string, until: number } | null} */
	let tokenCache = null;

	/** An entry as dmart stores it, no permission check (`load_entry`); null when missing. */
	async function loadEntry(
		/** @type {string} */ subpath,
		/** @type {string} */ shortname,
		resourceType = 'content'
	) {
		const e = await callback('load_entry', {
			space,
			subpath,
			shortname,
			resource_type: resourceType
		});
		return e && typeof e === 'object' && !('entry' in e && e.entry === null) && e.shortname
			? e
			: null;
	}

	/** The forum's stored settings body (`/settings/forum`), cached; null when unreadable. */
	async function settings() {
		if (settingsCache && now() - settingsCache.at < ttl) return settingsCache.body;
		const e = await loadEntry('/settings', 'forum');
		const body = e?.payload?.body ?? null;
		settingsCache = { at: now(), body };
		return body;
	}

	/**
	 * Whether the forum has the readiness marker `/settings/<name>` ("Update forum" writes one
	 * when a feature's schemas and grants are in place), cached as the settings are.
	 */
	async function marker(/** @type {string} */ name) {
		const hit = markerCache.get(name);
		if (hit && now() - hit.at < ttl) return hit.found;
		const found = (await loadEntry('/settings', name)) !== null;
		markerCache.set(name, { at: now(), found });
		return found;
	}

	/**
	 * Tokens dmart answered 401 to (revoked: `dmart passwd`, the account made again…): a caller
	 * still holding one is given the token that replaced it. A few only, the newest kept.
	 * @type {Set<string>}
	 */
	const revoked = new Set();

	/** A token of the plugin's bot (config.json `bot`), renewed before it ends; null if refused. */
	async function token() {
		if (tokenCache && tokenCache.until - TOKEN_MARGIN_MS > now()) return tokenCache.token;
		const r = await callback('get_token', {});
		if (typeof r?.access_token !== 'string' || !r.access_token) {
			log(`no token for the bot: ${JSON.stringify(r?.error ?? r)}`);
			tokenCache = null;
			return null;
		}
		const secs = typeof r.expires_in === 'number' ? r.expires_in : 600;
		tokenCache = { token: r.access_token, until: now() + secs * 1000 };
		return tokenCache.token;
	}

	/** @param {string} path @param {unknown} body @param {string} tok */
	function send(path, body, tok) {
		return doFetch(conf.dmart_url + path, {
			method: body === undefined ? 'GET' : 'POST',
			headers: {
				...(body === undefined ? {} : { 'content-type': 'application/json' }),
				authorization: `Bearer ${tok}`
			},
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
			signal: AbortSignal.timeout(REST_TIMEOUT_MS)
		});
	}

	/**
	 * A JSON POST (or, without a body, a GET) to dmart as the bot; resolves with dmart's answer
	 * (also a refusal), rejects on a network failure or a timeout. When dmart no longer takes the
	 * token (401), the cached one is dropped, a new one asked for and the call made once more;
	 * later calls with the old token use the new one.
	 * @param {string} path @param {unknown} body @param {string} tok
	 */
	async function rest(path, body, tok) {
		const use = revoked.has(tok) && tokenCache ? tokenCache.token : tok;
		let res = await send(path, body, use);
		if (res.status === 401) {
			if (tokenCache?.token === use) tokenCache = null;
			revoked.add(use);
			if (revoked.size > 8) revoked.delete(revoked.values().next().value ?? '');
			const fresh = await token();
			if (fresh && fresh !== use) res = await send(path, body, fresh);
		}
		let j = null;
		try {
			j = await res.json();
		} catch {
			// not JSON
		}
		if (j && typeof j === 'object') return { http: res.status, ...j };
		return { http: res.status, status: res.ok ? 'success' : 'failed' };
	}

	return {
		conf,
		dir: o.dir,
		space,
		callback,
		log,
		now,
		/** fetch, for calls outside dmart (montada_push's push services). */
		fetch: doFetch,
		loadEntry,
		settings,
		marker,
		token,
		/**
		 * GET /managed/entry of one content entry of the forum space as the bot, with its JSON
		 * payload and attachments (dmart's answer, `http` 404 when it can't be read).
		 * @param {string} subpath @param {string} shortname @param {string} tok
		 */
		entry: (subpath, shortname, tok) =>
			rest(
				`/managed/entry/content/${space}/${String(subpath).replace(/^\/+|\/+$/g, '')}/${shortname}` +
					'?retrieve_json_payload=true&retrieve_attachments=true',
				undefined,
				tok
			),
		/** POST /managed/query in the forum space. @param {Record<string, unknown>} q @param {string} tok */
		query: (q, tok) =>
			rest('/managed/query', { type: 'search', search: '', space_name: space, ...q }, tok),
		/**
		 * One record of /managed/request in the forum space.
		 * @param {'create' | 'update' | 'patch'} type @param {Record<string, unknown>} record
		 * @param {string} tok
		 */
		request: (type, record, tok) =>
			rest('/managed/request', { space_name: space, request_type: type, records: [record] }, tok)
	};
}

/** @typedef {ReturnType<typeof createContext>} Ctx */
