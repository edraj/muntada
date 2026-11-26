/*
 * The icons reactions draw, as lucide names (the keys ReactionIcon.svelte maps to components).
 * Plain data, no icon imports: every page loads this through the settings (normalizeSettings),
 * and only the code that draws a reaction pays for the icons.
 */

/** Every icon a reaction kind may have: the built-in kinds' first, then the picker's others. */
export const REACTION_ICON_KEYS = [
	'thumbs-up',
	'heart',
	'face-grinning',
	'lightbulb',
	'sparkles',
	'face-slightly-frowning',
	'hand-heart',
	'party-popper',
	'thumbs-down',
	'face-slightly-smiling',
	'face-neutral',
	'face-angry',
	'star',
	'flame',
	'zap',
	'rocket',
	'circle-check',
	'eye',
	'brain',
	'trophy',
	'award',
	'crown',
	'gem',
	'target',
	'bookmark',
	'coffee',
	'gift',
	'handshake',
	'hand-metal',
	'badge-check',
	'message-circle-question-mark',
	'flag',
	'hourglass',
	'puzzle',
	'clover',
	'sun'
] as const;

export type ReactionIconKey = (typeof REACTION_ICON_KEYS)[number];

/**
 * The built-in reaction kinds (they have translated names, `engage.kind_<kind>`) and their
 * icons. Look up with `Object.hasOwn` (isBuiltinReactionKind): a kind named "constructor" is
 * a custom kind.
 */
export const BUILTIN_REACTION_ICONS: Readonly<Record<string, ReactionIconKey>> = Object.freeze({
	like: 'thumbs-up',
	love: 'heart',
	laugh: 'face-grinning',
	insightful: 'lightbulb',
	wow: 'sparkles',
	sad: 'face-slightly-frowning',
	thanks: 'hand-heart',
	celebrate: 'party-popper'
});

/** The icon of a custom kind stored without a valid one (a forum from before reaction icons). */
export const PLACEHOLDER_REACTION_ICON: ReactionIconKey = 'star';

export function isBuiltinReactionKind(kind: string): boolean {
	return Object.hasOwn(BUILTIN_REACTION_ICONS, kind);
}

export function isReactionIconKey(v: unknown): v is ReactionIconKey {
	return typeof v === 'string' && (REACTION_ICON_KEYS as readonly string[]).includes(v);
}

/** A kind's icon: its stored one when valid, else its built-in default, else the placeholder. */
export function reactionIconKey(
	kind: string,
	icons?: Readonly<Record<string, unknown>> | null
): ReactionIconKey {
	const stored = icons && Object.hasOwn(icons, kind) ? icons[kind] : undefined;
	if (isReactionIconKey(stored)) return stored;
	return isBuiltinReactionKind(kind) ? BUILTIN_REACTION_ICONS[kind] : PLACEHOLDER_REACTION_ICON;
}

/** One valid icon for each listed kind (`features.reaction_icons` as normalizeSettings reads it). */
export function normalizeReactionIcons(
	kinds: readonly string[],
	raw: unknown
): Record<string, ReactionIconKey> {
	// a hand-edited body may hold anything: never throw while every page loads the settings
	if (!Array.isArray(kinds)) return {};
	const icons =
		raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
	return Object.fromEntries(kinds.map((k) => [k, reactionIconKey(k, icons)]));
}
