import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
	montadaStatus: vi.fn(),
	activePlugins: vi.fn()
}));
vi.mock('$lib/dmart/client', () => h);

import {
	jobsHealth,
	runningFromStatus,
	runsFromStatus,
	serverPlugins,
	signupEnforcement
} from './plugins';

const status = (space: string, plugins: Record<string, { active: boolean }>) => ({
	space,
	plugins: Object.fromEntries(
		Object.entries(plugins).map(([k, v]) => [k, { ...v, version: '1.0.0' }])
	)
});

beforeEach(() => {
	h.montadaStatus.mockReset();
	h.activePlugins.mockReset();
});

describe('runningFromStatus', () => {
	it('lists the plugins on for this space, sorted', () => {
		const s = status('montada', {
			montada_guard: { active: true },
			montada_follow: { active: true },
			montada_api: { active: false }
		});
		expect(runningFromStatus(s, 'montada')).toEqual(['montada_follow', 'montada_guard']);
	});

	it('names none when the plugins were installed for another space', () => {
		expect(
			runningFromStatus(status('other', { montada_follow: { active: true } }), 'montada')
		).toEqual([]);
	});
});

describe('serverPlugins', () => {
	it("takes montada_api's status first", async () => {
		h.montadaStatus.mockResolvedValue(status('montada', { montada_follow: { active: true } }));
		expect(await serverPlugins('montada')).toEqual({
			source: 'status',
			running: ['montada_follow'],
			runs: {}
		});
		expect(h.activePlugins).not.toHaveBeenCalled();
	});

	it("falls back to dmart's manifest (a global admin), keeping Montada's plugins", async () => {
		h.montadaStatus.mockResolvedValue(null);
		h.activePlugins.mockResolvedValue(['audit', 'montada_guard', 'montada_follow']);
		expect(await serverPlugins('montada')).toEqual({
			source: 'manifest',
			running: ['montada_follow', 'montada_guard'],
			runs: {}
		});
	});

	it('is null when neither answers', async () => {
		h.montadaStatus.mockResolvedValue(null);
		h.activePlugins.mockRejectedValue(new Error('401'));
		expect(await serverPlugins('montada')).toBeNull();
	});
});

describe('signupEnforcement', () => {
	it('the server when montada_signup runs for this forum, else the page; null when unknown', async () => {
		h.montadaStatus.mockResolvedValue(
			status('montada', { montada_signup: { active: true }, montada_api: { active: true } })
		);
		expect(await signupEnforcement('montada')).toBe('server');
		h.montadaStatus.mockResolvedValue(status('montada', { montada_signup: { active: false } }));
		expect(await signupEnforcement('montada')).toBe('page');
		// installed for another forum's space: not this one's
		h.montadaStatus.mockResolvedValue(status('other', { montada_signup: { active: true } }));
		expect(await signupEnforcement('montada')).toBe('page');
		h.montadaStatus.mockResolvedValue(null);
		h.activePlugins.mockResolvedValue(['montada_signup']);
		expect(await signupEnforcement('montada')).toBe('server');
		h.activePlugins.mockRejectedValue(new Error('401'));
		expect(await signupEnforcement('montada')).toBeNull();
	});
});

describe('montada_jobs on the dashboard', () => {
	const run = (o: Partial<{ ok: boolean; ready: boolean }> = {}) => ({
		at: new Date('2026-12-09T10:00:00Z'),
		ageMs: 30_000,
		ok: true,
		ready: true,
		...o
	});

	it("passes the jobs' last run on, for this space's plugins that are on only", () => {
		const s = {
			space: 'montada',
			plugins: {
				montada_jobs: { active: true, version: '1.0.0', run: run() },
				montada_follow: { active: true, version: '1.0.0' },
				montada_other: { active: false, version: '1.0.0', run: run() }
			}
		};
		expect(runsFromStatus(s, 'montada')).toEqual({ montada_jobs: run() });
		expect(runsFromStatus(s, 'elsewhere')).toEqual({});
	});

	it('says whether it never ran, waits for Update forum, fails or works', () => {
		expect(jobsHealth(undefined)).toBe('never');
		expect(jobsHealth(run({ ok: false }))).toBe('failing');
		expect(jobsHealth(run({ ready: false }))).toBe('update');
		expect(jobsHealth(run())).toBe('ok');
	});
});
