// The content features, end to end, one describe per feature: similar threads, the members page,
// video embeds, the announcement bar and events. Carol and Dave are registered once (beforeAll);
// every test seeds its own threads (titles unique to the run) and restores anything it changes,
// so the tests pass in any order.
import { readFile } from 'node:fs/promises';
import type { Browser, Page } from '@playwright/test';
import type { LayoutKey } from '../../src/lib/layouts/keys';
import {
	apiCreate,
	apiRequest,
	apiToken,
	captureOnFailure,
	content,
	DMART_URL,
	ensureMember,
	expect,
	freshPublicMinute,
	globalAdminToken,
	loginViaUi,
	newAppPage,
	seedThread,
	setForumLayout,
	SPACE,
	t,
	test,
	USERS
} from './fixtures';

/** Makes this run's titles unique (the e2e dmart outlives a single test). */
const RUN = Date.now().toString(36);
/** RUN in letters only (a search word with a digit is never looked for). */
const WORD = RUN.replace(/\d/g, (d) => 'abcdefghij'[Number(d)]);

/** Pages opened by the running test: captured when it fails, then closed. */
let opened: Record<string, Page> = {};

/**
 * dmart answers at most 600 /public requests a minute from one address (its
 * PUBLIC_RATE_LIMIT_PER_MINUTE), then 429, and every page here comes from the same address. A new
 * page waits until the last minute's /public requests of this spec's pages are under
 * PUBLIC_BUDGET, which leaves room for what a test then loads.
 */
const PUBLIC_BUDGET = 300;
const publicAt: number[] = [];

async function publicRoom(): Promise<void> {
	for (;;) {
		const now = Date.now();
		while (publicAt.length && now - publicAt[0] >= 60_000) publicAt.shift();
		if (publicAt.length < PUBLIC_BUDGET) return;
		await new Promise((r) => setTimeout(r, 60_000 - (now - publicAt[0]) + 50));
	}
}

async function openPage(
	browser: Browser,
	name: string,
	opts: Parameters<typeof newAppPage>[1] = {}
): Promise<Page> {
	await publicRoom();
	const page = await newAppPage(browser, opts);
	page.on('request', (r) => {
		if (new URL(r.url()).pathname.startsWith('/public/')) publicAt.push(Date.now());
	});
	opened[name] = page;
	return page;
}

test.beforeAll(async ({ browser }, testInfo) => {
	await ensureMember(browser, USERS.carol);
	await ensureMember(browser, USERS.dave);
	// after the other projects (not when run alone), start on a /public minute of our own
	if (!process.env.E2E_CONTENT_ONLY) await freshPublicMinute(testInfo);
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, opened);
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
});

test.describe('similar threads', () => {
	test('typing a title lists threads like it, each opening in a new tab', async ({ browser }) => {
		const word = `quince${WORD}`;
		const seeded = await seedThread(await apiToken(USERS.dave), {
			title: `Poaching ${word} slowly in syrup`
		});

		const page = await openPage(browser, 'carol');
		await loginViaUi(page, USERS.carol);
		await page.goto('/new?category=general');
		const title = page.getByLabel(t('post.title'), { exact: true });
		const box = page.getByTestId('similar-threads');

		// under 3 words and 12 characters: nothing is looked up
		await title.fill('Quince jam');
		await page.waitForTimeout(900);
		await expect(box).toHaveCount(0);

		await title.fill(`How long to poach ${word}`);
		await expect(box).toBeVisible();
		await expect(box.getByRole('heading', { name: t('similar.heading') })).toBeVisible();
		const link = box.getByRole('link', { name: new RegExp(seeded.title) });
		await expect(link).toHaveAttribute('href', seeded.url);
		await expect(link).toHaveAttribute('target', '_blank');

		// a title nothing matches: the box goes away
		await title.fill(`Xylophonic zebrawood ${WORD}q quixotry`);
		await expect(box).toHaveCount(0);
	});
});

test.describe('members page', () => {
	test('a visitor is asked to sign in; a member finds members by name and sorts them', async ({
		browser
	}) => {
		const visitor = await openPage(browser, 'visitor');
		await visitor.goto('/members');
		await expect(visitor.getByRole('heading', { name: t('members.signed_out') })).toBeVisible();
		await expect(visitor.getByRole('link', { name: t('common.sign_in') }).last()).toBeVisible();
		await expect(visitor.getByTestId('member-row')).toHaveCount(0);
		await expect(visitor.getByTestId('nav-members')).toHaveCount(0);

		const page = await openPage(browser, 'carol');
		await loginViaUi(page, USERS.carol);
		await page.getByTestId('nav-members').click();
		await page.waitForURL('**/members');
		await expect(page.getByRole('heading', { name: t('members.title') })).toBeVisible();
		await expect(page.getByTestId('nav-members')).toHaveAttribute('aria-current', 'page');
		const rows = page.getByTestId('member-row');
		await expect(rows.filter({ hasText: USERS.dave.displayname })).toHaveCount(1);
		await expect(rows.filter({ hasText: USERS.carol.displayname })).toHaveCount(1);

		await page.getByLabel(t('members.search_label')).fill(USERS.dave.displayname.toUpperCase());
		await expect(rows).toHaveCount(1);
		const dave = rows.first();
		await expect(dave).toContainText(`@${USERS.dave.username}`);
		await expect(dave.getByRole('link', { name: USERS.dave.displayname })).toHaveAttribute(
			'href',
			`/u/${USERS.dave.username}`
		);
		await expect(dave).toContainText(t('members.joined', { date: '' }).trim());

		// the global admin that installed the forum has a profile (the installer's), but holds no
		// forum role: the directory never lists it
		const own = await fetch(`${DMART_URL}/public/entry/content/${SPACE}/profiles/dmart/profile`);
		expect(own.ok).toBe(true);
		await page.getByLabel(t('members.search_label')).fill('dmart');
		await expect(page.getByText(t('members.no_match'))).toBeVisible();
		await expect(rows).toHaveCount(0);

		// by name: Carol E2E comes before Dave E2E
		await page.getByLabel(t('members.search_label')).fill('E2E');
		await page.getByLabel(t('members.sort_label')).selectOption('name');
		await expect(rows.filter({ hasText: USERS.carol.displayname })).toHaveCount(1);
		await expect(rows.filter({ hasText: USERS.dave.displayname })).toHaveCount(1);
		const names = await rows.locator('a:not([aria-hidden])').allInnerTexts();
		expect(names.indexOf(USERS.carol.displayname)).toBeGreaterThanOrEqual(0);
		expect(names.indexOf(USERS.carol.displayname)).toBeLessThan(
			names.indexOf(USERS.dave.displayname)
		);
	});

	test('every layout links to Members from its nav', async ({ browser }) => {
		const admin = await globalAdminToken();
		const page = await openPage(browser, 'carol');
		await loginViaUi(page, USERS.carol);
		try {
			for (const layout of ['classic', 'saha', 'jawab'] as LayoutKey[]) {
				await setForumLayout(admin, layout);
				await page.goto('/');
				const link = page.getByTestId('nav-members').first();
				await expect(link, `${layout} links to Members`).toBeVisible();
				await link.click();
				await page.waitForURL('**/members');
				await expect(page.getByTestId('members-list')).toBeVisible();
			}
		} finally {
			await setForumLayout(admin, 'default');
		}
		// Default's phone list switcher
		await page.setViewportSize({ width: 390, height: 800 });
		await page.goto('/');
		await page.getByTestId('list-switcher').click();
		await page.getByRole('menuitem', { name: t('members.nav') }).click();
		await page.waitForURL('**/members');
	});
});

test.describe('video embeds', () => {
	test('a bare video link alone on its line is a card that loads nothing until Play', async ({
		browser
	}) => {
		const id = 'aqz-KE-bpKQ';
		const seeded = await seedThread(await apiToken(USERS.dave), {
			title: `Video night ${RUN}`,
			body: `Tonight:\nhttps://www.youtube.com/watch?v=${id}&t=1m5s\nand also https://vimeo.com/76979871 in a sentence.\n\n<iframe src="https://www.youtube-nocookie.com/embed/${id}"></iframe>`
		});

		const page = await openPage(browser, 'visitor');
		const provider: string[] = [];
		await page.route(/youtube|youtu\.be|ytimg|vimeo/, (route) => {
			provider.push(route.request().url());
			return route.fulfill({
				contentType: 'text/html',
				body: '<!doctype html><title>player</title>'
			});
		});
		await page.goto(seeded.url);
		const card = page.locator('[data-video-embed="youtube"]');
		await expect(card).toBeVisible();
		await expect(card).toContainText('YouTube');
		await expect(card.getByRole('link')).toHaveAttribute(
			'href',
			`https://www.youtube.com/watch?v=${id}&t=1m5s`
		);
		// the link in a sentence stays a link, and the author's own iframe is gone
		await expect(page.locator('[data-video-embed="vimeo"]')).toHaveCount(0);
		await expect(page.getByRole('link', { name: 'https://vimeo.com/76979871' })).toBeVisible();
		await expect(page.locator('iframe')).toHaveCount(0);
		expect(provider, 'nothing is fetched from the provider before Play').toEqual([]);

		await card.getByRole('button', { name: t('embeds.play') }).click();
		const player = card.locator('iframe');
		await expect(player).toHaveAttribute(
			'src',
			`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&start=65`
		);
		await expect(player).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
		await expect.poll(() => provider.length).toBeGreaterThan(0);
		expect(provider.every((u) => u.startsWith('https://www.youtube-nocookie.com/embed/'))).toBe(
			true
		);
	});
});

/** Sets the stored announcement (a light update of the settings: the rest stays). */
async function setAnnouncement(token: string, announcement: unknown): Promise<void> {
	const r = await apiRequest(token, 'update', [
		{
			resource_type: 'content',
			subpath: 'settings',
			shortname: 'forum',
			attributes: { payload: { content_type: 'json', body: { announcement } } }
		}
	]);
	expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
}

test.describe('announcement bar', () => {
	test('the admin writes one; readers see it above every layout, dismiss it, and see an edit again', async ({
		browser
	}) => {
		const root = await globalAdminToken();
		const text = `Maintenance **tonight** ${RUN}`;
		try {
			const admin = await openPage(browser, 'admin');
			await loginViaUi(admin, USERS.admin);
			await admin.goto('/admin/settings');
			const card = admin.getByTestId('announcement-card');
			await expect(card.getByText(t('announcement.admin_title'), { exact: true })).toBeVisible();
			await card.getByLabel(t('announcement.text')).fill(text);
			await card.getByLabel(t('announcement.tone')).selectOption('warning');
			await card.getByRole('switch', { name: t('announcement.on') }).click();
			const preview = card.getByTestId('announcement-preview');
			await expect(preview.locator('strong')).toHaveText('tonight');
			await card.getByRole('button', { name: t('announcement.save') }).click();
			await expect(admin.getByText(t('announcement.saved'))).toBeVisible();
			// the back office itself has no bar
			await expect(admin.getByTestId('announcement-bar')).toHaveCount(0);

			const visitor = await openPage(browser, 'visitor');
			await visitor.goto('/');
			const bar = visitor.getByTestId('announcement-bar');
			await expect(bar).toBeVisible();
			await expect(bar).toHaveAttribute('data-tone', 'warning');
			await expect(bar.locator('strong')).toHaveText('tonight');
			// Default's rail starts under the bar, which sits at the top of the page
			const barBox = (await bar.boundingBox())!;
			const railBox = (await visitor.getByTestId('rail').boundingBox())!;
			expect(barBox.y).toBe(0);
			expect(Math.abs(railBox.y - (barBox.y + barBox.height))).toBeLessThanOrEqual(1);

			for (const layout of ['classic', 'saha', 'jawab'] as LayoutKey[]) {
				await setForumLayout(root, layout);
				await visitor.goto('/');
				await expect(bar, layout).toBeVisible();
				expect((await bar.boundingBox())!.y, layout).toBe(0);
			}
			await setForumLayout(root, 'default');

			// dismissed: gone, and still gone after a reload
			await visitor.goto('/');
			await bar.getByRole('button', { name: t('announcement.dismiss') }).click();
			await expect(bar).toHaveCount(0);
			await visitor.reload();
			await expect(visitor.getByTestId('rail')).toBeVisible();
			await expect(bar).toHaveCount(0);

			// an edited text shows again; members only hides it from visitors
			await setAnnouncement(root, {
				on: true,
				text: `${text} (updated)`,
				tone: 'info',
				audience: 'everyone'
			});
			await visitor.reload();
			await expect(bar).toContainText('(updated)');
			await setAnnouncement(root, {
				on: true,
				text: `${text} (members)`,
				tone: 'success',
				audience: 'members'
			});
			await visitor.reload();
			await expect(visitor.getByTestId('rail')).toBeVisible();
			await expect(bar).toHaveCount(0);
			const carol = await openPage(browser, 'carol', { locale: 'ar' });
			await loginViaUi(carol, USERS.carol, 'ar');
			await expect(carol.getByTestId('announcement-bar')).toContainText('(members)');

			// past its end: hidden for everyone
			await setAnnouncement(root, {
				on: true,
				text: `${text} (ended)`,
				tone: 'info',
				audience: 'everyone',
				ends_at: Date.now() - 60_000
			});
			await visitor.reload();
			await expect(visitor.getByTestId('rail')).toBeVisible();
			await expect(bar).toHaveCount(0);
		} finally {
			await setForumLayout(root, 'default');
			await setAnnouncement(root, null);
		}
	});
});

/** A datetime-local value `days` from now at 18:30, in the browser's (and this process's) zone. */
function localInput(days: number): { value: string; ms: number } {
	const d = new Date(Date.now() + days * 86_400_000);
	d.setHours(18, 30, 0, 0);
	const p = (n: number) => String(n).padStart(2, '0');
	return {
		value: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`,
		ms: d.getTime()
	};
}

test.describe('events', () => {
	test('a member posts a thread with an event, answers it, adds it to a calendar and finds it on /events', async ({
		browser
	}) => {
		const title = `Bread night ${RUN}`;
		const start = localInput(2);
		const carol = await openPage(browser, 'carol');
		await loginViaUi(carol, USERS.carol);
		await carol.goto('/new?category=general');
		await carol.getByLabel(t('post.title'), { exact: true }).fill(title);
		await carol.getByRole('textbox', { name: t('post.body'), exact: true }).fill('Bring a loaf.');
		await carol.getByRole('button', { name: t('events.add') }).click();
		const editor = carol.getByTestId('event-editor');
		await editor.getByLabel(t('events.start')).fill(start.value);
		await editor.getByLabel(t('events.location')).fill('Hall A');
		await editor.getByLabel(t('events.link')).fill('https://meet.example/bread');
		await carol.getByRole('button', { name: t('post.create_submit') }).click();
		await carol.waitForURL(/\/t\/general\//);
		const url = new URL(carol.url()).pathname;

		const card = carol.getByTestId('event-card');
		await expect(card).toBeVisible();
		await expect(card).toHaveAttribute('data-status', 'upcoming');
		await expect(card.getByTestId('event-location')).toHaveText('Hall A');
		await expect(card.getByRole('link', { name: 'https://meet.example/bread' })).toHaveAttribute(
			'rel',
			'nofollow noopener noreferrer'
		);

		// RSVP: Going, then Maybe, then taken back
		const going = card.getByTestId('rsvp-going');
		const maybe = card.getByTestId('rsvp-maybe');
		await going.click();
		await expect(going).toHaveAttribute('aria-pressed', 'true');
		await expect(going).toContainText('1');
		await expect(card.getByTestId('event-going')).toContainText(USERS.carol.displayname);
		await maybe.click();
		await expect(maybe).toHaveAttribute('aria-pressed', 'true');
		await expect(going).toContainText('0');
		await expect(maybe).toContainText('1');
		await maybe.click();
		await expect(maybe).toHaveAttribute('aria-pressed', 'false');
		await expect(maybe).toContainText('0');
		await going.click();
		await expect(going).toContainText('1');

		// Add to calendar: an .ics file, and a Google Calendar link
		const [download] = await Promise.all([
			carol.waitForEvent('download'),
			card.getByTestId('event-ics').click()
		]);
		const ics = await readFile((await download.path())!, 'utf8');
		expect(ics).toContain(`SUMMARY:${title}`);
		expect(ics).toContain(
			`DTSTART:${new Date(start.ms)
				.toISOString()
				.replace(/[-:]/g, '')
				.replace(/\.\d{3}/, '')}`
		);
		expect(ics).toContain('LOCATION:Hall A');
		const google = new URL((await card.getByTestId('event-google').getAttribute('href'))!);
		expect(google.hostname).toBe('calendar.google.com');
		expect(google.searchParams.get('text')).toBe(title);

		// the author edits the place
		await card.getByTestId('event-edit').click();
		await card.getByLabel(t('events.location')).fill('Hall B');
		await card.getByRole('button', { name: t('events.save') }).click();
		await expect(card.getByTestId('event-location')).toHaveText('Hall B');

		// a visitor sees the counts, not the buttons; the list badge; the Events page
		const visitor = await openPage(browser, 'visitor');
		await visitor.goto(url);
		const vcard = visitor.getByTestId('event-card');
		await expect(vcard.getByTestId('rsvp-going')).toContainText('1');
		await expect(vcard.getByRole('button', { name: t('events.going') })).toHaveCount(0);
		await expect(vcard.getByRole('link', { name: t('events.sign_in_to_answer') })).toBeVisible();
		await visitor.goto('/');
		const row = visitor.getByTestId('thread-row').filter({ hasText: title });
		await expect(row.getByTestId('event-badge')).toBeVisible();
		await visitor.getByTestId('nav-events').first().click();
		await visitor.waitForURL('**/events');
		await expect(visitor.getByTestId('event-row').filter({ hasText: title })).toBeVisible();
	});

	test('past events sit under Past, and every layout shows the badge and the card', async ({
		browser
	}) => {
		const dave = await apiToken(USERS.dave);
		const title = `Last week’s supper ${RUN}`;
		const startMs = Date.now() - 7 * 86_400_000;
		const [rec] = await apiCreate(dave, [
			content('c/pub/general', 'auto', 'thread_discussion', {
				title,
				body: 'It was good.',
				tags: [],
				deleted: false,
				accepted_reply: null,
				poll: null,
				fields: {},
				event: { start: startMs, tz: 'UTC', location: 'Kitchen', until: startMs + 3_600_000 }
			})
		]);
		const page = await openPage(browser, 'carol');
		await loginViaUi(page, USERS.carol);
		await page.goto('/events');
		await expect(page.getByTestId('event-row').filter({ hasText: title })).toHaveCount(0);
		await page.getByTestId('events-tab-past').click();
		await expect(page.getByTestId('event-row').filter({ hasText: title })).toBeVisible();
		await page.goto(`/t/general/${rec.shortname}`);
		const card = page.getByTestId('event-card');
		await expect(card).toHaveAttribute('data-status', 'ended');
		await expect(card.getByText(t('events.rsvp_closed'))).toBeVisible();
		await expect(card.getByRole('button', { name: t('events.going') })).toHaveCount(0);

		const root = await globalAdminToken();
		try {
			for (const layout of ['classic', 'saha', 'jawab'] as LayoutKey[]) {
				await setForumLayout(root, layout);
				await page.goto('/');
				await expect(page.getByTestId('event-badge').first(), layout).toBeVisible();
				await expect(page.getByTestId('nav-events').first(), layout).toBeVisible();
				await page.goto(`/t/general/${rec.shortname}`);
				await expect(page.getByTestId('event-card'), layout).toBeVisible();
			}
		} finally {
			await setForumLayout(root, 'default');
		}
	});
});
