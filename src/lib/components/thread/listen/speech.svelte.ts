/**
 * The browser's own speech synthesis (`speechSynthesis`), as Listen uses it: the voices it has
 * (loaded late: read again on `voiceschanged`), the voice for a post's language, and the one
 * reading of the page (one post at a time). Montada sends nothing anywhere to read a post. A
 * network voice of the browser's (`localService` false) sends the text to the browser's speech
 * service: it reads only posts visitors can read anyway (networkVoiceAllowed), and only where the
 * browser has no voice of its own for the language; a members-only or staff post is read by the
 * browser's own voices or not at all (as Montada's push alerts keep such posts' words to
 * themselves). Where the browser has no speech synthesis, or no voice it may use for the post's
 * language, the post simply offers no Listen.
 */
import { readableTiers } from '$lib/model/tiers';
import type { TierKey } from '$lib/model/types';
import type { Lang } from '../translate/translator.svelte';

/** The browser's speech synthesis and its utterance class, or null where it has none. */
export function speechApi(): {
	synth: SpeechSynthesis;
	Utterance: typeof SpeechSynthesisUtterance;
} | null {
	const g = globalThis as {
		speechSynthesis?: Partial<SpeechSynthesis> | null;
		SpeechSynthesisUtterance?: unknown;
	};
	const synth = g.speechSynthesis;
	const Utterance = g.SpeechSynthesisUtterance;
	if (
		!synth ||
		typeof synth.speak !== 'function' ||
		typeof synth.cancel !== 'function' ||
		typeof synth.getVoices !== 'function' ||
		typeof Utterance !== 'function'
	)
		return null;
	return {
		synth: synth as SpeechSynthesis,
		Utterance: Utterance as typeof SpeechSynthesisUtterance
	};
}

/** A voice's language, lower case with `-` (Android says `en_US`). */
const norm = (lang: string) => lang.trim().toLowerCase().replace(/_/g, '-');

/**
 * Whether a network voice may read a post of a category in `tier`: only where visitors read it
 * anyway (a public tier, on a forum that doesn't ask a sign-in to read). `requireLogin` is the
 * forum's setting (unknown: true, so nothing is sent before the settings are in).
 */
export function networkVoiceAllowed(tier: TierKey, requireLogin: boolean): boolean {
	return readableTiers('anonymous', requireLogin).includes(tier);
}

/**
 * The voice to read `lang` with, among `voices`, or null when none speaks it: a voice of the
 * browser's own (`localService`: it works offline, and the browser's network voices send the
 * text away and stop long utterances) before a network one, the browser's default voice first,
 * then one in a language the reader's browser asks for (`preferred`, e.g. "en-GB"), then the
 * first. With `network` false a network voice is never picked (networkVoiceAllowed).
 */
export function pickVoice(
	voices: readonly SpeechSynthesisVoice[],
	lang: Lang,
	preferred: readonly string[] = [],
	network = true
): SpeechSynthesisVoice | null {
	const wanted = preferred.map(norm);
	let best: SpeechSynthesisVoice | null = null;
	let bestScore = -1;
	for (const v of voices) {
		const l = norm(v.lang ?? '');
		if (l.split('-')[0] !== lang) continue;
		if (!v.localService && !network) continue;
		const score = (v.localService ? 4 : 0) + (v.default ? 2 : 0) + (wanted.includes(l) ? 1 : 0);
		if (score > bestScore) {
			best = v;
			bestScore = score;
		}
	}
	return best;
}

/** The browser's voices, read at once and again each time it says they changed. */
class Voices {
	list = $state.raw<readonly SpeechSynthesisVoice[]>([]);
	#watching = false;

	/** Starts reading them (once; from an effect: it sets state). */
	watch(): void {
		if (this.#watching) return;
		const api = speechApi();
		if (!api) return;
		this.#watching = true;
		const read = () => {
			try {
				this.list = [...api.synth.getVoices()];
			} catch {
				this.list = [];
			}
		};
		read();
		if (typeof api.synth.addEventListener === 'function')
			api.synth.addEventListener('voiceschanged', read);
		else api.synth.onvoiceschanged = read;
	}

	/**
	 * The voice for `lang` (pickVoice), with the reader's browser languages preferred; a network
	 * voice only with `network` (networkVoiceAllowed).
	 */
	voiceFor(lang: Lang, network: boolean): SpeechSynthesisVoice | null {
		const preferred = typeof navigator === 'undefined' ? [] : (navigator.languages ?? []);
		return pickVoice(this.list, lang, preferred, network);
	}

	/** Forgets the voices and stops watching (tests: the next watch reads a new API). */
	reset(): void {
		this.list = [];
		this.#watching = false;
	}
}

export const voices = new Voices();

/**
 * The page's one reading: the post being read (its key) and its chunks, said one after another,
 * each once the one before it ended. Every handler belongs to one session: Stop (or another
 * post's Listen) starts another, and what the cancelled utterance fires afterwards (an
 * "interrupted" error, a late end) is ignored.
 */
class Reader {
	/** The key of the post being read, or null. */
	reading = $state<string | null>(null);
	#session = 0;
	/** The utterance being said: held, so the browser can't collect it before its end fires. */
	#utterance: SpeechSynthesisUtterance | null = null;
	/** The page (path) the reading started on. */
	#path: string | null = null;
	#watchingPage = false;

	/**
	 * Reads `chunks` with `voice` as the post `key`, after stopping any reading. Call it straight
	 * from the reader's click (its first chunk is spoken before it returns: the browser lets a
	 * page speak only after a user gesture).
	 */
	read(key: string, chunks: readonly string[], voice: SpeechSynthesisVoice): void {
		this.stop();
		const api = speechApi();
		if (!api || chunks.length === 0) return;
		this.#watchPage();
		const session = this.#session;
		this.reading = key;
		this.#path = typeof location === 'undefined' ? null : location.pathname;
		let next = 0;
		const sayNext = () => {
			if (session !== this.#session) return;
			if (next >= chunks.length) return this.#done(session);
			const u = new api.Utterance(chunks[next++]);
			u.voice = voice;
			// a language tag (an Android voice may say `en_US`)
			u.lang = voice.lang.replace(/_/g, '-');
			u.addEventListener('end', sayNext);
			u.addEventListener('error', (e) => {
				if (session !== this.#session) return;
				console.warn('montada: the browser could not read a post aloud', e.error);
				this.#done(session);
			});
			this.#utterance = u;
			try {
				api.synth.speak(u);
			} catch (e) {
				console.warn('montada: the browser could not read a post aloud', e);
				this.#done(session);
			}
		};
		sayNext();
	}

	/** Stops the reading, if there is one (the browser's queue is emptied). */
	stop(): void {
		this.#session++;
		const was = this.reading !== null || this.#utterance !== null;
		this.reading = null;
		this.#utterance = null;
		this.#path = null;
		if (was) speechApi()?.synth.cancel();
	}

	/** Stops the reading when the page is no longer the one it started on (`path`). */
	leftPage(path: string): void {
		if (this.reading !== null && this.#path !== null && path !== this.#path) this.stop();
	}

	/** The reading ended by itself (its last chunk said, or the browser failed it). */
	#done(session: number): void {
		if (session !== this.#session) return;
		this.#session++;
		this.reading = null;
		this.#utterance = null;
		this.#path = null;
	}

	/** Leaving the page (or putting it in the back-forward cache) stops the reading. */
	#watchPage(): void {
		if (this.#watchingPage || typeof addEventListener !== 'function') return;
		this.#watchingPage = true;
		addEventListener('pagehide', () => this.stop());
	}
}

export const reader = new Reader();

/** A post's key for the reader. */
export const postKey = (ref: { subpath: string; shortname: string }) =>
	`${ref.subpath}/${ref.shortname}`;
