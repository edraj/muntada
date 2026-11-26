// The Saha area ($lib/i18n/saha) is added by Saha's lazily loaded parts only, so only
// Saha's code may read it (elsewhere it would show the raw key), and every one of those parts
// must add it before it renders.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../..');
const SRC = join(ROOT, 'src');
const SAHA = 'src/lib/layouts/saha/';

const rel = (f: string) => relative(ROOT, f).split('\\').join('/');

function sources(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const f = join(dir, name);
		if (statSync(f).isDirectory()) sources(f, out);
		else if (/\.(ts|svelte)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(f);
	}
	return out;
}

/** The Saha keys a file names ('saha.<…>'), outside comments. */
function sahaKeys(file: string): string[] {
	const code = readFileSync(file, 'utf8')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/^\s*\/\/.*$/gm, '');
	return [...code.matchAll(/['"`](saha\.(?:[A-Za-z0-9_.]|\$\{)+)/g)].map((m) => m[1]);
}

describe('the Saha message area', () => {
	const files = sources(SRC);

	it('is read by Saha code only', () => {
		const outside = files
			.filter((f) => !rel(f).startsWith(SAHA))
			.flatMap((f) => sahaKeys(f).map((k) => `${rel(f)} ${k}`));
		expect(outside).toEqual([]);
		// the check sees the keys Saha's code does name
		expect(files.filter((f) => rel(f).startsWith(SAHA)).flatMap(sahaKeys)).toContain(
			'saha.shell.categories'
		);
	});

	it("is added by each of Saha's lazily loaded parts", () => {
		const entries = files.filter((f) => /\/saha\/saha-[\w-]+\.ts$/.test(rel(f)));
		expect(entries.map((f) => rel(f).slice(SAHA.length)).sort()).toEqual([
			'saha-list.ts',
			'saha-shell.ts',
			'saha-thread.ts'
		]);
		for (const f of entries) {
			expect(readFileSync(f, 'utf8'), rel(f)).toMatch(/^addSahaMessages\(\);$/m);
		}
	});
});
