import { loadConfig } from '$lib/config';
import { initDmart } from '$lib/dmart/client';
import { getStoredLocale, setupI18n } from '$lib/i18n';
import { PRELOAD_BOUND_MS, preloadLayouts, within } from '$lib/layouts/registry.svelte';
import { layoutsInUse } from '$lib/layouts/resolve';
import { forum } from '$lib/state/forum.svelte';
import { session } from '$lib/state/session.svelte';

/**
 * App boot, run by the root layout (and again by its Retry button).
 *
 * R16: the session is settled *before* the forum loads. `restore()` sets the stored token
 * synchronously, so loading in parallel would send the forum reads with a token that may be
 * dead; a stale token must instead be dropped quietly and the forum read anonymously.
 */
export async function boot(): Promise<'ready' | 'failed'> {
	try {
		const cfg = await loadConfig();
		initDmart(cfg, session.expire);
		await session.restore();
		// the member's forum profile (for the locale) is read alongside the forum
		await Promise.all([forum.load(), session.profileReady]);
		await Promise.all([
			setupI18n(
				getStoredLocale() ?? session.profile?.locale ?? forum.settings?.default_locale ?? 'ar'
			),
			// every layout in use (for what this reader can read) is in before the first page draws,
			// so none swaps in after it; a stalled chunk holds the boot for PRELOAD_BOUND_MS at most
			within(
				preloadLayouts(layoutsInUse(forum.settings, forum.categories, session.access.canRead)),
				PRELOAD_BOUND_MS
			)
		]);
		return 'ready';
	} catch (e) {
		console.error('montada: boot failed', e);
		await setupI18n(getStoredLocale() ?? 'ar');
		return 'failed';
	}
}
