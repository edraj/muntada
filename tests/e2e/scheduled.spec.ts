// Scheduled posts with Montada's montada_jobs dmart plugin: the plugin-on run only
// (E2E_PLUGINS=1). The jobs account exists once the setup spec's wizard installed the forum, so
// this spec first gives it its password on the host (plugins/install.sh --dmart-bin, as a forum
// installer runs it after "Update forum") and restarts the e2e dmart without a reset, then waits
// for the plugin's first run. Bob schedules a thread from the new-thread form ("Publish later"),
// finds it on his Scheduled posts page, changes its time and its title, publishes it now and
// sees it in its category; another one he deletes. The dashboard lists the plugin's last run.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { Browser, Page } from '@playwright/test';
import {
	DMART_URL,
	SPACE,
	accountMenu,
	apiToken,
	captureOnFailure,
	ensureMember,
	expect,
	loginViaUi,
	newAppPage,
	t,
	test,
	USERS,
	type User
} from './fixtures';

const RUN = Date.now().toString(36);
const ROOT = resolve(import.meta.dirname, '../..');

let opened: Record<string, Page> = {};
let borrowed: Record<string, Page> = {};

async function signedIn(browser: Browser, user: User): Promise<Page> {
	const page = await newAppPage(browser);
	opened[user.username] = page;
	await loginViaUi(page, user);
	return page;
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv = {}): string {
	const r = spawnSync(cmd, args, {
		env: { ...process.env, ...env },
		stdio: ['ignore', 'pipe', 'pipe'],
		encoding: 'utf8',
		timeout: 120_000
	});
	if (r.status !== 0)
		throw new Error(
			`${cmd} ${args.join(' ')} failed (${r.status ?? r.signal}):\n${r.stdout}\n${r.stderr}`
		);
	return r.stdout;
}

/** dmart's binary, as dev/start-dmart.sh finds it. */
function dmartBin(): string {
	if (process.env.DMART_BIN) return process.env.DMART_BIN;
	const built = `${process.env.HOME}/projects/open-source/csdmart/bin/dmart`;
	const r = spawnSync('sh', ['-c', `[ -x "${built}" ] && echo "${built}" || command -v dmart`], {
		encoding: 'utf8'
	});
	return r.stdout.trim();
}

/** montada_api's status as `token`: whether montada_jobs's last run worked on the updated forum. */
async function jobsRunning(token: string): Promise<boolean> {
	try {
		const res = await fetch(`${DMART_URL}/montada_api/status`, {
			headers: { authorization: `Bearer ${token}` }
		});
		const run = (await res.json())?.attributes?.plugins?.montada_jobs?.run;
		return run?.ok === true && run?.ready === true && run?.age_ms < 120_000;
	} catch {
		return false;
	}
}

test.beforeAll(async ({ browser }) => {
	test.setTimeout(240_000);
	const home = process.env.E2E_DMART_HOME;
	const envFile = process.env.E2E_DMART_ENV;
	const devDir = process.env.E2E_DEV_DIR;
	if (!home || !envFile || !devDir)
		throw new Error('the plugin-on run (E2E_PLUGINS=1) sets up this spec');
	await ensureMember(browser, USERS.bob);
	// the jobs account's password, now that the forum (and the account) exists
	const out = run(resolve(ROOT, 'plugins/install.sh'), [
		'--home',
		home,
		'--space',
		SPACE,
		'--dmart-url',
		DMART_URL,
		'--dmart-bin',
		dmartBin(),
		'--backend-env',
		envFile,
		'--only',
		'montada_jobs'
	]);
	expect(out).toContain('montada_jobs: installed');
	// dmart loads plugins at its start: restart it (no reset)
	const env = { MONTADA_DEV_DIR: devDir, MONTADA_DMART_ENV: envFile, MONTADA_DMART_HOME: home };
	run(resolve(ROOT, 'dev/start-dmart.sh'), ['--stop'], env);
	run(resolve(ROOT, 'dev/start-dmart.sh'), ['--background'], env);
	// the restarted dmart: a connection kept from before it is closed, so each try may fail
	for (const end = Date.now() + 90_000; ;) {
		const up = await apiToken(USERS.bob)
			.then(jobsRunning)
			.catch(() => false);
		if (up) break;
		if (Date.now() > end) throw new Error('montada_jobs did not run');
		await new Promise((r) => setTimeout(r, 1_000));
	}
});

// eslint-disable-next-line no-empty-pattern -- Playwright hooks take fixtures first
test.afterEach(async ({}, testInfo) => {
	await captureOnFailure(testInfo, { ...opened, ...borrowed });
	for (const page of Object.values(opened)) await page.context().close();
	opened = {};
	borrowed = {};
});

/** Fills the new-thread form for `general` with `title` and turns "Publish later" on. */
async function scheduleFromForm(page: Page, title: string): Promise<void> {
	await page.goto('/new?category=general');
	await page.getByLabel(t('post.title')).fill(title);
	await page
		.getByRole('textbox', { name: t('post.body') })
		.fill(`${title}: written now, out later.`);
	const later = page.getByTestId('publish-later');
	await expect(later).toBeVisible();
	await later.getByLabel(t('scheduled.later_label')).check();
	await expect(later.getByLabel(t('scheduled.later_time'))).toHaveValue(
		/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
	);
	await page.getByRole('button', { name: t('scheduled.submit'), exact: true }).click();
	await expect(page).toHaveURL(/\/scheduled$/);
}

const rowOf = (page: Page, title: string) =>
	page.getByTestId('scheduled-row').filter({ hasText: title });

test('Bob schedules a thread, changes it, publishes it now, and it appears in its category', async ({
	browser
}) => {
	const bob = await signedIn(browser, USERS.bob);
	const title = `Later ${RUN}`;
	await scheduleFromForm(bob, title);
	const row = rowOf(bob, title);
	await expect(row).toBeVisible();
	await expect(row.getByTestId('scheduled-when')).toContainText(
		t('scheduled.publishes_at', { when: '' }).trim()
	);
	// not published yet: the category doesn't list it
	await bob.goto('/c/general');
	await expect(bob.getByText(title, { exact: true })).toHaveCount(0);

	// the account menu leads back to it
	await accountMenu(bob).click();
	await bob.getByRole('menuitem', { name: t('scheduled.menu') }).click();
	await expect(bob).toHaveURL(/\/scheduled$/);

	// a time sooner than 5 minutes is refused; a later one is kept
	await row.getByRole('button', { name: t('scheduled.change_time') }).click();
	const when = row.getByLabel(t('scheduled.later_time'));
	const fmt = (d: Date) => {
		const p = (n: number) => String(n).padStart(2, '0');
		return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
	};
	await when.fill(fmt(new Date(Date.now() + 60_000)));
	await row.getByRole('button', { name: t('common.save') }).click();
	await expect(row.getByText(t('scheduled.err_too_soon'))).toBeVisible();
	await when.fill(fmt(new Date(Date.now() + 2 * 86_400_000)));
	await row.getByRole('button', { name: t('common.save') }).click();
	await expect(bob.getByText(t('scheduled.time_saved'))).toBeVisible();

	// edit its title
	const edited = `${title} edited`;
	await row.getByRole('button', { name: t('scheduled.edit') }).click();
	await row.getByLabel(t('post.title')).fill(edited);
	await row.getByRole('button', { name: t('common.save') }).click();
	await expect(bob.getByText(t('scheduled.edit_saved'))).toBeVisible();
	const row2 = rowOf(bob, edited);
	await expect(row2).toBeVisible();

	// publish now: the plugin wakes on the write and publishes it within seconds
	await row2.getByRole('button', { name: t('scheduled.publish_now') }).click();
	await expect(bob.getByText(t('scheduled.publishing'))).toBeVisible();
	await expect(async () => {
		await bob.goto('/c/general');
		await expect(bob.getByText(edited, { exact: true }).first()).toBeVisible({ timeout: 2_000 });
	}).toPass({ timeout: 60_000 });
	await bob.getByText(edited, { exact: true }).first().click();
	await expect(bob.getByRole('heading', { name: edited })).toBeVisible();
	await expect(bob.getByText(`${title}: written now, out later.`)).toBeVisible();
	// and it left the Scheduled page
	await bob.goto('/scheduled');
	await expect(rowOf(bob, edited)).toHaveCount(0);
});

test('Bob deletes a scheduled thread: it is never published', async ({ browser }) => {
	const bob = await signedIn(browser, USERS.bob);
	const title = `Never ${RUN}`;
	await scheduleFromForm(bob, title);
	const row = rowOf(bob, title);
	await row.getByRole('button', { name: t('scheduled.delete') }).click();
	const dialog = bob.getByRole('dialog');
	await expect(dialog).toContainText(t('scheduled.delete_title'));
	await dialog.getByRole('button', { name: t('scheduled.delete') }).click();
	await expect(bob.getByText(t('scheduled.deleted'))).toBeVisible();
	await expect(row).toHaveCount(0);
});

test('the dashboard lists montada_jobs with its last run', async ({ adminPage }) => {
	borrowed.admin = adminPage;
	await adminPage.goto('/admin');
	const card = adminPage.getByTestId('server-plugins');
	await expect(card.getByText('montada_jobs', { exact: true })).toBeVisible();
	await expect(card).toContainText(
		t('followstatus.plugin_montada_jobs_ok', { when: '' }).replace(/\s+$/, '')
	);
});
