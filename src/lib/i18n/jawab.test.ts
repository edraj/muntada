// The Jawab area ($lib/i18n/jawab) is added by Jawab's lazily loaded parts only, so only
// Jawab's code may read it (elsewhere it would show the raw key), and every one of those parts
// must add it before it renders.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../..');
const SRC = join(ROOT, 'src');
const JAWAB = 'src/lib/layouts/jawab/';

const rel = (f: string) => relative(ROOT, f).split('\\').join('/');

function sources(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const f = join(dir, name);
		if (statSync(f).isDirectory()) sources(f, out);
		else if (/\.(ts|svelte)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(f);
	}
	return out;
}

/** The Jawab keys a file names ('jawab.<…>'), outside comments. */
function jawabKeys(file: string): string[] {
	const code = readFileSync(file, 'utf8')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/^\s*\/\/.*$/gm, '');
	return [...code.matchAll(/['"`](jawab\.(?:[A-Za-z0-9_.]|\$\{)+)/g)].map((m) => m[1]);
}

describe('the Jawab message area', () => {
	const files = sources(SRC);

	it('is read by Jawab code only', () => {
		const outside = files
			.filter((f) => !rel(f).startsWith(JAWAB))
			.flatMap((f) => jawabKeys(f).map((k) => `${rel(f)} ${k}`));
		expect(outside).toEqual([]);
		// the check sees the keys Jawab's code does name
		expect(files.filter((f) => rel(f).startsWith(JAWAB)).flatMap(jawabKeys)).toContain(
			'jawab.shell.questions'
		);
	});

	it("is added by each of Jawab's lazily loaded parts", () => {
		const entries = files.filter((f) => /\/jawab\/jawab-[\w-]+\.ts$/.test(rel(f)));
		expect(entries.map((f) => rel(f).slice(JAWAB.length)).sort()).toEqual([
			'jawab-list.ts',
			'jawab-shell.ts',
			'jawab-thread.ts'
		]);
		for (const f of entries) {
			expect(readFileSync(f, 'utf8'), rel(f)).toMatch(/^addJawabMessages\(\);$/m);
		}
	});
});
