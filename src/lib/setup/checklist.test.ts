import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/dmart/client', () => ({}));

import { CHECKLIST_GROUPS, checklistRows, rollup } from './checklist';
import { installSteps, type InstallInput } from './installer';
import { CUSTOM_ROLES_STEP, LOGO_STEP, REAPPLY_STEP, type StepStatus } from './wizard.svelte';
import { defaultSettings } from '$lib/model/defaults';

const input = (): InstallInput => ({
	space: 'montada',
	settings: defaultSettings({ name: { en: 'F' }, locale: 'en', preset: 'daftar', publicUrl: null }),
	categories: []
});
const order = () => installSteps(input()).map((s) => s.id);
const WIZARD_STEPS = [LOGO_STEP, CUSTOM_ROLES_STEP, REAPPLY_STEP];

describe('CHECKLIST_GROUPS', () => {
	it('puts every installer and wizard step in exactly one category', () => {
		const named = CHECKLIST_GROUPS.flatMap((g) => g.steps);
		expect(new Set(named).size).toBe(named.length);
		expect([...named].sort()).toEqual([...order(), ...WIZARD_STEPS].sort());
	});

	it('runs the installer in category order, each category one block', () => {
		const installer = new Set(order());
		expect(order()).toEqual(
			CHECKLIST_GROUPS.flatMap((g) => g.steps).filter((s) => installer.has(s))
		);
	});

	it('keeps every step after what it needs', () => {
		const ids = order();
		const before = (a: string, b: string) => expect(ids.indexOf(a)).toBeLessThan(ids.indexOf(b));
		// the reports backfill comes before the narrowed grants
		before('reports', 'permissions');
		// the grants and roles before every feature's marker
		const markers = ids.slice(ids.indexOf('roles') + 1, ids.indexOf('categories'));
		for (const m of markers) before('roles', m);
		before('permissions', 'roles');
		// the bot accounts before the features that act as them
		before('jobs', 'scheduled');
		before('jobs', 'automod');
		before('notifier', 'invites');
		// the settings entry marks the forum installed: after every step that can refuse (the bot
		// accounts, the anonymous user), and before events, which reads it
		for (const s of ['permissions', 'roles', 'anonymous_roles', 'notifier', 'jobs'])
			before(s, 'settings');
		before('settings', 'events');
		// categories, the admin's profile, then the directory that reads it, last
		expect(ids.slice(-3)).toEqual(['categories', 'profile', 'directory']);
	});

	it('names every category', () => {
		for (const g of CHECKLIST_GROUPS) expect(g.labelKey).toMatch(/^setup\.(group|install)\./);
	});
});

describe('rollup', () => {
	it.each<[StepStatus[], StepStatus]>([
		[['pending', 'pending'], 'pending'],
		[['exists', 'running', 'pending'], 'running'],
		[['exists', 'pending'], 'running'],
		[['created', 'failed', 'pending'], 'failed'],
		[['exists', 'updated', 'exists'], 'updated'],
		[['exists', 'updated', 'created'], 'created'],
		[['exists', 'exists'], 'exists']
	])('%j is %s', (states, want) => {
		expect(rollup(states)).toBe(want);
	});
});

describe('checklistRows', () => {
	it('groups the steps, with only the steps in progress, in category order', () => {
		const progress: Record<string, StepStatus> = {};
		for (const id of order()) progress[id] = 'exists';
		progress.roles = 'updated';
		progress[CUSTOM_ROLES_STEP] = 'updated';
		progress[REAPPLY_STEP] = 'running';
		const rows = checklistRows(progress);
		expect(rows.map((r) => r.id)).toEqual([
			'basics',
			'access',
			'settings',
			'moderation',
			'posts',
			'notifications',
			'members'
		]);
		const access = rows.find((r) => r.id === 'access')!;
		expect(access).toMatchObject({ status: 'updated', done: 5, failed: null });
		expect(access.steps.map((s) => s.id)).toEqual([
			'permissions',
			'roles',
			'anonymous_roles',
			'notifier',
			'jobs'
		]);
		const members = rows.find((r) => r.id === 'members')!;
		expect(members.status).toBe('running');
		expect(members.done).toBe(4);
		expect(members.steps).toHaveLength(5);
		expect(rows.find((r) => r.id === 'basics')!.status).toBe('exists');
	});

	it('names the failed step and its error', () => {
		const rows = checklistRows(
			{ space: 'created', folders: 'failed', schemas: 'pending', reports: 'pending' },
			{ folders: 'forbidden' }
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			id: 'basics',
			status: 'failed',
			done: 1,
			failed: { id: 'folders', error: 'forbidden' }
		});
		expect(checklistRows({ space: 'failed' })[0].failed).toEqual({ id: 'space', error: null });
	});

	it('gives the logo a row of its own, last', () => {
		const rows = checklistRows({ space: 'created', directory: 'created', [LOGO_STEP]: 'pending' });
		expect(rows.map((r) => r.id)).toEqual(['basics', 'members', 'logo']);
		expect(rows[2]).toMatchObject({ labelKey: 'setup.install.logo', status: 'pending', done: 0 });
	});

	it('lists a step no category names on its own, after the rest', () => {
		const rows = checklistRows({ brand_new: 'updated', space: 'exists' });
		expect(rows.map((r) => [r.id, r.labelKey])).toEqual([
			['basics', 'setup.group.basics'],
			['brand_new', null]
		]);
	});
});
