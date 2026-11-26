import { getConfig } from '$lib/config';
import { forgetProfile } from '$lib/forum/profiles';
import { inboxPath } from '$lib/model/paths';
import { invalidate, setLiveCoverage } from './cache.svelte';
import { forum } from './forum.svelte';

export interface LiveEvent {
	space: string;
	subpath: string; // always with a leading slash
	shortname: string;
	action_type: string;
	owner_shortname: string;
}

type Status = 'off' | 'connecting' | 'open';
type Timer = ReturnType<typeof setTimeout>;

const BACKOFF_MIN = 1000;
const BACKOFF_MAX = 30_000;
const FORUM_RELOAD_MS = 300;
const POLICY_VIOLATION = 1008; // dmart closes with this when the session ends
// The backoff resets only once a connection proves healthy: the subscription ack arrived, or
// the socket stayed open this long. A server that accepts then drops keeps backing off.
const STABLE_MS = 5000;

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const slash = (s: string) => '/' + s.replace(/^\/+/, '');

/** 'success' / 'failed' for a subscription ack, null for anything else. */
function subscriptionAck(raw: unknown): 'success' | 'failed' | null {
	try {
		const msg = JSON.parse(String(raw));
		if (msg?.type !== 'notification_subscription') return null;
		const status = msg?.message?.status;
		return status === 'success' || status === 'failed' ? status : null;
	} catch {
		return null;
	}
}

const within = (subpath: string, root: string) =>
	subpath === root || subpath.startsWith(root + '/');

/** Parses one websocket frame; null for acks, other message types and junk. */
export function parseLiveEvent(raw: unknown): LiveEvent | null {
	let msg: { type?: unknown; message?: Record<string, unknown> } | null;
	try {
		msg = JSON.parse(String(raw));
	} catch {
		return null;
	}
	if (msg?.type !== 'notification_subscription') return null;
	const m = msg.message;
	if (!m || typeof m !== 'object' || 'status' in m) return null; // subscription ack
	return {
		space: str(m.space),
		subpath: slash(str(m.subpath)),
		shortname: str(m.shortname),
		action_type: str(m.action_type),
		owner_shortname: str(m.owner_shortname)
	};
}

/**
 * One websocket per signed-in session, subscribed to the user's inbox `/notifications/<me>`.
 * Each event invalidates the cache by subpath, reloads the forum store for /settings and
 * /categories, and is passed to every `on()` listener.
 *
 * Why only the inbox (csdmart v1.7.12, LIVE-1):
 * - The realtime notifier publishes an event only to the channels of its *non-root* subpath
 *   prefixes (`/c`, `/c/pub`, `/c/pub/<cat>`, …), matched exactly, so a "/" subscription hears
 *   nothing.
 * - `WsConnectionManager.Subscribe` first drops every channel the user already had, and channels
 *   belong to the user, not the socket: each user hears exactly one channel, the last one any of
 *   their tabs asked for. Subscribing to several (settings, categories, each tier, the inbox)
 *   leaves only the last.
 * So the one channel is the inbox: it is the same for every tab of the user, and it carries what
 * is personal (bell, toasts). The notifications store also refreshes the post a new
 * notification points at (a reply to my thread, a lock, an accepted answer). Everything else is
 * kept fresh by the cache's revalidation by age (`setLiveCoverage` tells it what live covers).
 */
class Live {
	status = $state<Status>('off');

	#ws: WebSocket | null = null;
	#token: string | null = null;
	#user: string | null = null;
	#covered = false; // the inbox subscription was acknowledged on the open socket
	#attempt = 0;
	#retry: Timer | null = null;
	#forumTimer: Timer | null = null;
	#stableTimer: Timer | null = null;
	#wasOpen = false;
	#listeners = new Set<(e: LiveEvent) => void>();

	/** Opens the socket for `user` (signed in with `token`); a no-op when it is already theirs. */
	connect = (token: string, user: string): void => {
		if (this.#token === token && this.#user === user && (this.#ws || this.#retry)) return;
		this.disconnect();
		this.#token = token;
		this.#user = user;
		this.#open();
	};

	disconnect = (): void => {
		this.#token = null;
		this.#user = null;
		this.#covered = false;
		this.#attempt = 0;
		this.#wasOpen = false;
		if (this.#retry) clearTimeout(this.#retry);
		this.#retry = null;
		if (this.#forumTimer) clearTimeout(this.#forumTimer);
		this.#forumTimer = null;
		this.#clearStable();
		const ws = this.#ws;
		this.#ws = null;
		if (ws) {
			ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
			try {
				ws.close();
			} catch {
				// already closed
			}
		}
		this.status = 'off';
	};

	/** Whether live events reach this subpath right now (the acknowledged inbox, and below). */
	covers = (subpath: string): boolean =>
		this.#covered && this.#user !== null && within(subpath, inboxPath(this.#user));

	/** Subscribes to every event; returns the unsubscribe function. */
	on = (fn: (e: LiveEvent) => void): (() => void) => {
		this.#listeners.add(fn);
		return () => {
			this.#listeners.delete(fn);
		};
	};

	/** Routes one event as if it came from the socket (also used by tests). */
	dispatch = (e: LiveEvent): void => {
		const { space } = getConfig();
		if (e.space && e.space !== space) return;
		const profile = /^\/profiles\/([^/]+)/.exec(e.subpath);
		if (profile) forgetProfile(profile[1]);
		invalidate(e.subpath);
		if (/^\/(settings|categories)(\/|$)/.test(e.subpath)) this.#reloadForum();
		this.#notify(e);
	};

	#notify(e: LiveEvent): void {
		for (const fn of this.#listeners) {
			try {
				fn(e);
			} catch (err) {
				console.error('montada: live listener failed', err);
			}
		}
	}

	#open(): void {
		const token = this.#token;
		const user = this.#user;
		if (!token || !user || typeof WebSocket === 'undefined') return;
		const { dmartUrl, space } = getConfig();
		let ws: WebSocket;
		try {
			ws = new WebSocket(
				`${dmartUrl.replace(/^http/, 'ws')}/ws?token=${encodeURIComponent(token)}`
			);
		} catch {
			this.#reconnect();
			return;
		}
		this.#ws = ws;
		this.status = 'connecting';
		ws.onopen = () => {
			this.status = 'open';
			this.#clearStable();
			this.#stableTimer = setTimeout(() => this.#healthy(), STABLE_MS);
			ws.send(
				JSON.stringify({
					type: 'notification_subscription',
					space_name: space,
					subpath: inboxPath(user)
				})
			);
			// After a drop, inbox events may have been missed: the inbox is all live covers, so
			// refresh it and tell the listeners (the bell reloads only on inbox events). The rest
			// is revalidated by age as always; refetching everything on screen here would cost a
			// burst per tab each time dmart restarts.
			if (this.#wasOpen) {
				invalidate(inboxPath(user));
				this.#notify({
					space,
					subpath: inboxPath(user),
					shortname: '',
					action_type: 'reconnect',
					owner_shortname: ''
				});
			}
			this.#wasOpen = true;
		};
		ws.onmessage = (m) => {
			const ack = subscriptionAck(m.data);
			if (ack) {
				this.#healthy(); // the server answered: the connection itself is fine
				this.#covered = ack === 'success';
				if (ack === 'failed')
					console.warn('montada: live updates unavailable (inbox subscription refused)');
				return;
			}
			const e = parseLiveEvent(m.data);
			if (e) this.dispatch(e);
		};
		ws.onclose = (ev) => {
			if (this.#ws !== ws) return;
			this.#ws = null;
			this.#covered = false;
			this.#clearStable();
			if (!this.#token || ev.code === POLICY_VIOLATION) {
				this.status = 'off';
				return;
			}
			this.#reconnect();
		};
	}

	#healthy(): void {
		this.#clearStable();
		this.#attempt = 0;
	}

	#clearStable(): void {
		if (this.#stableTimer) clearTimeout(this.#stableTimer);
		this.#stableTimer = null;
	}

	#reconnect(): void {
		this.status = 'connecting';
		// jittered over the step's second half, so tabs dropped together (a dmart restart) do
		// not all come back in the same instant
		const step = Math.min(BACKOFF_MAX, BACKOFF_MIN * 2 ** this.#attempt);
		const delay = step / 2 + (Math.random() * step) / 2;
		this.#attempt++;
		this.#retry = setTimeout(() => {
			this.#retry = null;
			this.#open();
		}, delay);
	}

	#reloadForum(): void {
		if (this.#forumTimer) return;
		this.#forumTimer = setTimeout(() => {
			this.#forumTimer = null;
			forum.load().catch((err) => console.error('montada: forum reload failed', err));
		}, FORUM_RELOAD_MS);
	}
}

export const live = new Live();
setLiveCoverage(live.covers);
