import { describe, expect, it } from 'vitest';
import {
	fnv64,
	followTopicKey,
	isTopicTarget,
	toTopicFollow,
	topicFollowBody
} from './followTopics';
import { isShortname } from './paths';

const rec = (body: Record<string, unknown>, shortname = 'fc_1') => ({
	shortname,
	attributes: { payload: { body } }
});

describe('follow keys', () => {
	it('hashes with FNV-1a 64 (its published test vectors)', () => {
		expect(fnv64('')).toBe('cbf29ce484222325');
		expect(fnv64('a')).toBe('af63dc4c8601ec8c');
		expect(fnv64('foobar')).toBe('85944171f73967e8');
	});

	it('names a follow by kind and target: a dmart shortname, whatever the tag holds', () => {
		const long = 'k'.repeat(64);
		for (const [kind, target] of [
			['category', long],
			['tag', 'c-sharp'],
			['tag', 'مساعدة'],
			['tag', 'café']
		] as const) {
			const key = followTopicKey(kind, target);
			expect(isShortname(key), key).toBe(true);
			expect(key).toMatch(kind === 'category' ? /^fc_[0-9a-f]{16}$/ : /^ft_[0-9a-f]{16}$/);
		}
		expect(followTopicKey('tag', 'news')).toBe(followTopicKey('tag', 'news'));
		expect(followTopicKey('tag', 'news')).not.toBe(followTopicKey('category', 'news'));
		// never a thread's key (32 hex digits)
		expect(followTopicKey('category', 'general')).not.toMatch(/^[0-9a-f]{32}$/);
	});

	it('follows only category keys and tags the tag rule allows', () => {
		expect(isTopicTarget('category', 'general_2')).toBe(true);
		expect(isTopicTarget('category', 'General')).toBe(false);
		expect(isTopicTarget('tag', 'c-sharp')).toBe(true);
		expect(isTopicTarget('tag', 'c++')).toBe(false);
		expect(isTopicTarget('tag', 'null')).toBe(false);
	});
});

describe('toTopicFollow', () => {
	it('reads category and tag follows; thread follows and junk are not', () => {
		expect(
			toTopicFollow(
				rec({ kind: 'tag', target: 'news', state: 'following', since: '2026-12-01T00:00:00Z' })
			)
		).toEqual({
			key: 'fc_1',
			kind: 'tag',
			target: 'news',
			since: new Date('2026-12-01T00:00:00Z')
		});
		expect(
			toTopicFollow(rec({ kind: 'category', target: 'general', state: 'following' }))?.since
		).toEqual(new Date(0));
		for (const body of [
			{ thread_subpath: '/c/pub/general/t1', state: 'following' },
			{ kind: 'thread', state: 'following' },
			{ kind: 'category', target: 'general', state: 'muted' },
			{ kind: 'category', target: 'Bad Key', state: 'following' },
			{ kind: 'tag', target: 5, state: 'following' }
		])
			expect(toTopicFollow(rec(body)), JSON.stringify(body)).toBeNull();
		expect(toTopicFollow(null)).toBeNull();
	});

	it('writes the body the schema takes', () => {
		expect(topicFollowBody('category', 'general', new Date('2026-12-09T00:00:00Z'))).toEqual({
			kind: 'category',
			target: 'general',
			state: 'following',
			since: '2026-12-09T00:00:00.000Z'
		});
	});
});
