// Which sections of Classic's index the reader collapsed, kept in this browser only.

/** The localStorage key: a JSON array of section keys ('' is the "More forums" group). */
export const COLLAPSED_KEY = 'montada.classic.collapsed';

/** The stored text as a set of section keys; anything unexpected is none collapsed. */
export function parseCollapsed(raw: string | null): Set<string> {
	if (!raw) return new Set();
	try {
		const v: unknown = JSON.parse(raw);
		return Array.isArray(v)
			? new Set(v.filter((k): k is string => typeof k === 'string'))
			: new Set();
	} catch {
		return new Set();
	}
}

export function loadCollapsed(): Set<string> {
	try {
		return parseCollapsed(localStorage.getItem(COLLAPSED_KEY));
	} catch {
		return new Set();
	}
}

export function saveCollapsed(keys: Iterable<string>): void {
	try {
		localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...keys]));
	} catch {
		// storage unavailable: the choice lasts until the page closes
	}
}
