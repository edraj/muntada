// Jawab's thread view, drawn from a model stub: the post contract (`data-post`, `tabindex`, the
// accepted copy's key without an `id`), the accepted copy without comments ("N comments" jumps to
// the original), Follow once in the question's vote column (a deleted question too), no comments
// under the question, the comments under each answer (opened as it comes into view, the first
// five, "Show N more comments" and its read tracking), and the wording of a thread that isn't a
// question. The post's content and footer, the side conversation, the profile parts and the
// right column are stubs: they have their own tests.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { layoutReplies } from '$lib/forum/conversations';
import { at, r as row, reply } from '$lib/forum/conversations.testkit';
import type { Category, Reply, Thread } from '$lib/model/types';
import type { Opened, ThreadViewModel } from '../threadModel';

const h = vi.hoisted(() => ({
	observed: [] as { node: Element; onpass: () => void }[],
	/** The blocks watched for being scrolled past (observeCrossed). */
	crossed: [] as { node: Element; oncross: () => void }[],
	/** The props each SideConversation was drawn with (read when asked). */
	sides: [] as Record<string, unknown>[],
	/** The props each post's foot (PostFoot) was drawn with. */
	feet: [] as Record<string, unknown>[],
	reactions: true,
	/** A component module that draws nothing. */
	stub: () => ({ default: () => {} })
}));

vi.mock('$lib/components/thread/PostBody.svelte', h.stub);
vi.mock('$lib/components/thread/PostFoot.svelte', () => ({
	default: (_anchor: Node, props: Record<string, unknown>) => void h.feet.push(props)
}));
vi.mock('$lib/components/forum/Avatar.svelte', h.stub);
vi.mock('$lib/components/forum/UserLink.svelte', h.stub);
vi.mock('$lib/components/forum/MemberTags.svelte', h.stub);
vi.mock('$lib/components/forum/MentionCard.svelte', h.stub);
vi.mock('$lib/components/post/ReactionTooltip.svelte', h.stub);
vi.mock('./ThreadSide.svelte', h.stub);
// The conversation: its props are kept; its `more` snippet (Show N more comments) is drawn.
vi.mock('$lib/components/thread/SideConversation.svelte', () => ({
	default: (anchor: Node, props: Record<string, unknown> & { more?: (a: Node) => void }) => {
		h.sides.push(props);
		props.more?.(anchor);
	}
}));
vi.mock('$lib/components/thread/passed', () => ({
	observePass: (node: Element, onpass: () => void) => {
		h.observed.push({ node, onpass });
		return () => {};
	}
}));
vi.mock('./crossed', () => ({
	observeCrossed: (node: Element, oncross: () => void) => {
		h.crossed.push({ node, oncross });
		return () => {};
	}
}));
vi.mock('$lib/forum/reactions', async (actual) => ({
	...(await actual<typeof import('$lib/forum/reactions')>()),
	threadReactions: () => ({ data: new Map(), loading: false, error: null, refresh: vi.fn() })
}));
vi.mock('$lib/state/forum.svelte', () => ({
	forum: {
		get settings() {
			return {
				home: { default_view: 'latest' },
				features: {
					reactions: h.reactions,
					reaction_kinds: ['like', 'insightful'],
					helpful_kind: 'like'
				}
			};
		},
		category: () => undefined
	}
}));
vi.mock('$lib/state/session.svelte', () => ({
	session: {
		user: { shortname: 'bob' },
		isMember: true,
		access: {
			canModerate: () => false,
			canInteract: () => true,
			canRead: () => true,
			canStart: () => true
		}
	}
}));

import { setupI18n } from '$lib/i18n';
import { addJawabMessages } from '$lib/i18n/jawab';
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
	postType: 'question',
	owner: 'ann',
	createdAt: at(0),
	updatedAt: at(0),
	body: {
		title: 'How do I bake bread?',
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
/** m2 has seven comments (c1…c7), m3 one (d1). */
const comments = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'];
const layout = layoutReplies([
	row('m1', null, 1),
	row('m2', null, 2),
	...comments.map((c, i) => row(c, 'm2', 10 + i)),
	row('m3', null, 3),
	row('d1', 'm3', 20)
]);
const sideNames = new Map<string, readonly string[]>([
	['m2', comments],
	['m3', ['d1']]
]);

function model(over: Partial<ThreadViewModel> = {}): ThreadViewModel {
	let doc: HTMLElement | null = null;
	return {
		cat,
		thread,
		qa: true,
		typeLabel: 'Question',
		dateFmt: new Intl.DateTimeFormat('en'),
		total: 11,
		settingsReady: true,
		threadQ: { data: thread, loading: false, error: null },
		firstPage: { data: { items: replies, total: 11 }, loading: false, error: null },
		indexQ: { data: layout.order, loading: false, error: null },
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
		sideNames,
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
		toggle: vi.fn(),
		hide: () => {},
		regionId: (host: string) => `side-${host}`,
		replyTo: vi.fn(),
		onquote: () => {},
		authorOf: () => null,
		passMain: vi.fn(),
		passLine: () => {},
		pass: vi.fn(),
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
	h.crossed = [];
	h.sides = [];
	h.feet = [];
	target = document.createElement('div');
	document.body.append(target);
	comp = mount(ThreadView, { target, props: { model: m } });
	flushSync();
}

beforeAll(async () => {
	await setupI18n('en');
	addJawabMessages();
});
beforeEach(() => {
	h.reactions = true;
	// no IntersectionObserver: inView reports at once (every answer is "in view")
	vi.stubGlobal('IntersectionObserver', undefined);
});
afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	target?.remove();
	vi.unstubAllGlobals();
});

const posts = () => [...target.querySelectorAll<HTMLElement>('[data-post]')];
const follow = () => ({ following: false, busy: false, ontoggle: vi.fn() });
/** The Follow buttons drawn (FollowButton names its `f` key). */
const follows = () => [...target.querySelectorAll('button[aria-keyshortcuts="f"]')];
/** An open conversation's entry, as the page holds it. */
const open = (target: string | null = null): Opened => ({ shown: true, target });

describe("Jawab's ThreadView", () => {
	it('draws the question and the answers in time order, each focusable and anchored', () => {
		render(model());
		expect(posts().map((p) => p.dataset.post)).toEqual(['t1', 'm1', 'm2', 'm3']);
		for (const p of posts()) {
			expect(p.getAttribute('tabindex')).toBe('-1');
			expect(p.id).toBe(p.dataset.post);
		}
		expect(target.querySelector('h1')?.textContent).toContain('How do I bake bread?');
		// the answers are the main-list replies, not the comments
		expect(target.querySelector('[data-testid="jawab-meta"]')?.textContent).toContain('3 answers');
		expect(target.querySelector('#answers-heading')?.textContent).toContain('3 answers');
		expect(target.querySelector('nav')?.textContent).toContain('Questions');
	});

	it('draws the accepted answer as a copy without an anchor and without comments', () => {
		const m = model({
			acceptedName: 'm2',
			acceptedQ: { data: replies[1], loading: false, error: null } as never,
			openHosts: { m2: open() }
		});
		render(m);
		const copy = target.querySelector<HTMLElement>('[data-post=":accepted"]')!;
		expect(copy).not.toBeNull();
		expect(copy.hasAttribute('id')).toBe(false);
		// the original keeps its place and its anchor, marked accepted
		expect(target.querySelectorAll('#m2')).toHaveLength(1);
		const original = target.querySelector<HTMLElement>('#m2')!;
		expect(original.dataset.post).toBe('m2');
		expect(original.querySelector('[data-testid="accepted-label"]')).not.toBeNull();
		// no conversation in the copy's box: only the link to the original's comments
		const box = target.querySelector<HTMLElement>('[data-testid="jawab-accepted"]')!;
		expect(box.querySelector('[data-testid="jawab-comments"]')).toBeNull();
		expect(h.sides.filter((p) => p.host === replies[1])).toHaveLength(1);
		const link = box.querySelector<HTMLAnchorElement>('[data-testid="jawab-accepted-comments"]')!;
		expect(link.getAttribute('href')).toBe('#m2');
		expect(link.textContent).toContain('7 comments');
		link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
		expect(m.jumpTo).toHaveBeenCalledWith('m2', 'pointer');
	});

	it('draws Follow once, in the question vote column, for a member', () => {
		const f = follow();
		render(model({ member: 'bob', follow: f }));
		expect(follows()).toHaveLength(1);
		const question = target.querySelector('[data-post="t1"]')!;
		expect(question.querySelector('[data-testid="jawab-votes"]')!.contains(follows()[0])).toBe(
			true
		);
		(follows()[0] as HTMLButtonElement).click();
		expect(f.ontoggle).toHaveBeenCalledTimes(1);
	});

	it('keeps Follow on a deleted question', () => {
		const gone = { ...thread, body: { ...thread.body, deleted: true } };
		render(model({ member: 'bob', thread: gone, follow: follow() }));
		expect(follows()).toHaveLength(1);
		expect(target.querySelector('[data-post="t1"]')!.contains(follows()[0])).toBe(true);
	});

	it('hangs no comments under the question', () => {
		render(model({ member: 'bob', canWrite: true }));
		const question = target.querySelector('[data-post="t1"]')!;
		const comments = [...target.querySelectorAll('[data-testid="jawab-comments"]')];
		expect(comments).toHaveLength(3);
		expect(comments.some((c) => question.contains(c) || c.contains(question))).toBe(false);
		// each answer's comments come right after it
		expect(comments.map((c) => c.previousElementSibling?.getAttribute('data-post'))).toEqual([
			'm1',
			'm2',
			'm3'
		]);
	});

	it('opens the comments again once the page forgets them, and never toggles an open one', () => {
		// the page's entries, reactive as the page's are
		const hosts = new SvelteMap<string, Opened>();
		const m = model({ toggle: vi.fn((host: string) => void hosts.set(host, open())) });
		// a getter (model() spreads its overrides, which would read it once)
		Object.defineProperty(m, 'openHosts', { get: () => Object.fromEntries(hosts) });
		const calls = () => (m.toggle as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
		render(m);
		// m2 and m3 have comments (m1 none); once open, they aren't toggled again
		expect(calls()).toEqual(['m2', 'm3']);
		hosts.clear();
		flushSync();
		expect(calls()).toEqual(['m2', 'm3', 'm2', 'm3']);
	});

	it('opens the comments of an answer that has some as it comes into view', () => {
		const m = model({ openHosts: { m3: { shown: false, target: null } } });
		render(m);
		// m1 has none; m3 the member hid this visit: only m2 opens
		expect(m.toggle).toHaveBeenCalledTimes(1);
		expect(m.toggle).toHaveBeenCalledWith('m2');
	});

	it('shows the first five comments, then "Show N more comments"', () => {
		render(model({ member: 'bob', openHosts: { m2: open(), m3: open() } }));
		const m2 = h.sides.find((p) => p.host === replies[1])!;
		expect(m2.names).toBe(comments);
		expect(m2.limit).toBe(5);
		const more = target.querySelectorAll('[data-testid="jawab-more-comments"]');
		expect(more).toHaveLength(1);
		expect(more[0].textContent).toContain('Show 2 more comments');
		// m3's one comment needs no button
		expect(h.sides.find((p) => p.host === replies[2])!.limit).toBe(5);
	});

	it('passes the comments the button holds back once it is passed (members only)', () => {
		const m = model({ member: 'bob', openHosts: { m2: open() } });
		render(m);
		const more = target.querySelector('[data-testid="jawab-more-comments"]')!;
		const watch = h.observed.find((o) => o.node === more)!;
		watch.onpass();
		expect(m.pass).toHaveBeenCalledWith(thread, ['c6', 'c7']);
		unmount(comp!);
		comp = null;
		target.remove();
		render(model({ openHosts: { m2: open() } }));
		const visitor = target.querySelector('[data-testid="jawab-more-comments"]')!;
		expect(h.observed.some((o) => o.node === visitor)).toBe(false);
	});

	it('passes a hidden conversation once its "N comments" button is passed (members only)', () => {
		const hidden = { shown: false, target: null };
		const m = model({ member: 'bob', openHosts: { m2: hidden, m3: hidden }, passLine: vi.fn() });
		render(m);
		const toggles = [...target.querySelectorAll('[data-testid="jawab-comments-toggle"]')];
		expect(toggles.map((b) => b.textContent?.trim())).toEqual(['7 comments', '1 comment']);
		// the last answer's hidden comments: nothing else would pass them
		h.observed.find((o) => o.node === toggles[1])!.onpass();
		expect(m.passLine).toHaveBeenCalledWith(thread, 'm3');
		unmount(comp!);
		comp = null;
		target.remove();
		render(model({ openHosts: { m2: hidden, m3: hidden } }));
		const visitor = target.querySelectorAll('[data-testid="jawab-comments-toggle"]');
		expect(visitor).toHaveLength(2);
		expect(h.observed.some((o) => [...visitor].includes(o.node))).toBe(false);
	});

	it("passes a conversation once its answer's comments are scrolled past, open or not (members only)", () => {
		// m2's open (its comments drawn, maybe above the screen after a jump), m3's hidden
		const m = model({
			member: 'bob',
			openHosts: { m2: open(), m3: { shown: false, target: null } },
			passLine: vi.fn()
		});
		render(m);
		const blocks = [...target.querySelectorAll('[data-testid="jawab-comments"]')];
		// the answers with comments are watched, the one without (m1) is not
		const watched = (i: number) => h.crossed.find((c) => c.node === blocks[i]);
		expect(watched(0)).toBeUndefined();
		watched(1)!.oncross();
		expect(m.passLine).toHaveBeenCalledWith(thread, 'm2');
		watched(2)!.oncross();
		expect(m.passLine).toHaveBeenCalledWith(thread, 'm3');
		unmount(comp!);
		comp = null;
		target.remove();
		render(model({ openHosts: { m2: open() } }));
		expect(h.crossed).toHaveLength(0);
	});

	it('shows every comment when the conversation opens at one past the first five', () => {
		render(model({ openHosts: { m2: open('c7') } }));
		expect(h.sides.find((p) => p.host === replies[1])!.limit).toBeUndefined();
		expect(target.querySelector('[data-testid="jawab-more-comments"]')).toBeNull();
	});

	it('offers "Add a comment" under an answer without comments, to those who may write', () => {
		const m = model({ member: 'bob', canWrite: true });
		render(m);
		const m1 = target.querySelectorAll('[data-testid="jawab-comments"]')[0];
		const add = [...m1.querySelectorAll('button')].find((b) =>
			b.textContent?.includes('Add a comment')
		)!;
		add.click();
		expect(m.replyTo).toHaveBeenCalledWith(replies[0]);
	});

	it('says "replies", "posted" and "Reply" on a thread that is not a question', () => {
		const m = model({
			qa: false,
			member: 'bob',
			canReply: true,
			canWrite: true,
			signedIn: true,
			ReplyComposer: (() => {}) as never
		});
		render(m);
		expect(target.querySelector('[data-testid="jawab-meta"]')?.textContent).toContain('Posted');
		// every reply, comments included, as the row's box and Default count them
		expect(target.querySelector('#answers-heading')?.textContent).toContain('11 replies');
		expect(target.querySelector('#your-answer')?.textContent).toContain('Reply');
		expect(target.textContent).not.toMatch(/answer/i);
		// the helpful vote still works there (the question and each reply); nothing is accepted
		expect(target.querySelectorAll('[data-testid="jawab-vote"]')).toHaveLength(4);
		expect(target.querySelector('[data-testid="jawab-accepted"]')).toBeNull();
		expect(target.querySelector('[data-testid="accepted-label"]')).toBeNull();
	});

	it("leaves the helpful kind out of each post's reactions, which the vote column draws", () => {
		render(model({ member: 'bob' }));
		expect(h.feet).toHaveLength(4);
		for (const f of h.feet) expect(f.omitReactions).toEqual(['like']);
		unmount(comp!);
		comp = null;
		target.remove();
		// reactions off: no vote, and nothing to leave out
		h.reactions = false;
		render(model({ member: 'bob' }));
		expect(target.querySelector('[data-testid="jawab-vote"]')).toBeNull();
		for (const f of h.feet) expect(f.omitReactions).toBeUndefined();
	});

	it('says "Your answer" with its hint on a question', () => {
		render(
			model({
				member: 'bob',
				canReply: true,
				canWrite: true,
				signedIn: true,
				ReplyComposer: (() => {}) as never
			})
		);
		const box = target.querySelector('[data-testid="jawab-your-answer"]')!;
		expect(box.querySelector('h2')?.textContent).toContain('Your answer');
		expect(box.textContent).toContain('Answer the question.');
	});

	it("tracks a member's reading of the answers, and nothing for a visitor", () => {
		render(model({ member: 'bob' }));
		const tracked = h.observed.map((o) => (o.node as HTMLElement).dataset.post).filter(Boolean);
		expect(tracked).toEqual(['m1', 'm2', 'm3']);
		unmount(comp!);
		comp = null;
		target.remove();
		render(model());
		expect(h.observed).toEqual([]);
	});
});
