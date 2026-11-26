/**
 * The install and update checklist, grouped (the wizard's step 4): the installer's steps and the
 * wizard's own (the logo, custom roles, member tags) shown as a few categories instead of one row
 * each. A category's status rolls its steps' up; its steps stay listed under it. The installer
 * runs its steps in the categories' order (installSteps; a test pins it), so a category runs as
 * one block.
 */
import type { StepStatus } from './wizard.svelte';

export interface ChecklistGroup {
	id: string;
	/** The category's name (i18n key). */
	labelKey: string;
	/** Its step ids, in the order they run. */
	steps: readonly string[];
}

/** Every step of the checklist, by category, in the order they run. */
export const CHECKLIST_GROUPS: readonly ChecklistGroup[] = Object.freeze([
	{
		id: 'basics',
		labelKey: 'setup.group.basics',
		steps: ['space', 'folders', 'schemas', 'reports']
	},
	{
		id: 'access',
		labelKey: 'setup.group.access',
		steps: ['permissions', 'roles', 'anonymous_roles', 'notifier', 'jobs']
	},
	{
		id: 'settings',
		labelKey: 'setup.group.settings',
		steps: ['settings', 'announcement', 'pages', 'ranks', 'seo']
	},
	{
		id: 'moderation',
		labelKey: 'setup.group.moderation',
		steps: [
			'modlog',
			'suspensions',
			'queue',
			'duplicates',
			'staff_replies',
			'automod',
			'slow_mode',
			'auto_close'
		]
	},
	{
		id: 'posts',
		labelKey: 'setup.group.posts',
		steps: ['events', 'templates', 'wiki', 'scheduled', 'attachments', 'series', 'previews']
	},
	{
		id: 'notifications',
		labelKey: 'setup.group.notifications',
		steps: ['follow_topics', 'search_alerts', 'notify_prefs', 'push', 'invites']
	},
	{
		id: 'members',
		labelKey: 'setup.group.members',
		// custom_roles and member_tags: the wizard's, after the installer's, on an update only
		steps: ['categories', 'profile', 'directory', 'custom_roles', 'member_tags']
	},
	// the wizard's logo upload, last on an install that has one: a row of its own
	{ id: 'logo', labelKey: 'setup.install.logo', steps: ['logo'] }
]);

export interface ChecklistRow {
	id: string;
	/** The category's name (i18n key); null for a step no category names (its own name). */
	labelKey: string | null;
	/** Its steps' statuses rolled up (rollup). */
	status: StepStatus;
	/** How many of its steps have finished. */
	done: number;
	steps: { id: string; status: StepStatus }[];
	/** Its first failed step, with the error it gave (when there is one). */
	failed: { id: string; error: string | null } | null;
}

const FINISHED: readonly StepStatus[] = ['created', 'exists', 'updated'];

/**
 * A category's status from its steps': failed when one failed, running while one runs or some
 * have finished and some wait, waiting when none started; once all finished, created when one
 * created something, else updated when one updated something, else already there.
 */
export function rollup(states: readonly StepStatus[]): StepStatus {
	if (states.includes('failed')) return 'failed';
	if (states.includes('running')) return 'running';
	if (states.every((s) => s === 'pending')) return 'pending';
	if (states.includes('pending')) return 'running';
	if (states.includes('created')) return 'created';
	if (states.includes('updated')) return 'updated';
	return 'exists';
}

/**
 * The checklist's rows: one per category that has a step in `progress` (the wizard's, keyed by
 * step id), with only those steps. A step no category names gets a row of its own, after the
 * rest, so a new step is never left out (a test keeps every step in a category).
 */
export function checklistRows(
	progress: Readonly<Record<string, StepStatus>>,
	errors: Readonly<Record<string, string>> = {}
): ChecklistRow[] {
	const row = (id: string, labelKey: string | null, ids: string[]): ChecklistRow => {
		const steps = ids.map((s) => ({ id: s, status: progress[s] }));
		const failedStep = steps.find((s) => s.status === 'failed');
		return {
			id,
			labelKey,
			status: rollup(steps.map((s) => s.status)),
			done: steps.filter((s) => FINISHED.includes(s.status)).length,
			steps,
			failed: failedStep ? { id: failedStep.id, error: errors[failedStep.id] ?? null } : null
		};
	};
	const named = new Set(CHECKLIST_GROUPS.flatMap((g) => g.steps));
	const rows = CHECKLIST_GROUPS.flatMap((g) => {
		const ids = g.steps.filter((s) => s in progress);
		return ids.length ? [row(g.id, g.labelKey, ids)] : [];
	});
	for (const s of Object.keys(progress)) if (!named.has(s)) rows.push(row(s, null, [s]));
	return rows;
}
