// dmart's external plugin protocol (csdmart Plugins/Native/SubprocessPluginHost.cs): one JSON
// object per line on stdin and stdout. dmart sends an `info` frame on every (re)spawn, then one
// `hook` or `request` frame per exchange and waits for the plugin's one reply line. Before it, the
// plugin may send `callback` frames, each answered by one `callback_result` line. stdout is the
// protocol: logs go to stderr (dmart forwards it to its own log).

/** dmart refuses the 257th callback of one exchange (and kills the process). */
export const CALLBACK_LIMIT = 256;

/** @typedef {{ status: string, message?: string } | Record<string, unknown>} Reply */
/**
 * @typedef {object} Plugin
 * @property {Record<string, unknown>} info the info reply (`type`, `version`, an API's `routes`)
 * @property {(event: any, ctx: any) => Promise<Reply>} [hook]
 * @property {(request: any, ctx: any) => Promise<Reply>} [request]
 * @property {(error: unknown, kind: 'hook' | 'request') => Reply} [failed] the reply when the
 *   handler throws (default: `{status: 'error'}`, a veto for a before-hook)
 * @property {(ctx: any) => void} [start] called once as the process starts (montada.mjs), for
 *   work of its own outside exchanges (montada_jobs's timer)
 */

/**
 * The plugin side of one dmart connection. `input` is a readable stream of lines (stdin),
 * `write` takes one line (stdout). `callback(op, args)` may run only inside an exchange; calls
 * made at once are sent one after another (frames carry an id, but dmart answers in order).
 * @param {{ input: NodeJS.ReadableStream, write: (line: string) => void, name: string,
 *   log?: (msg: string) => void }} o
 */
export function createHost(o) {
	const log = o.log ?? ((msg) => process.stderr.write(`${msg}\n`));
	let buf = '';
	/** @type {string[]} */
	const lines = [];
	/** @type {((line: string | null) => void) | null} */
	let waiter = null;
	let ended = false;
	o.input.setEncoding?.('utf8');
	o.input.on('data', (d) => {
		buf += d;
		for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
			const line = buf.slice(0, i);
			buf = buf.slice(i + 1);
			if (waiter) {
				const w = waiter;
				waiter = null;
				w(line);
			} else lines.push(line);
		}
	});
	o.input.on('end', () => {
		ended = true;
		if (waiter) {
			const w = waiter;
			waiter = null;
			w(null);
		}
	});

	/** @returns {Promise<string | null>} the next line, null at the end of input */
	function nextLine() {
		if (lines.length) return Promise.resolve(/** @type {string} */ (lines.shift()));
		if (ended) return Promise.resolve(null);
		return new Promise((resolve) => (waiter = resolve));
	}
	const send = (/** @type {unknown} */ frame) => o.write(JSON.stringify(frame) + '\n');

	let callbacksOk = false;
	let inExchange = false;
	let used = 0;
	let nid = 0;
	/** @type {Promise<unknown>} */
	let chain = Promise.resolve();

	/** @param {string} op @param {Record<string, unknown>} args */
	async function exchangeCallback(op, args) {
		const id = ++nid;
		send({ type: 'callback', id, op, args });
		const line = await nextLine();
		if (line === null) throw new Error(`stdin closed during callback ${op}`);
		const r = JSON.parse(line);
		if (r?.type !== 'callback_result' || r.id !== id)
			throw new Error(`unexpected answer to callback ${op}: ${line.slice(0, 200)}`);
		if (!r.ok) throw new Error(`callback ${op} refused: ${r.error ?? 'no reason'}`);
		return r.result;
	}

	/**
	 * Asks dmart (`load_entry`, `load_user`, `query`, `get_token`, `save_entry`, …). Rejects
	 * outside an exchange, on an old host without callbacks, past the per-exchange limit, and
	 * when dmart refuses the frame. An operation that ran and failed resolves (its `result`).
	 * @param {string} op @param {Record<string, unknown>} [args]
	 * @returns {Promise<any>}
	 */
	function callback(op, args = {}) {
		if (!callbacksOk) return Promise.reject(new Error('dmart offers no callbacks'));
		if (!inExchange) return Promise.reject(new Error(`callback ${op} outside an exchange`));
		if (used >= CALLBACK_LIMIT)
			return Promise.reject(new Error(`callback limit (${CALLBACK_LIMIT}) reached`));
		used++;
		const p = chain.then(() => exchangeCallback(op, args));
		chain = p.catch(() => {});
		return p;
	}

	/**
	 * Serves dmart until stdin closes (dmart's shutdown), then resolves.
	 * @param {Plugin} plugin @param {unknown} ctx @param {string} shortname
	 */
	async function run(plugin, ctx, shortname) {
		for (;;) {
			const line = await nextLine();
			if (line === null) return;
			if (!line.trim()) continue;
			let m;
			try {
				m = JSON.parse(line);
			} catch {
				log(`not JSON: ${line.slice(0, 200)}`);
				send({ status: 'error', message: 'bad json' });
				continue;
			}
			if (m?.type === 'info') {
				callbacksOk = !!m.host?.callbacks;
				send({ ...plugin.info, shortname });
				continue;
			}
			const kind = m?.type === 'hook' ? 'hook' : m?.type === 'request' ? 'request' : null;
			const handler = kind && plugin[kind];
			if (!kind || !handler) {
				send({ status: 'error', message: `unknown frame ${String(m?.type)}` });
				continue;
			}
			inExchange = true;
			used = 0;
			/** @type {Reply} */
			let reply;
			try {
				reply = await handler(kind === 'hook' ? m.event : m.request, ctx);
			} catch (e) {
				log(`${kind} failed: ${(e instanceof Error && e.stack) || String(e)}`);
				reply = plugin.failed
					? plugin.failed(e, kind)
					: { status: 'error', message: String(e instanceof Error ? e.message : e) };
			} finally {
				// no callback may still be waiting for its answer when the reply goes out
				await chain;
				inExchange = false;
			}
			send(reply ?? { status: 'ok' });
		}
	}

	return {
		run,
		callback,
		get callbacksUsed() {
			return used;
		},
		get inExchange() {
			return inExchange;
		}
	};
}
