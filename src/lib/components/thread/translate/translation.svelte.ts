/**
 * The translations of the page's posts, kept in memory for the visit (never stored, never sent):
 * one per post and target language, made from the post's rendered HTML (translateHtml). The
 * post's footer (TranslateButton) starts or toggles one; the post's body (PostBody) shows it in
 * place of the original, with its note ("Translated from … by your browser · Show original", or
 * the progress). An edit of the post (other Markdown) or a change of the UI language reads as
 * another post: the original shows again until the reader asks for a translation of it.
 */
import { SvelteMap } from 'svelte/reactivity';
import type { PostRef } from '$lib/model/types';
import { translateHtml } from './translateHtml';
import { translatorPair, type Lang, type TranslatorPair } from './translator.svelte';

/** original: as written; working: being translated; translated: shown translated; failed. */
export type TranslationPhase = 'original' | 'working' | 'translated' | 'failed';

/** Translations kept at most (the oldest goes first). */
const KEPT = 100;

/** One post's translation into the UI's language. */
export class PostTranslation {
	phase = $state<TranslationPhase>('original');
	/** The translated HTML once made (kept: Show original, then Translate, makes nothing again). */
	html = $state.raw<string | null>(null);

	/** The post's Markdown it translates. */
	readonly source: string;
	readonly from: Lang;
	readonly to: Lang;
	readonly pair: TranslatorPair;

	constructor(source: string, from: Lang, to: Lang, pair: TranslatorPair) {
		this.source = source;
		this.from = from;
		this.to = to;
		this.pair = pair;
	}

	/** The translation is showing. */
	get shown(): boolean {
		return this.phase === 'translated' && this.html !== null;
	}

	/**
	 * Shows the translation, making it first from `html` (the post as rendered) if need be.
	 * Called from the reader's click: the translator is asked for before any await (a model
	 * download needs the user gesture).
	 */
	async show(html: string): Promise<void> {
		if (this.html !== null) {
			this.phase = 'translated';
			return;
		}
		if (this.phase === 'working') return;
		this.phase = 'working';
		const made = this.pair.translator();
		try {
			const translator = await made;
			this.html = await translateHtml(html, (text) => translator.translate(text));
			if (this.phase === 'working') this.phase = 'translated';
		} catch (e) {
			console.warn('montada: the browser could not translate a post', e);
			this.phase = 'failed';
		}
	}

	/** Back to the post as written (the translation is kept). */
	showOriginal(): void {
		if (this.phase !== 'working') this.phase = 'original';
	}
}

/**
 * Moves the keyboard focus from `from` (inside a post: its note's Show original) to that post's
 * Translate button (TranslateButton marks it `data-translate-button`), or to the post itself
 * (every layout's post is a focusable `data-post` article) when it has none, before the note
 * goes away: the focus never drops to the page's body.
 */
export function focusTranslateButton(from: Element): void {
	const post = from.closest<HTMLElement>('[data-post]');
	if (!post) return;
	// its own button, not one of a post drawn inside it
	const button = [...post.querySelectorAll<HTMLElement>('[data-translate-button]')].find(
		(b) => b.closest('[data-post]') === post
	);
	button?.focus({ preventScroll: true });
	if (document.activeElement !== button) post.focus({ preventScroll: true });
}

const kept = new SvelteMap<string, PostTranslation>();

const keyOf = (post: PostRef, to: Lang) => `${post.subpath}/${post.shortname}|${to}`;

/** The post's translation into `to`, when one was asked for this text of it (`md`). */
export function findTranslation(post: PostRef, md: string, to: Lang): PostTranslation | undefined {
	const t = kept.get(keyOf(post, to));
	return t && t.source === md ? t : undefined;
}

/**
 * The post's translation from `from` into `to` of this text of it (`md`): the one kept, else a
 * new one (null where the browser has no translator).
 */
export function translationOf(
	post: PostRef,
	md: string,
	from: Lang,
	to: Lang
): PostTranslation | null {
	const key = keyOf(post, to);
	const have = kept.get(key);
	if (have && have.source === md && have.from === from) return have;
	const pair = translatorPair(from, to);
	if (!pair) return null;
	const made = new PostTranslation(md, from, to, pair);
	kept.delete(key);
	kept.set(key, made);
	if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
	return made;
}

/** Forgets every translation (tests). */
export function resetTranslations(): void {
	kept.clear();
}
