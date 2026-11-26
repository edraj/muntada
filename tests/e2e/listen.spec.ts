// Listen to a post (round 3, feature 5), end to end. Headless Chromium has no voices, so the
// browser's speech synthesis is a fake put in each page by addInitScript (the real one replaced,
// or taken away): its voices arrive only when the test loads them (as Chrome's arrive late, with
// `voiceschanged`), it says one utterance at a time and records each one's text, language and
// voice, an utterance ends when the test says so, and cancel() fires an "interrupted" error on
// the cancelled one afterwards, as Chrome does. "all" has an Arabic and an English voice (and a
// network English one), "english" English ones only, "network" the network English one only,
// "none" no speech synthesis at all. This project needs only the installed forum (setup); its
// threads are its own, and so is its members-only category (removed when it is done); its layout
// test makes the forum each layout in turn and puts Default back. Its visitor test reads /public:
// the spec starts on a fresh /public minute.
import type { Locator, Page } from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
import {
	apiRequest,
	apiToken,
	captureOnFailure,
	content,
	ensureMember,
	expect,
	freshPublicMinute,
	globalAdminToken,
	loginViaUi,
	newAppPage,
	seedReplies,
	seedThread,
	setForumLayout,
	t,
	test,
	USERS,
	type SeededThread
} from './fixtures';

/** Makes this run's titles unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);

type Mode = 'all' | 'english' | 'network' | 'none';

/** What the fake heard, on `window.__speech`. */
interface SpeechLog {
	spoken: { text: string; lang: string; voice: string | null }[];
	cancels: number;
	/** The text being said, or null. */
	current: string | null;
}

/** Runs in the page before its own scripts: puts the fake speech synthesis in (or takes it away). */
function fakeSpeech(mode: Mode) {
	const w = window as unknown as Record<string, unknown>;
	if (mode === 'none') {
		Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true });
		Object.defineProperty(window, 'SpeechSynthesisUtterance', {
			value: undefined,
			configurable: true
		});
		return;
	}
	const all = [
		{ name: 'Fake Arabic', lang: 'ar-SA', default: false, localService: true },
		{ name: 'Network English', lang: 'en-US', default: true, localService: false },
		{ name: 'Fake English', lang: 'en_US', default: false, localService: true }
	]
		.filter((v) =>
			mode === 'all' ? true : mode === 'english' ? v.lang.startsWith('en') : !v.localService
		)
		.map((v) => ({ ...v, voiceURI: v.name }));
	let voices: typeof all = [];
	class Utterance extends EventTarget {
		text: string;
		lang = '';
		voice: { name: string } | null = null;
		rate = 1;
		pitch = 1;
		volume = 1;
		constructor(text = '') {
			super();
			this.text = text;
		}
	}
	const log: SpeechLog = { spoken: [], cancels: 0, current: null };
	w.__speech = log;
	const queue: Utterance[] = [];
	let current: Utterance | null = null;
	const fire = (u: Utterance, type: string, extra: object = {}) =>
		u.dispatchEvent(Object.assign(new Event(type), extra));
	const sayNext = () => {
		if (current || queue.length === 0) return;
		current = queue.shift()!;
		log.current = current.text;
		log.spoken.push({ text: current.text, lang: current.lang, voice: current.voice?.name ?? null });
	};
	const synth = Object.assign(new EventTarget(), {
		pending: false,
		paused: false,
		get speaking() {
			return current !== null;
		},
		getVoices: () => voices.slice(),
		speak(u: Utterance) {
			queue.push(u);
			sayNext();
		},
		cancel() {
			log.cancels++;
			const gone = [current, ...queue.splice(0)].filter((u): u is Utterance => u !== null);
			current = null;
			log.current = null;
			setTimeout(() => {
				for (const u of gone) fire(u, 'error', { error: 'interrupted' });
			}, 0);
		},
		pause() {},
		resume() {}
	});
	w.__loadVoices = () => {
		voices = all;
		synth.dispatchEvent(new Event('voiceschanged'));
	};
	/** The utterance being said ends (the next one, if any, starts); false when none was. */
	w.__endUtterance = () => {
		const u = current;
		if (!u) return false;
		current = null;
		log.current = null;
		fire(u, 'end');
		sayNext();
		return true;
	};
	Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
	Object.defineProperty(window, 'SpeechSynthesisUtterance', {
		value: Utterance,
		configurable: true,
		writable: true
	});
}

/** A fake `Translator` that tags each run of text with the target language ("EN(…)"). */
function fakeTranslator() {
	const api = {
		availability: async () => 'available',
		create: async (o: { targetLanguage: string }) => ({
			translate: async (text: string) => `${o.targetLanguage.toUpperCase()}(${text})`
		})
	};
	Object.defineProperty(window, 'Translator', { value: api, configurable: true, writable: true });
}

/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};

async function openPage(name: string, page: Page, mode: Mode): Promise<Page> {
	await page.addInitScript(fakeSpeech, mode);
	opened[name] = page;
	return page;
}

const speech = (page: Page) =>
	page.evaluate(() => (window as unknown as { __speech: SpeechLog }).__speech);
const loadVoices = (page: Page) =>
	page.evaluate(() => (window as unknown as { __loadVoices: () => void }).__loadVoices());
const endUtterance = (page: Page) =>
	page.evaluate(() => (window as unknown as { __endUtterance: () => boolean }).__endUtterance());
const said = async (page: Page) => (await speech(page)).spoken.map((s) => s.text);

/** Ends every utterance until the reading is done; what was said since `from`. */
async function listenToTheEnd(page: Page, from: number): Promise<string[]> {
	for (let i = 0; i < 50 && (await endUtterance(page)); i++);
	return (await said(page)).slice(from);
}

/**
 * Follows a link to `url` as a reader would (SvelteKit's router takes it: no page load), from an
 * anchor put at the top of the page.
 */
async function follow(page: Page, url: string): Promise<void> {
	await page.evaluate((u) => {
		document.getElementById('listen-go')?.remove();
		const a = document.createElement('a');
		a.id = 'listen-go';
		a.href = u;
		a.textContent = 'go';
		a.setAttribute(
			'style',
			'position:fixed;top:0;left:0;z-index:2147483647;background:white;padding:4px'
		);
		document.body.append(a);
	}, url);
	await page.locator('#listen-go').click();
}

const listenIn = (scope: Locator, l: 'en' | 'ar' = 'en') =>
	scope.getByRole('button', { name: t('listen.action', {}, l), exact: true });

/** The opening post: a heading, a quote, a link, a spoiler, pictures, a formula, code, a diagram. */
const BODY = [
	'## Listening guide',
	'',
	'Welcome to **the forum** today. Read [the full guide](https://example.com/guide) first.',
	'',
	'> A quoted line worth hearing.',
	'',
	'The hidden ending: ||the butler did it|| and nothing more.',
	'',
	'![A red bicycle](/listen-red-bicycle.png) ![](/listen-no-alt.png)',
	'',
	'The area is $a^2$ in square metres.',
	'',
	'```js',
	'const unspoken = "never read";',
	'```',
	'',
	'```mermaid',
	'graph TD; Start-->Finish',
	'```',
	'',
	'Sentence one is here to make this paragraph long enough. Sentence two keeps going so the chunks must split. Sentence three is the last one in this block.'
].join('\n');

/** What Listen says of BODY, chunk by chunk, with the spoiler covered. */
const SAID = [
	'Listening guide',
	'Welcome to the forum today. Read the full guide first.',
	'A quoted line worth hearing.',
	'The hidden ending: and nothing more.',
	'A red bicycle',
	'The area is in square metres.',
	'Sentence one is here to make this paragraph long enough. Sentence two keeps going so the chunks must split.',
	'Sentence three is the last one in this block.'
];

const AR_REPLY = 'شكرا جزيلا على هذا الشرح الواضح. سأجربه اليوم.';
const CODE_REPLY = '```\nconst onlyCode = 1;\n```';

let thread: SeededThread;
let other: SeededThread;
/** The Arabic reply's shortname (its post's anchor). */
let arReplyName: string;
/** A thread of the spec's members-only category (LOUNGE). */
let membersThread: SeededThread;

/** The spec's own members-only category: visitors never read its posts. */
const LOUNGE = `listen_lounge_${RUN}`;
const MEMBERS_BODY = 'Members only: this post stays among the members.';

const ok = (r: Record<string, unknown>) =>
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');

test.beforeAll(async ({ browser }, testInfo) => {
	await ensureMember(browser, USERS.dave);
	const token = await apiToken(USERS.dave);
	thread = await seedThread(token, { title: `Listen ${RUN}`, body: BODY });
	[arReplyName] = await seedReplies(token, thread, [AR_REPLY, CODE_REPLY]);
	other = await seedThread(token, {
		title: `Listen elsewhere ${RUN}`,
		body: 'Another thread to land on.'
	});
	ok(
		await apiRequest(await globalAdminToken(), 'create', [
			{
				resource_type: 'folder',
				subpath: 'c/mem',
				shortname: LOUNGE,
				attributes: {
					is_active: true,
					payload: {
						content_type: 'json',
						body: {
							content_resource_types: ['content'],
							content_schema_shortnames: ['thread_discussion']
						}
					}
				}
			},
			content('categories', LOUNGE, 'category', {
				key: LOUNGE,
				name: { en: `Listen lounge ${RUN}` },
				description: {},
				icon: 'folder',
				color: '#0369a1',
				order: 9500,
				parent: null,
				post_types: ['discussion'],
				tier: 'mem'
			})
		])
	);
	membersThread = await seedThread(token, {
		title: `Listen members ${RUN}`,
		body: MEMBERS_BODY,
		category: LOUNGE,
		tier: 'mem'
	});
	// its visitor test reads /public: on a minute of its own after the specs before it
	if (!process.env.E2E_ROUND3_ALONE) await freshPublicMinute(testInfo);
});

test.afterAll(async () => {
	const root = await globalAdminToken();
	// its thread first: dmart keeps a folder that holds entries
	if (membersThread)
		ok(
			await apiRequest(root, 'delete', [
				{
					resource_type: 'content',
					subpath: `c/mem/${LOUNGE}`,
					shortname: membersThread.shortname,
					attributes: {}
				}
			])
		);
	ok(
		await apiRequest(root, 'delete', [
			{ resource_type: 'folder', subpath: 'c/mem', shortname: LOUNGE, attributes: {} },
			{ resource_type: 'content', subpath: 'categories', shortname: LOUNGE, attributes: {} }
		])
	);
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

test('a visitor listens to a post in its own language’s voice, in the Arabic interface', async ({
	browser
}) => {
	const page = await openPage('visitor', await newAppPage(browser, { locale: 'ar' }), 'all');
	await page.goto(thread.url);
	const first = page.getByTestId('first-post');
	await expect(first.getByText('the forum', { exact: true })).toBeVisible();
	const arReply = page.getByTestId('reply-card').filter({ hasText: AR_REPLY });
	await expect(arReply).toBeVisible();
	// no voices yet: no Listen; they arrive late
	await expect(page.getByTestId('listen-post')).toHaveCount(0);
	await loadVoices(page);
	await expect(listenIn(first, 'ar')).toBeVisible();
	const button = listenIn(arReply, 'ar');
	await expect(button).toHaveAttribute('aria-pressed', 'false');
	await expect(button).toHaveAttribute('title', t('listen.action_hint', {}, 'ar'));

	await button.click();
	await expect(button).toHaveAttribute('aria-pressed', 'true');
	await expect(button).toHaveAttribute('title', t('listen.stop', {}, 'ar'));
	expect((await speech(page)).spoken).toEqual([
		{ text: AR_REPLY, lang: 'ar-SA', voice: 'Fake Arabic' }
	]);
	await endUtterance(page);
	await expect(button).toHaveAttribute('aria-pressed', 'false');
});

test('a member hears the post as shown, in chunks, stops it, and one post reads at a time', async ({
	browser
}) => {
	const page = await openPage('member', await newAppPage(browser), 'all');
	await loginViaUi(page, USERS.dave);
	await page.goto(thread.url);
	const first = page.getByTestId('first-post');
	await expect(first.getByText('the forum', { exact: true })).toBeVisible();
	await loadVoices(page);
	const button = listenIn(first);
	await expect(button).toBeVisible();
	// a post with nothing but code has nothing to read: no Listen
	const codeReply = page.getByTestId('reply-card').filter({ hasText: 'onlyCode' });
	await expect(codeReply).toBeVisible();
	await expect(listenIn(codeReply)).toHaveCount(0);

	// the whole post, as shown: code, the formula, the diagram, the covered spoiler and the
	// picture without alt text left out; the English post in the browser's own English voice
	await button.click();
	await expect(button).toHaveAttribute('aria-pressed', 'true');
	await expect(button).toHaveAttribute('title', t('listen.stop'));
	const log = await speech(page);
	expect(log.spoken[0]).toEqual({ text: SAID[0], lang: 'en-US', voice: 'Fake English' });
	expect(await listenToTheEnd(page, 0)).toEqual(SAID);
	await expect(button).toHaveAttribute('aria-pressed', 'false');
	expect((await speech(page)).cancels).toBe(0);

	// a revealed spoiler is read
	await first.locator('[data-spoiler]').click();
	await expect(first.locator('[data-spoiler][data-revealed]')).toHaveCount(1);
	await button.click();
	const revealed = await listenToTheEnd(page, SAID.length);
	expect(revealed).toContain('The hidden ending: the butler did it and nothing more.');
	expect(revealed).toHaveLength(SAID.length);

	// Stop: the browser's queue is emptied, nothing more is said
	const before = (await said(page)).length;
	await button.click();
	await expect(button).toHaveAttribute('aria-pressed', 'true');
	await button.click();
	await expect(button).toHaveAttribute('aria-pressed', 'false');
	expect((await speech(page)).cancels).toBe(1);
	expect(await endUtterance(page)).toBe(false);
	expect(await said(page)).toHaveLength(before + 1);

	// one post at a time: the Arabic reply's Listen stops the opening post's reading
	const arReply = page.getByTestId('reply-card').filter({ hasText: AR_REPLY });
	await button.click();
	await expect(button).toHaveAttribute('aria-pressed', 'true');
	await listenIn(arReply).click();
	await expect(listenIn(arReply)).toHaveAttribute('aria-pressed', 'true');
	await expect(button).toHaveAttribute('aria-pressed', 'false');
	const switched = await speech(page);
	expect(switched.cancels).toBe(2);
	expect(switched.spoken.at(-1)).toEqual({ text: AR_REPLY, lang: 'ar-SA', voice: 'Fake Arabic' });
	// the cancelled reading's late "interrupted" leaves the new one reading
	await page.evaluate(() => new Promise((r) => setTimeout(r, 50)));
	await expect(listenIn(arReply)).toHaveAttribute('aria-pressed', 'true');
	await endUtterance(page);
	await expect(listenIn(arReply)).toHaveAttribute('aria-pressed', 'false');
});

test('a jump within the thread keeps reading; another thread or page stops it', async ({
	browser
}) => {
	const page = await openPage('member', await newAppPage(browser), 'all');
	await loginViaUi(page, USERS.dave);
	await page.goto(thread.url);
	const first = page.getByTestId('first-post');
	await expect(first.getByText('the forum', { exact: true })).toBeVisible();
	await loadVoices(page);
	const button = listenIn(first);
	await button.click();
	await expect(button).toHaveAttribute('aria-pressed', 'true');

	// a link to a post of this thread: the reading goes on with its next chunk
	await follow(page, `#${encodeURIComponent(arReplyName)}`);
	await page.waitForFunction((name) => location.hash === `#${name}`, arReplyName);
	await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
	await expect(button).toHaveAttribute('aria-pressed', 'true');
	await endUtterance(page);
	expect(await said(page)).toEqual(SAID.slice(0, 2));
	expect((await speech(page)).cancels).toBe(0);

	// another thread (the same page component): stopped, in the same document
	await follow(page, other.url);
	await expect(
		page.getByTestId('first-post').getByText('Another thread to land on.')
	).toBeVisible();
	await expect.poll(async () => (await speech(page)).cancels).toBe(1);
	expect((await speech(page)).current).toBeNull();
	expect(await endUtterance(page)).toBe(false);
	await expect(
		page.getByTestId('listen-post').and(page.locator('[aria-pressed="true"]'))
	).toHaveCount(0);

	// another page altogether
	const here = listenIn(page.getByTestId('first-post'));
	await here.click();
	await expect(here).toHaveAttribute('aria-pressed', 'true');
	await follow(page, '/');
	await page.waitForURL((u) => u.pathname === '/');
	await expect.poll(async () => (await speech(page)).cancels).toBe(2);
	expect((await speech(page)).current).toBeNull();
});

test('a translated post is read in the translation’s language, and stops when put back', async ({
	browser
}) => {
	const page = await openPage('member', await newAppPage(browser), 'english');
	await page.addInitScript(fakeTranslator);
	await loginViaUi(page, USERS.dave);
	await page.goto(thread.url);
	await expect(
		page.getByTestId('first-post').getByText('the forum', { exact: true })
	).toBeVisible();
	await loadVoices(page);
	await expect(listenIn(page.getByTestId('first-post'))).toBeVisible();
	// English voices only: the Arabic reply has no Listen, until it shows in English
	const arReply = page.getByTestId('reply-card').filter({ hasText: AR_REPLY });
	await expect(arReply.getByTestId('translate-post')).toBeVisible();
	await expect(listenIn(arReply)).toHaveCount(0);
	await arReply.getByTestId('translate-post').click();
	await expect(arReply.getByText(`EN(${AR_REPLY})`)).toBeVisible();
	const button = listenIn(arReply);
	await button.click();
	await expect(button).toHaveAttribute('aria-pressed', 'true');
	expect((await speech(page)).spoken).toEqual([
		{ text: `EN(${AR_REPLY})`, lang: 'en-US', voice: 'Fake English' }
	]);
	// Show original while it is read: the reading stops (and the Arabic post has no voice)
	await arReply
		.getByTestId('translation-note')
		.getByRole('button', { name: t('translate.show_original') })
		.click();
	await expect(arReply.getByText(AR_REPLY, { exact: true })).toBeVisible();
	await expect.poll(async () => (await speech(page)).cancels).toBe(1);
	await expect(listenIn(arReply)).toHaveCount(0);
});

test('a network voice reads only posts visitors can read; the browser’s own voices read any', async ({
	browser
}) => {
	// only a network voice (it sends the text to the browser's speech service)
	const page = await openPage('network', await newAppPage(browser), 'network');
	await loginViaUi(page, USERS.dave);
	await page.goto(thread.url);
	const first = page.getByTestId('first-post');
	await expect(first.getByText('the forum', { exact: true })).toBeVisible();
	await loadVoices(page);
	// a public post: read by it
	const button = listenIn(first);
	await button.click();
	await expect(button).toHaveAttribute('aria-pressed', 'true');
	expect((await speech(page)).spoken).toEqual([
		{ text: SAID[0], lang: 'en-US', voice: 'Network English' }
	]);
	await button.click();
	await expect(button).toHaveAttribute('aria-pressed', 'false');
	// a members-only post (the voices already in: the same document): not by it
	await follow(page, membersThread.url);
	const members = page.getByTestId('first-post');
	await expect(members.getByText(MEMBERS_BODY)).toBeVisible();
	await expect(listenIn(members)).toHaveCount(0);
	expect((await speech(page)).spoken).toHaveLength(1);

	// with a voice of the browser's own, the members-only post has Listen
	const own = await openPage('own', await newAppPage(browser), 'english');
	await loginViaUi(own, USERS.dave);
	await own.goto(membersThread.url);
	const post = own.getByTestId('first-post');
	await expect(post.getByText(MEMBERS_BODY)).toBeVisible();
	await loadVoices(own);
	await listenIn(post).click();
	await expect(listenIn(post)).toHaveAttribute('aria-pressed', 'true');
	expect((await speech(own)).spoken).toEqual([
		{ text: MEMBERS_BODY, lang: 'en-US', voice: 'Fake English' }
	]);
});

test('no Listen where the browser has no speech synthesis', async ({ browser }) => {
	const page = await openPage('none', await newAppPage(browser), 'none');
	await loginViaUi(page, USERS.dave);
	await page.goto(thread.url);
	await expect(
		page.getByTestId('first-post').getByText('the forum', { exact: true })
	).toBeVisible();
	await expect(page.getByTestId('reply-card').filter({ hasText: AR_REPLY })).toBeVisible();
	expect(await page.evaluate(() => window.speechSynthesis)).toBeUndefined();
	await expect(page.getByTestId('listen-post')).toHaveCount(0);
});

test('every layout’s posts have Listen, and Halqa keeps a read message’s tools shown', async ({
	browser
}) => {
	const page = await openPage('member', await newAppPage(browser), 'all');
	const admin = await globalAdminToken();
	await loginViaUi(page, USERS.dave);
	try {
		for (const layout of ['classic', 'saha', 'jawab', 'halqa'] as LayoutKey[]) {
			await setForumLayout(admin, layout);
			await page.goto(thread.url);
			const post = page.getByTestId('first-post');
			await expect(post.getByText('the forum', { exact: true }), layout).toBeVisible();
			await loadVoices(page);
			const button = listenIn(post);
			const from = (await said(page)).length;
			await button.click();
			await expect(button, layout).toHaveAttribute('aria-pressed', 'true');
			expect((await said(page)).slice(from), layout).toEqual([SAID[0]]);
			await button.click();
			await expect(button, layout).toHaveAttribute('aria-pressed', 'false');
			if (layout === 'halqa') {
				const message = page.getByTestId('reply-card').filter({ hasText: AR_REPLY });
				await message.getByTestId('halqa-bubble').hover();
				const tools = message.getByTestId('halqa-tools');
				await listenIn(tools).click();
				await expect(listenIn(tools)).toHaveAttribute('aria-pressed', 'true');
				// neither hovered nor focused: its tools stay shown while it is read
				await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
				await page.mouse.move(1, 1);
				await expect.poll(() => tools.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
				await listenIn(tools).click();
				await expect(listenIn(tools)).toHaveAttribute('aria-pressed', 'false');
				// stopped: they fade out again once the message is neither hovered nor focused
				await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
				await page.mouse.move(1, 1);
				await expect.poll(() => tools.evaluate((el) => getComputedStyle(el).opacity)).toBe('0');
			}
		}
	} finally {
		await setForumLayout(admin, 'default');
	}
});
