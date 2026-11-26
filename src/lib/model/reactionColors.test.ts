import { describe, expect, it } from 'vitest';
import {
	BUILTIN_REACTION_COLORS,
	REACTION_COLORS,
	REACTION_COLOR_KEYS,
	isReactionColorKey,
	normalizeReactionColors,
	reactionColorKey,
	reactionColorStyle
} from './reactionColors';

describe('reaction colors', () => {
	it('offers plain and 31 colors, each with a light and a dark shade', () => {
		expect(REACTION_COLOR_KEYS[0]).toBe('plain');
		expect(REACTION_COLOR_KEYS).toHaveLength(32);
		expect(new Set(REACTION_COLOR_KEYS).size).toBe(32);
		expect(Object.keys(REACTION_COLORS)).toEqual(REACTION_COLOR_KEYS.slice(1));
		for (const [key, { light, dark }] of Object.entries(REACTION_COLORS)) {
			expect(light, key).toMatch(/^#[0-9a-f]{6}$/);
			expect(dark, key).toMatch(/^#[0-9a-f]{6}$/);
		}
	});

	it('gives the built-in kinds colors that match their icons', () => {
		expect(BUILTIN_REACTION_COLORS).toEqual({
			like: 'blue',
			love: 'red',
			laugh: 'amber',
			insightful: 'gold',
			wow: 'violet',
			sad: 'sky',
			thanks: 'emerald',
			celebrate: 'pink'
		});
		for (const key of Object.values(BUILTIN_REACTION_COLORS))
			expect(isReactionColorKey(key), key).toBe(true);
	});

	it('resolves a stored valid color, else the built-in default, else plain', () => {
		expect(reactionColorKey('like')).toBe('blue');
		expect(reactionColorKey('like', { like: 'rose' })).toBe('rose');
		expect(reactionColorKey('like', { like: 'plain' })).toBe('plain');
		expect(reactionColorKey('like', { like: 'nope' })).toBe('blue');
		expect(reactionColorKey('agree', { agree: 'teal' })).toBe('teal');
		expect(reactionColorKey('agree', { agree: 'nope' })).toBe('plain');
		expect(reactionColorKey('agree')).toBe('plain');
		expect(reactionColorKey('constructor', {})).toBe('plain');
		expect(reactionColorKey('toString', null)).toBe('plain');
		expect(isReactionColorKey('constructor')).toBe(false);
	});

	it('normalizes one color per listed kind and never throws on a hand-edited body', () => {
		expect(
			normalizeReactionColors(['like', 'agree', 'meh'], {
				agree: 'teal',
				meh: 'nope',
				gone: 'red'
			})
		).toEqual({ like: 'blue', agree: 'teal', meh: 'plain' });
		expect(normalizeReactionColors(['love'], 'red')).toEqual({ love: 'red' });
		expect(normalizeReactionColors(['love'], ['x'])).toEqual({ love: 'red' });
		expect(normalizeReactionColors(null as never, { like: 'red' })).toEqual({});
	});

	it('styles a color with both shades and leaves plain unstyled', () => {
		expect(reactionColorStyle('plain')).toBeUndefined();
		expect(reactionColorStyle('blue')).toBe(
			`--reaction-light:${REACTION_COLORS.blue.light};--reaction-dark:${REACTION_COLORS.blue.dark}`
		);
	});
});
