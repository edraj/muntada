// Lints Tailwind classes in .svelte files: RTL-unsafe physical utilities and
// raw palette colors are forbidden (use logical utilities and theme tokens).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PHYSICAL =
	/^-?(m|p)(l|r)-|^(left|right)-|^text-(left|right)$|^rounded-(l|r|tl|tr|bl|br)(-|$)|^border-(l|r)(-|$)/;
const PALETTE =
	/^(bg|text|border|ring|from|to|via|fill|stroke)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}/;

/** Index just past the bracket that closes the one opened at `open`. */
function closeIndex(source, open) {
	const pairs = { '(': ')', '{': '}' };
	const opener = source[open];
	const closer = pairs[opener];
	let depth = 0;
	let quote = null;
	for (let i = open; i < source.length; i++) {
		const ch = source[i];
		if (quote) {
			if (ch === '\\') i++;
			else if (ch === quote) quote = null;
		} else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
		else if (ch === opener) depth++;
		else if (ch === closer && --depth === 0) return i + 1;
	}
	return source.length;
}

function tokens(text, base, out) {
	for (const m of text.matchAll(/\S+/g)) out.push({ cls: m[0], index: base + m.index });
}

function stringLiterals(text, base, out) {
	for (const m of text.matchAll(/(["'`])((?:\\.|(?!\1).)*)\1/gs)) {
		tokens(m[2], base + m.index + 1, out);
	}
}

function collect(source) {
	const out = [];
	for (const m of source.matchAll(/\bclass=(?:"([^"]*)"|'([^']*)')/g)) {
		tokens(m[1] ?? m[2], m.index + m[0].indexOf(m[1] ?? m[2], 6), out);
	}
	for (const m of source.matchAll(/\bclass:([^\s=>{}]+)/g)) {
		out.push({ cls: m[1], index: m.index + 6 });
	}
	for (const m of source.matchAll(/\bclass=\{/g)) {
		const open = m.index + m[0].length - 1;
		const end = closeIndex(source, open);
		stringLiterals(source.slice(open, end), open, out);
	}
	for (const m of source.matchAll(/\bcn\(/g)) {
		const open = m.index + m[0].length - 1;
		const end = closeIndex(source, open);
		stringLiterals(source.slice(open, end), open, out);
	}
	return out;
}

function violationsWithIndex(source) {
	const seen = new Set();
	const found = [];
	for (const t of collect(source)) {
		if (seen.has(t.index)) continue;
		seen.add(t.index);
		// strip variants (md:, dark:, hover:) and the important modifier
		const bare = t.cls.slice(t.cls.lastIndexOf(':') + 1).replace(/^!/, '');
		if (PHYSICAL.test(bare) || PALETTE.test(bare)) found.push(t);
	}
	return found.sort((a, b) => a.index - b.index);
}

/** @param {string} source @returns {{cls: string}[]} */
export function findViolations(source) {
	return violationsWithIndex(source).map(({ cls }) => ({ cls }));
}

function* svelteFiles(dir) {
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		if (statSync(full).isDirectory()) yield* svelteFiles(full);
		else if (name.endsWith('.svelte')) yield full;
	}
}

function main() {
	const root = process.cwd();
	const generated = join('src', 'lib', 'components', 'ui') + sep;
	const problems = [];
	for (const file of svelteFiles(join(root, 'src'))) {
		const rel = relative(root, file);
		if (rel.startsWith(generated)) continue;
		const source = readFileSync(file, 'utf8');
		for (const v of violationsWithIndex(source)) {
			const line = source.slice(0, v.index).split('\n').length;
			problems.push(`${rel}:${line} ${v.cls}`);
		}
	}
	if (problems.length) {
		console.error(problems.join('\n'));
		console.error(
			`\n${problems.length} style violation(s): use logical utilities and theme tokens.`
		);
		process.exit(1);
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
