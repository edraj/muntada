import { goto } from '$app/navigation';
import { getConfig } from '$lib/config';
import { getProfile as fetchAccount, hasToken, logout, setToken } from '$lib/dmart/client';
import { removePresence } from '$lib/forum/presence';
import { pushSignIn, pushSignOut } from '$lib/forum/push';
import { ensureOwnProfile, getProfile } from '$lib/forum/profiles';
import { ROLE_SCOPES_MAX, accessFor, type Access } from '$lib/model/access';
import { forumRoleOf, isSuspended } from '$lib/model/tiers';
import { href } from '$lib/nav';
import type { ForumRole, Profile, SessionUser } from '$lib/model/types';
import { invalidateAll, onRefocus } from './cache.svelte';
import { dropMemberDrafts } from './drafts';
// A cycle (forum.svelte imports this module), as through live.svelte: neither reads the other
// at module load, only inside deriveds and methods.
import { forum } from './forum.svelte';
import { live } from './live.svelte';
import { presence } from './presence.svelte';

const TOKEN_KEY = 'montada.token';
const AUTH_PAGE = /^\/(login|register|reset)(\/|$)/;
/** The account's roles are re-read on refocus once the last read is this old. */
export const PROFILE_MAX_AGE_MS = 5 * 60_000;

const stored = {
	get(): string | null {
		try {
			return localStorage.getItem(TOKEN_KEY);
		} catch {
			return null;
		}
	},
	set(t: string): void {
		try {
			localStorage.setItem(TOKEN_KEY, t);
		} catch {
			// no storage: the session lasts for this page only
		}
	},
	remove(): void {
		try {
			localStorage.removeItem(TOKEN_KEY);
		} catch {
			// no storage
		}
	}
};

/**
 * The signed-in user. All methods are bound (safe to pass around, e.g. `initDmart(cfg, session.expire)`).
 * `user`/`profile` are immutable snapshots; role checks are derived from the dmart roles.
 */
class Session {
	user = $state.raw<SessionUser | null>(null);
	profile = $state.raw<Profile | null>(null);
	role: ForumRole = $derived(
		this.user ? forumRoleOf(this.user.roles, getConfig().space) : 'anonymous'
	);
	isMember = $derived(this.role !== 'anonymous');
	isModerator = $derived(this.role === 'moderator' || this.role === 'admin');
	isAdmin = $derived(this.role === 'admin');
	/**
	 * Suspended (feature 7): reads as a member, writes nothing but its own private folders (read
	 * marks, follows, saved posts, mutes, inbox); `access` offers no write.
	 */
	suspended = $derived(!!this.user && isSuspended(this.user.roles, getConfig().space));
	/**
	 * What the person may read, post, react to and moderate, and the scopes their forum-wide
	 * lists query (accessFor): from the account's roles, the forum's custom role definitions and
	 * categories, and whether reading needs a sign-in. Until the settings load, a sign-in counts
	 * as required.
	 */
	access: Access = $derived.by(() => {
		const s = forum.settings;
		const a = accessFor({
			space: getConfig().space,
			role: this.role,
			accountRoles: this.user?.roles ?? [],
			customRoles: s?.custom_roles ?? [],
			categories: forum.categories,
			requireLogin: s?.access.require_login_to_read ?? true,
			suspended: this.suspended
		});
		this.#warnOverflow(a.overflow);
		return a;
	});

	#displayname: string | null = null;
	#expired = false;
	/** When the account (and its roles) was last read from dmart; 0: not signed in. */
	#profileAt = 0;
	#revalidating = false;
	/** The overflow last warned about (joined keys), so each distinct one warns once. */
	#warned = '';

	#warnOverflow(keys: readonly string[]): void {
		const joined = keys.join(',');
		if (joined === this.#warned) return;
		this.#warned = joined;
		// The categories stay in the rail and on their own pages.
		if (keys.length)
			console.warn(
				`montada: past ${ROLE_SCOPES_MAX} category scopes, forum-wide lists and counts leave out`,
				keys
			);
	}

	/**
	 * The forum profile read the last restore() started: settles (never rejects) once
	 * `profile` holds it. restore() returns without waiting for it, so the forum loads alongside.
	 */
	profileReady: Promise<void> = Promise.resolve();

	/**
	 * Stored token → GET /user/profile → user and live socket; the forum profile is read in the
	 * background (profileReady). A rejected token is dropped quietly.
	 */
	restore = async (): Promise<void> => {
		const token = stored.get();
		if (!token) {
			this.#clear();
			return;
		}
		setToken(token);
		const me = await fetchAccount();
		if (!me) {
			this.#clear();
			return;
		}
		this.#expired = false;
		this.#displayname = me.displayname;
		this.#profileAt = Date.now();
		const user = { shortname: me.shortname, roles: me.roles, email: me.email };
		this.user = user;
		this.profileReady = getProfile(me.shortname)
			.catch(() => null)
			.then((p) => {
				if (this.user === user) this.profile = p; // not someone signed in since
			});
		live.connect(token, me.shortname);
	};

	/**
	 * On refocus: re-reads the account when the last read is older than PROFILE_MAX_AGE_MS, so
	 * roles given or taken meanwhile (custom roles included) change `access` without a reload.
	 * One read at a time; a failure is logged and the session kept. A token dmart no longer
	 * accepts ends the session as `expire` does. Never rejects.
	 */
	revalidate = (): void => {
		const before = this.user;
		if (!before || this.#revalidating || Date.now() - this.#profileAt < PROFILE_MAX_AGE_MS) return;
		this.#revalidating = true;
		void (async () => {
			try {
				const me = await fetchAccount();
				if (this.user !== before) return; // signed out or in meanwhile: theirs to keep
				if (!me) {
					if (!hasToken()) this.expire();
					return;
				}
				this.#profileAt = Date.now();
				if (me.shortname !== before.shortname) return;
				const same = (a: readonly string[], b: readonly string[]) =>
					a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');
				if (!same(me.roles, before.roles) || me.email !== before.email)
					this.user = { ...before, roles: me.roles, email: me.email };
			} catch (err) {
				console.error('montada: could not re-read the account', err);
			} finally {
				this.#revalidating = false;
			}
		})();
	};

	/** After a successful dmart login: persist, restore, and create the forum profile on first sign-in. */
	signIn = async (token: string): Promise<void> => {
		stored.set(token);
		setToken(token);
		await this.restore();
		await this.profileReady; // ensureOwnProfile's result must be the last word on `profile`
		const user = this.user as SessionUser | null;
		if (!user) throw new Error('The sign-in token was not accepted');
		if (this.isMember) {
			try {
				this.profile = await ensureOwnProfile(user.shortname, this.#displayname ?? user.shortname);
			} catch (e) {
				console.warn('montada: could not create the forum profile', e);
			}
		}
		// a phone notification subscription left on this browser by someone else stops here
		void pushSignIn(user.shortname);
		invalidateAll();
	};

	/**
	 * Ends the session on the server (best effort) and locally, and drops the member's drafts
	 * from this browser. An expired session (expire) keeps them for the next sign-in.
	 */
	signOut = async (): Promise<void> => {
		const member = this.user?.shortname ?? null;
		if (member && forum.settings?.features.online) {
			presence.halt(member); // user stays set during the awaits: sync must not restart it
			// best effort: never blocks sign-out
			await removePresence(member).catch((e) => console.warn('montada: presence', e));
		}
		// phone notifications stop on this browser, while the session can still remove the device
		// (best effort: never blocks sign-out)
		if (member) await pushSignOut(member);
		await logout();
		if (member) dropMemberDrafts(member);
		this.#clear();
		this.#expired = false;
	};

	/**
	 * After the account deleted itself (deleteOwnAccount, which drops the dead token): ends the
	 * session here without a server call, stops presence writes and drops the member's drafts.
	 */
	forgetDeleted = (): void => {
		const member = this.user?.shortname ?? null;
		if (member) {
			presence.halt(member);
			dropMemberDrafts(member);
		}
		setToken(null);
		this.#clear();
		this.#expired = false;
	};

	/** The client's onUnauthorized: clear without a server call and go to login once, with a return URL. */
	expire = (): void => {
		if (this.#expired) return;
		this.#expired = true;
		setToken(null);
		this.#clear();
		const here = location.pathname + location.search;
		void goto(
			AUTH_PAGE.test(location.pathname)
				? href('/login')
				: href(`/login?next=${encodeURIComponent(here)}`)
		);
	};

	#clear(): void {
		const had = this.user !== null || stored.get() !== null;
		stored.remove();
		this.user = null;
		this.profile = null;
		this.#displayname = null;
		this.#profileAt = 0;
		live.disconnect();
		if (had) invalidateAll();
	}
}

export const session = new Session();
onRefocus(session.revalidate);
