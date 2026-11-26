import type { AccountRole, CustomRole, MemberTag } from '$lib/model/types';

const RANK: Record<AccountRole, number> = { member: 0, moderator: 1, admin: 2 };

/** The highest of the account's own role and the roles its groups grant. */
export function effectiveRole(
	own: AccountRole,
	groupRoles: ReadonlyArray<'moderator' | null>
): AccountRole {
	let best = own;
	for (const r of groupRoles) if (r && RANK[r] > RANK[best]) best = r;
	return best;
}

/**
 * The custom roles that can be given: neither retired (being deleted) nor still to create on the
 * server (`applied` null). In definition order.
 */
export function liveRoleKeys(defs: readonly CustomRole[]): string[] {
	return defs.filter((d) => !d.retired && d.applied !== null).map((d) => d.key);
}

/**
 * The custom roles a person holds: the ones given directly and every one their groups give,
 * live only (liveRoleKeys), sorted, once each. Whatever the base role: harmless for admins, and
 * right if they are demoted later.
 */
export function effectiveCustom(
	direct: readonly string[],
	groupRoles: readonly (readonly string[])[],
	defs: readonly CustomRole[]
): string[] {
	const live = new Set(liveRoleKeys(defs));
	return [...new Set([...direct, ...groupRoles.flat()])].filter((k) => live.has(k)).sort();
}

/** The built-in tag an account role earns; an admin shows `admin` only. */
export function roleTag(accountRole: AccountRole): 'admin' | 'mod' | null {
	if (accountRole === 'admin') return 'admin';
	if (accountRole === 'moderator') return 'mod';
	return null;
}

/** The built-in tags a forum role earns (roleTag); a post shows them first. */
export const ROLE_TAGS: readonly string[] = ['admin', 'mod'];

/** Stored badge list: role tag first, then the rest in settings order. No author, no unknown keys, no dupes. */
export function badgeTags(i: {
	accountRole: AccountRole;
	direct: string[];
	groupTags: string[][];
	order: MemberTag[];
}): string[] {
	const known = i.order.map((t) => t.key);
	const wanted = new Set<string>([...i.direct, ...i.groupTags.flat()]);
	const rest = known.filter((k) => wanted.has(k) && k !== 'author' && !ROLE_TAGS.includes(k));
	const role = roleTag(i.accountRole);
	return role && known.includes(role) ? [role, ...rest] : rest;
}

/** Tags to render on a post: stored order, with `author` right after the role tag when the poster owns the thread. */
export function displayTags(i: {
	stored: string[];
	isAuthor: boolean;
	order: MemberTag[];
}): MemberTag[] {
	const byKey = new Map(i.order.map((t) => [t.key, t]));
	const keys = i.order.map((t) => t.key).filter((k) => k !== 'author' && i.stored.includes(k));
	const roles = keys.filter((k) => ROLE_TAGS.includes(k));
	const rest = keys.filter((k) => !ROLE_TAGS.includes(k));
	const out = [...roles, ...(i.isAuthor && byKey.has('author') ? ['author'] : []), ...rest];
	return out.map((k) => byKey.get(k)!).filter(Boolean);
}

export function splitTags<T>(tags: T[], max = 3): { shown: T[]; rest: T[] } {
	return { shown: tags.slice(0, max), rest: tags.slice(max) };
}

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb {
	let h = hex.trim().replace(/^#/, '');
	if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
	const n = /^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(h) ? parseInt(h.slice(0, 6), 16) : 0;
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: Rgb): string {
	return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
	return [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as Rgb;
}

function luminance([r, g, b]: Rgb): number {
	const [R, G, B] = [r, g, b].map((v) => {
		const s = v / 255;
		return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

export function contrastRatio(a: string, b: string): number {
	const la = luminance(parseHex(a));
	const lb = luminance(parseHex(b));
	return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

/** Chip background (a tint of the hex) and text (a shade of it pushed until 4.5:1). Self-contained, so it never depends on the page. */
export function chipColors(
	hex: string,
	scheme: 'light' | 'dark'
): { background: string; foreground: string } {
	const base = parseHex(hex);
	const light = scheme === 'light';
	const background = toHex(light ? mix(base, WHITE, 0.86) : mix(base, BLACK, 0.72));
	const toward = light ? BLACK : WHITE;
	for (let step = 0; step <= 20; step++) {
		const fg = toHex(mix(base, toward, step / 20));
		if (contrastRatio(fg, background) >= 4.5) return { background, foreground: fg };
	}
	return { background, foreground: light ? '#000000' : '#ffffff' };
}
