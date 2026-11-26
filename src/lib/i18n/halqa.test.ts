// The Halqa area ($lib/i18n/halqa) is added by Halqa's lazily loaded parts only, so only
// Halqa's code may read it (elsewhere it would show the raw key), and every one of those parts
// must add it before it renders.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../..');
const SRC = join(ROOT, 'src');
const HALQA = 'src/lib/layouts/halqa/';

const rel = (f: string) => relative(ROOT, f).split('\\').join('/');

function sources(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const f = join(dir, name);
		if (statSync(f).isDirectory()) sources(f, out);
		else if (/\.(ts|svelte)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(f);
	}
	return out;
}

/** The Halqa keys a file names ('halqa.<…>'), outside comments. */
function halqaKeys(file: string): string[] {
	const code = readFileSync(file, 'utf8')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/^\s*\/\/.*$/gm, '');
	return [...code.matchAll(/['"`](halqa\.(?:[A-Za-z0-9_.]|\$\{)+)/g)].map((m) => m[1]);
}

describe('the Halqa message area', () => {
	const files = sources(SRC);

	it('is read by Halqa code only', () => {
		const outside = files
			.filter((f) => !rel(f).startsWith(HALQA))
			.flatMap((f) => halqaKeys(f).map((k) => `${rel(f)} ${k}`));
		expect(outside).toEqual([]);
		// the check sees the keys Halqa's code does name
		expect(files.filter((f) => rel(f).startsWith(HALQA)).flatMap(halqaKeys)).toContain(
			'halqa.shell.conversations'
		);
	});

	it("is added by each of Halqa's lazily loaded parts", () => {
		const entries = files.filter((f) => /\/halqa\/halqa-[\w-]+\.ts$/.test(rel(f)));
		expect(entries.map((f) => rel(f).slice(HALQA.length)).sort()).toEqual([
			'halqa-list.ts',
			'halqa-shell.ts',
			'halqa-thread.ts'
		]);
		for (const f of entries) {
			expect(readFileSync(f, 'utf8'), rel(f)).toMatch(/^addHalqaMessages\(\);$/m);
		}
	});
});
