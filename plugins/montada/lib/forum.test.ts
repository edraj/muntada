// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { excerpt, SPOILER_MASK } from './excerpt.mjs';
import {
	followAlertsOn,
	isCategoryKey,
	isSafeTag,
	isShortname,
	isThreadSchema,
	newPost,
	notifierAccount,
	postPlace,
	threadKey
} from './forum.mjs';

const ev = (o: Record<string, unknown>) => ({
	space_name: 'montada',
	resource_type: 'content',
	action_type: 'create',
	subpath: '/c/pub/general/t1',
	shortname: 'r1',
	schema_shortname: 'reply',
	user_shortname: 'carol',
	...o
});

describe('where a post is', () => {
	it('reads threads and replies under /c, nothing else', () => {
		expect(postPlace('/c/pub/general')).toEqual({ tier: 'pub', category: 'general', thread: null });
		expect(postPlace('c/mem/lounge/t1')).toEqual({ tier: 'mem', category: 'lounge', thread: 't1' });
		expect(postPlace('/c/nope/general')).toBeNull();
		expect(postPlace('/c/pub')).toBeNull();
		expect(postPlace('/pending/u/general')).toBeNull();
		expect(postPlace('/c/pub/general/t1/x')).toBeNull();
	});

	it('names the notifier and thread keys as the app does', () => {
		expect(notifierAccount('montada')).toBe('montada_notifier');
		expect(threadKey('2277B691-331e-45c4-bf29-935e43510acd')).toBe(
			'2277b691331e45c4bf29935e43510acd'
		);
		expect(isShortname('سعيد_1')).toBe(true);
		expect(isShortname('a/b')).toBe(false);
	});
});

describe('newPost', () => {
	it('takes a reply or thread created in a category of the space', () => {
		expect(newPost(ev({}), 'montada')).toMatchObject({
			tier: 'pub',
			category: 'general',
			thread: 't1',
			shortname: 'r1',
			schema: 'reply',
			actor: 'carol',
			moved: false
		});
		expect(
			newPost(ev({ subpath: '/c/pub/general', schema_shortname: 'thread_x' }), 'montada')
		).toMatchObject({ thread: null, shortname: 'r1' });
	});

	it('takes a post moved in from outside /c (the approval queue, a schedule)', () => {
		const e = ev({ action_type: 'move', attributes: { src_subpath: '/pending/nu/general/t1' } });
		expect(newPost(e, 'montada')).toMatchObject({ moved: true, thread: 't1' });
	});

	it('leaves out moves inside /c, updates, other spaces and other resources', () => {
		const inside = ev({ action_type: 'move', attributes: { src_subpath: '/c/pub/old/t1' } });
		expect(newPost(inside, 'montada')).toBeNull();
		expect(newPost(ev({ action_type: 'update' }), 'montada')).toBeNull();
		expect(newPost(ev({}), 'other')).toBeNull();
		expect(newPost(ev({ resource_type: 'reaction' }), 'montada')).toBeNull();
		expect(newPost(ev({ subpath: '/notifications/bob' }), 'montada')).toBeNull();
		expect(newPost(null, 'montada')).toBeNull();
	});
});

describe('followAlertsOn', () => {
	it('needs follow_alerts on and notifications not off', () => {
		expect(followAlertsOn({ features: { follow_alerts: true } })).toBe(true);
		expect(followAlertsOn({ features: { follow_alerts: true, notifications: false } })).toBe(false);
		expect(followAlertsOn({ features: { follow_alerts: false } })).toBe(false);
		expect(followAlertsOn(null)).toBe(false);
		expect(followAlertsOn({ features: [] })).toBe(false);
	});
});

describe('excerpt', () => {
	it('masks spoilers and drops Markdown marks and images', () => {
		expect(excerpt('Hello ||the butler did it|| **bold** and _em_')).toBe(
			`Hello ${SPOILER_MASK} bold and em`
		);
		expect(excerpt('# Title\n\n> quoted\n\n- one\n- two ![pic](a.png) [link](http://x)')).toBe(
			'Title quoted one two link'
		);
		expect(excerpt('```js\nconst a_b_c = 1;\n```')).toBe('const a_b_c = 1;');
		expect(excerpt('snake_case_name stays')).toBe('snake_case_name stays');
	});

	it('cuts long text with an ellipsis', () => {
		const long = 'word '.repeat(100);
		const out = excerpt(long);
		expect(out.length).toBe(140);
		expect(out.endsWith('…')).toBe(true);
		expect(excerpt(undefined)).toBe('');
	});
});

describe('what can be followed', () => {
	it('applies the app’s tag rule and category key rule; knows a thread by its schema', () => {
		for (const ok of ['news', 'c-sharp', 'خطط', 'café', 'a_b'])
			expect(isSafeTag(ok), ok).toBe(true);
		for (const no of ['c++', '-x', 'x_', 'NULL', 'a b', '', 'x'.repeat(33), 5])
			expect(isSafeTag(no), String(no)).toBe(false);
		expect(isCategoryKey('general_2')).toBe(true);
		expect(isCategoryKey('General')).toBe(false);
		expect(isThreadSchema('thread_question')).toBe(true);
		expect(isThreadSchema('reply')).toBe(false);
	});
});
