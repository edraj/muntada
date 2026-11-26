// What a bulk moderation run tells the moderator (round 3): why one item failed, in the reader's
// language (our own error types as the moderation menu words them, a bulk move's refusals, else
// dmart's message), and, when the run's page was left, how far it got.
import { toast } from 'svelte-sonner';
import { formatNumber, pickText } from '$lib/format';
import { BulkMoveError } from '$lib/forum/admin/bulk';
import { i18n } from '$lib/i18n';
import { forum } from '$lib/state/forum.svelte';
import type { BulkStopped } from './BulkBar.svelte';

type Tr = (key: string, values?: Record<string, string | number>) => string;

export function bulkErrorText(e: unknown, tr: Tr): string {
	if (e instanceof BulkMoveError) {
		if (e.type === 'pending') {
			const c = forum.category(e.message);
			const category = (c && pickText(c.name, i18n.locale)) || e.message;
			return tr('bulkmod.err_pending', { category });
		}
		return e.message
			? `${tr('bulkmod.err_move_failed')} ${e.message}`
			: tr('bulkmod.err_move_failed');
	}
	const type = (e as { type?: unknown })?.type;
	if (type === 'not_found') return tr('moderation.err_not_found');
	if (type === 'post_type') return tr('moderation.err_post_type');
	if (type === 'same_category') return tr('moderation.err_same_category');
	return e instanceof Error ? e.message : String(e);
}

/**
 * A run that stopped after its toolbar was gone (the page was left): a toast says where it
 * stopped (the failed item and why, or the page left) and how many items were done.
 */
export function toastStopped(s: BulkStopped, tr: Tr): void {
	const num = (n: number) => formatNumber(n, i18n.locale);
	const counts = tr('bulkmod.report_counts', {
		done: num(s.done.length),
		total: num(s.total),
		left: s.left,
		n: num(s.left)
	});
	toast.error(
		s.failed ? tr('bulkmod.failed_at', { name: s.failed.name }) : tr('bulkmod.stopped_left_page'),
		{ description: s.failed?.error ? `${s.failed.error} ${counts}` : counts, duration: 10_000 }
	);
}
