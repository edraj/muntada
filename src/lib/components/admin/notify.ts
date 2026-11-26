import { get } from 'svelte/store';
import { _ } from 'svelte-i18n';
import { toast } from 'svelte-sonner';
import { adminErrorKey } from '$lib/forum/admin/settingsAdmin';

/** The text for a failed admin action: our own i18n key, or a generic line plus dmart's reason. */
export function adminErrorText(e: unknown): { title: string; detail?: string } {
	const t = get(_);
	const key = adminErrorKey(e);
	if (key) return { title: t(key) };
	const msg = e instanceof Error ? e.message.trim() : '';
	return {
		title: t('customize.error_title'),
		detail: msg ? t('customize.error_detail', { values: { detail: msg } }) : undefined
	};
}

/** Toasts a failed admin action. */
export function notifyError(e: unknown): void {
	const { title, detail } = adminErrorText(e);
	toast.error(title, detail ? { description: detail } : undefined);
}
