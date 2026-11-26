import { addMessages } from 'svelte-i18n';
import { LOCALES, areasOf, messagesFor, type Messages } from './index';

// The Saha layout's own words ({en,ar}/saha.json: `saha.<shell|lists|thread>.<key>`). They stay
// out of every page's bundle, as Saha's code does: each of Saha's lazily loaded parts
// (src/lib/layouts/saha/saha-*.ts) adds them before it renders. Only Saha's code reads them
// (saha.test.ts checks), and index.ts leaves this file out (index.test.ts checks).
const files = import.meta.glob<Messages>('./*/saha.json', { eager: true, import: 'default' });

export const SAHA_AREAS: readonly string[] = areasOf(files);

let added = false;

/** Registers the Saha area in both locales (once; later calls do nothing). */
export function addSahaMessages(): void {
	if (added) return;
	for (const l of LOCALES) addMessages(l, messagesFor(files, l));
	added = true;
}
