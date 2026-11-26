/*
 * Admin-side SEO readiness & status reads:
 * - `probeSeoReady` / `cachedSeoState`: checks whether "Update forum" has run the `seo` step
 *   (`/settings/seo_ready` marker). Admin SEO cards and Replies per page wait for it.
 * - `fetchSeoStatus`: reads `/settings/seo_status` written by the optional `montada_seo` plugin
 *   (last IndexNow ping time, result, URL count, error).
 */
import { getEntry } from '$lib/dmart/client';
import { SEO_READY, SEO_STATUS, SUB } from '$lib/model/paths';
import { cached, type Cached } from '$lib/state/cache.svelte';
import { memberTagsState, type MemberTagsState } from './upgrade';

export interface SeoPluginStatus {
	lastPingAt: Date | null;
	lastOk: boolean | null;
	lastCount: number;
	lastError: string | null;
}

/** Whether the forum is ready for SEO settings and Replies per page (`seo_ready` marker). */
export async function probeSeoReady(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, SEO_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** `probeSeoReady` through the shared cache (tagged with `/settings`). */
export function cachedSeoState(): Cached<MemberTagsState> {
	return cached('admin:seo-state', [SUB.settings], probeSeoReady);
}

/** Reads `/settings/seo_status` (null when `montada_seo` has never stamped it). */
export async function fetchSeoStatus(): Promise<SeoPluginStatus | null> {
	try {
		const e = await getEntry('content', SUB.settings, SEO_STATUS);
		const b = e?.payload?.body as Record<string, unknown> | undefined;
		if (!b || typeof b !== 'object') return null;
		const parsed =
			typeof b.last_ping_at === 'string' && b.last_ping_at ? new Date(b.last_ping_at) : null;
		return {
			lastPingAt: parsed && !Number.isNaN(parsed.getTime()) ? parsed : null,
			lastOk: typeof b.last_ok === 'boolean' ? b.last_ok : null,
			lastCount:
				typeof b.last_count === 'number' && Number.isFinite(b.last_count) && b.last_count >= 0
					? b.last_count
					: 0,
			lastError: typeof b.last_error === 'string' && b.last_error ? b.last_error : null
		};
	} catch {
		return null;
	}
}

/** `fetchSeoStatus` through the shared cache. */
export function cachedSeoStatus(): Cached<SeoPluginStatus | null> {
	return cached('admin:seo-status', [SUB.settings], fetchSeoStatus);
}
