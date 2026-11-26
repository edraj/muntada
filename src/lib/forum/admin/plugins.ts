// Montada's own dmart plugins (plugins/montada in the repository) that run for this forum, for
// the admin dashboard. montada_api answers any signed-in account (GET /montada_api/status); when
// it isn't installed, a dmart global admin can still read dmart's own list (/info/manifest).
import {
	activePlugins,
	montadaStatus,
	type MontadaStatus,
	type PluginRun
} from '$lib/dmart/client';

export interface ServerPlugins {
	/** Who said so: montada_api's status, or dmart's manifest (global admins only). */
	source: 'status' | 'manifest';
	/** The Montada plugins on for this forum, by name, sorted. */
	running: string[];
	/** The last run of a timed plugin (montada_jobs), when the status reports one. */
	runs: Record<string, PluginRun>;
}

const MONTADA = /^montada_[a-z0-9_]+$/;

/** The plugins a status names as on, for `space` (plugins installed for another space: none). */
export function runningFromStatus(s: MontadaStatus, space: string): string[] {
	if (s.space !== space) return [];
	return Object.entries(s.plugins)
		.filter(([name, p]) => MONTADA.test(name) && p.active)
		.map(([name]) => name)
		.sort();
}

/** The last runs a status reports for `space`'s plugins that are on. */
export function runsFromStatus(s: MontadaStatus, space: string): Record<string, PluginRun> {
	const out: Record<string, PluginRun> = {};
	if (s.space !== space) return out;
	for (const [name, p] of Object.entries(s.plugins))
		if (MONTADA.test(name) && p.active && p.run) out[name] = p.run;
	return out;
}

/**
 * Which Montada plugins run for `space`: from montada_api when it answers, else from dmart's
 * manifest (it lists what dmart loaded, for every space). Null when neither answers (a forum
 * without montada_api, read by a forum admin who is not a dmart global admin).
 */
export async function serverPlugins(space: string): Promise<ServerPlugins | null> {
	const s = await montadaStatus();
	if (s)
		return {
			source: 'status',
			running: runningFromStatus(s, space),
			runs: runsFromStatus(s, space)
		};
	try {
		const names = await activePlugins();
		return { source: 'manifest', running: names.filter((n) => MONTADA.test(n)).sort(), runs: {} };
	} catch {
		return null;
	}
}

/**
 * Who enforces the forum's sign-up mode (invite links, a closed forum): `server` when the
 * montada_signup plugin runs for this forum (it locks a sign-up that breaks the rules before
 * dmart answers it), `page` when the plugins can be read and it doesn't (only the sign-up page
 * checks), null when neither montada_api nor dmart's manifest answers.
 */
export async function signupEnforcement(space: string): Promise<'server' | 'page' | null> {
	const s = await serverPlugins(space);
	if (!s) return null;
	return s.running.includes('montada_signup') ? 'server' : 'page';
}

/**
 * What the dashboard says of montada_jobs's last run (pure): none yet (`never`: dmart not
 * restarted since the install, or no password), not ready for it (`update`: "Update forum" has
 * not added scheduled posts), failing (`failing`), or fine (`ok`).
 */
export function jobsHealth(run: PluginRun | undefined): 'never' | 'update' | 'failing' | 'ok' {
	if (!run) return 'never';
	if (!run.ok) return 'failing';
	if (!run.ready) return 'update';
	return 'ok';
}
