// montada_api: Montada's own routes on dmart, `/montada_api/<route>`. dmart answers only callers
// with a valid JWT (every external plugin route needs one), so these are for signed-in members.
//   GET /montada_api/status → which Montada plugins are installed beside this one, and whether
//   each is on: { space, plugins: { <name>: { active, version, run? } } } (absent: not
//   installed; `run`: montada_jobs's last run, from its state.json).
//   GET /montada_api/push-key → { public_key }: the forum's VAPID public key, which a browser
//   subscribes to phone notifications with; answered only while montada_push is installed and
//   on for this space (else 404: nothing would send them).
//   GET /montada_api/preview?url=<address> → a link preview: { url, site, title, description,
//   image: { type, data (base64) } | null } (previews.mjs; round 3, feature 14).
// A plugin's folder is read as dmart reads it at its start (config.json, the executable): a
// change made since dmart started shows here before dmart runs it, until the next restart.
import { accessSync, constants, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { previewRoute } from './previews.mjs';
import { PLUGINS } from './registry.mjs';

export const VERSION = '1.2.0';

/**
 * @typedef {{ at: string, age_ms: number, ok: boolean, ready: boolean }} RunState what a
 *   plugin with a timer (montada_jobs) said of its last run (its state.json): when (and how long
 *   ago, by this host's clock), whether it worked, whether the forum was ready for it
 */

/**
 * A plugin's last run as its state.json says (only the fields above), or null without one.
 * @param {string} dir @param {number} now
 * @returns {RunState | null}
 */
export function runState(dir, now) {
	try {
		const s = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
		const at = Date.parse(s?.at);
		if (!Number.isFinite(at)) return null;
		return {
			at: new Date(at).toISOString(),
			age_ms: Math.max(0, now - at),
			ok: s.ok === true,
			ready: s.ready === true
		};
	} catch {
		return null;
	}
}

/**
 * The Montada plugins found under `root` (dmart's plugins folder) for `space`: each with its
 * config.json, its executable and its montada.json naming this space, and its last run when it
 * keeps one.
 * @param {string} root @param {string} space @param {number} [now]
 * @returns {Record<string, { active: boolean, version: string | null, run?: RunState }>}
 */
export function installedPlugins(root, space, now = Date.now()) {
	/** @type {Record<string, { active: boolean, version: string | null, run?: RunState }>} */
	const out = {};
	for (const { name } of PLUGINS) {
		const dir = join(root, name);
		try {
			accessSync(join(dir, name), constants.X_OK);
			const config = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
			const conf = JSON.parse(readFileSync(join(dir, 'montada.json'), 'utf8'));
			if (conf?.space !== space) continue;
			const run = runState(dir, now);
			out[name] = {
				active: config?.is_active !== false,
				version: typeof conf?.version === 'string' ? conf.version : null,
				...(run ? { run } : {})
			};
		} catch {
			// not installed (or unreadable): left out
		}
	}
	return out;
}

/**
 * The VAPID public key browsers subscribe with, when montada_push runs for `space` beside this
 * plugin (`dir`); null otherwise. The key is this folder's copy of the forum's pair.
 * @param {string} dir @param {string} space
 */
export function pushKey(dir, space) {
	if (!installedPlugins(dirname(dir), space).montada_push?.active) return null;
	try {
		const v = JSON.parse(readFileSync(join(dir, 'vapid.json'), 'utf8'));
		const k = v?.public_key;
		return typeof k === 'string' && Buffer.from(k, 'base64url').length === 65 ? k : null;
	} catch {
		return null;
	}
}

const notFound = (/** @type {string} */ message) => ({
	status: 'failed',
	error: { type: 'request', code: 404, message }
});

/**
 * @param {any} r the request envelope ({ method, path, query, headers, body, user })
 * @param {import('./context.mjs').Ctx} ctx
 */
async function request(r, ctx) {
	const path = String(r?.path ?? '').replace(/\/+$/, '');
	if (r?.method === 'GET' && path.endsWith('/status')) {
		return {
			status: 'success',
			attributes: {
				space: ctx.space,
				plugins: installedPlugins(dirname(ctx.dir), ctx.space)
			}
		};
	}
	if (r?.method === 'GET' && path.endsWith('/push-key')) {
		const key = pushKey(ctx.dir, ctx.space);
		return key
			? { status: 'success', attributes: { public_key: key } }
			: notFound('phone notifications are not set up on this server');
	}
	if (r?.method === 'GET' && path.endsWith('/preview')) return previewRoute(r, ctx);
	return notFound(`no route ${String(r?.method)} ${path}`);
}

/** @type {import('./protocol.mjs').Plugin} */
export const plugin = {
	info: {
		type: 'api',
		version: VERSION,
		routes: [
			{ method: 'GET', path: '/status' },
			{ method: 'GET', path: '/push-key' },
			{ method: 'GET', path: '/preview' }
		]
	},
	request,
	failed: () => ({
		status: 'failed',
		error: { type: 'request', code: 500, message: 'montada_api failed' }
	})
};
