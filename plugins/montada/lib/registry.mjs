// Montada's dmart plugins, one row each. A plugin is a folder `~/.dmart/plugins/<name>/` holding
// montada.mjs (as `<name>`), lib/, its config.json (made by plugins/install.sh from
// config/<name>.json) and montada.json (space, dmart URL). Adding one: its module in lib/ (exports
// `plugin`: info + hook or request), its config template in config/, and a row here.
//
// Install-time extras a row may ask for (plugins/montada/install.mjs):
// - `password: '<role>'`: the account `<space>_<role>` signs in with a password the install sets
//   with `dmart passwd` and keeps in the folder's credentials.json (0600). A plugin whose work
//   happens inside exchanges uses `get_token` with the `bot` of its config instead (no password).
// - `vapid: true`: the folder gets the forum's VAPID key pair (vapid.json, 0600), made once and
//   shared by every row that asks for it.
// - `previews: true`: the folder's montada.json gets the hosts a test's install allows link
//   previews from (`--preview-hosts`, never in production): montada_api fetches link previews.
// - `seo: true`: the folder's montada.json gets optional `seo_invalidate_url`,
//   `seo_invalidate_secret` and `indexnow_url` passed at install time (montada_seo).

/**
 * @typedef {object} PluginRow
 * @property {string} name the folder name, which is dmart's shortname for the plugin
 * @property {string} module its module in lib/
 * @property {string} [password] the account role (`<space>_<role>`) whose password install sets
 * @property {boolean} [vapid] the folder gets vapid.json
 * @property {boolean} [previews] the folder's montada.json gets `preview_hosts` (a test's)
 * @property {boolean} [seo] the folder's montada.json gets optional SEO invalidate / IndexNow settings
 */

/** @type {readonly PluginRow[]} */
export const PLUGINS = Object.freeze([
	{ name: 'montada_follow', module: 'follow.mjs' },
	{ name: 'montada_guard', module: 'guard.mjs' },
	{ name: 'montada_push', module: 'push.mjs', vapid: true },
	{ name: 'montada_signup', module: 'signup.mjs' },
	{ name: 'montada_api', module: 'api.mjs', vapid: true, previews: true },
	// scheduled posts and suspension ends, from a timer: it signs in as <space>_jobs
	{ name: 'montada_jobs', module: 'jobs.mjs', password: 'jobs' },
	// auto-moderation: an after-hook dmart waits for, acting as <space>_jobs through get_token
	{ name: 'montada_automod', module: 'automod.mjs' },
	// search engines: cache invalidation for montada-serve & debounced IndexNow pings
	{ name: 'montada_seo', module: 'seo.mjs', seo: true }
]);

/** @param {string} name @returns {PluginRow | undefined} */
export function pluginRow(name) {
	return PLUGINS.find((p) => p.name === name);
}
