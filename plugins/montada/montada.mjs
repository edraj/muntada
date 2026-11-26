#!/usr/bin/env node
// Montada's dmart plugins, one script for all of them. plugins/install.sh copies it into each
// plugin folder (`~/.dmart/plugins/<name>/<name>`, beside lib/ and a package.json that makes it
// an ES module); it finds out which plugin it is from that folder's name and serves dmart's JSON
// lines on stdin/stdout with that plugin's module (lib/registry.mjs). dmart starts it at its own
// start, with the plugin folder as its working directory, and closes stdin when it stops.
//
// It imports nothing of lib/ before it can answer: lib/ is loaded inside a try, so a folder
// missing a module or holding a half-written one (an install that stopped midway) still answers
// dmart, from a small loop of its own (inertServe). A process that died at its start would
// refuse every write a before-hook matches (dmart counts a missing answer as a veto).
import { readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Plugins whose deliveries carry no work of their own (montada_jobs's hook only wakes its timer,
 * which finds the work itself): a redelivery would bring nothing back.
 */
const NOTHING_TO_REDELIVER = Object.freeze(['montada_jobs']);

/**
 * How a plugin that can't be set up (lib/ broken, no montada.json) answers dmart: as what its
 * config.json says it is, letting every write through. A before-hook answers ok (an error is a
 * veto); an after-hook dmart redelivers answers an error, so its outbox delivers the event again
 * later (once the plugin is installed whole and dmart restarted) instead of losing it; an API
 * plugin answers 503. Anything it can't tell answers ok.
 * @param {string} dir @param {string} name @param {string} why
 */
export function inertAnswers(dir, name, why) {
	/** @type {any} */
	let config = null;
	try {
		config = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
	} catch {
		// no config.json: dmart would not have started us
	}
	const type = config?.type === 'api' ? 'api' : 'hook';
	const retry =
		type === 'hook' &&
		config?.listen_time === 'after' &&
		config?.at_most_once !== true &&
		!NOTHING_TO_REDELIVER.includes(name);
	return {
		info: { type, version: '0.0.0' },
		hook: retry ? { status: 'error', message: why.slice(0, 400) } : { status: 'ok' },
		request: { status: 'failed', error: { type: 'request', code: 503, message: why } }
	};
}

/**
 * dmart's JSON lines answered without lib/ (protocol.mjs may be the broken file): the info
 * frame, then each hook or request with the inert answer. Resolves when stdin closes.
 * @param {{ input: NodeJS.ReadableStream, write: (line: string) => void, name: string,
 *   answers: ReturnType<typeof inertAnswers> }} o
 * @returns {Promise<void>}
 */
export function inertServe(o) {
	return new Promise((resolve) => {
		let buf = '';
		const send = (/** @type {unknown} */ frame) => o.write(JSON.stringify(frame) + '\n');
		const answer = (/** @type {string} */ line) => {
			if (!line.trim()) return;
			/** @type {any} */
			let m;
			try {
				m = JSON.parse(line);
			} catch {
				send({ status: 'error', message: 'bad json' });
				return;
			}
			if (m?.type === 'info') send({ ...o.answers.info, shortname: o.name });
			else if (m?.type === 'hook') send(o.answers.hook);
			else if (m?.type === 'request') send(o.answers.request);
			else send({ status: 'error', message: `unknown frame ${String(m?.type)}` });
		};
		o.input.setEncoding?.('utf8');
		o.input.on('data', (d) => {
			buf += d;
			for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
				const line = buf.slice(0, i);
				buf = buf.slice(i + 1);
				answer(line);
			}
		});
		o.input.on('end', () => resolve());
	});
}

export async function main() {
	// the folder this copy lives in (dmart also starts it there)
	const dir = dirname(fileURLToPath(import.meta.url));
	const name = basename(dir);
	// dmart puts the plugin's name before each line it reads from stderr
	const log = (/** @type {string} */ msg) => process.stderr.write(`${msg}\n`);
	/** @type {((op: string, args?: Record<string, unknown>) => Promise<any>) | null} */
	let callback = null;
	/** @type {{ host: any, plugin: import('./lib/protocol.mjs').Plugin, ctx: unknown }} */
	let ready;
	try {
		// nothing touches stdin before everything is loaded: one reader serves dmart
		const { pluginRow } = await import('./lib/registry.mjs');
		const { createContext, readConf } = await import('./lib/context.mjs');
		const { createHost } = await import('./lib/protocol.mjs');
		const row = pluginRow(name);
		if (!row) throw new Error(`no Montada plugin is called ${name}`);
		/** @type {import('./lib/protocol.mjs').Plugin} */
		const plugin = (await import(`./lib/${row.module}`)).plugin;
		if (
			!plugin?.info ||
			(typeof plugin.hook !== 'function' && typeof plugin.request !== 'function')
		)
			throw new Error(`lib/${row.module} exports no plugin`);
		if (typeof createHost !== 'function' || typeof createContext !== 'function')
			throw new Error('lib/ is incomplete');
		const ctx = createContext({
			conf: readConf(dir),
			dir,
			callback: (op, args) => {
				if (!callback) return Promise.reject(new Error('dmart offers no callbacks yet'));
				return callback(op, args);
			},
			log
		});
		const host = createHost({
			input: process.stdin,
			write: (line) => process.stdout.write(line),
			name,
			log
		});
		callback = host.callback;
		ready = { host, plugin, ctx };
	} catch (e) {
		const why = `${name} could not start: ${String(e)}`;
		log(`${why} (it answers dmart without acting until it is installed whole and dmart restarts)`);
		await inertServe({
			input: process.stdin,
			write: (line) => process.stdout.write(line),
			name,
			answers: inertAnswers(dir, name, why)
		});
		process.exit(0);
	}
	// work of its own outside exchanges (montada_jobs's timer); never on import, never fatal
	try {
		ready.plugin.start?.(ready.ctx);
	} catch (e) {
		log(`${name}: its timer could not start: ${String(e)}`);
	}
	await ready.host.run(ready.plugin, ready.ctx, name);
	process.exit(0);
}

const invoked = (() => {
	try {
		return import.meta.url === pathToFileURL(realpathSync(process.argv[1] ?? '')).href;
	} catch {
		return false;
	}
})();
if (invoked) {
	main().catch((e) => {
		process.stderr.write(`${(e instanceof Error && e.stack) || String(e)}\n`);
		process.exit(1);
	});
}
