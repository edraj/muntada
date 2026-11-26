import { addMessages } from 'svelte-i18n';
import { LOCALES, areasOf, messagesFor, type Messages } from './index';

// The Halqa layout's own words ({en,ar}/halqa.json: `halqa.<shell|lists|thread>.<key>`). They stay
// out of every page's bundle, as Halqa's code does: each of Halqa's lazily loaded parts
// (src/lib/layouts/halqa/halqa-*.ts) adds them before it renders. Only Halqa's code reads them
// (halqa.test.ts checks), and index.ts leaves this file out (index.test.ts checks).
const files = import.meta.glob<Messages>('./*/halqa.json', { eager: true, import: 'default' });

export const HALQA_AREAS: readonly string[] = areasOf(files);

let added = false;

/** Registers the Halqa area in both locales (once; later calls do nothing). */
export function addHalqaMessages(): void {
	if (added) return;
	for (const l of LOCALES) addMessages(l, messagesFor(files, l));
	added = true;
}
