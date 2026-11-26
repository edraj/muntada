import type { DmartOps, ElevatedSession } from '$lib/dmart/client';

/**
 * Who owns the open elevated session while a prompt is up. Every way the prompt ends calls
 * `drop()`, which signs the session out and bumps the epoch, so a sign-in still pending then is
 * closed the moment it resolves (`adopt` refuses it) and its writes never run.
 * Plain variables on purpose: the session and its token never enter reactive state.
 */
export function createElevatedHolder() {
	let epoch = 0;
	let session: ElevatedSession | null = null;
	let ops: DmartOps | null = null;
	return {
		get epoch(): number {
			return epoch;
		},
		get ops(): DmartOps | null {
			return ops;
		},
		isCurrent(n: number): boolean {
			return n === epoch;
		},
		/** Own `s` if the prompt it was opened for is still there; otherwise sign it out. */
		adopt(n: number, s: ElevatedSession): boolean {
			if (n !== epoch) {
				void s.close();
				return false;
			}
			session = s;
			ops = s.ops;
			return true;
		},
		/** The client's own session (a global admin needs no prompt). */
		useOps(o: DmartOps): void {
			ops = o;
		},
		/** Sign the session out but keep the prompt (it expired). */
		release(): void {
			const s = session;
			session = null;
			ops = null;
			if (s) void s.close();
		},
		/** The prompt is over: invalidate anything pending and sign out. */
		drop(): void {
			epoch++;
			this.release();
		}
	};
}
