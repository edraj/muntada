// "Leave this page?" for the back office's form pages. Call guardLeave while a component
// initialises. In-app navigation (links, the rail, Back, Cancel) asks with a translated
// confirm and stays when it is refused; closing or reloading the tab gets the browser's own
// prompt (beforeunload, through unloadGuard).
import { beforeNavigate } from '$app/navigation';
import type { LeaveReason } from './formState';
import { holdUnload, releaseUnload } from './unloadGuard';

/**
 * Asks before leaving while `reason()` names something leaving would lose; `ask(reason)`
 * returns whether to leave anyway. `id` names the page's hold on the browser prompt.
 */
export function guardLeave(
	id: string,
	reason: () => LeaveReason,
	ask: (reason: Exclude<LeaveReason, null>) => boolean
): void {
	beforeNavigate((nav) => {
		const r = reason();
		// a full unload (tab closed, reloaded, another site): the hold below has the browser ask
		if (!r || nav.willUnload) return;
		if (!ask(r)) nav.cancel();
	});

	$effect(() => {
		if (!reason()) return;
		holdUnload(id);
		return () => releaseUnload(id);
	});
}
