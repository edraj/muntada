import { addMessages } from 'svelte-i18n';
import { LOCALES, areasOf, messagesFor, type Messages } from './index';

// The Jawab layout's own words ({en,ar}/jawab.json: `jawab.<shell|lists|thread>.<key>`). They stay
// out of every page's bundle, as Jawab's code does: each of Jawab's lazily loaded parts
// (src/lib/layouts/jawab/jawab-*.ts) adds them before it renders. Only Jawab's code reads them
// (jawab.test.ts checks), and index.ts leaves this file out (index.test.ts checks).
const files = import.meta.glob<Messages>('./*/jawab.json', { eager: true, import: 'default' });

export const JAWAB_AREAS: readonly string[] = areasOf(files);

let added = false;

/** Registers the Jawab area in both locales (once; later calls do nothing). */
export function addJawabMessages(): void {
	if (added) return;
	for (const l of LOCALES) addMessages(l, messagesFor(files, l));
	added = true;
}
