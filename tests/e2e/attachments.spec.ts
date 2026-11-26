// File attachments and voice notes (round 3, feature 7), end to end: the admin turns files on in
// Settings (dmart's own upload limit shown); a member attaches a PDF and a text file to a reply
// (an HTML page, an SVG and a page renamed .pdf are refused), and the reply shows a card for each,
// whose Download saves the file under its own name; the member records a voice note with the
// browser's fake microphone, listens to it, attaches it, and the reply plays it; the cards show
// in every layout, in Arabic (right to left) and to a visitor; "trusted members and staff" takes
// Attach file away from a plain member, and turning files off takes it from everyone. The spec
// puts back what it changes (files off, Default layout). Its own member and thread.
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {
	APP_URL,
	apiQuery,
	apiRequest,
	apiToken,
	captureOnFailure,
	ensureMember,
	expect,
	freshPublicMinute,
	loginViaUi,
	newAppContext,
	seedThread,
	setForumLayout,
	t,
	test,
	USERS,
	type AppContextOptions,
	type SeededThread,
	type User
} from './fixtures';

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const MEMBER: User = {
	username: 'e2e_filer',
	email: 'e2e_filer@e2e.test',
	displayname: 'Filer E2E'
};

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const TEXT = Buffer.from('Meeting notes\nملاحظات الاجتماع\n');
const HTML = Buffer.from('<!doctype html><script>alert(document.domain)</script>');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

let admin = '';
let thread: SeededThread;
let opened: Record<string, Page> = {};
let contexts: BrowserContext[] = [];

async function openPage(browser: Browser, name: string, opts: AppContextOptions = {}) {
	const context = await newAppContext(browser, opts);
	contexts.push(context);
	await context.grantPermissions(['microphone'], { origin: APP_URL });
	const page = await context.newPage();
	opened[name] = page;
	return page;
}

async function signedIn(browser: Browser, user: User, opts: AppContextOptions = {}) {
	const page = await openPage(browser, user.username, opts);
	await loginViaUi(page, user, opts.locale);
	return page;
}

const toast = (page: Page, text: string) =>
	page.locator('[data-sonner-toast]').filter({ hasText: text }).first();

/** The stored `features.files`. */
async function storedFiles(): Promise<Record<string, unknown> | undefined> {
	const r = await apiQuery(admin, {
		type: 'search',
		subpath: 'settings',
		filter_shortnames: ['forum'],
		retrieve_json_payload: true,
		limit: 1
	});
	const rec = (
		r.records as { attributes: { payload: { body: { features: Record<string, unknown> } } } }[]
	)[0];
	return rec.attributes.payload.body.features.files as Record<string, unknown> | undefined;
}

/** A light update of the stored `features.files` (null takes it out). */
async function setFiles(files: Record<string, unknown> | null): Promise<void> {
	const r = await apiRequest(admin, 'update', [
		{
			resource_type: 'content',
			subpath: 'settings',
			shortname: 'forum',
			attributes: { payload: { content_type: 'json', body: { features: { files } } } }
		}
	]);
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
}

/** Opens the thread's reply composer and returns it. */
async function composer(page: Page) {
	await page.goto(thread.url);
	const box = page.getByRole('region', { name: t('post.reply_composer') });
	await box.getByRole('button', { name: t('post.reply_placeholder') }).click();
	await expect(
		box.getByRole('textbox', { name: t('post.reply_label'), exact: true })
	).toBeVisible();
	return box;
}

/** The reply whose text holds `text`. */
const replyWith = (page: Page, text: string) =>
	page.getByTestId('reply-card').filter({ hasText: text });

test.beforeAll(async ({ browser }) => {
	admin = await apiToken(USERS.admin);
	await ensureMember(browser, MEMBER);
	thread = await seedThread(admin, { title: `Files ${RUN}`, body: `Files thread ${RUN}.` });
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const c of contexts) await c.close().catch(() => {});
	opened = {};
	contexts = [];
});

test.afterAll(async () => {
	await setFiles({
		on: false,
		kinds: ['pdf', 'office', 'text', 'zip', 'audio'],
		max_mb: 10,
		who: 'members'
	});
	await setForumLayout(admin, 'default');
});

test('the admin turns file attachments on, with dmart’s own limit shown', async ({ adminPage }) => {
	await adminPage.goto('/admin/settings');
	const block = adminPage.getByTestId('files-settings');
	const on = block.getByRole('switch', { name: t('attachfiles.feature_label'), exact: true });
	await expect(on).toBeEnabled();
	await expect(on).not.toBeChecked();
	await on.click();
	for (const kind of ['pdf', 'office', 'text', 'zip', 'audio'])
		await expect(block.getByText(t(`attachfiles.kind_${kind}`), { exact: true })).toBeVisible();
	await expect(block.getByTestId('files-limit')).toHaveText(
		t('attachfiles.max_mb_limit', { max: 50 })
	);
	const size = block.getByRole('spinbutton', { name: t('attachfiles.max_mb'), exact: true });
	await size.fill('60');
	await adminPage.getByRole('button', { name: t('customize.save'), exact: true }).click();
	await expect(adminPage.getByText(t('attachfiles.err_max_mb'))).toBeVisible();
	await size.fill('5');
	await block.getByRole('radio', { name: t('attachfiles.who_members'), exact: true }).check();
	await adminPage.getByRole('button', { name: t('customize.save'), exact: true }).click();
	await expect(toast(adminPage, t('customize.settings_saved'))).toBeVisible();
	expect(await storedFiles()).toEqual({
		on: true,
		kinds: ['pdf', 'office', 'text', 'zip', 'audio'],
		max_mb: 5,
		who: 'members'
	});
});

test('a member attaches files to a reply; refused kinds are said; Download keeps the name', async ({
	browser
}) => {
	const page = await signedIn(browser, MEMBER);
	const box = await composer(page);
	const text = `Here are the files (${RUN}).`;
	await box.getByRole('textbox', { name: t('post.reply_label'), exact: true }).fill(text);
	const attach = box.getByRole('button', { name: t('attachfiles.editor_attach'), exact: true });
	await expect(box.getByText(/^Files: PDF, DOC, DOCX/)).toBeVisible();

	const chooser = page.waitForEvent('filechooser');
	await attach.click();
	await (
		await chooser
	).setFiles([
		{ name: 'Report Q3.pdf', mimeType: 'application/pdf', buffer: PDF },
		{ name: 'notes.txt', mimeType: 'text/plain', buffer: TEXT },
		{ name: 'page.html', mimeType: 'text/html', buffer: HTML },
		{ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: SVG },
		{ name: 'fake.pdf', mimeType: 'application/pdf', buffer: HTML }
	]);
	await expect(toast(page, t('attachfiles.err_refused', { name: 'page.html' }))).toBeVisible();
	await expect(toast(page, t('attachfiles.err_refused', { name: 'logo.svg' }))).toBeVisible();
	await expect(toast(page, t('attachfiles.err_mismatch', { name: 'fake.pdf' }))).toBeVisible();
	const queued = box.getByTestId('queued-file');
	await expect(queued).toHaveCount(2);
	await expect(queued.nth(0)).toContainText('Report Q3.pdf');
	await expect(queued.nth(1)).toContainText('notes.txt');

	await box.getByRole('button', { name: t('post.reply_submit'), exact: true }).click();
	await expect(toast(page, t('post.reply_posted'))).toBeVisible();

	const reply = replyWith(page, text);
	const cards = reply.getByTestId('file-card');
	await expect(cards).toHaveCount(2);
	await expect(cards.nth(0).getByTestId('file-name')).toHaveText('Report Q3.pdf');
	await expect(cards.nth(0).getByTestId('file-meta')).toContainText(t('attachfiles.type_pdf'));
	await expect(cards.nth(1).getByTestId('file-name')).toHaveText('notes.txt');

	const download = page.waitForEvent('download');
	await cards
		.nth(0)
		.getByRole('button', { name: t('attachfiles.download_named', { name: 'Report Q3.pdf' }) })
		.click();
	const saved = await download;
	expect(saved.suggestedFilename()).toBe('Report Q3.pdf');
	expect(readFileSync((await saved.path())!).toString()).toBe(PDF.toString());
});

test('a member records a voice note, listens, attaches it, and the reply plays it', async ({
	browser
}) => {
	const page = await signedIn(browser, MEMBER);
	const box = await composer(page);
	const text = `A voice note (${RUN}).`;
	await box.getByRole('textbox', { name: t('post.reply_label'), exact: true }).fill(text);
	await box.getByRole('button', { name: t('attachfiles.editor_record'), exact: true }).click();
	const rec = box.getByTestId('voice-recorder');
	await rec.getByRole('button', { name: t('attachfiles.record_start') }).click();
	await expect(rec.getByTestId('voice-timer')).toBeVisible();
	await expect(rec.getByTestId('voice-timer')).toContainText('0:02');
	await rec.getByRole('button', { name: t('attachfiles.record_stop') }).click();
	await expect(rec.getByTestId('voice-preview')).toBeVisible();
	await rec.getByRole('button', { name: t('attachfiles.record_attach') }).click();
	await expect(box.getByTestId('voice-recorder')).toHaveCount(0);
	await expect(box.getByTestId('queued-file')).toContainText(t('attachfiles.voice_note'));

	await box.getByRole('button', { name: t('post.reply_submit'), exact: true }).click();
	await expect(toast(page, t('post.reply_posted'))).toBeVisible();
	const card = replyWith(page, text).getByTestId('file-card');
	await expect(card).toHaveAttribute('data-file-kind', 'voice');
	await expect(card.getByTestId('file-name')).toHaveText(t('attachfiles.voice_note'));
	const player = card.getByTestId('file-player');
	await expect(player).toHaveAttribute(
		'src',
		/\/managed\/payload\/media\/montada\/.+\.(webm|ogg|m4a)$/
	);
	// it loads from dmart and can play (MediaRecorder's WebM states no duration: not asserted)
	const state = await player.evaluate(
		(a: HTMLAudioElement) =>
			new Promise<string>((resolve) => {
				if (a.readyState >= 1) return resolve('ok');
				a.addEventListener('loadedmetadata', () => resolve('ok'), { once: true });
				a.addEventListener('error', () => resolve(`error ${a.error?.code}`), { once: true });
				a.load();
			})
	);
	expect(state).toBe('ok');
});

test('the cards show in every layout, in Arabic, and to a visitor', async ({
	browser
}, testInfo) => {
	const page = await signedIn(browser, MEMBER);
	// the latest reply, the voice note, in each layout (Saha folds the earlier replies away)
	const voice = page.locator('[data-testid="file-card"][data-file-kind="voice"]');
	try {
		for (const layout of ['classic', 'saha', 'jawab', 'halqa'] as const) {
			await setForumLayout(admin, layout);
			await page.goto(thread.url);
			await expect(voice, layout).toBeVisible();
			await expect(voice.getByTestId('file-player'), layout).toBeVisible();
			await expect(
				voice.getByRole('button', {
					name: t('attachfiles.download_named', { name: t('attachfiles.voice_note') })
				}),
				layout
			).toBeVisible();
		}
	} finally {
		await setForumLayout(admin, 'default');
	}
	await page.goto(thread.url);
	await expect(page.getByTestId('file-card')).toHaveCount(3);

	const ar = await signedIn(browser, MEMBER, { locale: 'ar' });
	await ar.goto(thread.url);
	const card = ar.getByTestId('file-card').filter({ hasText: 'Report Q3.pdf' });
	await expect(
		card.getByRole('button', {
			name: t('attachfiles.download_named', { name: 'Report Q3.pdf' }, 'ar')
		})
	).toBeVisible();
	await expect(card.getByTestId('file-meta')).toContainText(t('attachfiles.type_pdf', {}, 'ar'));
	expect(await ar.evaluate(() => document.documentElement.dir)).toBe('rtl');

	await freshPublicMinute(testInfo);
	const visitor = await openPage(browser, 'visitor');
	await visitor.goto(thread.url);
	await expect(visitor.getByTestId('file-card')).toHaveCount(3);
	await expect(visitor.getByTestId('file-player')).toHaveAttribute(
		'src',
		/\/public\/payload\/media\//
	);
});

test('trusted-only takes Attach file from a plain member; off takes it from everyone', async ({
	browser,
	adminPage
}) => {
	await setFiles({ on: true, kinds: ['pdf'], max_mb: 5, who: 'trusted' });
	const page = await signedIn(browser, MEMBER);
	const box = await composer(page);
	await expect(
		box.getByRole('button', { name: t('attachfiles.editor_attach'), exact: true })
	).toHaveCount(0);
	await expect(
		box.getByRole('button', { name: t('attachfiles.editor_record'), exact: true })
	).toHaveCount(0);
	// staff still attach (and with audio not allowed, there is no recorder)
	const staff = await composer(adminPage);
	await expect(
		staff.getByRole('button', { name: t('attachfiles.editor_attach'), exact: true })
	).toBeVisible();
	await expect(
		staff.getByRole('button', { name: t('attachfiles.editor_record'), exact: true })
	).toHaveCount(0);

	await setFiles({ on: false, kinds: ['pdf'], max_mb: 5, who: 'members' });
	const off = await composer(adminPage);
	await expect(
		off.getByRole('button', { name: t('attachfiles.editor_attach'), exact: true })
	).toHaveCount(0);
});
