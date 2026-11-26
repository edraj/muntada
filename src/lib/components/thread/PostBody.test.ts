// PostBody's pictures: marked as buttons on the shown text, also after other HTML is swapped into
// the body (a re-render, or another rendering of the post such as a translation), and opened in
// the viewer by a click or by Enter, with the post's other pictures a step away. Its translation
// note: inside a live region that is there, empty, before the reader asks for a translation (so
// the progress and the outcome are announced), and Show original hands the focus to the post's
// Translate button before the note goes.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';

vi.mock('$lib/dmart/client', () => ({ hasToken: () => false }));
vi.mock('$lib/forum/profiles', () => ({ cachedProfile: () => ({ data: null }) }));
vi.mock('$lib/state/forum.svelte', () => ({ forum: { settings: null } }));

import { setupI18n } from '$lib/i18n';
import type { Thread } from '$lib/model/types';
import PostBody from './PostBody.svelte';
import { resetTranslations, translationOf } from './translate/translation.svelte';
import {
	resetTranslatorPairs,
	translatorPair,
	type TranslatorFactory
} from './translate/translator.svelte';

const thread = {
	uuid: 'u1',
	ref: { subpath: '/c/pub/general', shortname: 't1' },
	shortname: 't1',
	tier: 'pub',
	category: 'general',
	postType: '',
	owner: 'ann',
	createdAt: new Date(0),
	updatedAt: new Date(0),
	body: {
		title: 'Pictures',
		body: '![One](/one.png) ![](/two.png)\n\n[![Linked](/three.png)](https://example.com/x)',
		tags: [],
		pinned: false,
		locked: false,
		deleted: false,
		accepted_reply: null,
		poll: null,
		fields: {}
	}
} as unknown as Thread;

let comp: ReturnType<typeof mount> | null = null;

function draw(): HTMLElement {
	const target = document.createElement('div');
	document.body.append(target);
	comp = mount(PostBody, { target, props: { thread } });
	flushSync();
	return target.querySelector<HTMLElement>('.md')!;
}

/** Until `check` passes (the viewer's code loads on the first open). */
async function until(check: () => void): Promise<void> {
	for (let i = 0; ; i++) {
		try {
			check();
			return;
		} catch (e) {
			if (i > 100) throw e;
			await new Promise((r) => setTimeout(r, 10));
		}
	}
}

beforeAll(async () => {
	await setupI18n('en');
});

afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	document.body.replaceChildren();
	delete (globalThis as { Translator?: unknown }).Translator;
	resetTranslatorPairs();
	resetTranslations();
});

describe('PostBody pictures', () => {
	it('marks the shown pictures, naming one without alt text "Picture"; a linked one stays its link', () => {
		const md = draw();
		const [one, two, three] = Array.from(md.querySelectorAll('img'));
		expect(one.getAttribute('role')).toBe('button');
		expect(one.getAttribute('tabindex')).toBe('0');
		expect(two.getAttribute('aria-label')).toBe('Picture');
		expect(three.hasAttribute('role')).toBe(false);
		expect(three.closest('a')?.getAttribute('href')).toBe('https://example.com/x');
	});

	it('marks the pictures of HTML swapped into the body later', async () => {
		const md = draw();
		const img = document.createElement('img');
		img.setAttribute('src', '/swapped.png');
		img.setAttribute('alt', 'Swapped');
		const p = document.createElement('p');
		p.append(img);
		md.replaceChildren(p);
		await tick();
		await until(() => expect(img.getAttribute('role')).toBe('button'));
		expect(img.getAttribute('tabindex')).toBe('0');
	});

	it('opens the viewer on the clicked picture, then by Enter, with the post’s pictures in it', async () => {
		const md = draw();
		const [one, two] = Array.from(md.querySelectorAll('img'));
		two.click();
		await until(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
		const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
		expect(dialog.textContent).toContain('2 / 2');
		expect(document.activeElement === two || dialog.contains(document.activeElement)).toBe(true);
		// → steps round the end (English)
		dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
		flushSync();
		expect(dialog.textContent).toContain('1 / 2');
		expect(dialog.querySelector('img')?.getAttribute('alt')).toBe('One');

		// a key on a picture that is not Enter or Space does nothing
		const before = document.querySelectorAll('[role="dialog"]').length;
		one.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
		flushSync();
		expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(before);
	});

	it('takes Enter on a picture from the page (its own button, not the page’s shortcut)', async () => {
		const md = draw();
		const one = md.querySelector('img')!;
		const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
		one.dispatchEvent(e);
		expect(e.defaultPrevented).toBe(true);
		await until(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
		expect(document.querySelector('[role="dialog"]')!.textContent).toContain('1 / 2');
	});
});

describe('PostBody translation note', () => {
	/** A fake browser translator whose work ends when the test says so. */
	function install() {
		let finish!: () => void;
		const done = new Promise<void>((r) => (finish = r));
		const api: TranslatorFactory = {
			availability: async () => 'available',
			create: async () => ({
				translate: async (text: string) => {
					await done;
					return `EN(${text})`;
				}
			})
		};
		(globalThis as { Translator?: unknown }).Translator = api;
		return finish;
	}

	/** The post as a layout draws it: an article with its Translate button in the footer. */
	function drawPost() {
		const article = document.createElement('article');
		article.tabIndex = -1;
		article.dataset.post = 't1';
		const target = document.createElement('div');
		const foot = document.createElement('footer');
		const translate = document.createElement('button');
		translate.dataset.translateButton = '';
		foot.append(translate);
		article.append(target, foot);
		document.body.append(article);
		comp = mount(PostBody, { target, props: { thread } });
		flushSync();
		return { article, translate, status: () => article.querySelector('[role="status"]') };
	}

	it('announces in a live region that is there, empty, before Translate; Show original hands the focus to Translate', async () => {
		const finish = install();
		const { translate, status } = drawPost();
		const region = status();
		expect(region).not.toBeNull();
		expect(region!.textContent?.trim()).toBe('');

		// the browser has the model (TranslateButton asked before offering Translate)
		translatorPair('ar', 'en')!.check();
		await new Promise((r) => setTimeout(r, 0));
		const tr = translationOf(thread.ref, thread.body.body, 'ar', 'en')!;
		const shown = tr.show('<p>One</p>');
		flushSync();
		// the same region, now saying what is going on
		expect(status()).toBe(region);
		expect(region!.textContent).toContain('Translating');
		finish();
		await shown;
		flushSync();
		expect(status()).toBe(region);
		expect(region!.textContent).toContain('Translated from Arabic');

		const original = region!.querySelector('button')!;
		original.focus();
		original.click();
		flushSync();
		expect(document.activeElement).toBe(translate);
		expect(tr.phase).toBe('original');
		expect(status()).toBe(region);
		expect(region!.textContent?.trim()).toBe('');
	});

	it('without a Translate button, the focus goes to the post', async () => {
		install()();
		const { article, translate, status } = drawPost();
		translate.remove();
		const tr = translationOf(thread.ref, thread.body.body, 'ar', 'en')!;
		await tr.show('<p>One</p>');
		flushSync();
		const original = status()!.querySelector('button')!;
		original.focus();
		original.click();
		flushSync();
		expect(document.activeElement).toBe(article);
	});
});
