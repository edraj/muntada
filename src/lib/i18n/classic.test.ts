// The Classic area ($lib/i18n/classic) is added by Classic's lazily loaded parts only, so only
// Classic's code may read it (elsewhere it would show the raw key), and every one of those parts
// must add it before it renders.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../..');
const SRC = join(ROOT, 'src');
const CLASSIC = 'src/lib/layouts/classic/';

const rel = (f: string) => relative(ROOT, f).split('\\').join('/');

function sources(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const f = join(dir, name);
		if (statSync(f).isDirectory()) sources(f, out);
		else if (/\.(ts|svelte)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(f);
	}
	return out;
}

/** The Classic keys a file names ('classic.<…>'), outside comments. */
function classicKeys(file: string): string[] {
	const code = readFileSync(file, 'utf8')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/^\s*\/\/.*$/gm, '');
	return [...code.matchAll(/['"`](classic\.(?:[A-Za-z0-9_.]|\$\{)+)/g)].map((m) => m[1]);
}

describe('the Classic message area', () => {
	const files = sources(SRC);

	it('is read by Classic code only', () => {
		const outside = files
			.filter((f) => !rel(f).startsWith(CLASSIC))
			.flatMap((f) => classicKeys(f).map((k) => `${rel(f)} ${k}`));
		expect(outside).toEqual([]);
		// the check sees the keys Classic's code does name
		expect(files.filter((f) => rel(f).startsWith(CLASSIC)).flatMap(classicKeys)).toContain(
			'classic.thread.quick_reply'
		);
	});

	it("is added by each of Classic's lazily loaded parts", () => {
		const entries = files.filter((f) => /\/classic\/classic-[\w-]+\.ts$/.test(rel(f)));
		expect(entries.map((f) => rel(f).slice(CLASSIC.length)).sort()).toEqual([
			'classic-index.ts',
			'classic-list.ts',
			'classic-shell.ts',
			'classic-thread.ts'
		]);
		for (const f of entries) {
			expect(readFileSync(f, 'utf8'), rel(f)).toMatch(/^addClassicMessages\(\);$/m);
		}
	});
});
