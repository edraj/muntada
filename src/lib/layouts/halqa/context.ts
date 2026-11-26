/*
 * What Halqa's shell tells the parts drawn inside it. Halqa's list and thread parts are also drawn
 * inside other layouts' shells (a category set to Halqa in another forum), where nothing is set:
 * they then stand on their own (their own title row and New thread; the thread's composer in the
 * page's flow rather than docked).
 */
import { getContext, setContext } from 'svelte';
import type { ConversationList } from './arrangement';

const SHELL = Symbol('halqa-shell');
const BESIDE = Symbol('halqa-beside');

export interface HalqaShell {
	/** The conversation list the list column shows (null: the page has no list column). */
	readonly current: ConversationList | null;
	/** The three columns show at once (a wide screen): no back button in the chat's header. */
	readonly columns: boolean;
}

/** Halqa's shell, for its descendants (call during the shell's init). */
export function provideHalqaShell(shell: HalqaShell): void {
	setContext(SHELL, shell);
}

/** Halqa's shell, when the part is drawn inside it. */
export function halqaShell(): HalqaShell | undefined {
	return getContext<HalqaShell | undefined>(SHELL);
}

/** Marks the parts below as the conversation list beside a thread (call during init). */
export function markBeside(): void {
	setContext(BESIDE, true);
}

/** Whether the part is the conversation list beside a thread (its heading isn't the page's). */
export function isBeside(): boolean {
	return getContext<boolean | undefined>(BESIDE) === true;
}
