import { afterEach, describe, expect, it, vi } from 'vitest';
import { findTranslation, resetTranslations, translationOf } from './translation.svelte';
import {
	resetTranslatorPairs,
	translatorApi,
	translatorPair,
	type Availability,
	type TranslatorFactory
} from './translator.svelte';

const flush = () => new Promise((r) => setTimeout(r, 0));

/** Installs a fake `Translator` global; `download` makes create() report progress and wait. */
function install(availability: Availability | (() => Promise<Availability>)) {
	const calls = { availability: 0, create: 0, translate: [] as string[] };
	let finish!: () => void;
	const downloaded = new Promise<void>((r) => (finish = r));
	let failNext = false;
	const api: TranslatorFactory = {
		availability: async () => {
			calls.availability++;
			return typeof availability === 'function' ? availability() : availability;
		},
		create: async ({ monitor }) => {
			calls.create++;
			if (failNext) {
				failNext = false;
				throw new Error('no gesture');
			}
			if (availability === 'downloadable') {
				const m = new EventTarget();
				monitor?.(m);
				m.dispatchEvent(Object.assign(new Event('downloadprogress'), { loaded: 0.4, total: 1 }));
				await downloaded;
			}
			return {
				translate: async (s: string) => {
					calls.translate.push(s);
					return `EN(${s})`;
				}
			};
		}
	};
	(globalThis as { Translator?: unknown }).Translator = api;
	return { calls, finish, failOnce: () => (failNext = true) };
}

afterEach(() => {
	delete (globalThis as { Translator?: unknown }).Translator;
	resetTranslatorPairs();
	resetTranslations();
});

const POST = { subpath: '/c/pub/general/t1', shortname: 'r1' };

describe('translatorApi', () => {
	it('is null without a Translator global, or with one that is not the API', () => {
		expect(translatorApi()).toBe(null);
		expect(translatorPair('ar', 'en')).toBe(null);
		(globalThis as { Translator?: unknown }).Translator = { availability: 1 };
		expect(translatorApi()).toBe(null);
	});
});

describe('TranslatorPair', () => {
	it('asks once per pair, and reads a failure as unavailable', async () => {
		const { calls } = install(async () => {
			throw new Error('blocked');
		});
		const pair = translatorPair('ar', 'en')!;
		expect(translatorPair('ar', 'en')).toBe(pair);
		pair.check();
		pair.check();
		await flush();
		expect(calls.availability).toBe(1);
		expect(pair.availability).toBe('unavailable');
	});

	it('makes one translator, and tries again after a failed make', async () => {
		const { calls, failOnce } = install('available');
		const pair = translatorPair('en', 'ar')!;
		failOnce();
		await expect(pair.translator()).rejects.toThrow('no gesture');
		const a = pair.translator();
		const b = pair.translator();
		expect(a).toBe(b);
		await a;
		expect(calls.create).toBe(2);
		expect(pair.availability).toBe('available');
	});

	it("follows the model's download, then is available", async () => {
		const { finish } = install('downloadable');
		const pair = translatorPair('ar', 'en')!;
		pair.check();
		await flush();
		expect(pair.availability).toBe('downloadable');
		const made = pair.translator();
		expect(pair.downloading).toBe(true);
		await flush();
		expect(pair.progress).toBe(0.4);
		finish();
		await made;
		expect(pair.downloading).toBe(false);
		expect(pair.progress).toBe(null);
		expect(pair.availability).toBe('available');
	});
});

describe('PostTranslation', () => {
	it('translates once, toggles back to the original, and shows the kept one again', async () => {
		const { calls } = install('available');
		const t = translationOf(POST, 'مرحبا', 'ar', 'en')!;
		expect(findTranslation(POST, 'مرحبا', 'en')).toBe(t);
		const showing = t.show('<p>مرحبا</p>');
		expect(t.phase).toBe('working');
		await showing;
		expect(t.shown).toBe(true);
		expect(t.html).toBe('<p>EN(مرحبا)</p>');
		t.showOriginal();
		expect(t.phase).toBe('original');
		await t.show('<p>مرحبا</p>');
		expect(t.shown).toBe(true);
		expect(calls.translate).toEqual(['مرحبا']);
		expect(calls.create).toBe(1);
	});

	it('is another translation once the post changed', () => {
		install('available');
		const t = translationOf(POST, 'مرحبا', 'ar', 'en')!;
		expect(findTranslation(POST, 'مرحبا!', 'en')).toBe(undefined);
		expect(translationOf(POST, 'مرحبا!', 'ar', 'en')).not.toBe(t);
		expect(findTranslation(POST, 'مرحبا', 'ar')).toBe(undefined);
	});

	it('says it failed, and tries again on the next press', async () => {
		const { failOnce } = install('available');
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const t = translationOf(POST, 'مرحبا', 'ar', 'en')!;
		failOnce();
		await t.show('<p>مرحبا</p>');
		expect(t.phase).toBe('failed');
		expect(t.shown).toBe(false);
		await t.show('<p>مرحبا</p>');
		expect(t.shown).toBe(true);
		warn.mockRestore();
	});

	it('is null where the browser has no translator', () => {
		expect(translationOf(POST, 'مرحبا', 'ar', 'en')).toBe(null);
	});
});
