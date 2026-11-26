const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/**
 * A tag, group or custom role key: `t`/`g`/`r` plus 8 random lowercase letters or digits. Fixed
 * for life and never reused. `random` (returns [0,1)) is injectable for tests; the default uses
 * crypto.
 */
export function newKey(prefix: 't' | 'g' | 'r', random?: () => number): string {
	let out = prefix;
	for (let i = 0; i < 8; i++) {
		const r = random ? random() : crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
		out += ALPHABET[Math.floor(r * ALPHABET.length)];
	}
	return out;
}
