/*
 * Notification settings (round 3, feature 6), dmart's side: a member's one entry
 * `/prefs/<member>/notify` (model/notifyPrefs.ts; private to them, member_prefs), and the marker
 * "Update forum" writes once its schema is in place (`/settings/notify_prefs_ready`). On a forum
 * not updated since, the read finds nothing (or is refused, read as nothing: the defaults) and the
 * page offers no settings.
 */
import { DmartError, create, getEntry, patch } from '$lib/dmart/client';
import { NOTIFY, NOTIFY_PREFS_READY, SUB, isShortname, prefsPath } from '$lib/model/paths';
import {
	DEFAULT_NOTIFY_PREFS,
	notifyPrefsBody,
	toNotifyPrefs,
	type NotifyPrefs
} from '$lib/model/notifyPrefs';
import { cached, invalidateEveryTab, type Cached } from '$lib/state/cache.svelte';
import { memberTagsState, needsForumUpdate, type MemberTagsState } from './upgrade';

const SCHEMA = 'notify_prefs';

/** Whether "Update forum" made the settings entry's schema: its marker is there. */
export async function probeNotifyPrefs(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, NOTIFY_PREFS_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeNotifyPrefs through the shared cache (the settings folder holds the marker). */
export function cachedNotifyPrefsState(): Cached<MemberTagsState> {
	return cached('notifyprefs:ready', [SUB.settings], probeNotifyPrefs);
}

/** A member's settings as read, and whether the entry exists (the next write updates it). */
export interface StoredNotifyPrefs {
	prefs: NotifyPrefs;
	exists: boolean;
}

const NONE: StoredNotifyPrefs = Object.freeze({ prefs: DEFAULT_NOTIFY_PREFS, exists: false });

/**
 * Reads `user`'s settings. A missing entry, and a read dmart refuses because the forum predates
 * them, are the defaults: everything shows.
 */
export async function fetchNotifyPrefs(user: string): Promise<StoredNotifyPrefs> {
	if (!isShortname(user)) return NONE;
	try {
		const e = await getEntry('content', prefsPath(user), NOTIFY);
		// the entry route returns a bare meta object (payload at the top level)
		return e ? { prefs: toNotifyPrefs(e.payload?.body), exists: true } : NONE;
	} catch (e) {
		if (needsForumUpdate(e)) return NONE;
		throw e;
	}
}

/** dmart's "… exists" on a create: written meanwhile (another tab). */
const isTaken = (e: unknown) =>
	e instanceof DmartError && e.code === 400 && /exist/i.test(e.message);
/** Not there (any more) on an update. */
const isGone = (e: unknown) =>
	e instanceof DmartError && (e.status === 404 || e.code === 404 || e.code === 220);

/**
 * Stores `prefs` as `user`'s settings: an update of the entry when it `exists` (every field sent:
 * dmart replaces arrays and merges objects), else a create; either falls back to the other when
 * the entry turns out to be there, or not. Refreshes the member's cached settings here and in
 * their other tabs.
 */
export async function saveNotifyPrefs(
	user: string,
	prefs: NotifyPrefs,
	exists: boolean
): Promise<void> {
	const body = notifyPrefsBody(prefs);
	const write = (asNew: boolean) =>
		asNew
			? create('content', prefsPath(user), NOTIFY, {
					is_active: true,
					payload: { content_type: 'json', schema_shortname: SCHEMA, body }
				})
			: patch('content', prefsPath(user), NOTIFY, { payload: { content_type: 'json', body } });
	try {
		await write(!exists);
	} catch (e) {
		if (exists ? isGone(e) : isTaken(e)) await write(exists);
		else throw e;
	} finally {
		invalidateEveryTab(prefsPath(user));
	}
}

/** This browser's time zone (IANA), '' when it names none. */
export function browserTimeZone(): string {
	try {
		const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
		return typeof tz === 'string' ? tz : '';
	} catch {
		return '';
	}
}
