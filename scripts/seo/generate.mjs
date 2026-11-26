#!/usr/bin/env node
// @ts-check
/**
 * Montada's search engine snapshots, sitemap and feeds: reads the forum as a visitor through
 * dmart's public API and writes, in one step, `sitemap.xml`, `robots.txt`, one snapshot per page
 * a visitor reads (the home page, each public category, each public thread) and the RSS feeds
 * (`feed.xml`, `c/<category>/feed.xml`, from the same reads) into `<out>/current`. Every run
 * starts from nothing, so what is no longer public drops out. When the forum requires sign-in it
 * writes a robots.txt that disallows everything, and no snapshots or feeds.
 * A snapshot copies the build's index.html, whose script and style files the next deploy
 * removes: when the web root holds a new build, the snapshots are withdrawn at once (nginx then
 * serves the app alone) and made again from the new one. The web root is checked at each run and
 * every WATCH_MS between runs. No dependencies: Node 22 and this folder are all it needs.
 * `--help` lists the settings; README.md ("Search engines") shows how to run it next to nginx.
 */
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseConfig, resolveTargets, USAGE } from './config.mjs';
import { createClient } from './dmart.mjs';
import { readForum } from './forum.mjs';
import { buildOutput } from './pages.mjs';
import { BUILD_ID, buildId, publish, servedBuild, withdraw } from './output.mjs';

/** @typedef {import('./config.mjs').Config} Config */

/** Between two runs, how often the web root is checked for a new build. */
export const WATCH_MS = 15_000;

/** @param {string} msg */
const log = (msg) => console.log(`seo ${new Date().toISOString()} ${msg}`);

/**
 * The web root's build is not the one the served snapshots copy.
 * @param {Config} cfg
 */
export async function newBuild(cfg) {
	const served = await servedBuild(cfg.outDir);
	if (!served) return false;
	const index = await readFile(join(resolve(cfg.webRoot), 'index.html'), 'utf8').catch(() => null);
	return index !== null && buildId(index) !== served;
}

/** Runs started again because the web root changed under them, at most, before one fails. */
export const RUN_ATTEMPTS = 3;

/**
 * The web root's build id, null while index.html can't be read (a deploy in progress).
 * @param {Config} cfg
 */
async function webRootBuild(cfg) {
	const index = await readFile(join(resolve(cfg.webRoot), 'index.html'), 'utf8').catch(() => null);
	return index === null ? null : buildId(index);
}

/**
 * One run: read, build, publish. Throws on any failure, before anything is published. Snapshots
 * of another build than the web root's are withdrawn at once: at the start, and while the run
 * reads (the web root is checked every `watchMs`). A run whose build the web root no longer
 * holds when it is done publishes nothing and starts again, RUN_ATTEMPTS times at most.
 * @param {Config} cfg
 * @param {{ fetch?: typeof fetch, log?: (msg: string) => void, watchMs?: number }} [o]
 */
export async function runOnce(cfg, o = {}) {
	const say = o.log ?? log;
	for (let attempt = 1; ; attempt++) {
		const out = await attemptRun(cfg, o, say);
		if (out) return out;
		if (attempt >= RUN_ATTEMPTS) {
			throw new Error(
				`the web root's build changed during every run (${attempt}): nothing published`
			);
		}
		say('the web root has a new build: starting again');
	}
}

/**
 * @param {Config} cfg
 * @param {{ fetch?: typeof fetch, watchMs?: number }} o
 * @param {(msg: string) => void} say
 * @returns {Promise<import('./pages.mjs').Output | null>} null: the web root changed meanwhile
 */
async function attemptRun(cfg, o, say) {
	const started = Date.now();
	const webRoot = resolve(cfg.webRoot);
	const indexHtml = await readFile(join(webRoot, 'index.html'), 'utf8');
	const build = buildId(indexHtml);
	let replaced = false;
	/** Withdraws what is served when the web root no longer holds this run's build. */
	const check = async () => {
		const now = await webRootBuild(cfg);
		if (now !== null && now !== build) replaced = true;
		const served = await servedBuild(cfg.outDir);
		const stale = served !== null && (served !== build || replaced) && served !== now;
		if (stale && (await withdraw(cfg.outDir))) {
			say('a new build in the web root: the snapshots are withdrawn until a run of it is in');
		}
	};
	/** @type {Promise<void> | null} */
	let checking = null;
	const tick = () => {
		checking ??= check()
			.catch((e) => say(`warning: checking the web root: ${/** @type {Error} */ (e).message}`))
			.finally(() => (checking = null));
		return checking;
	};
	await check();
	const timer = setInterval(tick, o.watchMs ?? WATCH_MS);
	try {
		const appConfig = await readFile(join(webRoot, 'config.json'), 'utf8').then(
			(t) => JSON.parse(t),
			() => null
		);
		const targets = resolveTargets(cfg, appConfig);
		const client = createClient({
			dmartUrl: targets.dmartUrl,
			space: targets.space,
			delayMs: cfg.delayMs,
			...(o.fetch ? { fetch: o.fetch } : {})
		});
		const forum = await readForum(client, {
			maxThreads: cfg.maxThreads,
			replies: cfg.replies,
			warn: (m) => say(`warning: ${m}`)
		});
		const icon = forum.settings.icon;
		const mediaBase = targets.publicDmartUrl
			? `${targets.publicDmartUrl}/public/payload/media/${encodeURIComponent(targets.space)}/settings/forum`
			: null;
		const image = icon && mediaBase ? `${mediaBase}/${icon}` : null;
		const socialImage =
			forum.settings.socialImage && mediaBase ? `${mediaBase}/${forum.settings.socialImage}` : null;
		const out = buildOutput(forum, {
			origin: cfg.origin,
			indexHtml,
			image,
			socialImage,
			publicDmartUrl: targets.publicDmartUrl,
			space: targets.space
		});
		out.files.set(BUILD_ID, build + '\n');
		// the web root once more, right before publishing: a deploy may have landed meanwhile
		await checking;
		await check();
		if (replaced) return null;
		const dir = await publish(cfg.outDir, out.files);
		const secs = ((Date.now() - started) / 1000).toFixed(1);
		say(
			(forum.closed
				? 'the forum requires sign-in: robots.txt disallows everything, no snapshots or feeds'
				: `${out.counts.categories} categories, ${out.counts.threads} threads, ${out.counts.urls} URLs, ${out.counts.feeds} feeds`) +
				` (${client.requests()} requests, ${secs} s) in ${dir}`
		);
		return out;
	} finally {
		clearInterval(timer);
		await checking;
	}
}

async function main() {
	/** @type {Config} */
	let cfg;
	try {
		cfg = parseConfig(process.argv.slice(2), process.env);
	} catch (e) {
		console.error(`seo: ${/** @type {Error} */ (e).message}\n\n${USAGE}`);
		process.exit(2);
	}
	if (cfg.help) {
		console.log(USAGE);
		return;
	}
	// a container's stop: leave at once (an unfinished run leaves only a folder the next one removes)
	for (const signal of /** @type {const} */ (['SIGTERM', 'SIGINT'])) {
		process.on(signal, () => process.exit(0));
	}
	for (;;) {
		let ok = true;
		try {
			await runOnce(cfg);
		} catch (e) {
			ok = false;
			log(`failed, nothing published: ${/** @type {Error} */ (e).message}`);
		}
		if (cfg.once) process.exit(ok ? 0 : 1);
		// the wait, cut short by a deploy
		const until = Date.now() + cfg.intervalMin * 60_000;
		while (Date.now() < until) {
			await new Promise((r) => setTimeout(r, Math.min(WATCH_MS, until - Date.now())));
			if (await newBuild(cfg)) {
				log('a new build in the web root: running now');
				break;
			}
		}
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	void main();
}
