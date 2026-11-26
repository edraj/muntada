import { defineConfig, devices } from '@playwright/test';

// The app under test is the production build served by `vite preview`, talking to the e2e
// suite's own dmart (dev/dmart-e2e.env, port 8484) that global-setup resets and starts.
// Both sit on 127.0.0.1: one host for the page and dmart keeps their cookies same-site, and
// 127.0.0.1:4173 is in the e2e dmart's ALLOWED_CORS_ORIGINS. (`localhost:4173` can resolve to
// [::1]:4173, which other local projects may already be serving.)
const APP_HOST = process.env.E2E_APP_HOST ?? '127.0.0.1';
const APP_PORT = Number(process.env.E2E_APP_PORT ?? 4173);
const APP_URL = `http://${APP_HOST}:${APP_PORT}`;
process.env.E2E_APP_URL = APP_URL;

const chromium = { ...devices['Desktop Chrome'] };

export default defineConfig({
	testDir: 'tests/e2e',
	testMatch: '*.spec.ts',
	globalSetup: './tests/e2e/global-setup.ts',
	// The flows build on each other (the wizard installs the forum, members post, staff act on
	// those posts), so they run one at a time, in project order, against one dmart. The Daftar
	// and side conversations specs need only the installed forum: their tests seed their own
	// data, in any order. The member tags spec runs after those: its final test takes member tags
	// off the forum and puts them back through "Update forum", which no other spec should see
	// half done. The custom roles spec runs after that, on the forum that update left. The Classic
	// spec runs next: it switches the forum's layout (and categories') to Classic and back, which no
	// other spec may see. The Saha spec follows it and does the same with Saha, then the Jawab spec
	// with Jawab (and its helpful kind, which it puts back too). The members-reply levels spec runs
	// last, so no other spec sees its category.
	// The small features spec runs after that: its tests read the forum's lists, and the
	// layouts and categories the specs before it switch (and restore) must not skew them. With
	// E2E_SMALL_ONLY it runs straight after setup, to try it alone.
	// The content features spec (similar threads, members, video embeds, announcement bar,
	// events) follows it; with E2E_CONTENT_ONLY it runs straight after setup. The search engines
	// spec (heads, snapshots) follows that; E2E_SEO_ONLY runs it straight after setup. The Halqa
	// spec runs last: it makes the forum Halqa and puts Default back when it is done; with
	// E2E_HALQA_ONLY it runs straight after setup.
	workers: 1,
	fullyParallel: false,
	retries: 0,
	timeout: 120_000,
	expect: { timeout: 15_000 },
	reporter: [['list'], ['html', { open: 'never' }]],
	use: {
		baseURL: APP_URL,
		trace: 'on',
		screenshot: 'on',
		actionTimeout: 15_000,
		navigationTimeout: 30_000
	},
	webServer: {
		// `npm run preview` with the host added (its script already pins --port, and a repeated
		// --port would reach vite as an array)
		command: `npm run build && npx vite preview --host ${APP_HOST} --port ${APP_PORT} --strictPort`,
		url: APP_URL,
		reuseExistingServer: false,
		timeout: 240_000,
		stdout: 'ignore',
		stderr: 'pipe'
	},
	projects: [
		{ name: 'setup', testMatch: 'setup.spec.ts', use: chromium },
		{ name: 'member', testMatch: 'member.spec.ts', use: chromium, dependencies: ['setup'] },
		{ name: 'staff', testMatch: 'staff.spec.ts', use: chromium, dependencies: ['member'] },
		{ name: 'rtl', testMatch: 'rtl.spec.ts', use: chromium, dependencies: ['staff'] },
		{ name: 'daftar', testMatch: 'daftar.spec.ts', use: chromium, dependencies: ['setup'] },
		{ name: 'sides', testMatch: 'sides.spec.ts', use: chromium, dependencies: ['setup'] },
		{
			name: 'tags',
			testMatch: 'tags.spec.ts',
			use: chromium,
			dependencies: ['rtl', 'daftar', 'sides']
		},
		{ name: 'roles', testMatch: 'roles.spec.ts', use: chromium, dependencies: ['tags'] },
		{ name: 'classic', testMatch: 'classic.spec.ts', use: chromium, dependencies: ['roles'] },
		{ name: 'saha', testMatch: 'saha.spec.ts', use: chromium, dependencies: ['classic'] },
		{ name: 'jawab', testMatch: 'jawab.spec.ts', use: chromium, dependencies: ['saha'] },
		{
			name: 'replylevels',
			testMatch: 'replylevels.spec.ts',
			use: chromium,
			dependencies: ['jawab']
		},
		{
			name: 'small',
			testMatch: 'small.spec.ts',
			use: chromium,
			dependencies: process.env.E2E_SMALL_ONLY ? ['setup'] : ['replylevels']
		},
		{
			name: 'content',
			testMatch: 'content.spec.ts',
			use: chromium,
			dependencies: process.env.E2E_CONTENT_ONLY ? ['setup'] : ['small']
		},
		{
			name: 'seo',
			testMatch: 'seo.spec.ts',
			use: chromium,
			dependencies: process.env.E2E_SEO_ONLY ? ['setup'] : ['content']
		},
		{
			name: 'halqa',
			testMatch: 'halqa.spec.ts',
			use: chromium,
			dependencies: process.env.E2E_HALQA_ONLY ? ['setup'] : ['seo']
		},
		// The moderation features (log and notes, warnings and suspensions, the approval queue):
		// last, since their tests change who may post. With E2E_MODERATION_ONLY it runs straight
		// after setup, to try it alone.
		{
			name: 'moderation2',
			testMatch: 'moderation2.spec.ts',
			use: chromium,
			dependencies: process.env.E2E_MODERATION_ONLY ? ['setup'] : ['halqa']
		}
	]
});
