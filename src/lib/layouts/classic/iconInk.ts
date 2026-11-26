// The ink of a lit forum icon: white or near-black, whichever reads better on the category colour.

/** WCAG relative luminance of '#rgb' / '#rrggbb', or null for anything else. */
function luminance(color: string): number | null {
	const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
	if (!m) return null;
	const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
	const lin = (i: number) => {
		const v = parseInt(h.slice(i, i + 2), 16) / 255;
		return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * lin(0) + 0.7152 * lin(2) + 0.0722 * lin(4);
}

/** 'dark' ink on a light colour, 'light' (white) otherwise or when the colour isn't a hex. */
export function iconInk(color: string): 'light' | 'dark' {
	const l = luminance(color);
	// white and black contrast equally at L = 0.179
	return l !== null && l > 0.179 ? 'dark' : 'light';
}
