// Health of the follow-alert plugin (Daftar spec §8): the notifier stamps `last_sent_at` on
// `/settings/follow_status`; the dashboard tile and the setup wizard read it.
import { getEntry } from '$lib/dmart/client';
import { FOLLOW_STATUS, SUB } from '$lib/model/paths';

/** No alert for this many days, while replies came in, reads as stale. */
export const STALE_DAYS = 7;

export function alertHealth(s: {
	followAlerts: boolean;
	lastSentAt: Date | null;
	repliesInWindow: number;
	now: Date;
}): 'off' | 'ok' | 'stale' {
	if (!s.followAlerts) return 'off';
	if (s.repliesInWindow <= 0) return 'ok'; // nothing needed sending
	if (!s.lastSentAt) return 'stale';
	const ageDays = (s.now.getTime() - s.lastSentAt.getTime()) / 86_400_000;
	return ageDays > STALE_DAYS ? 'stale' : 'ok';
}

/** The notifier's status entry; a missing entry (plugin never ran) is `lastSentAt: null`. */
export async function fetchFollowStatus(): Promise<{ lastSentAt: Date | null }> {
	const entry = (await getEntry('content', SUB.settings, FOLLOW_STATUS)) as {
		payload?: { body?: { last_sent_at?: unknown } };
	} | null;
	const raw = entry?.payload?.body?.last_sent_at;
	if (typeof raw !== 'string') return { lastSentAt: null };
	const d = new Date(raw);
	return { lastSentAt: Number.isNaN(d.getTime()) ? null : d };
}
