// Saha's thread view, drawn from a model stub: the post contract (`data-post`, `tabindex`, the
// accepted copy's key without an `id`), read tracking only for members, and the marks of what is
// new since the last visit (the jump link and the divider). The post's content and footer, the
// side conversations, the reply box and the right column are stubs: they have their own tests.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { layoutReplies } from '$lib/forum/conversations';
import { at, r as row, reply } from '$lib/forum/conversations.testkit';
import type { Category, Reply, Thread } from '$lib/model/types';
import type { ThreadViewModel } from '../threadModel';

const h = vi.hoisted(() => ({
	observed: [] as Element[],
	/** A component module that draws nothing. */
	stub: () => ({ default: () => {} })
}));

vi.mock('$lib/components/thread/PostBody.svelte', h.stub);
vi.mock('$lib/components/thread/PostFoot.svelte', h.stub);
vi.mock('$lib/components/thread/SideThread.svelte', h.stub);
vi.mock('$lib/components/thread/ReplyFooter.svelte', h.stub);
vi.mock('$lib/components/forum/Avatar.svelte', h.stub);
vi.mock('$lib/components/forum/UserLink.svelte', h.stub);
vi.mock('$lib/components/forum/MemberTags.svelte', h.stub);
vi.mock('$lib/components/forum/MentionCard.svelte', h.stub);
vi.mock('$lib/components/post/ReactionTooltip.svelte', h.stub);
vi.mock('./ThreadSide.svelte', h.stub);
vi.mock('$lib/components/thread/passed', () => ({
	observePass: (node: Element) => {
		h.observed.push(node);
		return () => {};
	}
}));
vi.mock('$lib/forum/profiles', () => ({ cachedProfile: () => ({ data: null }) }));
vi.mock('$lib/state/forum.svelte', () => ({ forum: { settings: null } }));
vi.mock('$lib/state/session.svelte', () => ({
	session: { access: { canModerate: () => false } }
}));

import { setupI18n } from '$lib/i18n';
import { addSahaMessages } from '$lib/i18n/saha';
import ThreadView from './ThreadView.svelte';

const cat = {
	key: 'general',
	name: { en: 'General' },
	description: {},
	icon: '',
	color: '',
	order: 0,
	parent: null,
	post_types: [],
	tier: 'pub'
} as Category;
const thread = {
	uuid: 'u1',
	ref: { subpath: '/c/pub/general', shortname: 't1' },
	shortname: 't1',
	tier: 'pub',
	category: 'general',
	postType: '',
	owner: 'ann',
	createdAt: at(0),
	updatedAt: at(0),
	body: {
		title: 'A thread',
		body: 'text',
		tags: [],
		pinned: false,
		locked: false,
		deleted: false,
		accepted_reply: null,
		poll: null,
		fields: {}
	}
} as Thread;
const replies: Reply[] = [reply('m1', null, 1), reply('m2', null, 2), reply('m3', null, 3)];
const layout = layoutReplies(replies.map((x) => row(x.shortname, null, 1)));

function model(over: Partial<ThreadViewModel> = {}): ThreadViewModel {
	let doc: HTMLElement | null = null;
	return {
		cat,
		thread,
		qa: false,
		typeLabel: '',
		dateFmt: new Intl.DateTimeFormat('en'),
		total: replies.length,
		settingsReady: true,
		threadQ: { data: thread, loading: false, error: null },
		firstPage: { data: { items: replies, total: 3 }, loading: false, error: null },
		indexQ: { data: [], loading: false, error: null },
		pagesLoading: false,
		acceptedName: null,
		acceptedQ: null,
		acceptedKey: ':accepted',
		shown: replies.map((r, i) => ({ r, n: i + 1 })),
		before: 0,
		decided: true,
		replyLayout: layout,
		earlier: null,
		showMore: false,
		gapLoading: false,
		later: 0,
		openHosts: {},
		sideNames: new Map(),
		lineBase: null,
		firstNew: null,
		member: null,
		signedIn: false,
		canReply: false,
		canWrite: false,
		loginHref: '/login',
		accessTiers: [],
		ReplyComposer: null,
		partsFailed: false,
		partsRetried: false,
		retryParts: () => {},
		reactionTether: {},
		back: { href: '/latest', label: 'Latest' },
		follow: undefined,
		prev: null,
		next: null,
		jumpPhase: null,
		repliesPath: '/c/pub/general/t1',
		timeline: null,
		unfold: () => {},
		loadMore: () => {},
		toggle: () => {},
		hide: () => {},
		regionId: (host: string) => `side-${host}`,
		replyTo: () => {},
		onquote: () => {},
		authorOf: () => null,
		passMain: vi.fn(),
		passLine: () => {},
		pass: () => {},
		settling: () => false,
		arrived: () => {},
		noteSide: () => {},
		jumpTo: vi.fn(),
		quote: { get: () => undefined, set: () => {} },
		quoteOf: { get: () => null, set: () => {} },
		prefill: () => ({ get: () => undefined, set: () => {} }),
		doc: { get: () => doc, set: (el: HTMLElement | null) => (doc = el) },
		...over
	} as unknown as ThreadViewModel;
}

let target: HTMLElement;
let comp: ReturnType<typeof mount> | null = null;
function render(m: ThreadViewModel) {
	h.observed = [];
	target = document.createElement('div');
	document.body.append(target);
	comp = mount(ThreadView, { target, props: { model: m } });
	flushSync();
}

beforeAll(async () => {
	await setupI18n('en');
	addSahaMessages();
});

afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	target?.remove();
});

const posts = () => [...target.querySelectorAll<HTMLElement>('[data-post]')];

describe("Saha's ThreadView", () => {
	it('draws the opening post and the replies in time order, each focusable and anchored', () => {
		render(model());
		expect(posts().map((p) => p.dataset.post)).toEqual(['t1', 'm1', 'm2', 'm3']);
		for (const p of posts()) {
			expect(p.getAttribute('tabindex')).toBe('-1');
			expect(p.id).toBe(p.dataset.post);
		}
		expect(target.querySelector('h1')?.textContent).toContain('A thread');
		expect(target.textContent).toContain('Back to');
	});

	it('draws the accepted answer under the question as a copy without an anchor', () => {
		const accepted = replies[1];
		render(
			model({
				acceptedName: 'm2',
				acceptedQ: { data: accepted, loading: false, error: null } as never
			})
		);
		const copy = target.querySelector<HTMLElement>('[data-post=":accepted"]')!;
		expect(copy).not.toBeNull();
		expect(copy.hasAttribute('id')).toBe(false);
		// the reply in its place keeps the anchor, so `#m2` lands there
		expect(target.querySelectorAll('#m2')).toHaveLength(1);
		expect(target.querySelector('#m2')?.getAttribute('data-post')).toBe('m2');
	});

	it('marks the first new reply and links to it when the member has been here before', () => {
		const m = model({ member: 'bob', firstNew: { name: 'm2', count: 2 } });
		render(m);
		const link = target.querySelector<HTMLAnchorElement>('[data-testid="saha-jump-new"]')!;
		expect(link.getAttribute('href')).toBe('#m2');
		expect(link.textContent).toContain('2 new, jump to the first');
		// the divider sits in m2's item, just before its post
		const divider = target.querySelector('[data-testid="saha-new-divider"]')!;
		expect(divider.textContent).toContain('New since your last visit');
		expect(divider.nextElementSibling?.getAttribute('data-post')).toBe('m2');
		// a landing on m2 (scrollIntoView, block start) keeps the divider above it in view
		expect(divider.nextElementSibling?.className).toContain('scroll-mt-12');
		expect(target.querySelectorAll('[data-testid="saha-new-divider"]')).toHaveLength(1);
		link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
		expect(m.jumpTo).toHaveBeenCalledWith('m2', 'pointer');
	});

	it('shows neither mark without a first new reply', () => {
		render(model({ member: 'bob' }));
		expect(target.querySelector('[data-testid="saha-jump-new"]')).toBeNull();
		expect(target.querySelector('[data-testid="saha-new-divider"]')).toBeNull();
	});

	const follow = () => ({ following: false, busy: false, ontoggle: vi.fn() });
	/** The Follow buttons drawn (FollowButton names its `f` key). */
	const follows = () => [...target.querySelectorAll('button[aria-keyshortcuts="f"]')];

	it('draws Follow once, in the opening post, for a member', () => {
		const f = follow();
		render(model({ member: 'bob', follow: f }));
		expect(follows()).toHaveLength(1);
		const first = target.querySelector('[data-post="t1"]')!;
		expect(first.contains(follows()[0])).toBe(true);
		(follows()[0] as HTMLButtonElement).click();
		expect(f.ontoggle).toHaveBeenCalledTimes(1);
	});

	it('keeps Follow on a deleted opening post', () => {
		const gone = { ...thread, body: { ...thread.body, deleted: true } };
		render(model({ member: 'bob', thread: gone, follow: follow() }));
		expect(follows()).toHaveLength(1);
		expect(target.querySelector('[data-post="t1"]')!.contains(follows()[0])).toBe(true);
	});

	it('draws no Follow without one in the model (a visitor)', () => {
		render(model());
		expect(follows()).toHaveLength(0);
	});

	it("tracks a member's reading of the replies, and nothing for a visitor", () => {
		render(model({ member: 'bob' }));
		expect(h.observed.map((n) => (n as HTMLElement).dataset.post)).toEqual(['m1', 'm2', 'm3']);
		unmount(comp!);
		comp = null;
		target.remove();
		render(model());
		expect(h.observed).toEqual([]);
	});
});
