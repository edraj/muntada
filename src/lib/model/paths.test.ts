import { describe, expect, it } from 'vitest';
import {
	attachmentSubpath,
	isShortname,
	categoryPath,
	inboxPath,
	readsPath,
	followsPath,
	threadKey,
	FOLLOW_STATUS,
	parsePostSubpath,
	profilePath,
	reactionShortname,
	repliesSubpath,
	threadUrl,
	tierPath,
	userUrl,
	voteShortname
} from './paths';

describe('paths', () => {
	it('builds paths', () => {
		expect(tierPath('pub')).toBe('/c/pub');
		expect(categoryPath('pub', 'general')).toBe('/c/pub/general');
		expect(repliesSubpath({ subpath: '/c/pub/general', shortname: 'ab12' })).toBe(
			'/c/pub/general/ab12'
		);
		expect(attachmentSubpath({ subpath: '/c/pub/general', shortname: 'ab12' })).toBe(
			'/c/pub/general/ab12'
		);
		expect(profilePath('x')).toBe('/profiles/x');
		expect(inboxPath('x')).toBe('/notifications/x');
		expect(voteShortname('x')).toBe('vote_x');
	});
	it('parsePostSubpath reads the private tier', () => {
		expect(parsePostSubpath('/c/priv/founders/t1')).toEqual({
			tier: 'priv',
			category: 'founders',
			thread: 't1'
		});
	});
	it('parsePostSubpath', () => {
		expect(parsePostSubpath('/c/mem/qa/ab12')).toEqual({
			tier: 'mem',
			category: 'qa',
			thread: 'ab12'
		});
		expect(parsePostSubpath('c/pub/general')).toEqual({
			tier: 'pub',
			category: 'general',
			thread: null
		});
		expect(parsePostSubpath('/profiles/x')).toBeNull();
		expect(parsePostSubpath('/c/bogus/x')).toBeNull();
		expect(parsePostSubpath('/c/pub')).toBeNull();
	});
	it('Arabic identifiers', () => {
		expect(userUrl('سعيد_1')).toBe('/u/' + encodeURIComponent('سعيد_1'));
		expect(reactionShortname('سعيد_1', 'like')).toBe('سعيد_1_like');
		expect(threadUrl({ category: 'عام', shortname: 'a/b' })).toBe(
			`/t/${encodeURIComponent('عام')}/${encodeURIComponent('a/b')}`
		);
	});

	describe('daftar paths', () => {
		it('reads and follows folders are per member', () => {
			expect(readsPath('alice')).toBe('/reads/alice');
			expect(followsPath('alice')).toBe('/follows/alice');
			expect(FOLLOW_STATUS).toBe('follow_status');
		});
		it('threadKey strips dashes and lowercases the uuid', () => {
			expect(threadKey({ uuid: '3F2A1B00-AAAA-4C4C-8D8D-0123456789AB' })).toBe(
				'3f2a1b00aaaa4c4c8d8d0123456789ab'
			);
		});
	});
});

describe('isShortname', () => {
	it('isShortname: dmart names, Arabic included; nothing that could reach the search grammar', () => {
		for (const s of ['d3831fa4', 'cook_r30', 'سعيد_1']) expect(isShortname(s)).toBe(true);
		for (const s of ['', 'a b', 'a|b', '@x:y', 'a-b', 'x'.repeat(65)])
			expect(isShortname(s)).toBe(false);
	});
});
