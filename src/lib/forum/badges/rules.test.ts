import { describe, expect, it } from 'vitest';
import { defaultMemberTags } from '$lib/model/defaults';
import type { CustomRole, MemberTag, Power } from '$lib/model/types';
import {
	badgeTags,
	chipColors,
	contrastRatio,
	displayTags,
	effectiveCustom,
	effectiveRole,
	liveRoleKeys,
	ROLE_TAGS,
	roleTag,
	splitTags
} from './rules';

const DEFAULT_COLOURS = defaultMemberTags().map((t) => t.color);

function tags(keys: string[]): MemberTag[] {
	return keys.map((key) => ({
		key,
		builtin: ['admin', 'mod', 'author'].includes(key),
		name: { en: key },
		color: '#126b3e'
	}));
}

const order = tags(['t1', 'admin', 'mod', 'author', 't2']); // settings order

describe('badge rules', () => {
	it('effective role is the highest of own and group roles', () => {
		expect(effectiveRole('member', ['moderator'])).toBe('moderator');
		expect(effectiveRole('admin', ['moderator'])).toBe('admin');
		expect(effectiveRole('moderator', [null, null])).toBe('moderator');
		expect(effectiveRole('member', [])).toBe('member');
	});
	it('role tag follows the account role', () => {
		expect(roleTag('admin')).toBe('admin');
		expect(roleTag('moderator')).toBe('mod');
		expect(roleTag('member')).toBeNull();
	});
	it('stored tags: role tag first, then settings order, deduped, no author, no unknown', () => {
		expect(
			badgeTags({
				accountRole: 'moderator',
				direct: ['t2', 'zzz'],
				groupTags: [['t1', 't2']],
				order
			})
		).toEqual(['mod', 't1', 't2']);
		expect(badgeTags({ accountRole: 'admin', direct: [], groupTags: [], order })).toEqual([
			'admin'
		]);
		expect(badgeTags({ accountRole: 'member', direct: ['author'], groupTags: [], order })).toEqual(
			[]
		);
	});
	it('display: author goes right after the role tag; unknown keys vanish', () => {
		expect(
			displayTags({ stored: ['mod', 't1', 'gone'], isAuthor: true, order }).map((t) => t.key)
		).toEqual(['mod', 'author', 't1']);
		expect(displayTags({ stored: ['t1'], isAuthor: true, order }).map((t) => t.key)).toEqual([
			'author',
			't1'
		]);
		expect(displayTags({ stored: [], isAuthor: false, order })).toEqual([]);
	});
	it('splitTags keeps 3 and returns the rest', () => {
		expect(splitTags([1, 2, 3, 4, 5])).toEqual({ shown: [1, 2, 3], rest: [4, 5] });
		expect(splitTags([1, 2])).toEqual({ shown: [1, 2], rest: [] });
	});
	it.each(['#ffffff', '#000000', '#ffff00', '#0000ff', '#808080', ...DEFAULT_COLOURS])(
		'chip colours for %s reach 4.5:1 in light and dark',
		(hex) => {
			for (const scheme of ['light', 'dark'] as const) {
				const c = chipColors(hex, scheme);
				expect(contrastRatio(c.foreground, c.background)).toBeGreaterThanOrEqual(4.5);
			}
		}
	);
});

describe('ROLE_TAGS', () => {
	it('are the tags a role earns: admin and mod (never author)', () => {
		expect([...ROLE_TAGS]).toEqual(['admin', 'mod']);
		expect(ROLE_TAGS).toContain(roleTag('admin'));
		expect(ROLE_TAGS).toContain(roleTag('moderator'));
	});
});

describe('custom roles', () => {
	/** A definition whose powers are what it applied (or none, when never applied). */
	const def = (key: string, applied: Record<string, Power> | null, retired?: true): CustomRole => ({
		key,
		name: { en: key },
		description: {},
		powers: applied ?? {},
		applied,
		...(retired ? { retired } : {})
	});

	it('liveRoleKeys: neither retired nor unapplied, in definition order', () => {
		const defs = [def('rb', {}), def('ra', { x: 'read' }), def('rr', {}, true), def('rn', null)];
		expect(liveRoleKeys(defs)).toEqual(['rb', 'ra']);
		expect(liveRoleKeys([])).toEqual([]);
	});

	it('effectiveCustom: sorted union of direct and group roles, live keys only', () => {
		const defs = [def('rb', {}), def('ra', { x: 'read' }), def('rr', {}, true), def('rn', null)];
		expect(effectiveCustom(['rb', 'rr'], [['ra', 'rn', 'rzz']], defs)).toEqual(['ra', 'rb']);
		expect(effectiveCustom(['rb'], [['rb'], ['ra', 'rb']], defs)).toEqual(['ra', 'rb']);
		expect(effectiveCustom([], [], defs)).toEqual([]);
	});
});
