/*
 * The colors reaction icons draw in. Each key has a shade for the light theme and one for the dark
 * theme, so a pick stays readable in both (computed in OKLCH and fitted to sRGB: light shades are
 * at least 3.7:1 on white, dark ones at least 5:1 on the dark card). `plain` is the text color.
 * Plain data: every page loads it through the settings (normalizeSettings).
 */

/** Every color but plain, in the picker's order: the vivid hues around the wheel, then muted ones. */
export const REACTION_COLORS = Object.freeze({
	rose: { light: '#d22c57', dark: '#ff8194' },
	red: { light: '#d4302e', dark: '#ff7f73' },
	coral: { light: '#d84b00', dark: '#ff8d65' },
	orange: { light: '#c16300', dark: '#ff9645' },
	amber: { light: '#b97500', dark: '#ffa82a' },
	gold: { light: '#a27900', dark: '#f6ba00' },
	yellow: { light: '#928100', dark: '#edd200' },
	lime: { light: '#608a00', dark: '#a4e238' },
	green: { light: '#008d24', dark: '#51d75e' },
	emerald: { light: '#008a5a', dark: '#00d98f' },
	teal: { light: '#008779', dark: '#00d4be' },
	cyan: { light: '#008793', dark: '#00d3e3' },
	sky: { light: '#0082b0', dark: '#36c3ff' },
	blue: { light: '#0065da', dark: '#68a5ff' },
	indigo: { light: '#484dd2', dark: '#8b9bff' },
	violet: { light: '#7046cf', dark: '#ad98ff' },
	purple: { light: '#893bbf', dark: '#ca89ff' },
	fuchsia: { light: '#a839b0', dark: '#eb7bf2' },
	pink: { light: '#ca358b', dark: '#ff7fc0' },
	maroon: { light: '#8c2c36', dark: '#dd747a' },
	brown: { light: '#82502b', dark: '#cf9771' },
	sand: { light: '#8d7751', dark: '#d2ba92' },
	olive: { light: '#666723', dark: '#b4b672' },
	sage: { light: '#5d7a62', dark: '#a1c1a7' },
	pine: { light: '#17634e', dark: '#6fb59d' },
	steel: { light: '#4c6e82', dark: '#93b7cd' },
	navy: { light: '#294793', dark: '#7ca2f6' },
	slate: { light: '#5a6472', dark: '#a1acbb' },
	mauve: { light: '#795e7f', dark: '#c3a5c9' },
	plum: { light: '#793b6d', dark: '#cf8ac0' },
	gray: { light: '#6c6c6c', dark: '#aeaeae' }
});

export type ReactionColorKey = 'plain' | keyof typeof REACTION_COLORS;

/** Every color a reaction kind may have, plain first (the picker's grid order). */
export const REACTION_COLOR_KEYS: readonly ReactionColorKey[] = Object.freeze([
	'plain',
	...(Object.keys(REACTION_COLORS) as (keyof typeof REACTION_COLORS)[])
]);

/** The built-in reaction kinds' default colors (look up with `Object.hasOwn`). */
export const BUILTIN_REACTION_COLORS: Readonly<Record<string, ReactionColorKey>> = Object.freeze({
	like: 'blue',
	love: 'red',
	laugh: 'amber',
	insightful: 'gold',
	wow: 'violet',
	sad: 'sky',
	thanks: 'emerald',
	celebrate: 'pink'
});

export function isReactionColorKey(v: unknown): v is ReactionColorKey {
	return typeof v === 'string' && (v === 'plain' || Object.hasOwn(REACTION_COLORS, v));
}

/** A kind's color: its stored one when valid (plain too), else its built-in default, else plain. */
export function reactionColorKey(
	kind: string,
	colors?: Readonly<Record<string, unknown>> | null
): ReactionColorKey {
	const stored = colors && Object.hasOwn(colors, kind) ? colors[kind] : undefined;
	if (isReactionColorKey(stored)) return stored;
	return Object.hasOwn(BUILTIN_REACTION_COLORS, kind) ? BUILTIN_REACTION_COLORS[kind] : 'plain';
}

/** One valid color for each listed kind (`features.reaction_colors` as normalizeSettings reads it). */
export function normalizeReactionColors(
	kinds: readonly string[],
	raw: unknown
): Record<string, ReactionColorKey> {
	// a hand-edited body may hold anything: never throw while every page loads the settings
	if (!Array.isArray(kinds)) return {};
	const colors =
		raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
	return Object.fromEntries(kinds.map((k) => [k, reactionColorKey(k, colors)]));
}

/**
 * The inline style that gives an element a color's two shades; the `.reaction-color` class
 * (app.css) turns them into `--reaction` for the current theme. Plain has none.
 */
export function reactionColorStyle(key: ReactionColorKey): string | undefined {
	if (key === 'plain') return undefined;
	const { light, dark } = REACTION_COLORS[key];
	return `--reaction-light:${light};--reaction-dark:${dark}`;
}
