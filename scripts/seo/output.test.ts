// @vitest-environment node
import {
	lstat,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	readlink,
	rm,
	stat,
	writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { currentRun, publish, safeRelative } from './output.mjs';

let dir = '';
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'montada-seo-'));
});
afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

const files = (entries: Record<string, string>) => new Map(Object.entries(entries));
let tick = 1000;
const now = () => ++tick;

describe('publish', () => {
	it('swaps `current` to each new run, keeps the one before, removes older ones', async () => {
		const out = join(dir, 'seo');
		const first = await publish(out, files({ 'index.html': 'one', 't/a/b/index.html': 'thread' }), {
			now
		});
		expect(await readlink(join(out, 'current'))).toMatch(/^site-\d+-\d+$/);
		expect(await readFile(join(out, 'current/t/a/b/index.html'), 'utf8')).toBe('thread');

		const second = await publish(out, files({ 'index.html': 'two' }), { now });
		expect(await readFile(join(out, 'current/index.html'), 'utf8')).toBe('two');
		// a page gone from the run is gone from what is served
		await expect(stat(join(out, 'current/t/a/b/index.html'))).rejects.toThrow();
		expect(await currentRun(out)).toBe(second.slice(out.length + 1));

		await publish(out, files({ 'index.html': 'three' }), { now });
		const left = (await readdir(out)).sort();
		expect(left).toHaveLength(3); // current, this run, the one before
		expect(left).not.toContain(first.slice(out.length + 1));
		expect(left).toContain(second.slice(out.length + 1));
	});

	it('writes what a web server user can read', async () => {
		await publish(dir, files({ 'c/x/index.html': 'x' }), { now });
		const run = join(dir, 'current');
		expect((await stat(join(run, 'c'))).mode & 0o777).toBe(0o755);
		expect((await stat(join(run, 'c/x/index.html'))).mode & 0o777).toBe(0o644);
		expect((await stat(run)).mode & 0o777).toBe(0o755);
	});

	it('removes leftovers of an interrupted run', async () => {
		await mkdir(join(dir, '.site-5-1.tmp'));
		await writeFile(join(dir, '.current-5-1'), '');
		await mkdir(join(dir, 'keep-me'));
		await publish(dir, files({ 'index.html': 'x' }), { now });
		const left = await readdir(dir);
		expect(left).not.toContain('.site-5-1.tmp');
		expect(left).not.toContain('.current-5-1');
		expect(left).toContain('keep-me');
	});

	it('refuses paths outside the run, and a `current` it does not manage', async () => {
		for (const bad of ['../x', '/etc/x', 'a/../../x', 'a//b', 'a\\b']) {
			expect(safeRelative(bad), bad).toBe(false);
			await expect(publish(dir, files({ [bad]: 'x' }), { now })).rejects.toThrow(/refusing/);
		}
		// the failed runs left nothing behind
		expect((await readdir(dir)).filter((e) => e !== 'current')).toEqual([]);

		await mkdir(join(dir, 'current'));
		await expect(publish(dir, files({ 'index.html': 'x' }), { now })).rejects.toThrow(
			/not a symlink/
		);
		expect((await lstat(join(dir, 'current'))).isDirectory()).toBe(true);
		// refused before anything was written: no run left behind
		expect(await readdir(dir)).toEqual(['current']);
	});
});
