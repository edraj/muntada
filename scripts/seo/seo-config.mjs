#!/usr/bin/env node
// @ts-check
/**
 * Generates ready-to-paste hosting configs for Montada SEO from the command line, using the
 * same template module as Admin › Settings › Hosting config generator.
 *
 * Usage:
 *   npm run seo:config -- --target docker|nginx|caddy|apache|cloudflare|vercel|netlify \
 *     --origin https://forum.example.com --dmart-url http://127.0.0.1:8383 --space montada
 */
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HOSTING_TARGETS, renderHostingConfig } from './templates.mjs';

export const USAGE = `Usage:
  npm run seo:config -- --target <${HOSTING_TARGETS.join('|')}> \\
    --origin https://forum.example.com \\
    [--dmart-url http://127.0.0.1:8383] \\
    [--public-dmart-url /api] \\
    [--space montada] \\
    [--port 3000] \\
    [--out path/to/file]
`;

/**
 * @param {string[]} argv
 */
export function parseCliArgs(argv) {
	/** @type {Record<string, string>} */
	const flags = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '-h' || a === '--help') {
			flags.help = 'true';
			continue;
		}
		if (!a.startsWith('--')) continue;
		const eq = a.indexOf('=');
		if (eq > 0) {
			flags[a.slice(2, eq)] = a.slice(eq + 1);
		} else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
			flags[a.slice(2)] = argv[++i];
		} else {
			flags[a.slice(2)] = 'true';
		}
	}
	return flags;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	const flags = parseCliArgs(process.argv.slice(2));
	if (flags.help || !flags.target) {
		process.stdout.write(USAGE);
		process.exit(flags.help ? 0 : 1);
	}
	const target = /** @type {import('./templates.mjs').HostingTarget} */ (flags.target);
	if (!HOSTING_TARGETS.includes(target)) {
		process.stderr.write(
			`Unknown target "${flags.target}". Choose one of: ${HOSTING_TARGETS.join(', ')}\n`
		);
		process.exit(1);
	}
	const port = flags.port ? Number(flags.port) : 3000;
	const out = renderHostingConfig(target, {
		origin: flags.origin || 'https://forum.example.com',
		dmartUrl: flags['dmart-url'] || 'http://127.0.0.1:8383',
		publicDmartUrl: flags['public-dmart-url'] || '/api',
		space: flags.space || 'montada',
		port: Number.isInteger(port) && port > 0 ? port : 3000
	});
	if (flags.out) {
		await writeFile(resolve(flags.out), out.content, 'utf8');
		console.log(`Wrote ${flags.out} (${out.filename})`);
	} else {
		process.stdout.write(out.content);
	}
}
