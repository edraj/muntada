// What the server-admin prompt says when a role change fails: the step that failed (a
// RoleStepError: "Writing the role's permissions on the server failed.") and dmart's reason, or
// how many people a delete could not update.
import { get } from 'svelte/store';
import { _ } from 'svelte-i18n';
import { RoleStepError } from '$lib/forum/admin/customRoles';
import { adminErrorKey } from '$lib/forum/admin/settingsAdmin';

/** A delete left some people holding the role: it stays Being deleted (Try again finishes it). */
export class PeopleLeft extends Error {
	readonly count: number;
	constructor(count: number) {
		super(`montada: ${count} people still hold the role`);
		this.name = 'PeopleLeft';
		this.count = count;
	}
}

/**
 * The prompt's text for a failed role change, or null for the prompt's own (a refusal's i18n
 * key, or the generic line with dmart's reason).
 */
export function roleErrorText(e: unknown): { text: string; detail?: string } | null {
	const t = get(_);
	if (e instanceof PeopleLeft)
		return { text: t('roles.delete_people_failed', { values: { count: e.count } }) };
	if (!(e instanceof RoleStepError)) return null;
	const key = adminErrorKey(e.cause);
	const msg = e.cause instanceof Error ? e.cause.message.trim() : '';
	return {
		text: t(`roles.step_${e.step}`),
		detail: key
			? t(key)
			: msg
				? t('customize.error_detail', { values: { detail: msg } })
				: undefined
	};
}
