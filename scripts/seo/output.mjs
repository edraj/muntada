// @ts-check
/**
 * Puts one run's files in place in one step. The output folder holds `current`, a relative
 * symlink to the run's own folder (`site-<time>`): the run is written beside it, then the link is
 * swapped (a rename, which is atomic), so a reader sees either the last run or this one, never a
 * mix, and pages that are gone (deleted, moved or no longer public threads) drop out. The
 * folder itself is never renamed: it may be a bind mount (Docker), which keeps the old inode.
 * nginx serves `<output>/current`. Older runs are removed, except the one just replaced (a
 * request may still be reading it). Each run names the build it copies (BUILD_ID): when the web
 * root holds another, the generator withdraws `current` before anything else.
 */
import { createHash } from 'node:crypto';
import {
	chmod,
	lstat,
	mkdir,
	readdir,
	readFile,
	readlink,
	rename,
	rm,
	symlink,
	unlink,
	writeFile
} from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';

export const CURRENT = 'current';
/**
 * The file in each run that names the build its snapshots copy: a snapshot is that build's
 * index.html, with its hashed script and style URLs, which the next deploy removes.
 */
export const BUILD_ID = '.build-id';

/**
 * A build's id: a hash of its index.html (which names every hashed entry file).
 * @param {string} indexHtml
 */
export function buildId(indexHtml) {
	return createHash('sha256').update(indexHtml).digest('hex').slice(0, 16);
}

/**
 * The id of the build the served run's snapshots copy (null: nothing served, or no id).
 * @param {string} outDir
 */
export async function servedBuild(outDir) {
	const id = await readFile(join(resolve(outDir), CURRENT, BUILD_ID), 'utf8').catch(() => null);
	return id ? id.trim() : null;
}

/**
 * Stops serving the snapshots: removes `current`, so nginx serves the app alone until the next
 * run is in. Snapshots of an older build load script and style files a deploy has removed.
 * @param {string} outDir
 * @returns {Promise<boolean>} something was served
 */
export async function withdraw(outDir) {
	const link = join(resolve(outDir), CURRENT);
	const st = await lstat(link).catch(() => null);
	if (!st?.isSymbolicLink()) return false;
	try {
		await unlink(link);
	} catch (e) {
		// withdrawn meanwhile (two checks at once)
		if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return false;
		throw e;
	}
	return true;
}
const RUN = /^site-\d+(-\d+)?$/;
const LEFTOVER = /^\.(site|current)-\d+(-\d+)?(\.tmp)?$/;

/**
 * A path inside the run's folder: relative, every segment non-empty and not `.` or `..`.
 * @param {string} path
 */
export function safeRelative(path) {
	const parts = path.split('/');
	return (
		!path.startsWith('/') &&
		parts.every(
			(p) => p !== '' && p !== '.' && p !== '..' && !p.includes('\\') && !p.includes('\0')
		)
	);
}

/**
 * Writes `files` as a new run in `outDir` and makes it the current one.
 * @param {string} outDir
 * @param {Map<string, string>} files
 * @param {{ now?: () => number }} [o]
 * @returns {Promise<string>} the run's folder
 */
export async function publish(outDir, files, o = {}) {
	const root = resolve(outDir);
	await mkdir(root, { recursive: true });
	const link = join(root, CURRENT);
	// before anything is written: a refused run leaves nothing behind
	const current = await lstat(link).catch(() => null);
	if (current && !current.isSymbolicLink()) {
		throw new Error(`${link} is not a symlink: move it away, the generator manages it`);
	}
	const stamp = `${(o.now ?? Date.now)()}-${process.pid}`;
	const name = `site-${stamp}`;
	const building = join(root, `.site-${stamp}.tmp`);
	await mkdir(building, { mode: 0o755 });
	await chmod(building, 0o755);
	try {
		for (const [path, content] of files) {
			if (!safeRelative(path)) throw new Error(`refusing to write ${JSON.stringify(path)}`);
			const file = join(building, ...path.split('/'));
			if (!file.startsWith(building + sep)) throw new Error(`refusing to write ${path}`);
			for (let d = dirname(file); d !== building; d = dirname(d)) {
				await mkdir(d, { recursive: true, mode: 0o755 });
			}
			await writeFile(file, content, { mode: 0o644 });
		}
		// readable by the web server's user, whatever the umask
		await chmodTree(building);
		await rename(building, join(root, name));
	} catch (e) {
		await rm(building, { recursive: true, force: true });
		throw e;
	}

	const previous = await readlink(link).catch(() => null);
	const tmpLink = join(root, `.current-${stamp}`);
	try {
		await symlink(name, tmpLink);
		await rename(tmpLink, link);
	} catch (e) {
		// `current` became something else meanwhile: this run goes, the served one stays
		await rm(tmpLink, { force: true });
		await rm(join(root, name), { recursive: true, force: true });
		throw e;
	}

	// older runs and leftovers of interrupted ones
	for (const entry of await readdir(root)) {
		const keep = entry === name || entry === CURRENT || (previous && entry === previous);
		if (keep) continue;
		if (RUN.test(entry) || LEFTOVER.test(entry)) {
			await rm(join(root, entry), { recursive: true, force: true });
		}
	}
	return join(root, name);
}

/** @param {string} dir */
async function chmodTree(dir) {
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		const p = join(dir, entry.name);
		if (entry.isDirectory()) {
			await chmod(p, 0o755);
			await chmodTree(p);
		} else {
			await chmod(p, 0o644);
		}
	}
}

/**
 * The run `current` points at, relative to `outDir` (null: none yet).
 * @param {string} outDir
 */
export async function currentRun(outDir) {
	const target = await readlink(join(resolve(outDir), CURRENT)).catch(() => null);
	return target ? relative(resolve(outDir), resolve(outDir, target)) : null;
}
