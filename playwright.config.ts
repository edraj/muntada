import { defineConfig, devices, type Project } from '@playwright/test';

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

// The plugin-on run (E2E_PLUGINS=1): global-setup installs Montada's dmart plugins
// (plugins/install.sh) into an isolated HOME and starts the e2e dmart with it. Its own chain:
// the setup spec (whose wizard then turns follow alerts on), then the specs that need the
// plugins, each appended here. It replaces the usual chain below, which runs without plugins.
const PLUGIN_PROJECTS = [
	{ name: 'setup', testMatch: 'setup.spec.ts', use: chromium },
	{ name: 'follow', testMatch: 'follow.spec.ts', use: chromium, dependencies: ['setup'] },
	// New-thread alerts for followed categories and tags (round 2): its own members and category.
	{
		name: 'followtopics_alerts',
		testMatch: 'followtopics-alerts.spec.ts',
		use: chromium,
		dependencies: ['follow']
	},
	// Search alerts (round 3): its own members and category; a category follower too
	{
		name: 'searchalerts',
		testMatch: 'searchalerts.spec.ts',
		use: chromium,
		dependencies: ['follow']
	},
	// Phone notifications: the switch, a subscription (stubbed) and a real message from montada_push
	{ name: 'push', testMatch: 'push.spec.ts', use: chromium, dependencies: ['setup'] },
	// Notification settings' quiet hours with montada_push (round 3): a member of its own
	{ name: 'notifyprefs', testMatch: 'notifyprefs.spec.ts', use: chromium, dependencies: ['setup'] },
	// Invite links with montada_signup: after follow, whose members sign up in the open (it changes
	// the sign-up mode, and puts `open` back)
	{
		name: 'invitesplugin',
		testMatch: 'invitesplugin.spec.ts',
		use: chromium,
		dependencies: ['follow']
	},
	// Auto-moderation (round 3) with montada_automod: sets rules and empties them again
	{ name: 'automod', testMatch: 'automod.spec.ts', use: chromium, dependencies: ['setup'] },
	// Slow mode (round 3) with montada_guard: a category of its own
	{ name: 'slowmode', testMatch: 'slowmode.spec.ts', use: chromium, dependencies: ['setup'] },
	// Link previews (round 3) with montada_api: the composer's cards, the stored card in every
	// layout (it switches the general category's layout and puts it back), the admin's switch
	{
		name: 'linkpreviews',
		testMatch: 'linkpreviews.spec.ts',
		use: chromium,
		dependencies: ['follow']
	},
	// installs montada_jobs's password once the forum exists, and restarts dmart: last
	{
		name: 'scheduled',
		testMatch: 'scheduled.spec.ts',
		use: chromium,
		dependencies: ['linkpreviews']
	}
];

/**
 * Round 2's specs. Each needs only the installed forum and puts back what it changes, but run
 * beside the chain below (each straight after setup) they changed what its specs read, and their
 * pages shared dmart's /public minute (PUBLIC_RATE_LIMIT_PER_MINUTE a minute per address, see
 * freshPublicMinute) with the chain's: they follow its last spec instead, one after another, in
 * this order (oneAfterAnother). With E2E_ROUND2_ALONE each runs straight after setup, to try one
 * alone: `E2E_ROUND2_ALONE=1 npx playwright test --project=wiki`.
 */
const ROUND2_PROJECTS: Project[] = [
	// Post templates: it makes (and removes) its own categories.
	{ name: 'templates', testMatch: 'templates.spec.ts', use: chromium },
	// Translate a post: a fake browser translator on threads of its own. Its layout test makes the
	// forum each layout and puts Default back.
	{ name: 'translate', testMatch: 'translate.spec.ts', use: chromium },
	// The picture viewer: its own forums (one of them Saha) and threads, removed when it is done;
	// the forum's layout is never changed.
	{ name: 'pictures', testMatch: 'pictures.spec.ts', use: chromium },
	// The Rules and About pages: puts back what it changes (no pages, Default, the forum open), so
	// sign-ups after it see no checkbox.
	{ name: 'forumpages', testMatch: 'forumpages.spec.ts', use: chromium },
	// RSS feeds: the generator's feeds and the app's feed links, with /feed.xml as a route mock; it
	// makes (and removes) its own category.
	{ name: 'feeds', testMatch: 'feeds.spec.ts', use: chromium },
	// Earned ranks: its own member and threads; it switches ranks on (then off again) and the
	// layout to Saha and back.
	{ name: 'ranks', testMatch: 'ranks.spec.ts', use: chromium },
	// Download my data, delete my account: it registers (and deletes) a member of its own.
	{ name: 'yourdata', testMatch: 'yourdata.spec.ts', use: chromium },
	// Math and diagrams: its tests seed their own threads; its Classic test switches the forum's
	// layout and always puts Default back.
	{ name: 'math', testMatch: 'math.spec.ts', use: chromium },
	// Wiki posts: its own two members and threads, in the forum's Default layout.
	{ name: 'wiki', testMatch: 'wiki.spec.ts', use: chromium },
	// Following a category or a tag: its own category (removed when it is done) and Bob's follows
	// and mutes; it switches the forum's layout and puts Default back.
	{ name: 'followtopics', testMatch: 'followtopics.spec.ts', use: chromium },
	// Phone notifications without Montada's plugins: the notifications page offers none. (The
	// plugin-on run, E2E_PLUGINS, runs the same spec's switch and delivery tests.)
	{ name: 'push', testMatch: 'push.spec.ts', use: chromium },
	// Invite links, plugin-off: it registers members of its own, changes the sign-up mode and puts
	// `open` back after each test.
	{ name: 'invites', testMatch: 'invites.spec.ts', use: chromium }
];

/**
 * Round 3's specs: after round 2's last one, one after another, as round 2's (each keeps its own
 * /public minute). With E2E_ROUND3_ALONE each runs straight after setup:
 * `E2E_ROUND3_ALONE=1 npx playwright test --project=missed`.
 */
const ROUND3_PROJECTS: Project[] = [
	// What you missed: its own reader, category and tag (removed when it is done); it switches the
	// forum's layout and puts Default back.
	{ name: 'missed', testMatch: 'missed.spec.ts', use: chromium },
	// The welcome checklist: members of its own; it writes Rules (none again after) and switches
	// the forum's layout (Default put back).
	{ name: 'welcome', testMatch: 'welcome.spec.ts', use: chromium },
	// The activity calendar on profiles: its own members and posts; its layout test switches the
	// forum's layout and puts Default back.
	{ name: 'activity', testMatch: 'activity.spec.ts', use: chromium },
	// Bulk moderation: its own members, categories and threads; it switches the forum's layout and
	// puts Default back.
	{ name: 'bulkmod', testMatch: 'bulkmod.spec.ts', use: chromium },
	// Listen to a post: a fake speech synthesis on threads of its own (a visitor test: it starts on
	// a fresh /public minute). Its layout test makes the forum each layout and puts Default back.
	{ name: 'listen', testMatch: 'listen.spec.ts', use: chromium },
	// Notification settings: a member of its own; its layout test puts Default back, and its
	// "before Update forum" test puts the marker back. (The plugin-on run, E2E_PLUGINS, runs the
	// same spec's quiet-hours test.)
	{ name: 'notifyprefs', testMatch: 'notifyprefs.spec.ts', use: chromium },
	// File attachments and voice notes: its own member and thread; it turns files on (then off
	// again) and switches the forum's layout (putting Default back). Chromium's fake microphone
	// records the voice note.
	{
		name: 'attachments',
		testMatch: 'attachments.spec.ts',
		use: {
			...chromium,
			permissions: ['microphone'],
			launchOptions: {
				args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream']
			}
		}
	},
	// Thread series: its own member, threads and members-only category (removed when it is done);
	// it switches the forum's layout through every layout and puts Default back.
	{ name: 'series', testMatch: 'series.spec.ts', use: chromium },
	// Duplicate questions: its own members and threads; it switches the forum's layout and puts
	// Default back.
	{ name: 'duplicates', testMatch: 'duplicates.spec.ts', use: chromium },
	// Saved replies for staff: its own moderator and member, threads and saved replies;
	// it switches the forum's layout and puts Default back.
	{ name: 'savedreplies', testMatch: 'savedreplies.spec.ts', use: chromium },
	// Auto-close without the plugin: its own category (removed when it is done); it
	// switches the forum's layout and puts Default back.
	{ name: 'autoclose', testMatch: 'autoclose.spec.ts', use: chromium }
];

/**
 * `projects`, each after the one before it and the first after `first` (see ROUND2_PROJECTS);
 * each straight after setup when `alone`.
 */
function oneAfterAnother(
	first: string,
	projects: Project[],
	alone = !!process.env.E2E_ROUND2_ALONE
): Project[] {
	return projects.map((p, i) => ({
		...p,
		dependencies: alone ? ['setup'] : [i ? projects[i - 1].name! : first]
	}));
}

const config = defineConfig({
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
		// last of this chain (round 2's specs follow it), since their tests change who may post.
		// With E2E_MODERATION_ONLY it runs straight after setup, to try it alone.
		{
			name: 'moderation2',
			testMatch: 'moderation2.spec.ts',
			use: chromium,
			dependencies: process.env.E2E_MODERATION_ONLY ? ['setup'] : ['halqa']
		},
		// Round 2's specs: after the moderation spec, one after another (ROUND2_PROJECTS).
		...oneAfterAnother('moderation2', ROUND2_PROJECTS),
		// Round 3's: after round 2's last (ROUND3_PROJECTS).
		...oneAfterAnother(
			ROUND2_PROJECTS.at(-1)!.name!,
			ROUND3_PROJECTS,
			!!process.env.E2E_ROUND3_ALONE
		)
	]
});

if (process.env.E2E_PLUGINS) config.projects = PLUGIN_PROJECTS;

export default config;
