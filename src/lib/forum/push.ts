/*
 * Phone notifications (round 2, feature 12), the browser's side. A member turns them on for this
 * device on the notifications page: the browser asks for permission, Montada's service worker
 * (src/service-worker.ts, which only shows push messages) is registered, the browser subscribes
 * to its push service with the forum's VAPID public key (`GET /montada_api/push-key`), and the
 * subscription is added to the member's devices entry, `/prefs/<member>/push` (model/push.ts;
 * private to them, member_prefs). The montada_push plugin then sends each new alert of their
 * inbox there. Off: the subscription is dropped, the worker unregistered, the device removed.
 *
 * Offered only where it can work: a member signed in, a browser with Web Push, the key route
 * answering (montada_push runs), and the forum updated (`/settings/push_ready`). One browser holds
 * one subscription for the site, whoever is signed in, so signing out turns it off here, and a
 * sign-in that finds another member's subscription drops it (their alerts must not reach the next
 * person on this browser).
 */
import { dev } from '$app/environment';
import { base } from '$app/paths';
import { DmartError, create, getEntry, patch, remove } from '$lib/dmart/client';
import { PUSH, PUSH_READY, SUB, prefsPath } from '$lib/model/paths';
import {
	base64UrlBytes,
	deviceLabel,
	deviceOf,
	isAppleMobile,
	sameServerKey,
	toPushDevices,
	withDevice,
	withoutDevice,
	type PushDevice
} from '$lib/model/push';
import { cached, invalidateEveryTab, type Cached } from '$lib/state/cache.svelte';
import { memberTagsState, needsForumUpdate, type MemberTagsState } from './upgrade';

const SCHEMA = 'push_devices';
const WORKER = `${base}/service-worker.js`;
const SCOPE = `${base}/`;

/** Whether this browser can take push messages (a secure page with a service worker and Push). */
export function pushSupported(): boolean {
	return (
		typeof window !== 'undefined' &&
		window.isSecureContext &&
		'serviceWorker' in navigator &&
		'PushManager' in window &&
		'Notification' in window
	);
}

/** Whether the site runs as an installed app (from the home screen). */
function standalone(): boolean {
	return (
		window.matchMedia?.('(display-mode: standalone)').matches === true ||
		(navigator as { standalone?: boolean }).standalone === true
	);
}

/**
 * Whether to say that an iPhone or iPad needs the forum added to its home screen first: Safari
 * gives push only to an installed web app, and offers no Push API before.
 */
export function needsHomeScreen(): boolean {
	if (typeof window === 'undefined') return false;
	return isAppleMobile(navigator.userAgent, navigator.maxTouchPoints ?? 0) && !standalone();
}

/** Whether "Update forum" made the devices entry's schema: its marker is there. */
export async function probePush(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, PUSH_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probePush through the shared cache (the settings folder holds the marker). */
export function cachedPushState(): Cached<MemberTagsState> {
	return cached('push:ready', [SUB.settings], probePush);
}

/** A member's devices as stored, and whether the entry exists (the next write updates it). */
export async function fetchDevices(user: string): Promise<{ list: PushDevice[]; exists: boolean }> {
	try {
		const e = await getEntry('content', prefsPath(user), PUSH);
		return e ? { list: toPushDevices(e.payload?.body), exists: true } : { list: [], exists: false };
	} catch (e) {
		if (needsForumUpdate(e)) return { list: [], exists: false };
		throw e;
	}
}

/** dmart's "… exists" on a create: written meanwhile (another tab). */
const isTaken = (e: unknown) =>
	e instanceof DmartError && e.code === 400 && /exist/i.test(e.message);
/** Not there (any more) on an update or a delete. */
const isGone = (e: unknown) =>
	e instanceof DmartError && (e.status === 404 || e.code === 404 || e.code === 220);

/**
 * Stores `list` as `user`'s devices: a create, or an update when the entry `exists` (dmart
 * replaces arrays in a patch), each falling back to the other; no device left deletes the entry.
 */
export async function saveDevices(
	user: string,
	list: readonly PushDevice[],
	exists: boolean
): Promise<void> {
	const at = prefsPath(user);
	try {
		if (!list.length) {
			if (!exists) return;
			try {
				await remove('content', at, PUSH);
			} catch (e) {
				if (!isGone(e)) throw e;
			}
			return;
		}
		const body = { devices: list.map((d) => ({ ...d, keys: { ...d.keys } })) };
		const write = (asNew: boolean) =>
			asNew
				? create('content', at, PUSH, {
						is_active: true,
						payload: { content_type: 'json', schema_shortname: SCHEMA, body }
					})
				: patch('content', at, PUSH, { payload: { content_type: 'json', body } });
		try {
			await write(!exists);
		} catch (e) {
			if (exists ? isGone(e) : isTaken(e)) await write(exists);
			else throw e;
		}
	} finally {
		invalidateEveryTab(at);
	}
}

/** This site's worker registration (null before a member turned notifications on here). */
async function registration(): Promise<ServiceWorkerRegistration | null> {
	if (!('serviceWorker' in navigator)) return null;
	return (await navigator.serviceWorker.getRegistration(SCOPE)) ?? null;
}

/** This browser's push subscription for the site, if any (no worker is registered for it). */
async function currentSubscription(): Promise<PushSubscription | null> {
	const reg = await registration();
	return (await reg?.pushManager?.getSubscription()) ?? null;
}

/** Where phone notifications stand on this device for `user`. */
export type DeviceState = 'on' | 'off' | 'blocked';

/**
 * `on` when this browser has a subscription made with the forum's current key and stored among
 * `user`'s devices; `blocked` when the browser refuses notifications to the site; else `off`.
 */
export async function deviceState(user: string, key: string): Promise<DeviceState> {
	if (Notification.permission === 'denied') return 'blocked';
	const sub = await currentSubscription();
	if (!sub || !sameServerKey(sub.options?.applicationServerKey, key)) return 'off';
	const { list } = await fetchDevices(user);
	return list.some((d) => d.endpoint === sub.endpoint) ? 'on' : 'off';
}

/** Why turning notifications on did not happen. */
export class PushRefused extends Error {
	constructor(readonly reason: 'denied' | 'no_keys') {
		super(reason);
	}
}

/**
 * Turns phone notifications on for this device: `permission` is the browser's answer to
 * Notification.requestPermission() (asked by the click itself, before anything else). Registers
 * the worker, subscribes with `key` (a subscription made with another key is replaced) and adds
 * the device to `user`'s entry.
 */
export async function enablePush(
	user: string,
	key: string,
	permission: NotificationPermission
): Promise<PushDevice> {
	if (permission !== 'granted') throw new PushRefused('denied');
	await navigator.serviceWorker.register(WORKER, {
		scope: SCOPE,
		type: dev ? 'module' : 'classic'
	});
	// subscribing needs the worker active
	const reg = await navigator.serviceWorker.ready;
	let sub = await reg.pushManager.getSubscription();
	if (sub && !sameServerKey(sub.options?.applicationServerKey, key)) {
		await sub.unsubscribe().catch(() => false);
		sub = null;
	}
	sub ??= await reg.pushManager.subscribe({
		userVisibleOnly: true,
		applicationServerKey: base64UrlBytes(key)
	});
	const device = deviceOf(sub.toJSON(), deviceLabel(navigator.userAgent), new Date());
	if (!device) throw new PushRefused('no_keys');
	const { list, exists } = await fetchDevices(user);
	await saveDevices(user, withDevice(list, device), exists);
	return device;
}

/**
 * Turns phone notifications off for this device: the subscription is dropped and the worker
 * unregistered (so nothing reaches it any more), then the device leaves `user`'s entry. A failed
 * removal is only logged: its push service answers the next message with 410, and the plugin
 * drops the device then.
 */
export async function disablePush(user: string): Promise<void> {
	const reg = await registration();
	const sub = (await reg?.pushManager?.getSubscription()) ?? null;
	if (sub) await sub.unsubscribe().catch(() => false);
	await reg?.unregister().catch(() => false);
	if (!sub) return;
	try {
		const { list, exists } = await fetchDevices(user);
		if (list.some((d) => d.endpoint === sub.endpoint))
			await saveDevices(user, withoutDevice(list, sub.endpoint), exists);
	} catch (e) {
		console.warn('montada: could not remove this device from your phone notifications', e);
	}
}

/**
 * On sign-out (before the session ends): turns phone notifications off on this device, so the
 * next person to use this browser doesn't get this member's alerts. Best effort; never rejects.
 */
export async function pushSignOut(user: string): Promise<void> {
	try {
		if (await registration()) await disablePush(user);
	} catch (e) {
		console.warn('montada: phone notifications', e);
	}
}

/**
 * After a sign-in: a subscription this browser holds that is not among `user`'s devices belongs
 * to whoever used it before (a session that expired rather than signed out). It is dropped: its
 * push service then answers 410 and the plugin removes it from their entry. Never rejects.
 */
export async function pushSignIn(user: string): Promise<void> {
	try {
		const reg = await registration();
		const sub = (await reg?.pushManager?.getSubscription()) ?? null;
		if (!reg || !sub) return;
		const { list } = await fetchDevices(user);
		if (list.some((d) => d.endpoint === sub.endpoint)) return;
		await sub.unsubscribe().catch(() => false);
		await reg.unregister().catch(() => false);
	} catch (e) {
		console.warn('montada: phone notifications', e);
	}
}

/**
 * Before the account deletes itself: this device stops, and the devices entry goes (no device
 * of a deleted account should be sent to). Throws when the entry can't be removed.
 */
export async function forgetPush(user: string): Promise<void> {
	try {
		const reg = await registration();
		await (await reg?.pushManager?.getSubscription())?.unsubscribe().catch(() => false);
		await reg?.unregister().catch(() => false);
	} catch (e) {
		console.warn('montada: phone notifications', e);
	}
	const { exists } = await fetchDevices(user);
	await saveDevices(user, [], exists);
}
