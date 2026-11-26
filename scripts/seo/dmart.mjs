// @ts-check
/**
 * The generator's dmart client: anonymous reads of dmart's public API (`/public/entry`,
 * `/public/query`), one at a time, at most one every `delayMs`, so a run stays well under dmart's
 * per-minute cap on /public (PUBLIC_RATE_LIMIT_PER_MINUTE, 600 by default). A refusal for the
 * rate (429), a server error or a network failure is retried after a pause (Retry-After when
 * dmart sends one); anything still failing ends the run, which then publishes nothing.
 */

/** dmart's "not found" (InternalErrorCode). */
const NOT_FOUND = 220;

export class DmartReadError extends Error {
	/**
	 * @param {string} message
	 * @param {number} status HTTP status (0: no answer)
	 * @param {number | null} code dmart's error code
	 */
	constructor(message, status, code) {
		super(message);
		this.name = 'DmartReadError';
		this.status = status;
		this.code = code;
	}
}

/**
 * @typedef {object} ClientOptions
 * @property {string} dmartUrl dmart's base URL (no trailing slash needed)
 * @property {string} space
 * @property {number} delayMs the least time between two requests' starts
 * @property {number} [retries] tries after the first (default 4)
 * @property {typeof fetch} [fetch]
 * @property {(ms: number) => Promise<void>} [sleep]
 * @property {() => number} [now]
 * @property {number} [timeoutMs] per request (default 30 s)
 */

/**
 * @typedef {object} Client
 * @property {(subpath: string, shortname: string, o?: { attachments?: boolean }) => Promise<Record<string, any> | null>} entry
 *   a content entry (null when dmart says it is not there)
 * @property {(body: Record<string, unknown>) => Promise<{ records: Record<string, any>[], total: number | null }>} query
 *   `total`: what dmart counted (`retrieve_total`), null when it gives none
 * @property {() => number} requests how many requests were sent
 */

/** @param {number} ms */
const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {ClientOptions} o
 * @returns {Client}
 */
export function createClient(o) {
	const base = o.dmartUrl.replace(/\/+$/, '');
	const doFetch = o.fetch ?? fetch;
	const sleep = o.sleep ?? realSleep;
	const now = o.now ?? Date.now;
	const retries = o.retries ?? 4;
	let last = -Infinity;
	let sent = 0;

	/** Waits for the request's turn. */
	async function turn() {
		const wait = last + o.delayMs - now();
		if (wait > 0) await sleep(wait);
		last = now();
	}

	/**
	 * @param {string} path
	 * @param {RequestInit} init
	 * @returns {Promise<{ status: number, body: any }>}
	 */
	async function send(path, init) {
		for (let attempt = 0; ; attempt++) {
			await turn();
			sent++;
			/** @type {Response | null} */
			let res = null;
			/** @type {unknown} */
			let failure = null;
			try {
				res = await doFetch(base + path, {
					...init,
					signal: AbortSignal.timeout(o.timeoutMs ?? 30_000)
				});
			} catch (e) {
				failure = e;
			}
			const retryable = !res || res.status === 429 || res.status >= 500;
			if (!retryable && res) {
				const text = await res.text();
				/** @type {any} */
				let body;
				try {
					body = text ? JSON.parse(text) : null;
				} catch {
					throw new DmartReadError(`${path}: not JSON (HTTP ${res.status})`, res.status, null);
				}
				return { status: res.status, body };
			}
			if (attempt >= retries) {
				const why = res
					? `HTTP ${res.status}`
					: String(/** @type {Error} */ (failure)?.message ?? failure);
				throw new DmartReadError(
					`${path}: ${why}, after ${attempt + 1} tries`,
					res?.status ?? 0,
					null
				);
			}
			const after = Number(res?.headers.get('retry-after'));
			await sleep(
				Number.isFinite(after) && after > 0 ? after * 1000 : Math.min(60_000, 5000 * 2 ** attempt)
			);
		}
	}

	/** @param {any} body @param {number} status @param {string} what */
	function failed(body, status, what) {
		const err = body?.error ?? {};
		return new DmartReadError(
			`${what}: ${err.message ?? `HTTP ${status}`}`,
			status,
			typeof err.code === 'number' ? err.code : null
		);
	}

	return {
		async entry(subpath, shortname, opts = {}) {
			const sp = subpath.replace(/^\/+|\/+$/g, '') || '__root__';
			const path =
				`/public/entry/content/${encodeURIComponent(o.space)}/${sp.split('/').map(encodeURIComponent).join('/')}` +
				`/${encodeURIComponent(shortname)}?retrieve_json_payload=true&retrieve_attachments=${opts.attachments === true}`;
			const { status, body } = await send(path, { method: 'GET' });
			if (status === 404 || body?.error?.code === NOT_FOUND) return null;
			if (status !== 200 || body?.status === 'failed' || !body || typeof body !== 'object')
				throw failed(body, status, `entry ${subpath}/${shortname}`);
			return body;
		},
		async query(q) {
			const { status, body } = await send('/public/query', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ type: 'search', search: '', ...q, space_name: o.space })
			});
			if (status !== 200 || body?.status !== 'success')
				throw failed(body, status, `query ${String(q.subpath)}`);
			const records = Array.isArray(body.records) ? body.records : [];
			// null when dmart gives none (a caller then pages until a short page)
			const total = body.attributes?.total;
			return {
				records,
				total: typeof total === 'number' && Number.isFinite(total) && total >= 0 ? total : null
			};
		},
		requests: () => sent
	};
}
