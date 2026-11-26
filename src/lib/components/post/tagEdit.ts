/**
 * The tags an edit sends: the new list when it differs from the stored one (as an ordered list),
 * else undefined, so an edit of the body alone never rewrites an old tag the rule would clean.
 */
export function changedTags(
	before: readonly string[],
	after: readonly string[]
): string[] | undefined {
	const same = before.length === after.length && before.every((t, i) => t === after[i]);
	return same ? undefined : [...after];
}
