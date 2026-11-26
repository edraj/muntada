// @ts-check
/**
 * The generator's settings, from its arguments and environment (an argument wins). See USAGE.
 */

export const USAGE = `Montada's search engine snapshots, sitemap and RSS feeds (README: Search engines).

Usage: node scripts/seo/generate.mjs --origin <url> --out <dir> [options]

  --origin <url>        SEO_ORIGIN         the site's origin, e.g. https://forum.example (required)
  --out <dir>           SEO_OUT_DIR        the output folder (required): nginx serves <dir>/current;
                                           keep it outside the web root
  --web-root <dir>      SEO_WEB_ROOT       the app's build: its index.html and config.json
                                           (default: build)
  --dmart-url <url>     SEO_DMART_URL      dmart's base URL for the reads (default: config.json's
                                           dmartUrl, resolved against the origin)
  --space <name>        SEO_SPACE          the forum's space (default: config.json's space)
  --delay-ms <n>        SEO_DELAY_MS       least time between two requests (default: 500, so at
                                           most 120 a minute; dmart allows 600 /public a minute)
  --interval-min <n>    SEO_INTERVAL_MIN   minutes between runs (default: 10)
  --once                SEO_ONCE=1         one run, then exit (exit code 1 when it failed)
  --max-threads <n>     SEO_MAX_THREADS    threads at most (default: 10000, max: 500000)
  --replies <n>         SEO_REPLIES        max top-level replies read per thread across all pages
                                           (default: 1000; page size comes from forum settings)

A run that fails (dmart unreachable, refusals) changes nothing: the last output stays.
A new build in the web root (a deploy) withdraws the snapshots at once, and a run starts.
Set TZ to the dmart host's time zone: dmart's dates carry none.
`;

/**
 * @typedef {object} Config
 * @property {string} origin no trailing slash
 * @property {string} outDir
 * @property {string} webRoot
 * @property {string | null} dmartUrl
 * @property {string | null} space
 * @property {number} delayMs
 * @property {number} intervalMin
 * @property {boolean} once
 * @property {number} maxThreads
 * @property {number} replies
 * @property {boolean} help
 */

const OPTIONS = /** @type {const} */ ({
	origin: 'SEO_ORIGIN',
	out: 'SEO_OUT_DIR',
	'web-root': 'SEO_WEB_ROOT',
	'dmart-url': 'SEO_DMART_URL',
	space: 'SEO_SPACE',
	'delay-ms': 'SEO_DELAY_MS',
	'interval-min': 'SEO_INTERVAL_MIN',
	'max-threads': 'SEO_MAX_THREADS',
	replies: 'SEO_REPLIES'
});

/** @param {unknown} v */
const truthy = (v) => typeof v === 'string' && /^(1|true|yes|on)$/i.test(v.trim());

/**
 * @param {string} name
 * @param {string | undefined} v
 * @param {number} fallback
 * @param {number} min
 * @param {number} max
 */
function number(name, v, fallback, min, max) {
	if (v === undefined || v.trim() === '') return fallback;
	const n = Number(v);
	if (!Number.isFinite(n) || n < min || n > max) {
		throw new Error(`--${name} must be a number from ${min} to ${max} (got ${JSON.stringify(v)})`);
	}
	return n;
}

/**
 * @param {string[]} argv the arguments after the script
 * @param {Record<string, string | undefined>} env
 * @returns {Config}
 */
export function parseConfig(argv, env) {
	/** @type {Record<string, string>} */
	const args = {};
	let once = truthy(env.SEO_ONCE);
	let help = false;
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '--once') {
			once = true;
			continue;
		}
		if (a === '--help' || a === '-h') {
			help = true;
			continue;
		}
		const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
		if (!m || !(m[1] in OPTIONS)) throw new Error(`unknown argument ${JSON.stringify(a)}`);
		const value = m[2] ?? argv[++i];
		if (value === undefined) throw new Error(`--${m[1]} needs a value`);
		args[m[1]] = value;
	}
	/** @param {keyof typeof OPTIONS} k */
	const get = (k) => {
		const v = args[k] ?? env[OPTIONS[k]];
		return v === undefined || v.trim() === '' ? undefined : v.trim();
	};
	/** @type {Config} */
	const cfg = {
		origin: '',
		outDir: get('out') ?? '',
		webRoot: get('web-root') ?? 'build',
		dmartUrl: get('dmart-url')?.replace(/\/+$/, '') ?? null,
		space: get('space') ?? null,
		delayMs: number('delay-ms', get('delay-ms'), 500, 0, 600_000),
		intervalMin: number('interval-min', get('interval-min'), 10, 0.1, 7 * 24 * 60),
		once,
		maxThreads: number('max-threads', get('max-threads'), 10_000, 1, 500_000),
		replies: number('replies', get('replies'), 1000, 0, 5000),
		help
	};
	if (help) return cfg;
	const origin = get('origin');
	if (!origin) throw new Error('--origin (SEO_ORIGIN) is required');
	let url;
	try {
		url = new URL(origin);
	} catch {
		throw new Error(`--origin is not a URL: ${JSON.stringify(origin)}`);
	}
	if (
		!/^https?:$/.test(url.protocol) ||
		(url.pathname !== '/' && url.pathname !== '') ||
		url.search
	) {
		throw new Error(`--origin must be a site's origin, like https://forum.example (got ${origin})`);
	}
	cfg.origin = url.origin;
	if (!cfg.outDir) throw new Error('--out (SEO_OUT_DIR) is required');
	if (cfg.dmartUrl && !/^https?:\/\//.test(cfg.dmartUrl)) {
		throw new Error(`--dmart-url must be an http(s) URL (got ${cfg.dmartUrl})`);
	}
	return cfg;
}

/**
 * Where to read and what to link: dmart for the reads (`--dmart-url`, else the app's), the public
 * dmart URL the pages use (the app's config.json `dmartUrl`, against the origin: the forum's
 * icon), and the space.
 * @param {Config} cfg
 * @param {unknown} appConfig the web root's config.json, or null
 * @returns {{ dmartUrl: string, publicDmartUrl: string | null, space: string }}
 */
export function resolveTargets(cfg, appConfig) {
	const app =
		appConfig && typeof appConfig === 'object'
			? /** @type {Record<string, unknown>} */ (appConfig)
			: {};
	const appUrl =
		typeof app.dmartUrl === 'string' && app.dmartUrl.trim() ? app.dmartUrl.trim() : null;
	const publicDmartUrl = appUrl ? new URL(appUrl, cfg.origin + '/').href.replace(/\/+$/, '') : null;
	const dmartUrl = cfg.dmartUrl ?? publicDmartUrl;
	if (!dmartUrl) throw new Error('no dmart URL: pass --dmart-url, or a web root with config.json');
	const space =
		cfg.space ?? (typeof app.space === 'string' && app.space.trim() ? app.space.trim() : null);
	if (!space) throw new Error('no space: pass --space, or a web root with config.json');
	return { dmartUrl, publicDmartUrl, space };
}
