// A small line-level diff (longest common subsequence) for a post's edit history. Pure. The texts
// are member-written, so the quadratic part is bounded: the lines both texts share at the start
// and the end are set aside first, and a middle larger than MAX_DIFF_CELLS is shown as all
// removed, then all added, instead of being compared.

export type DiffKind = 'same' | 'add' | 'del';

/** One line of the newer text (`same`, `add`) or of the older one only (`del`). */
export interface DiffLine {
	kind: DiffKind;
	text: string;
}

/** The most line pairs the middle of two texts is compared over (old lines × new lines). */
export const MAX_DIFF_CELLS = 250_000;

/** A text's lines (any line ending); an empty text has none. */
export function splitLines(s: string): string[] {
	return s === '' ? [] : s.split(/\r\n|\r|\n/);
}

const line = (kind: DiffKind) => (text: string) => ({ kind, text });

/** The LCS walk over `a` (older) and `b` (newer): within a change, removed lines come first. */
function lcs(a: readonly string[], b: readonly string[]): DiffLine[] {
	const n = a.length;
	const m = b.length;
	const w = m + 1;
	// len[i * w + j]: the length of the longest common subsequence of a[i..] and b[j..]
	const len = new Uint32Array((n + 1) * w);
	for (let i = n - 1; i >= 0; i--)
		for (let j = m - 1; j >= 0; j--)
			len[i * w + j] =
				a[i] === b[j]
					? len[(i + 1) * w + j + 1] + 1
					: Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
	const out: DiffLine[] = [];
	let i = 0;
	let j = 0;
	while (i < n && j < m) {
		if (a[i] === b[j]) {
			out.push({ kind: 'same', text: b[j] });
			i++;
			j++;
		} else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) out.push({ kind: 'del', text: a[i++] });
		else out.push({ kind: 'add', text: b[j++] });
	}
	while (i < n) out.push({ kind: 'del', text: a[i++] });
	while (j < m) out.push({ kind: 'add', text: b[j++] });
	return out;
}

/** The lines of `after`, marked against `before`: kept, added, and removed (`del`) ones. */
export function lineDiff(before: string, after: string): DiffLine[] {
	const a = splitLines(before);
	const b = splitLines(after);
	let start = 0;
	while (start < a.length && start < b.length && a[start] === b[start]) start++;
	let endA = a.length;
	let endB = b.length;
	while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
		endA--;
		endB--;
	}
	const midA = a.slice(start, endA);
	const midB = b.slice(start, endB);
	const middle =
		midA.length * midB.length > MAX_DIFF_CELLS
			? [...midA.map(line('del')), ...midB.map(line('add'))]
			: lcs(midA, midB);
	return [...b.slice(0, start).map(line('same')), ...middle, ...b.slice(endB).map(line('same'))];
}

/** Whether a diff marks any line as added or removed. */
export const hasChanges = (d: readonly DiffLine[]): boolean => d.some((l) => l.kind !== 'same');
