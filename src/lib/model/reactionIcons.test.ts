import { describe, expect, it } from 'vitest';
import {
	BUILTIN_REACTION_ICONS,
	PLACEHOLDER_REACTION_ICON,
	REACTION_ICON_KEYS,
	isBuiltinReactionKind,
	isReactionIconKey,
	normalizeReactionIcons,
	reactionIconKey
} from './reactionIcons';

describe('reaction icons', () => {
	it('gives the built-in kinds their default icons', () => {
		expect(BUILTIN_REACTION_ICONS).toEqual({
			like: 'thumbs-up',
			love: 'heart',
			laugh: 'face-grinning',
			insightful: 'lightbulb',
			wow: 'sparkles',
			sad: 'face-slightly-frowning',
			thanks: 'hand-heart',
			celebrate: 'party-popper'
		});
		for (const key of Object.values(BUILTIN_REACTION_ICONS))
			expect(isReactionIconKey(key), key).toBe(true);
		expect(PLACEHOLDER_REACTION_ICON).toBe('star');
		expect(REACTION_ICON_KEYS).toContain('star');
		expect(new Set(REACTION_ICON_KEYS).size).toBe(REACTION_ICON_KEYS.length);
	});

	it('knows the built-in kinds by own keys only', () => {
		expect(isBuiltinReactionKind('like')).toBe(true);
		expect(isBuiltinReactionKind('agree')).toBe(false);
		expect(isBuiltinReactionKind('constructor')).toBe(false);
		expect(isReactionIconKey('constructor')).toBe(false);
		expect(isReactionIconKey(42)).toBe(false);
	});

	it('resolves a kind: stored icon, else the built-in default, else the placeholder', () => {
		expect(reactionIconKey('like')).toBe('thumbs-up');
		expect(reactionIconKey('like', null)).toBe('thumbs-up');
		expect(reactionIconKey('like', { like: 'rocket' })).toBe('rocket');
		expect(reactionIconKey('agree', { agree: 'rocket' })).toBe('rocket');
		expect(reactionIconKey('agree', { agree: 'nope' })).toBe('star');
		expect(reactionIconKey('agree', {})).toBe('star');
		expect(reactionIconKey('constructor', {})).toBe('star');
	});

	it('keeps one valid icon per listed kind', () => {
		expect(normalizeReactionIcons(['like', 'agree'], { agree: 'rocket', old: 'gem' })).toEqual({
			like: 'thumbs-up',
			agree: 'rocket'
		});
		expect(normalizeReactionIcons(['love', 'agree'], 'junk')).toEqual({
			love: 'heart',
			agree: 'star'
		});
		expect(normalizeReactionIcons(['agree'], { agree: 7 })).toEqual({ agree: 'star' });
	});
});
