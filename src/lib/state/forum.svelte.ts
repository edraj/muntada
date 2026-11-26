import { fetchCategories, fetchForumEntry } from '$lib/forum/settings';
import { SUB } from '$lib/model/paths';
import type { Category, ForumSettings, PostType } from '$lib/model/types';
import { onRefocus, outdated } from './cache.svelte';
import { session } from './session.svelte';

const TAGS = [SUB.settings, SUB.categories];

const byOrder = (a: Category, b: Category) => a.order - b.order || a.key.localeCompare(b.key);

/** Parents before their children, each level sorted by `order`; orphans are treated as roots. */
function treeOrder(cats: Category[]): Category[] {
	const keys = cats.map((c) => c.key);
	const kids: Record<string, Category[]> = {};
	const roots: Category[] = [];
	for (const c of cats) {
		if (c.parent && c.parent !== c.key && keys.includes(c.parent)) {
			(kids[c.parent] ??= []).push(c);
		} else roots.push(c);
	}
	const out: Category[] = [];
	const walk = (c: Category) => {
		if (out.includes(c)) return;
		out.push(c);
		for (const k of (kids[c.key] ?? []).sort(byOrder)) walk(k);
	};
	roots.sort(byOrder).forEach(walk);
	return out;
}

/**
 * Forum-wide data: settings (+ brand asset URLs) and categories. Loaded at boot, reloaded on
 * /settings and /categories live events, and otherwise (no live coverage) when the window regains
 * focus or becomes visible and the data is older than 30 s. `settings` and `categories` are
 * immutable snapshots (structuredClone them before editing).
 */
class Forum {
	settings = $state.raw<ForumSettings | null>(null);
	categories = $state.raw<Category[]>([]);
	/** null until the first load; false when the settings entry is missing (→ /setup). */
	installed = $state<boolean | null>(null);
	/** URL of the settings `logo` attachment, or null. */
	logo = $state<string | null>(null);
	/** URL of the settings `favicon` attachment, or null. */
	favicon = $state<string | null>(null);
	/** URL of the settings `auth_background` attachment (the sign-in panel's image), or null. */
	authBackground = $state<string | null>(null);
	/** URL of the settings `app_icon` attachment (the installed app's icon), or null. */
	appIcon = $state<string | null>(null);
	/** URL of the settings `social_image` attachment (default 1200x630 OG card), or null. */
	socialImage = $state<string | null>(null);

	#inflight: Promise<void> | null = null;
	#again = false;
	#loadedAt = 0;

	/** Concurrent calls share one load; a call during a load triggers one more afterwards. */
	load = (): Promise<void> => {
		if (this.#inflight) {
			this.#again = true;
			return this.#inflight;
		}
		this.#inflight = (async () => {
			try {
				do {
					this.#again = false;
					await this.#fetch();
				} while (this.#again);
			} finally {
				this.#inflight = null;
			}
		})();
		return this.#inflight;
	};

	/** Reloads when the data is older than 30 s and no live event keeps it fresh. Never rejects. */
	revalidate = (): void => {
		if (this.#inflight || !outdated(this.#loadedAt, TAGS)) return;
		this.load().catch((err) => console.error('montada: forum reload failed', err));
	};

	async #fetch(): Promise<void> {
		const [entry, cats] = await Promise.allSettled([fetchForumEntry(), fetchCategories()]);
		if (entry.status === 'rejected') throw entry.reason;
		if (!entry.value) {
			this.settings = null;
			this.categories = [];
			this.logo = null;
			this.favicon = null;
			this.authBackground = null;
			this.appIcon = null;
			this.socialImage = null;
			this.installed = false;
			return;
		}
		if (cats.status === 'rejected') throw cats.reason;
		this.settings = entry.value.settings;
		this.logo = entry.value.logo;
		this.favicon = entry.value.favicon;
		this.authBackground = entry.value.auth_background;
		this.appIcon = entry.value.app_icon;
		this.socialImage = entry.value.social_image;
		this.categories = cats.value;
		this.installed = true;
		this.#loadedAt = Date.now();
	}

	category = (key: string): Category | undefined => this.categories.find((c) => c.key === key);

	/**
	 * Categories the person can read (session.access: their tiers, and the categories their
	 * custom roles read), parents before children, sorted by order.
	 */
	visibleCategories = (): Category[] => {
		if (!this.settings) return [];
		const access = session.access;
		return treeOrder(this.categories.filter((c) => access.canRead(c)));
	};

	/** The post types allowed in a category, in settings order (all types when it lists none). */
	postTypesFor = (c: Category): PostType[] => {
		const all = this.settings?.post_types ?? [];
		if (!c.post_types.length) return all;
		return all.filter((pt) => c.post_types.includes(pt.key));
	};
}

export const forum = new Forum();
onRefocus(forum.revalidate);
