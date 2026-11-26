import { addMessages } from 'svelte-i18n';
import { LOCALES, areasOf, messagesFor, type Messages } from './index';

// The Classic layout's own words ({en,ar}/classic.json: `classic.<thread|lists|shell>.<key>`).
// They stay out of every page's bundle, as Classic's code does: each of Classic's lazily loaded
// parts (src/lib/layouts/classic/classic-*.ts) adds them before it renders. Only Classic's code
// reads them (classic.test.ts checks), and index.ts leaves this file out (index.test.ts checks).
const files = import.meta.glob<Messages>('./*/classic.json', { eager: true, import: 'default' });

export const CLASSIC_AREAS: readonly string[] = areasOf(files);

let added = false;

/** Registers the Classic area in both locales (once; later calls do nothing). */
export function addClassicMessages(): void {
	if (added) return;
	for (const l of LOCALES) addMessages(l, messagesFor(files, l));
	added = true;
}
