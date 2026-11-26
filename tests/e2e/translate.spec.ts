// Translate a post (round 2, feature 4), end to end. The browser's own translator (`Translator`)
// is a fake put in each page by addInitScript (any real one is replaced or removed): "available"
// tags each run of text with the target language ("EN(…)") and records what it was given;
// "downloadable" also makes create() refuse without a user gesture, report the model download's
// progress, and wait for the test to finish the download; "unavailable" can't translate; "none"
// takes the API away. This project needs only the installed forum (setup). Its threads are its
// own; the layout test makes the forum each layout in turn and puts Default back.
import type { Page } from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
import {
	apiToken,
	captureOnFailure,
	ensureMember,
	expect,
	globalAdminToken,
	newAppPage,
	seedThread,
	setForumLayout,
	t,
	test,
	USERS,
	type SeededThread
} from './fixtures';

/** Makes this run's titles unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);

type Mode = 'available' | 'downloadable' | 'unavailable' | 'none';

/** What the fake saw, on `window.__translator`. */
interface Log {
	availability: string[];
	creates: number;
	gestures: boolean[];
	inputs: string[];
}

/** Runs in the page before its own scripts: puts the fake `Translator` in (or takes it away). */
function fakeTranslator(mode: Mode) {
	const w = window as unknown as Record<string, unknown>;
	if (mode === 'none') {
		delete w.Translator;
		return;
	}
	const log: Log = { availability: [], creates: 0, gestures: [], inputs: [] };
	w.__translator = log;
	let finish = () => {};
	const downloaded = new Promise<void>((r) => (finish = r));
	w.__finishDownload = () => finish();
	let have = mode === 'available';
	const progress = (m: EventTarget, loaded: number) => {
		// ProgressEvent's loaded is a fraction where the browser made it a double (Chrome 138+)
		const e = new ProgressEvent('downloadprogress', { loaded, total: 1 });
		m.dispatchEvent(
			e.loaded === loaded ? e : Object.assign(new Event('downloadprogress'), { loaded, total: 1 })
		);
	};
	const api = {
		availability: async (o: { sourceLanguage: string; targetLanguage: string }) => {
			log.availability.push(`${o.sourceLanguage}>${o.targetLanguage}`);
			return mode === 'unavailable' ? 'unavailable' : have ? 'available' : 'downloadable';
		},
		create: async (o: {
			sourceLanguage: string;
			targetLanguage: string;
			monitor?: (m: EventTarget) => void;
		}) => {
			log.creates++;
			const gesture = navigator.userActivation.isActive;
			log.gestures.push(gesture);
			if (mode === 'unavailable') throw new DOMException('Unsupported pair', 'NotSupportedError');
			if (!have) {
				if (!gesture) throw new DOMException('Requires a user gesture', 'NotAllowedError');
				const m = new EventTarget();
				o.monitor?.(m);
				progress(m, 0);
				progress(m, 0.4);
				await downloaded;
				progress(m, 1);
				have = true;
			}
			const tag = o.targetLanguage.toUpperCase();
			return {
				translate: async (text: string) => {
					log.inputs.push(text);
					return `${tag}(${text})`;
				}
			};
		}
	};
	Object.defineProperty(window, 'Translator', { value: api, configurable: true, writable: true });
}

/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};

async function openPage(name: string, page: Page, mode: Mode): Promise<Page> {
	await page.addInitScript(fakeTranslator, mode);
	opened[name] = page;
	return page;
}

const log = (page: Page) =>
	page.evaluate(() => (window as unknown as { __translator: Log }).__translator);

/** The Arabic opening post: a heading, emphasis, a list, a quote, a link, code and a table. */
const AR_BODY = [
	'## مقدمة قصيرة',
	'',
	'مرحبا بكم في **المنتدى** اليوم.',
	'',
	'- العنصر الأول',
	'- العنصر الثاني',
	'',
	'> اقتباس جميل',
	'',
	'اقرأ [الدليل الكامل](https://example.com/guide) قبل البدء.',
	'',
	'شغّل `npm run keep-me` ثم تابع.',
	'',
	'```',
	'const keepMe = "لا تترجم";',
	'```',
	'',
	'| العمود | القيمة |',
	'|---|---|',
	'| واحد | اثنان |'
].join('\n');
const EN_REPLY = 'Thanks, this is a really helpful guide for everyone.';
const AR_REPLY = 'شكرا جزيلا على هذا الشرح الواضح';

let thread: SeededThread;

test.beforeAll(async ({ browser }) => {
	await ensureMember(browser, USERS.dave);
	thread = await seedThread(await apiToken(USERS.dave), {
		title: `Translate ${RUN}`,
		body: AR_BODY,
		replies: [EN_REPLY, AR_REPLY]
	});
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

const translateIn = (scope: ReturnType<Page['getByTestId']>) =>
	scope.getByRole('button', { name: t('translate.action'), exact: true });

test('a visitor translates an Arabic post in place, and back, in every layout', async ({
	browser
}) => {
	const page = await openPage('visitor', await newAppPage(browser), 'available');
	const admin = await globalAdminToken();
	try {
		// Default, in full
		await page.goto(thread.url);
		const first = page.getByTestId('first-post');
		await expect(first.getByText('المنتدى', { exact: true })).toBeVisible();
		const button = translateIn(first);
		await expect(button).toHaveAttribute('aria-pressed', 'false');
		// the English reply is in the reader's language: no Translate; the Arabic one has it
		const enReply = page.getByTestId('reply-card').filter({ hasText: EN_REPLY });
		const arReply = page.getByTestId('reply-card').filter({ hasText: AR_REPLY });
		await expect(enReply).toBeVisible();
		await expect(translateIn(arReply)).toBeVisible();
		await expect(translateIn(enReply)).toHaveCount(0);
		// the post's live region is there before anything is said in it (marked, to know it again)
		const status = first.getByTestId('translation-status');
		await expect(status).toHaveAttribute('role', 'status');
		await expect(status).toHaveText('');
		await status.evaluate((el) => el.setAttribute('data-was-here', ''));

		await button.click();
		const note = status.getByTestId('translation-note');
		await expect(note).toContainText(t('translate.from_ar'));
		await expect(button).toHaveAttribute('aria-pressed', 'true');
		await expect(first.locator('.md h2')).toHaveText('EN(مقدمة قصيرة)');
		await expect(first.locator('.md strong')).toHaveText('EN(المنتدى)');
		await expect(first.locator('.md li')).toHaveText(['EN(العنصر الأول)', 'EN(العنصر الثاني)']);
		await expect(first.locator('.md blockquote')).toContainText('EN(اقتباس جميل)');
		await expect(first.locator('.md td').first()).toHaveText('EN(واحد)');
		await expect(first.locator('.md')).toHaveAttribute('lang', 'en');
		// the link is still a link, its text translated; code is left as written
		await expect(first.getByRole('link', { name: 'EN(الدليل الكامل)' })).toHaveAttribute(
			'href',
			'https://example.com/guide'
		);
		await expect(first.locator('.md pre')).toHaveText('const keepMe = "لا تترجم";');
		await expect(first.locator('.md p code')).toHaveText('npm run keep-me');
		const seen = await log(page);
		expect(seen.inputs.some((s) => /keepMe|keep-me|لا تترجم/.test(s))).toBe(false);
		// one question per language pair, for the whole page
		expect(seen.availability).toEqual(['ar>en']);
		// only this post was translated
		await expect(arReply.getByText(AR_REPLY)).toBeVisible();

		// Show original from the keyboard, then Translate again: the kept translation, nothing
		// asked again. The focus goes to Translate (never to the page), the live region stays.
		await note.getByRole('button', { name: t('translate.show_original') }).focus();
		await page.keyboard.press('Enter');
		await expect(first.locator('.md strong')).toHaveText('المنتدى');
		await expect(note).toHaveCount(0);
		await expect(button).toBeFocused();
		await expect(status).toHaveText('');
		await expect(first.locator('[data-was-here]')).toHaveCount(1);
		await expect(button).toHaveAttribute('aria-pressed', 'false');
		await expect(first.locator('.md')).not.toHaveAttribute('lang');
		await button.click();
		await expect(first.locator('.md strong')).toHaveText('EN(المنتدى)');
		const again = await log(page);
		expect(again.inputs).toHaveLength(seen.inputs.length);
		expect(again.creates).toBe(1);
		// the button toggles back too
		await button.click();
		await expect(first.locator('.md strong')).toHaveText('المنتدى');

		// every other layout: the opening post, and in Halqa a reply through its hover tools
		for (const layout of ['classic', 'saha', 'jawab', 'halqa'] as LayoutKey[]) {
			await setForumLayout(admin, layout);
			await page.goto(thread.url);
			const post = page.getByTestId('first-post');
			await expect(post.getByText('المنتدى', { exact: true }), layout).toBeVisible();
			await translateIn(post).click();
			await expect(post.getByText('EN(المنتدى)', { exact: true }), layout).toBeVisible();
			const shown = post.getByTestId('translation-note');
			await expect(shown, layout).toContainText(t('translate.from_ar'));
			await shown.getByRole('button', { name: t('translate.show_original') }).click();
			await expect(post.getByText('المنتدى', { exact: true }), layout).toBeVisible();
			await expect(translateIn(post), layout).toBeFocused();
			if (layout === 'halqa') {
				const message = page.getByTestId('reply-card').filter({ hasText: AR_REPLY });
				await message.getByTestId('halqa-bubble').hover();
				const tools = message.getByTestId('halqa-tools');
				await translateIn(tools).click();
				await expect(message.getByText(`EN(${AR_REPLY})`)).toBeVisible();
				const said = message.getByTestId('translation-note');
				await expect(said).toContainText(t('translate.from_ar'));
				// back from the keyboard: the focus goes to Translate in the message's tools
				await said.getByRole('button', { name: t('translate.show_original') }).focus();
				await page.keyboard.press('Enter');
				await expect(message.getByText(AR_REPLY, { exact: true })).toBeVisible();
				await expect(translateIn(tools)).toBeFocused();
			}
		}
	} finally {
		await setForumLayout(admin, 'default');
	}
});

test('a model the browser must fetch downloads on the click, with its progress shown', async ({
	browser
}) => {
	const page = await openPage('visitor', await newAppPage(browser), 'downloadable');
	await page.goto(thread.url);
	const first = page.getByTestId('first-post');
	const button = translateIn(first);
	await button.click();
	const note = first.getByTestId('translation-note');
	await expect(note).toHaveText(t('translate.downloading_percent', { percent: 40 }));
	await expect(button).toHaveAttribute('aria-disabled', 'true');
	await expect(first.locator('.md strong')).toHaveText('المنتدى');

	await page.evaluate(() =>
		(window as unknown as { __finishDownload: () => void }).__finishDownload()
	);
	await expect(note).toContainText(t('translate.from_ar'));
	await expect(first.locator('.md strong')).toHaveText('EN(المنتدى)');
	const seen = await log(page);
	// made once, during the reader's click
	expect(seen.creates).toBe(1);
	expect(seen.gestures).toEqual([true]);

	// the Arabic reply now uses the model at once: no second download
	const arReply = page.getByTestId('reply-card').filter({ hasText: AR_REPLY });
	await translateIn(arReply).click();
	await expect(arReply.getByText(`EN(${AR_REPLY})`)).toBeVisible();
	expect((await log(page)).creates).toBe(1);
});

test('no Translate without the API, for a pair it cannot do, or in the reader’s language', async ({
	browser
}) => {
	// no Translator at all
	const none = await openPage('none', await newAppPage(browser), 'none');
	await none.goto(thread.url);
	await expect(none.getByTestId('first-post').getByText('المنتدى', { exact: true })).toBeVisible();
	await expect(none.getByTestId('reply-card').filter({ hasText: AR_REPLY })).toBeVisible();
	expect(await none.evaluate(() => 'Translator' in window)).toBe(false);
	await expect(none.getByTestId('translate-post')).toHaveCount(0);

	// a pair the browser can't translate
	const unavailable = await openPage('unavailable', await newAppPage(browser), 'unavailable');
	await unavailable.goto(thread.url);
	await expect(unavailable.getByTestId('reply-card').filter({ hasText: AR_REPLY })).toBeVisible();
	await expect.poll(async () => (await log(unavailable)).availability).toEqual(['ar>en']);
	await expect(unavailable.getByTestId('translate-post')).toHaveCount(0);

	// Arabic UI: the Arabic posts have no Translate, the English reply translates into Arabic
	const ar = await openPage('arabic', await newAppPage(browser, { locale: 'ar' }), 'available');
	await ar.goto(thread.url);
	const enReply = ar.getByTestId('reply-card').filter({ hasText: EN_REPLY });
	const button = enReply.getByRole('button', { name: t('translate.action', {}, 'ar') });
	await expect(button).toBeVisible();
	await expect(ar.getByTestId('translate-post')).toHaveCount(1);
	await button.click();
	await expect(enReply.getByText(`AR(${EN_REPLY})`)).toBeVisible();
	await expect(enReply.getByTestId('translation-note')).toContainText(
		t('translate.from_en', {}, 'ar')
	);
	await expect(enReply.locator('.md')).toHaveAttribute('lang', 'ar');
	expect((await log(ar)).availability).toEqual(['en>ar']);
});
