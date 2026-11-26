import { addMessages } from 'svelte-i18n';
import { LOCALES, areasOf, messagesFor, type Messages } from './index';

// The areas only the back office and the setup wizard read. They stay out of the front office's
// bundle (about two thirds of all the text): the admin layout and the setup page add them before
// they render. Front-office code must not read them (areas.test.ts checks), and this list must
// match the one index.ts leaves out (index.test.ts checks).
const files = import.meta.glob<Messages>(
	'./*/{admin,authpage,customize,followstatus,invitesadmin,membertags,roles,setup,theme2}.json',
	{ eager: true, import: 'default' }
);

export const ADMIN_AREAS: readonly string[] = areasOf(files);

let added = false;

/** Registers the admin-only areas in both locales (once; later calls do nothing). */
export function addAdminMessages(): void {
	if (added) return;
	for (const l of LOCALES) addMessages(l, messagesFor(files, l));
	added = true;
}
