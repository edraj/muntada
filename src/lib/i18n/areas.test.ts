// The admin-only message areas ($lib/i18n/admin) stay out of the front office's bundle, so no
// code a visitor's pages can reach may read one: it would show the raw key. This walks the
// imports from every file outside the back office and the setup wizard and checks each file
// they reach for an admin area's key.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADMIN_AREAS } from './admin';

const ROOT = resolve(import.meta.dirname, '../../..');
const SRC = join(ROOT, 'src');
const LIB = join(SRC, 'lib');

/** Code only the back office and the setup wizard load (where the admin areas are added). */
const ADMIN_ONLY = [
	'src/routes/admin/',
	'src/routes/setup/',
	'src/lib/components/admin/',
	'src/lib/forum/admin/',
	'src/lib/setup/'
];

/**
 * Admin-area keys that front-office code holds but only shows inside the back office:
 * buildRolePermissions throws this one, and only the admin role services call it.
 */
const ALLOWED = new Set(['src/lib/model/customRoles.ts roles.err_space_too_long']);

const rel = (f: string) => relative(ROOT, f).split('\\').join('/');
const isAdminOnly = (f: string) => ADMIN_ONLY.some((d) => rel(f).startsWith(d));

function sources(dir: string, out: string[] = []): string[] {
	for (const name of readdirSync(dir)) {
		const f = join(dir, name);
		if (statSync(f).isDirectory()) sources(f, out);
		else if (/\.(ts|svelte)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(f);
	}
	return out;
}

function resolveImport(from: string, spec: string): string | null {
	let base: string;
	if (spec.startsWith('$lib/')) base = join(LIB, spec.slice(5));
	else if (spec.startsWith('.')) base = resolve(dirname(from), spec);
	else return null;
	const tries = [base, `${base}.ts`, `${base}.svelte.ts`, join(base, 'index.ts')];
	return tries.find((f) => existsSync(f) && statSync(f).isFile()) ?? null;
}

/** Every file reachable through imports from the files outside the admin-only folders. */
function frontReach(): string[] {
	const seen = new Set<string>();
	const todo = sources(SRC).filter((f) => !isAdminOnly(f));
	while (todo.length) {
		const f = todo.pop()!;
		if (seen.has(f)) continue;
		seen.add(f);
		const code = readFileSync(f, 'utf8');
		for (const m of code.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
			const target = resolveImport(f, m[1]);
			if (target && !seen.has(target)) todo.push(target);
		}
	}
	return [...seen];
}

/** Admin-area keys a file names: '<area>.<key>' or `<area>.${…}` in code, not in comments. */
function adminKeys(file: string): string[] {
	const code = readFileSync(file, 'utf8')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/^\s*\/\/.*$/gm, '');
	const areas = ADMIN_AREAS.join('|');
	const re = new RegExp(`['"\`]((?:${areas})\\.(?:[A-Za-z0-9_]|\\$\\{)+)`, 'g');
	return [...code.matchAll(re)].map((m) => m[1]);
}

describe('front-office code and the admin message areas', () => {
	const reach = frontReach();

	it('reaches the files a visitor loads, including the shared moderation services', () => {
		const files = reach.map(rel);
		expect(files).toContain('src/routes/(front)/t/[cat]/[thread]/+page.svelte');
		expect(files).toContain('src/lib/forum/admin/moves.svelte.ts');
		expect(files).not.toContain('src/routes/admin/+layout.svelte');
	});

	it('never names an admin area key', () => {
		const found = reach
			.flatMap((f) => adminKeys(f).map((k) => `${rel(f)} ${k}`))
			.filter((hit) => !ALLOWED.has(hit));
		expect(found).toEqual([]);
	});
});
