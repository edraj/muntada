import { describe, expect, it } from 'vitest';
import {
	layoutReplies,
	lineKey,
	lineSummary,
	openingTarget,
	passedThrough,
	placeOf,
	replyIntent,
	seenRun,
	sideArrival,
	sidePageNames,
	sideReplyRecipients,
	sideWindowFor
} from './conversations';
import { at, r, reply } from './conversations.testkit';
import { extractMentions } from '$lib/markdown';
import type { ReadRecord } from '$lib/model/types';

describe('layoutReplies', () => {
	it('parent null: main replies in index order, numbered by position', () => {
		const l = layoutReplies([r('a', null, 1), r('b', null, 2)]);
		expect(l.main).toEqual(['a', 'b']);
		expect([l.sides.size, l.orphans.length, l.position.get('b')]).toEqual([0, 0, 1]);
	});
	it('a side reply groups under its parent and leaves the main list', () => {
		const l = layoutReplies([r('a', null, 1), r('s1', 'a', 2), r('b', null, 3), r('s2', 'a', 4)]);
		expect(l.main).toEqual(['a', 'b']);
		expect(l.sides.get('a')?.map((x) => x.shortname)).toEqual(['s1', 's2']);
		expect([l.hostOf.get('s2'), l.mainIndex.get('b'), l.position.get('s2')]).toEqual(['a', 1, 3]);
	});
	it('a side reply as parent flattens to its host', () => {
		const l = layoutReplies([r('a', null, 1), r('s1', 'a', 2), r('s2', 's1', 3)]);
		expect(l.hostOf.get('s2')).toBe('a');
		expect(l.sides.get('a')?.map((x) => x.shortname)).toEqual(['s1', 's2']);
	});
	it('a missing parent makes an orphan, shown in the main list at its time', () => {
		const l = layoutReplies([r('a', null, 1), r('o', 'gone', 2), r('b', null, 3)]);
		expect([l.main, l.orphans]).toEqual([['a', 'o', 'b'], ['o']]);
	});
	it('a reply under an orphan groups under the orphan', () => {
		const l = layoutReplies([r('o', 'gone', 1), r('s', 'o', 2)]);
		expect([l.main, l.hostOf.get('s')]).toEqual([['o'], 'o']);
	});
	it('"", a self-parent and a cycle are orphans, never a loop', () => {
		const l = layoutReplies([r('e', '', 1), r('me', 'me', 2), r('x', 'y', 3), r('y', 'x', 4)]);
		expect([l.main, l.orphans]).toEqual([
			['e', 'me', 'x', 'y'],
			['e', 'me', 'x', 'y']
		]);
	});
	it('placeOf: a main reply, a side reply, an unknown name', () => {
		const l = layoutReplies([r('a', null, 1), r('b', null, 2), r('s', 'b', 3)]);
		expect([placeOf(l, 'b'), placeOf(l, 's'), placeOf(l, 'nope')]).toEqual([
			{ main: 1, host: null },
			{ main: 1, host: 'b' },
			null
		]);
	});
	it('a side reply that is older than its host in the index still groups under it', () => {
		const l = layoutReplies([r('s', 'a', 1), r('a', null, 2)]);
		expect([l.main, l.hostOf.get('s')]).toEqual([['a'], 'a']);
	});
});

describe('the seen run, the opening point and line summaries', () => {
	const rec = (seen: number): ReadRecord => ({
		key: 'k',
		threadSubpath: '/c/pub/general/t1',
		seen,
		readAt: at(0)
	});
	const l = layoutReplies([
		r('a', null, 1),
		r('s1', 'a', 2),
		r('b', null, 3),
		r('s2', 'a', 4, 'dave', true),
		r('c', null, 5)
	]);
	it('passing main replies in order grows seen; a gap stops it', () => {
		expect(seenRun(l, new Set(['a', 'b', 'c']), 0)).toBe(1); // s1 not passed
	});
	it('passing a closed line counts its side replies', () => {
		const line = l.sides.get('a')!.map((x) => x.shortname);
		expect(seenRun(l, new Set(['a', ...line, 'b', 'c']), 0)).toBe(5);
	});
	it('an existing record continues from its base and never goes below it, also past the end', () => {
		expect(seenRun(l, new Set(['b']), 2)).toBe(3);
		expect(seenRun(l, new Set(), 4)).toBe(4);
		expect(seenRun(l, new Set(['a']), 9)).toBe(9);
	});
	it('a side reply posted later under an old reply sits past the run until its line is passed again', () => {
		const later = layoutReplies([...l.order, r('s3', 'a', 6)]);
		const passedBefore = new Set(['a', 's1', 'b', 's2', 'c']);
		expect(seenRun(later, passedBefore, 0)).toBe(5);
		expect(seenRun(later, new Set([...passedBefore, 's3']), 0)).toBe(6);
	});
	it("the member's own replies count as passed: your own side reply never holds the run back", () => {
		// s1 is Carol's (the testkit's default owner); Dave passed a and b only
		expect(seenRun(l, new Set(['a', 'b']), 0)).toBe(1);
		expect(seenRun(l, new Set(['a', 'b']), 0, 'carol')).toBe(3);
		// someone else's own replies are not yours
		expect(seenRun(l, new Set(['a', 'b']), 0, 'dave')).toBe(1);
		// s2 is Dave's: passing a, b and c counts it for him
		expect(seenRun(l, new Set(['a', 's1', 'b', 'c']), 0, 'dave')).toBe(5);
	});
	it('lineSummary leaves the member\'s own side replies out of the line\'s "N new"', () => {
		const mine = layoutReplies([
			r('h', null, 1, 'dave'),
			r('s1', 'h', 2, 'dave'),
			r('s2', 'h', 3, 'carol'),
			r('s3', 'h', 4, 'dave')
		]);
		expect(lineSummary(mine, 'h', 1)?.fresh).toBe(3);
		expect(lineSummary(mine, 'h', 1, 'carol')?.fresh).toBe(2);
		expect(lineSummary(mine, 'h', 1, 'dave')?.fresh).toBe(1);
		// the count and the names still include them
		expect(lineSummary(mine, 'h', 1, 'carol')).toMatchObject({
			count: 3,
			names: ['dave', 'carol']
		});
		expect(lineSummary(mine, 'h', null, 'carol')?.fresh).toBe(0);
	});
	it('openingTarget: no record or nothing new → null; a main reply; a side reply → its host', () => {
		expect(openingTarget(l, undefined)).toBeNull();
		expect(openingTarget(l, rec(5))).toBeNull();
		expect(openingTarget(l, rec(2))).toEqual({ reply: 'b', main: 1, host: null });
		expect(openingTarget(l, rec(1))).toEqual({ reply: 's1', main: 0, host: 'a' });
	});
	it('lineSummary: count with deleted, names without them, most recent first; fresh from seen; null seen → 0', () => {
		expect(lineSummary(l, 'a', 3)).toEqual({
			count: 2,
			names: ['carol'],
			lastActive: at(4),
			fresh: 1
		});
		expect(lineSummary(l, 'a', null)?.fresh).toBe(0);
		expect(lineSummary(l, 'b', 0)).toBeNull();
	});
	it('lineSummary names at most three people (five authors → the three most recent)', () => {
		const five = layoutReplies([
			r('h', null, 1),
			r('s1', 'h', 2, 'u1'),
			r('s2', 'h', 3, 'u2'),
			r('s3', 'h', 4, 'u3'),
			r('s4', 'h', 5, 'u4'),
			r('s5', 'h', 6, 'u5'),
			r('s6', 'h', 7, 'u3') // u3 again: distinct, counted at its latest reply
		]);
		const s = lineSummary(five, 'h', 0)!;
		expect(s.names).toEqual(['u3', 'u5', 'u4']);
		expect(s.count).toBe(6);
		expect(s.lastActive).toEqual(at(7));
	});
});

describe('passedThrough (End, a scrollbar drag, a fling pass what they scrolled over)', () => {
	// main a, b (its line: s1, s2), c, d (its line: d0), in index order a b s1 c d s2 d0
	const l = layoutReplies([
		r('a', null, 1),
		r('b', null, 2),
		r('s1', 'b', 3),
		r('c', null, 4),
		r('d', null, 5),
		r('s2', 'b', 6),
		r('d0', 'd', 7)
	]);
	const shown = ['a', 'b', 'c', 'd'];
	const none = new Set<string>();

	it('a main reply passes every shown main reply from the landing point to it, and the closed lines between', () => {
		expect(passedThrough(l, 'd', { shown, landing: 0, open: none })).toEqual([
			'a',
			'b',
			's1',
			's2',
			'c',
			'd'
		]);
		// its own line sits below it: not passed yet
		expect(passedThrough(l, 'b', { shown, landing: 0, open: none })).toEqual(['a', 'b']);
	});
	it('a reply skipped (under a second on screen) between two passed ones no longer stops the run once the later one is passed', () => {
		const passed = new Set(['a']); // read; then b, its line and c flew by
		expect(seenRun(l, passed, 0)).toBe(1);
		for (const n of passedThrough(l, 'd', { shown, landing: 0, open: none })) passed.add(n);
		expect(seenRun(l, passed, 0)).toBe(6); // d0, under d's own line, is still ahead
	});
	it('a reply above the landing point stays unpassed (what lies above a deep link stays unread)', () => {
		expect(passedThrough(l, 'd', { shown, landing: 2, open: none })).toEqual(['c', 'd']);
		// one above it passes alone, with nothing between
		expect(passedThrough(l, 'a', { shown, landing: 2, open: none })).toEqual(['a']);
		expect(seenRun(l, new Set(passedThrough(l, 'd', { shown, landing: 2, open: none })), 0)).toBe(
			0
		);
	});
	it('only the shown replies: folded or unloaded ones are not passed', () => {
		expect(passedThrough(l, 'd', { shown: ['c', 'd'], landing: 0, open: none })).toEqual([
			'c',
			'd'
		]);
	});
	it("an open conversation is read reply by reply: its line doesn't pass with the range", () => {
		expect(passedThrough(l, 'd', { shown, landing: 0, open: new Set(['b']) })).toEqual([
			'a',
			'b',
			'c',
			'd'
		]);
	});
	it('a side reply posted later under a line passed earlier stays unpassed until that line is passed again', () => {
		// main a, H (its line: s1), b, c; the member lands at the top and reads down
		const before = layoutReplies([
			r('a', null, 1),
			r('H', null, 2),
			r('s1', 'H', 3),
			r('b', null, 4),
			r('c', null, 5)
		]);
		const main = ['a', 'H', 'b', 'c'];
		const passed = new Set<string>();
		// as the page does: each main pass moves `from` to where it reached
		let from: number | null = null;
		const passMain = (lay: ReturnType<typeof layoutReplies>, name: string) => {
			for (const n of passedThrough(lay, name, { shown: main, landing: 0, from, open: none }))
				passed.add(n);
			from = lay.mainIndex.get(name)!;
		};
		passMain(before, 'a');
		passMain(before, 'H');
		passed.add('s1'); // H's closed line scrolled by (passLine)
		passMain(before, 'b');
		expect(seenRun(before, passed, 0)).toBe(4);

		// s4 arrives under H, whose line is above the screen now; the member passes c
		const after = layoutReplies([...before.order, r('s4', 'H', 6)]);
		passMain(after, 'c');
		expect(passed.has('s4')).toBe(false);
		expect(seenRun(after, passed, 0)).toBe(5);
		// H's line scrolled past again (it re-arms on the new side reply): s4 is passed
		for (const x of after.sides.get('H')!) passed.add(x.shortname);
		expect(seenRun(after, passed, 0)).toBe(6);
	});
	it('scrolling back above an old line and flinging down over it again re-passes it, new side reply included', () => {
		const after = layoutReplies([
			r('a', null, 1),
			r('H', null, 2),
			r('s1', 'H', 3),
			r('b', null, 4),
			r('c', null, 5),
			r('s4', 'H', 6)
		]);
		const main = ['a', 'H', 'b', 'c'];
		// the last pass reached c (3): passing c again covers no line
		expect(passedThrough(after, 'c', { shown: main, landing: 0, from: 3, open: none })).toEqual([
			'a',
			'H',
			'b',
			'c'
		]);
		// back up at a (a passed again, `from` 0), then End down to c: H's line is scrolled over
		expect(passedThrough(after, 'c', { shown: main, landing: 0, from: 0, open: none })).toEqual([
			'a',
			'H',
			's1',
			's4',
			'b',
			'c'
		]);
		// never above the landing point, even when the last pass was above it
		expect(passedThrough(after, 'c', { shown: main, landing: 2, from: 0, open: none })).toEqual([
			'b',
			'c'
		]);
	});
	it("a visit that hasn't landed (a link still jumping), a side reply or an unknown name: only itself", () => {
		expect(passedThrough(l, 'd', { shown, landing: null, open: none })).toEqual(['d']);
		expect(passedThrough(l, 's1', { shown, landing: 0, open: none })).toEqual(['s1']);
		expect(passedThrough(l, 'zz', { shown, landing: 0, open: none })).toEqual(['zz']);
	});
});

describe('replyIntent', () => {
	const l = layoutReplies([
		r('a', null, 1, 'carol'),
		r('s1', 'a', 2, 'dave'),
		r('s2', 's1', 3, 'سعيد_1')
	]);
	it('Reply on a main reply: its own conversation, no mention', () => {
		expect(replyIntent(l, reply('a', null, 1, 'carol'), 'dave')).toEqual({
			host: 'a',
			mention: null
		});
	});
	it('Reply on a side reply: the host, never the side reply, and "@<author> " prefilled', () => {
		expect(replyIntent(l, reply('s1', 'a', 2, 'dave'), 'carol')).toEqual({
			host: 'a',
			mention: '@dave '
		});
	});
	it('a flattened side reply stores the host too; an Arabic author is a mention extractMentions finds', () => {
		const i = replyIntent(l, reply('s2', 's1', 3, 'سعيد_1'), 'carol');
		expect(i).toEqual({ host: 'a', mention: '@سعيد_1 ' });
		expect(extractMentions(i.mention!)).toEqual(['سعيد_1']);
	});
	it('no mention of yourself', () =>
		expect(replyIntent(l, reply('s1', 'a', 2, 'dave'), 'dave').mention).toBeNull());
	it('without a layout: the stored parent, or the reply itself when it has none or ""', () => {
		expect(replyIntent(null, reply('s1', 'a', 2, 'dave'), 'carol')).toEqual({
			host: 'a',
			mention: '@dave '
		});
		expect(replyIntent(null, reply('a', null, 1), 'dave')).toEqual({ host: 'a', mention: null });
		expect(replyIntent(null, reply('o', '', 1), 'dave')).toEqual({ host: 'o', mention: null });
	});
});

describe('sideReplyRecipients', () => {
	const base = {
		actor: 'dave',
		threadOwner: 'alice',
		ownerAlerted: true,
		parent: { owner: 'carol', deleted: false } as { owner: string; deleted: boolean } | null,
		conversation: [] as { owner: string; deleted: boolean }[]
	};
	it('the parent author and each participant once, never the actor', () => {
		expect(
			sideReplyRecipients({
				...base,
				conversation: [
					{ owner: 'erin', deleted: false },
					{ owner: 'carol', deleted: false },
					{ owner: 'dave', deleted: false }
				]
			})
		).toEqual(['carol', 'erin']);
	});
	it('the thread author who took part: left to the reply notice while ownerAlerted, included when not', () => {
		const i = { ...base, conversation: [{ owner: 'alice', deleted: false }] };
		expect(sideReplyRecipients(i)).toEqual(['carol']);
		expect(sideReplyRecipients({ ...i, ownerAlerted: false })).toEqual(['carol', 'alice']);
	});
	it('a deleted parent and deleted side replies add no one', () => {
		expect(
			sideReplyRecipients({
				...base,
				parent: { owner: 'carol', deleted: true },
				conversation: [
					{ owner: 'erin', deleted: true },
					{ owner: 'frank', deleted: false }
				]
			})
		).toEqual(['frank']);
		expect(sideReplyRecipients({ ...base, parent: null })).toEqual([]);
	});
});

describe("a side conversation's pages", () => {
	const names = Array.from({ length: 45 }, (_, i) => `s${i}`);
	it('sidePageNames: 20 at a time', () => {
		expect(sidePageNames(names, 2)).toEqual(['s40', 's41', 's42', 's43', 's44']);
		expect(sidePageNames(names, 0)).toHaveLength(20);
		expect(sidePageNames(names, 3)).toEqual([]);
	});
	it('sideWindowFor: the first page for none or an unknown name; the 25th reply → pages 1 and 2', () => {
		expect([sideWindowFor(names, null), sideWindowFor(names, 'nope')]).toEqual([
			{ start: 0, end: 1 },
			{ start: 0, end: 1 }
		]);
		expect(sideWindowFor(names, 's24')).toEqual({ start: 1, end: 3 });
	});
});

describe('lineKey', () => {
	it('changes when a side reply is added, and when the newest changes with the count unchanged', () => {
		const s = { count: 2, names: ['carol'], lastActive: at(4), fresh: 0 };
		expect(lineKey({ ...s, count: 3 })).not.toBe(lineKey(s));
		expect(lineKey({ ...s, lastActive: at(9) })).not.toBe(lineKey(s));
		expect(lineKey({ ...s, fresh: 1 })).toBe(lineKey(s));
	});
});

describe('sideArrival', () => {
	const names = Array.from({ length: 45 }, (_, i) => `s${i}`);
	const base = { names, win: { start: 0, end: 1 }, loadedPages: 1, failed: [false] };
	const loaded = new Set(names.slice(0, 20));
	it('found when its page is in and holds it', () => {
		expect(sideArrival({ ...base, target: 's3', loaded })).toBe('found');
	});
	it('missing for an unknown name, or a loaded page without it', () => {
		expect(sideArrival({ ...base, target: 'nope', loaded })).toBe('missing');
		expect(sideArrival({ ...base, target: 's3', loaded: new Set() })).toBe('missing');
	});
	it('waits while the window has to follow it, in both directions', () => {
		expect(sideArrival({ ...base, target: 's24', loaded })).toBe('wait');
		expect(
			sideArrival({
				...base,
				win: { start: 1, end: 3 },
				target: 's3',
				loaded,
				loadedPages: 2,
				failed: [false, false]
			})
		).toBe('wait');
	});
	it('waits while its page loads, and fails when that page (or one before it) failed', () => {
		const w = { ...base, win: { start: 0, end: 2 }, target: 's24', loaded, loadedPages: 1 };
		expect(sideArrival({ ...w, failed: [false, false] })).toBe('wait');
		expect(sideArrival({ ...w, failed: [false, true] })).toBe('failed');
	});
});
