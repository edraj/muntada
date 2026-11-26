// @vitest-environment node
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseConfig } from './config.mjs';
import { settingsEntry } from './forum.testkit';
import { newBuild, runOnce } from './generate.mjs';
import { BUILD_ID, buildId, publish, servedBuild } from './output.mjs';

const INDEX = (n: number) =>
	`<!doctype html><html lang="ar" dir="rtl"><head><script src="/_app/immutable/entry/start.${n}.js"></script></head><body><div></div></body></html>`;

let dir = '';
let cfg: ReturnType<typeof parseConfig>;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'montada-seo-gen-'));
	await mkdir(join(dir, 'web'));
	await writeFile(join(dir, 'web', 'index.html'), INDEX(1));
	await writeFile(join(dir, 'web', 'config.json'), '{"dmartUrl":"/api","space":"montada"}');
	cfg = parseConfig(['--once'], {
		SEO_ORIGIN: 'https://forum.example',
		SEO_OUT_DIR: join(dir, 'out'),
		SEO_WEB_ROOT: join(dir, 'web'),
		SEO_DELAY_MS: '0'
	});
});
afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

const REFUSED = JSON.stringify({ status: 'failed', error: { code: 47, message: 'no' } });

/** dmart answering the settings entry with `entry`, or refusing with 401. */
const dmart = (entry: unknown | null) =>
	(async (url: string) => {
		if (!entry) return new Response(REFUSED, { status: 401 });
		expect(url).toBe(
			'https://forum.example/api/public/entry/content/montada/settings/forum?retrieve_json_payload=true&retrieve_attachments=true'
		);
		return new Response(JSON.stringify(entry), { status: 200 });
	}) as unknown as typeof fetch;

const closed = settingsEntry({ access: { require_login_to_read: true } });

const EMPTY = JSON.stringify({ status: 'success', records: [], attributes: { total: 0 } });

/** dmart for an open forum with no categories; `onSettings` runs as each run reads the settings. */
const openForum = (onSettings?: () => Promise<void> | void) =>
	(async (url: string) => {
		if (!url.includes('/public/entry/')) return new Response(EMPTY, { status: 200 });
		await onSettings?.();
		return new Response(JSON.stringify(settingsEntry()), { status: 200 });
	}) as unknown as typeof fetch;

/** A deploy: the web root gets build `n`. */
const deploy = (n: number) => writeFile(join(dir, 'web', 'index.html'), INDEX(n));

const served = async () => (await lstat(join(cfg.outDir, 'current')).catch(() => null)) !== null;

describe('runOnce', () => {
	it('names the build its snapshots copy', async () => {
		await runOnce(cfg, { fetch: dmart(closed), log: () => {} });
		expect(await servedBuild(cfg.outDir)).toBe(buildId(INDEX(1)));
		expect(await readFile(join(cfg.outDir, 'current', 'robots.txt'), 'utf8')).toBe(
			'User-agent: *\nDisallow: /\n'
		);
		expect(await newBuild(cfg)).toBe(false);
		await writeFile(join(dir, 'web', 'index.html'), INDEX(2));
		expect(await newBuild(cfg)).toBe(true);
	});

	it('withdraws the snapshots of an older build first, even when the run then fails', async () => {
		await publish(
			cfg.outDir,
			new Map([
				['index.html', 'old'],
				[BUILD_ID, 'feedfeedfeedfeed']
			])
		);
		const said: string[] = [];
		await expect(runOnce(cfg, { fetch: dmart(null), log: (m) => said.push(m) })).rejects.toThrow(
			/HTTP 401|no/
		);
		await expect(lstat(join(cfg.outDir, 'current'))).rejects.toThrow();
		expect(said.join('\n')).toMatch(/withdrawn/);
		// nothing served: nothing to compare
		expect(await newBuild(cfg)).toBe(false);
	});

	it('keeps the snapshots of the same build when a run fails', async () => {
		await runOnce(cfg, { fetch: dmart(closed), log: () => {} });
		await expect(runOnce(cfg, { fetch: dmart(null), log: () => {} })).rejects.toThrow();
		expect((await lstat(join(cfg.outDir, 'current'))).isSymbolicLink()).toBe(true);
	});

	it('publishes nothing of a build a deploy replaced during the run: it starts again', async () => {
		await runOnce(cfg, { fetch: openForum(), log: () => {} });
		expect(await readFile(join(cfg.outDir, 'current', 'index.html'), 'utf8')).toContain(
			'start.1.js'
		);
		let deployed = false;
		const said: string[] = [];
		await runOnce(cfg, {
			fetch: openForum(async () => {
				if (deployed) return;
				deployed = true;
				await deploy(2);
			}),
			log: (m) => said.push(m),
			watchMs: 60_000
		});
		expect(said.join('\n')).toMatch(/starting again/);
		expect(await servedBuild(cfg.outDir)).toBe(buildId(INDEX(2)));
		const home = await readFile(join(cfg.outDir, 'current', 'index.html'), 'utf8');
		expect(home).toContain('start.2.js');
		expect(home).not.toContain('start.1.js');
	});

	it('withdraws the snapshots of a replaced build at once, while the run still reads', async () => {
		await runOnce(cfg, { fetch: openForum(), log: () => {} });
		let withdrawnMidRun = false;
		await runOnce(cfg, {
			fetch: openForum(async () => {
				if (withdrawnMidRun || !(await served())) return;
				await deploy(2);
				for (let i = 0; i < 200 && (await served()); i++)
					await new Promise((r) => setTimeout(r, 10));
				withdrawnMidRun = !(await served());
			}),
			log: () => {},
			watchMs: 10
		});
		expect(withdrawnMidRun).toBe(true);
		expect(await servedBuild(cfg.outDir)).toBe(buildId(INDEX(2)));
	});

	it('gives up when the web root changes during every run, serving nothing old', async () => {
		await runOnce(cfg, { fetch: openForum(), log: () => {} });
		let n = 1;
		await expect(
			runOnce(cfg, { fetch: openForum(() => deploy(++n)), log: () => {}, watchMs: 60_000 })
		).rejects.toThrow(/changed during every run/);
		expect(await served()).toBe(false);
	});
});
