/**
 * The browser's built-in translator (the `Translator` API, Chrome 138+), typed, for one language
 * pair at a time. Montada sends nothing anywhere to translate a post: where the browser has no
 * such API, or can't translate the pair, the post simply offers no Translate (no fallback
 * service).
 *
 * A pair's state is shared by every post of the page: whether the browser can translate it
 * (asked once per pair), the one translator made for it, and the progress of its model's download
 * while the browser fetches one.
 */

/** The two languages Montada translates between (its UI languages). */
export type Lang = 'ar' | 'en';

/** What the browser says of a language pair. */
export type Availability = 'unavailable' | 'downloadable' | 'downloading' | 'available';

/** A translator the browser made for one pair. */
export interface BrowserTranslator {
	translate(input: string, options?: { signal?: AbortSignal }): Promise<string>;
}

interface PairOptions {
	sourceLanguage: string;
	targetLanguage: string;
}

/** The `Translator` global, as far as Montada uses it. */
export interface TranslatorFactory {
	availability(options: PairOptions): Promise<Availability>;
	create(
		options: PairOptions & { monitor?: (m: EventTarget) => void; signal?: AbortSignal }
	): Promise<BrowserTranslator>;
}

/** The browser's `Translator`, or null where it has none (never assumed to exist). */
export function translatorApi(): TranslatorFactory | null {
	const g = globalThis as { Translator?: Partial<TranslatorFactory> };
	if (!('Translator' in globalThis) || !g.Translator) return null;
	const api = g.Translator;
	return typeof api.availability === 'function' && typeof api.create === 'function'
		? (api as TranslatorFactory)
		: null;
}

const AVAILABILITIES: readonly Availability[] = [
	'unavailable',
	'downloadable',
	'downloading',
	'available'
];

/** A download progress event's share done, 0..1 (`loaded` is a fraction of `total`, 1). */
function progressOf(e: Event): number | null {
	const { loaded, total } = e as Event & { loaded?: unknown; total?: unknown };
	if (typeof loaded !== 'number' || !Number.isFinite(loaded)) return null;
	const whole = typeof total === 'number' && total > 0 ? total : 1;
	return Math.min(1, Math.max(0, loaded / whole));
}

/** One language pair: what the browser can do with it, its translator and its download. */
export class TranslatorPair {
	/** Null until the browser answered (see `check`). */
	availability = $state<Availability | null>(null);
	/** True while the translator is being made and the browser fetches the pair's model. */
	downloading = $state(false);
	/** The download's share done (0..1) while `downloading`, when the browser says. */
	progress = $state<number | null>(null);

	readonly from: Lang;
	readonly to: Lang;
	readonly #api: TranslatorFactory;
	#asked = false;
	#translator: Promise<BrowserTranslator> | null = null;

	constructor(api: TranslatorFactory, from: Lang, to: Lang) {
		this.#api = api;
		this.from = from;
		this.to = to;
	}

	/** Asks the browser once whether it can translate the pair; a failure reads as unavailable. */
	check(): void {
		if (this.#asked) return;
		this.#asked = true;
		let asking: Promise<Availability>;
		try {
			asking = this.#api.availability({ sourceLanguage: this.from, targetLanguage: this.to });
		} catch {
			asking = Promise.resolve('unavailable');
		}
		asking.then(
			(a) => {
				// a translator made meanwhile proved the pair available
				if (this.availability !== 'available')
					this.availability = AVAILABILITIES.includes(a) ? a : 'unavailable';
			},
			() => {
				if (this.availability === null) this.availability = 'unavailable';
			}
		);
	}

	/**
	 * The pair's translator, made once. Call it straight from the click (no await before it):
	 * the browser makes one that must download its model only during a user gesture. A failed
	 * make is forgotten, so the next click tries again.
	 */
	translator(): Promise<BrowserTranslator> {
		if (this.#translator) return this.#translator;
		const fetches = this.availability !== 'available';
		this.downloading = fetches;
		this.progress = null;
		let made: Promise<BrowserTranslator>;
		try {
			made = this.#api.create({
				sourceLanguage: this.from,
				targetLanguage: this.to,
				// the browser may report 0 and 1 for a model it has: only a fetch shows progress
				monitor: (m) =>
					m.addEventListener('downloadprogress', (e) => {
						if (this.downloading) this.progress = progressOf(e);
					})
			});
		} catch (e) {
			made = Promise.reject(e);
		}
		const pending = made.then(
			(t) => {
				this.availability = 'available';
				this.downloading = false;
				this.progress = null;
				return t;
			},
			(e: unknown) => {
				if (this.#translator === pending) this.#translator = null;
				this.downloading = false;
				this.progress = null;
				throw e;
			}
		);
		this.#translator = pending;
		return pending;
	}
}

// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping: a pair is made on first read, its fields are the state
const pairs = new Map<string, TranslatorPair>();

/** The page's state of the pair `from` → `to`, or null where the browser has no `Translator`. */
export function translatorPair(from: Lang, to: Lang): TranslatorPair | null {
	const api = translatorApi();
	if (!api) return null;
	const key = `${from}>${to}`;
	let pair = pairs.get(key);
	if (!pair) {
		pair = new TranslatorPair(api, from, to);
		pairs.set(key, pair);
	}
	return pair;
}

/** Forgets every pair (tests). */
export function resetTranslatorPairs(): void {
	pairs.clear();
}
