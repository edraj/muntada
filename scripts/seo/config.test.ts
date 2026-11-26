// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseConfig, resolveTargets } from './config.mjs';

describe('parseConfig', () => {
	it('reads the environment, and an argument wins', () => {
		const cfg = parseConfig(['--origin', 'https://forum.example/', '--delay-ms=250', '--once'], {
			SEO_ORIGIN: 'https://other.example',
			SEO_OUT_DIR: '/srv/seo',
			SEO_DELAY_MS: '900',
			SEO_SPACE: 'montada'
		});
		expect(cfg).toEqual({
			origin: 'https://forum.example',
			outDir: '/srv/seo',
			webRoot: 'build',
			dmartUrl: null,
			space: 'montada',
			delayMs: 250,
			intervalMin: 10,
			once: true,
			maxThreads: 10_000,
			replies: 1000,
			help: false
		});
		expect(
			parseConfig([], { SEO_ORIGIN: 'http://x', SEO_OUT_DIR: 'o', SEO_ONCE: 'yes' }).once
		).toBe(true);
		expect(
			parseConfig(['--dmart-url', 'http://127.0.0.1:8383/'], {
				SEO_ORIGIN: 'http://x',
				SEO_OUT_DIR: 'o'
			}).dmartUrl
		).toBe('http://127.0.0.1:8383');
	});

	it('says what is wrong', () => {
		const env = { SEO_ORIGIN: 'https://x.example', SEO_OUT_DIR: 'o' };
		expect(() => parseConfig([], { SEO_OUT_DIR: 'o' })).toThrow(/--origin/);
		expect(() => parseConfig([], { SEO_ORIGIN: 'https://x.example' })).toThrow(/--out/);
		expect(() => parseConfig(['--origin', 'https://x.example/forum'], env)).toThrow(/origin/);
		expect(() => parseConfig(['--origin', 'ftp://x'], env)).toThrow(/origin/);
		expect(() => parseConfig(['--delay-ms', '-1'], env)).toThrow(/delay-ms/);
		expect(() => parseConfig(['--interval-min', 'soon'], env)).toThrow(/interval-min/);
		expect(() => parseConfig(['--nope'], env)).toThrow(/unknown argument/);
		expect(() => parseConfig(['--space'], env)).toThrow(/needs a value/);
		expect(() => parseConfig(['--dmart-url', '/api'], env)).toThrow(/dmart-url/);
		expect(parseConfig(['--help'], {}).help).toBe(true);
	});
});

describe('resolveTargets', () => {
	const cfg = parseConfig([], { SEO_ORIGIN: 'https://forum.example', SEO_OUT_DIR: 'o' });

	it("takes dmart and the space from the app's config.json, against the origin", () => {
		expect(resolveTargets(cfg, { dmartUrl: '/api', space: 'montada' })).toEqual({
			dmartUrl: 'https://forum.example/api',
			publicDmartUrl: 'https://forum.example/api',
			space: 'montada'
		});
	});

	it('reads from --dmart-url while pages link the public one', () => {
		expect(
			resolveTargets(
				{ ...cfg, dmartUrl: 'http://127.0.0.1:8383', space: 'other' },
				{
					dmartUrl: 'https://api.forum.example/',
					space: 'montada'
				}
			)
		).toEqual({
			dmartUrl: 'http://127.0.0.1:8383',
			publicDmartUrl: 'https://api.forum.example',
			space: 'other'
		});
	});

	it('needs a dmart and a space from somewhere', () => {
		expect(() => resolveTargets(cfg, null)).toThrow(/no dmart URL/);
		expect(() => resolveTargets({ ...cfg, dmartUrl: 'http://d' }, null)).toThrow(/no space/);
	});
});
