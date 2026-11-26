/*
 * The welcome checklist (round 3): a card of first steps for a member whose account is under
 * WELCOME_DAYS old, on the home page of every layout, until every step it needs is done (then it
 * is gone for good) or the member hides it. Pure rules here: who gets it, which steps there are
 * and whether each is done, the progress, and the record this browser keeps per account.
 *
 * The steps: a picture or a bio; reading the rules (only when the forum has a Rules page);
 * following a category or a tag (only once "Update forum" brought those follows); a first post;
 * and phone notifications on this browser (only where the forum offers them here, and optional:
 * never needed for done).
 */

/** How long an account gets the checklist, in days from its join date. */
export const WELCOME_DAYS = 30;
const DAY_MS = 86_400_000;

export type WelcomeStepKey = 'profile' | 'rules' | 'follow' | 'post' | 'push';

export interface WelcomeStep {
	key: WelcomeStepKey;
	done: boolean;
	/** Not needed for done, and not counted in the progress. */
	optional: boolean;
}

/** A fact the steps are judged from; undefined while it is still being read. */
export type Fact = boolean | undefined;

export interface WelcomeFacts {
	/** The member's profile has a picture or a bio. */
	profile: Fact;
	/** The forum has a Rules page (known with the settings). */
	rules: boolean;
	/** The member opened the Rules page (this browser's record). */
	rulesRead: boolean;
	/**
	 * Category and tag follows are on the forum: false once their marker is known to be missing
	 * (the forum wasn't updated); a marker that couldn't be read counts as there.
	 */
	followOffered: Fact;
	/** The member follows a category or a tag. */
	follows: Fact;
	/** The member has a live thread or reply. */
	posted: Fact;
	/** The forum offers phone notifications on this browser. */
	pushOffered: Fact;
	/** Phone notifications are on for the member on this browser. */
	pushOn: Fact;
}

/** What this browser keeps per account (one localStorage entry). */
export interface WelcomeRecord {
	/** The member opened the Rules page. */
	rules?: true;
	/** A post of theirs was seen: the first-post step stops reading. */
	posted?: true;
	/** The member hid the card. */
	hidden?: true;
	/** Every step it needed was done once: the card never shows again. */
	done?: true;
}

/** The record as stored (a JSON object of `true` flags); anything else reads as empty. */
export function parseWelcomeRecord(raw: string | null | undefined): WelcomeRecord {
	if (!raw) return {};
	let v: unknown;
	try {
		v = JSON.parse(raw);
	} catch {
		return {};
	}
	if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
	const o = v as Record<string, unknown>;
	const out: WelcomeRecord = {};
	if (o.rules === true) out.rules = true;
	if (o.posted === true) out.posted = true;
	if (o.hidden === true) out.hidden = true;
	if (o.done === true) out.done = true;
	return out;
}

/** `record` with `marks` added; the same object when it already holds them all. */
export function withMarks(record: WelcomeRecord, marks: WelcomeRecord): WelcomeRecord {
	const keys = (Object.keys(marks) as (keyof WelcomeRecord)[]).filter((k) => marks[k] === true);
	if (keys.every((k) => record[k] === true)) return record;
	const out = { ...record };
	for (const k of keys) out[k] = true;
	return out;
}

/**
 * Whether an account that joined at `joined` still gets the checklist at `now`: under
 * WELCOME_DAYS old (a join date ahead of the clock counts as new). No join date (no forum
 * profile): no.
 */
export function isNewAccount(joined: Date | null | undefined, now: Date): boolean {
	if (!joined) return false;
	return now.getTime() - joined.getTime() < WELCOME_DAYS * DAY_MS;
}

/**
 * The steps, in order, or null while a fact that decides one is still being read (the card waits
 * for all of them, so its total never jumps and nothing reads as done too early).
 */
export function welcomeSteps(f: WelcomeFacts): WelcomeStep[] | null {
	if (f.profile === undefined || f.posted === undefined) return null;
	if (f.followOffered === undefined || (f.followOffered && f.follows === undefined)) return null;
	if (f.pushOffered === undefined || (f.pushOffered && f.pushOn === undefined)) return null;
	const out: WelcomeStep[] = [{ key: 'profile', done: f.profile, optional: false }];
	if (f.rules) out.push({ key: 'rules', done: f.rulesRead, optional: false });
	if (f.followOffered) out.push({ key: 'follow', done: f.follows === true, optional: false });
	out.push({ key: 'post', done: f.posted, optional: false });
	if (f.pushOffered) out.push({ key: 'push', done: f.pushOn === true, optional: true });
	return out;
}

/** The progress: the steps done of those needed (optional ones left out). */
export function welcomeProgress(steps: readonly WelcomeStep[]): { done: number; total: number } {
	const needed = steps.filter((s) => !s.optional);
	return { done: needed.filter((s) => s.done).length, total: needed.length };
}

/**
 * What the card does: `wait` while the steps are read, `done` once every needed step is done (the
 * card goes for good), else `show`.
 */
export function welcomeVerdict(steps: readonly WelcomeStep[] | null): 'wait' | 'show' | 'done' {
	if (!steps) return 'wait';
	return steps.every((s) => s.optional || s.done) ? 'done' : 'show';
}

/** Whether a profile counts for the first step: it has a picture or a bio. */
export function hasPictureOrBio(p: { avatar: string | null; bio: string } | null): boolean {
	return !!p && (!!p.avatar || p.bio.trim() !== '');
}
