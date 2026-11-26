// The idempotent forum installer the setup wizard (and dev:seed, and the e2e reset) runs.
// It runs as a dmart global admin through the client.ts session: only a global admin may
// write permissions and roles (spec §3), and this is the only place that does.
import { create, getEntry, isGlobalAdmin, query, update } from '$lib/dmart/client';
import { NAMES_CHUNK } from '$lib/dmart/limits';
import { jobsAccount, notifierAccount, roleName, threadSchemaName } from '$lib/model/names';
import {
	ANNOUNCEMENT_READY,
	AUTO_CLOSE_READY,
	DUPLICATES_READY,
	EVENTS_READY,
	FOLLOW_TOPICS_READY,
	INVITES_READY,
	AUTOMOD_READY,
	MODLOG_READY,
	PAGES_READY,
	QUEUE_READY,
	SUSPENSIONS_READY,
	REPLY_LEVELS_READY,
	TEMPLATES_READY,
	RANKS_READY,
	ATTACHMENTS_READY,
	PUSH_READY,
	PREVIEWS_READY,
	NOTIFY_PREFS_READY,
	ROLES_READY,
	SCHEDULED_READY,
	SEARCH_ALERTS_READY,
	SEO_READY,
	SERIES_READY,
	SLOW_MODE_READY,
	STAFF_REPLIES_READY,
	WIKI_READY,
	SUB,
	profilePath,
	tierPath
} from '$lib/model/paths';
import {
	buildRolePermissions,
	customPermissionName,
	customPermissionOf,
	customRoleKeyOf
} from '$lib/model/customRoles';
import { DUPLICATE_FIELDS, duplicateSchemaProps } from '$lib/model/duplicates';
import { autoCloseThreadProps } from '$lib/model/autoClose';
import { modLogSchema, modNoteSchema, suspensionSchema } from '$lib/model/moderationSchemas';
import { staffReplySchema } from '$lib/model/staffReplies';
import {
	buildPermissions,
	buildRoles,
	permissionAttrs,
	permissionDrift,
	same
} from '$lib/model/permissions';
import {
	automodSchema,
	badgeSchema,
	badgesStatusSchema,
	buildThreadSchema,
	categorySchema,
	eventSchema,
	followRecordSchema,
	followStatusSchema,
	forumPagesSchema,
	forumSettingsSchema,
	inviteSchema,
	memberGroupSchema,
	muteListSchema,
	notificationSchema,
	notifyPrefsSchema,
	personSchema,
	previewsSchema,
	profileSchema,
	pushDevicesSchema,
	readRecordSchema,
	replySchema,
	reportSchema,
	savedRecordSchema,
	scheduleSchemaProps,
	seoStatusSchema,
	slowModeSchemaProps,
	seriesSchema
} from '$lib/model/schemas';
import { TIER_KEYS } from '$lib/model/tiers';
import type { Category, ForumSettings } from '$lib/model/types';
import { allReportRecords, reportFields } from '$lib/forum/reports';
import { fetchCategories, normalizeSettings } from '$lib/forum/settings';
import { shouldUnlist, withUnlisted } from '$lib/forum/unlisted';
import { themeFromPreset } from '$lib/theme/presets';

export type StepState = 'created' | 'exists' | 'updated';

export interface InstallInput {
	space: string;
	settings: ForumSettings;
	categories: Category[];
	profileFor?: { user: string; displayname: string };
}
export interface InstallStep {
	id: string;
	labelKey: string;
	run(): Promise<StepState>;
}

const MGMT = 'management';
const TOP_FOLDERS = [
	'settings',
	'categories',
	'c',
	'profiles',
	'notifications',
	'reports',
	'reads',
	'follows',
	'saved',
	'prefs',
	'badges',
	'groups',
	'people',
	'modlog',
	'modnotes',
	'standing',
	'pending',
	'invites',
	'scheduled',
	'series',
	'staff_replies',
	'automod'
];

type Attrs = Record<string, unknown>;
type Stored = Record<string, unknown>;

/**
 * A tier folder (/c/<tier>) holds category folders only: dmart's folder policy then refuses any
 * post made at the tier itself (verified; it binds the folder's direct children only).
 */
export const TIER_FOLDER_BODY = { content_resource_types: ['folder'] };

/** The folder that holds a category's threads: only content, only its post types' schemas. */
export function categoryFolderBody(cat: Pick<Category, 'post_types'>): Attrs {
	return {
		content_resource_types: ['content'],
		content_schema_shortnames: cat.post_types.map(threadSchemaName)
	};
}

function json(schema: string | null, body: unknown): Attrs {
	return {
		payload: { content_type: 'json', ...(schema ? { schema_shortname: schema } : {}), body }
	};
}

/** dmart strips empty lists/objects/strings from responses: treat missing as empty. */
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** A thread schema's wiki flag, as buildThreadSchema writes it. */
const WIKI_FLAG_SCHEMA = { type: 'boolean' };

function combine(states: StepState[]): StepState {
	if (states.includes('created')) return 'created';
	if (states.includes('updated')) return 'updated';
	return 'exists';
}

/** Create the record when missing; never touch an existing one. */
async function ensure(
	rt: string,
	subpath: string,
	shortname: string,
	attributes: Attrs,
	space: string
): Promise<StepState> {
	if (await getEntry(rt, subpath, shortname, { space })) return 'exists';
	await create(rt, subpath, shortname, { is_active: true, ...attributes }, { space });
	return 'created';
}

/** Create when missing; when `differs(existing)` returns attributes, `update` with them. */
async function converge(
	rt: string,
	subpath: string,
	shortname: string,
	attributes: Attrs,
	space: string,
	differs: (existing: Stored) => Attrs | null
): Promise<StepState> {
	const existing = (await getEntry(rt, subpath, shortname, { space })) as Stored | null;
	if (!existing) {
		await create(rt, subpath, shortname, { is_active: true, ...attributes }, { space });
		return 'created';
	}
	const fix = differs(existing);
	if (!fix) return 'exists';
	await update(rt, subpath, shortname, fix, { space });
	return 'updated';
}

/** Records read per page by the installer's sweeps. */
const SWEEP_PAGE = 100;

/**
 * The custom role permissions on the server (`<space>_crp_<key>_<power>`, the custom roles step's
 * records) refuse what their power refuses now (buildRolePermissions): only their
 * `restricted_fields`, only on those that exist, the rest left as the role's last Apply wrote it.
 * A step that adds a key members must not send runs it before its marker: until then a role
 * applied before the key existed would let its holders send it.
 */
async function convergeCustomFieldLimits(space: string): Promise<StepState> {
	// the field limits of each power: those of a role holding every power somewhere (a space too
	// long for custom roles has none to converge)
	let permissions: ReturnType<typeof buildRolePermissions>['permissions'];
	try {
		({ permissions } = buildRolePermissions(space, {
			key: 'rlimits00',
			name: {},
			powers: { a: 'reply', b: 'start', c: 'moderate' }
		}));
	} catch {
		return 'exists';
	}
	const limits = new Map(
		permissions.map((p) => [customPermissionOf(p.shortname, space)?.power, p.restricted_fields])
	);
	const names: string[] = [];
	for (let offset = 0; ;) {
		const { records, total } = await query(
			{
				type: 'search',
				subpath: '/permissions',
				exact_subpath: true,
				filter_types: ['permission'],
				search: `@shortname:${space}_crp_*`,
				sort_by: 'shortname',
				sort_type: 'ascending',
				offset,
				limit: SWEEP_PAGE,
				retrieve_total: true
			},
			{ space: MGMT }
		);
		names.push(...records.map((r) => r.shortname));
		offset += records.length;
		if (!records.length || offset >= total) break;
	}
	const states: StepState[] = [];
	for (const name of new Set(names)) {
		const want = limits.get(customPermissionOf(name, space)?.power);
		if (!want) continue;
		const e = (await getEntry('permission', '/permissions', name, {
			space: MGMT
		})) as Stored | null;
		if (!e) continue;
		const have = Array.isArray(e.restricted_fields) ? e.restricted_fields : [];
		if (same(have, want)) continue;
		const list = (v: unknown) => (Array.isArray(v) ? v : []);
		await update(
			'permission',
			'/permissions',
			name,
			{
				is_active: e.is_active !== false,
				subpaths: e.subpaths ?? {},
				resource_types: list(e.resource_types),
				actions: list(e.actions),
				conditions: list(e.conditions),
				restricted_fields: want,
				filter_fields_values:
					typeof e.filter_fields_values === 'string' ? e.filter_fields_values : '',
				allowed_fields_values:
					e.allowed_fields_values && typeof e.allowed_fields_values === 'object'
						? e.allowed_fields_values
						: {}
			},
			{ space: MGMT }
		);
		states.push('updated');
	}
	return combine(states);
}

/**
 * Gives every custom role on the server that holds Moderate (its `<space>_crp_<key>_mod`) the saved
 * replies grant Moderate brings now (`<space>_crp_<key>_replies`, buildRolePermissions): made when
 * missing, then listed on the role, its other permissions as they are. The `staff_replies` step
 * runs it before its marker, so the Saved replies button never shows a custom role's moderator a
 * library dmart won't let them read (the custom roles step, after the installer's, would give it
 * too, but only once it ran).
 */
async function ensureCustomRepliesGrants(space: string): Promise<StepState> {
	// a space too long for custom roles has none
	let permissions: ReturnType<typeof buildRolePermissions>['permissions'];
	try {
		({ permissions } = buildRolePermissions(space, {
			key: 'rlimits00',
			name: {},
			powers: { a: 'moderate' }
		}));
	} catch {
		return 'exists';
	}
	const replies = permissions.find(
		(p) => customPermissionOf(p.shortname, space)?.power === 'replies'
	);
	if (!replies) return 'exists';
	const names: string[] = [];
	for (let offset = 0; ;) {
		const { records, total } = await query(
			{
				type: 'search',
				subpath: '/roles',
				exact_subpath: true,
				filter_types: ['role'],
				search: `@shortname:${space}_cr_*`,
				sort_by: 'shortname',
				sort_type: 'ascending',
				offset,
				limit: SWEEP_PAGE,
				retrieve_total: true
			},
			{ space: MGMT }
		);
		names.push(...records.map((r) => r.shortname));
		offset += records.length;
		if (!records.length || offset >= total) break;
	}
	const states: StepState[] = [];
	for (const role of new Set(names)) {
		const key = customRoleKeyOf(role, space);
		if (!key) continue;
		const e = (await getEntry('role', '/roles', role, { space: MGMT })) as Stored | null;
		const held = (Array.isArray(e?.permissions) ? e.permissions : []).filter(
			(p): p is string => typeof p === 'string'
		);
		if (!e || !held.includes(customPermissionName(space, key, 'mod'))) continue;
		const name = customPermissionName(space, key, 'replies');
		const def = { ...replies, shortname: name };
		states.push(
			await converge('permission', '/permissions', name, permissionAttrs(def), MGMT, (x) =>
				permissionDrift(def, x)
			)
		);
		if (held.includes(name)) continue;
		await update(
			'role',
			'/roles',
			role,
			{
				is_active: e.is_active !== false,
				permissions: [...held, name],
				grantable_by: Array.isArray(e.grantable_by) ? e.grantable_by : [],
				...(e.displayname ? { displayname: e.displayname } : {}),
				...(e.description ? { description: e.description } : {})
			},
			{ space: MGMT }
		);
		states.push('updated');
	}
	return combine(states);
}

/**
 * Takes the duplicate mark's keys (model/duplicates.ts), whatever their value, off every entry of
 * the space that holds one (threads, and the queue's and the scheduled folders' posts, which
 * become threads). Run once, before the `duplicates` marker: until "Update forum" brought them no
 * grant refused the keys, so a mark found then is one a member wrote, never staff's.
 */
async function clearPlantedMarks(space: string): Promise<StepState> {
	const done = new Set<string>();
	for (const field of DUPLICATE_FIELDS) {
		// each page is read again from the start: an entry cleared leaves the results
		for (;;) {
			const { records } = await query(
				{
					type: 'search',
					subpath: '/',
					filter_types: ['content'],
					search: `@${field}:*`,
					retrieve_json_payload: true,
					sort_by: 'shortname',
					sort_type: 'ascending',
					limit: SWEEP_PAGE
				},
				{ space }
			);
			if (!records.length) break;
			for (const r of records) {
				const at = `${r.subpath}/${r.shortname}`;
				if (done.has(at)) throw new Error(`${at} still holds ${field} after clearing it`);
				const a = (r.attributes ?? {}) as Stored;
				const payload = (a.payload ?? {}) as Stored;
				// dmart's update keeps a key the body leaves out and drops one sent as null (stored
				// nulls left out, as forum/duplicates.ts writeThread does)
				const kept = Object.entries((payload.body ?? {}) as Stored).filter(([, v]) => v !== null);
				const body = { ...Object.fromEntries(kept), duplicate_of: null, duplicate_locked: null };
				await update(
					'content',
					r.subpath,
					r.shortname,
					{
						is_active: a.is_active !== false,
						payload: {
							content_type: 'json',
							...(payload.schema_shortname ? { schema_shortname: payload.schema_shortname } : {}),
							body
						}
					},
					{ space, force: true }
				);
				done.add(at);
			}
		}
	}
	return done.size ? 'updated' : 'exists';
}

async function sequence(jobs: (() => Promise<StepState>)[]): Promise<StepState> {
	const out: StepState[] = [];
	for (const job of jobs) out.push(await job());
	return combine(out);
}

function fixedSchemas(): [string, object][] {
	return [
		['forum_settings', forumSettingsSchema],
		['category', categorySchema],
		['reply', replySchema],
		['profile', profileSchema],
		['notification', notificationSchema],
		['report', reportSchema],
		['read_record', readRecordSchema],
		['follow_record', followRecordSchema],
		['saved_record', savedRecordSchema],
		['mute_list', muteListSchema],
		['follow_status', followStatusSchema],
		['badge', badgeSchema],
		['member_group', memberGroupSchema],
		['person', personSchema],
		['badges_status', badgesStatusSchema],
		['mod_log', modLogSchema],
		['mod_note', modNoteSchema],
		['suspension', suspensionSchema],
		['forum_pages', forumPagesSchema],
		['push_devices', pushDevicesSchema],
		['notify_prefs', notifyPrefsSchema],
		['invite', inviteSchema],
		['series', seriesSchema],
		['staff_reply', staffReplySchema],
		['automod', automodSchema],
		['seo_status', seoStatusSchema]
	];
}

/**
 * Frozen: the theme v1's installer stored for every forum (model/defaults.ts before Daftar). The
 * ocean preset, its 18 colors, 0.5rem and Inter, with no highlight or success token and no
 * reading font. Never derive it from today's OCEAN_THEME.
 */
const V1_DEFAULT_THEME = Object.freeze({
	preset: 'ocean',
	light: Object.freeze({
		background: '#ffffff',
		foreground: '#0f172a',
		card: '#ffffff',
		'card-foreground': '#0f172a',
		popover: '#ffffff',
		'popover-foreground': '#0f172a',
		primary: '#0369a1',
		'primary-foreground': '#f0f9ff',
		secondary: '#e0f2fe',
		'secondary-foreground': '#0c4a6e',
		muted: '#f1f5f9',
		'muted-foreground': '#64748b',
		accent: '#e0f2fe',
		'accent-foreground': '#0c4a6e',
		destructive: '#dc2626',
		border: '#e2e8f0',
		input: '#e2e8f0',
		ring: '#0369a1'
	}),
	dark: Object.freeze({
		background: '#0b1220',
		foreground: '#e2e8f0',
		card: '#111a2e',
		'card-foreground': '#e2e8f0',
		popover: '#111a2e',
		'popover-foreground': '#e2e8f0',
		primary: '#38bdf8',
		'primary-foreground': '#082f49',
		secondary: '#1e293b',
		'secondary-foreground': '#e2e8f0',
		muted: '#1e293b',
		'muted-foreground': '#94a3b8',
		accent: '#1e3a5f',
		'accent-foreground': '#e0f2fe',
		destructive: '#f87171',
		border: '#1e293b',
		input: '#1e293b',
		ring: '#38bdf8'
	}),
	radius: 0.5,
	font: 'inter'
});

/**
 * Whether a stored settings body still holds exactly the theme v1 stored. Every Daftar-era save
 * writes a reading font and the new tokens, so an Ocean theme picked since then (in the wizard
 * or the theme editor) never matches, and stays the admin's choice on every later run.
 */
function hasV1DefaultTheme(body: unknown): boolean {
	return same((body as Stored | null | undefined)?.theme, V1_DEFAULT_THEME);
}

/**
 * The steps whose names live with their feature's other strings (a feature's own message area,
 * loaded on every page), not in the setup wizard's.
 */
const STEP_LABELS: Record<string, string> = {
	announcement: 'announcement.install_step',
	events: 'events.install_step',
	pages: 'sitepages.install_step',
	modlog: 'modlog.install_step',
	suspensions: 'suspensions.install_step',
	queue: 'queue.install_step',
	templates: 'templates.install_step',
	ranks: 'ranks.install_step',
	wiki: 'wiki.install_step',
	follow_topics: 'followtopics.install_step',
	push: 'push.install_step',
	invites: 'invites.install_step',
	jobs: 'scheduled.install_jobs',
	scheduled: 'scheduled.install_step',
	notify_prefs: 'notifyprefs.install_step',
	attachments: 'attachfiles.install_step',
	series: 'series.install_step',
	duplicates: 'duplicates.install_step',
	staff_replies: 'savedreplies.install_step',
	automod: 'automod.install_step',
	slow_mode: 'slowmode.install_step',
	auto_close: 'autoclose.install_step',
	previews: 'linkpreviews.install_step',
	search_alerts: 'searchalerts.install_step',
	seo: 'seo.install_step'
};

/** The i18n key of an install step's name. */
export function stepLabel(id: string): string {
	return STEP_LABELS[id] ?? `setup.install.${id}`;
}

/**
 * Whether the approval queue is on (feature 8): the installed forum's stored setting, else the
 * input's (a first install).
 */
async function storedQueue(space: string, input: ForumSettings): Promise<boolean> {
	const stored = (await getEntry('content', SUB.settings, 'forum', { space })) as Stored | null;
	const features = ((stored?.payload as Stored | undefined)?.body as Stored | undefined)
		?.features as Stored | undefined;
	// a turn-on or turn-off that has not finished keeps the grants on (queue.ts applyQueue)
	if (features?.review_applying === 'on' || features?.review_applying === 'off') return false;
	return typeof features?.review_new === 'boolean'
		? features.review_new
		: input.features.review_new === true;
}

/**
 * The installer's steps, in the order they run: by checklist category (setup/checklist.ts), so a
 * category runs as one block. Within that order each step still follows what it needs (a test
 * pins it): `reports` before the narrowed grants, the grants and roles before every feature
 * marker, the bot accounts before the features that act as them, and `settings` after every step
 * that can refuse (it marks the forum installed: isInstalled) and before `events`, which reads it.
 */
export function installSteps(i: InstallInput): InstallStep[] {
	const { space } = i;
	const step = (id: string, run: () => Promise<StepState>): InstallStep => ({
		id,
		labelKey: stepLabel(id),
		run
	});
	return [
		step('space', () => ensure('space', '/', space, {}, space)),

		step('folders', () =>
			sequence([
				...[...TOP_FOLDERS, 'schema'].map((f) => () => ensure('folder', '/', f, {}, space)),
				// tier folders are the installer's own: their policy is kept in line with the code
				...TIER_KEYS.map(
					(t) => () =>
						converge('folder', SUB.c, t, json(null, TIER_FOLDER_BODY), space, (e) =>
							same((e.payload as Stored | undefined)?.body, TIER_FOLDER_BODY)
								? null
								: { is_active: true, ...json(null, TIER_FOLDER_BODY) }
						)
				)
			])
		),

		step('schemas', () =>
			sequence([
				// fixed schemas follow the code: rewritten when they drift
				...fixedSchemas().map(
					([name, body]) =>
						() =>
							converge('schema', SUB.schema, name, json('meta_schema', body), space, (e) =>
								same((e.payload as Stored | undefined)?.body, body)
									? null
									: json('meta_schema', body)
							)
				),
				// thread schemas belong to the post types the admin edits: create-if-missing only
				...i.settings.post_types.map(
					(pt) => () =>
						ensure(
							'schema',
							SUB.schema,
							threadSchemaName(pt.key),
							json('meta_schema', buildThreadSchema(pt)),
							space
						)
				)
			])
		),

		// Before the narrowed grants apply: every report carries its category and whether it is
		// private, or a built-in moderator's row filter would stop matching it. A report that has
		// both already is left alone; one whose stored `private` disagrees with its category's
		// tier (a category moved to or from `priv`) converges to the tier.
		step('reports', async () => {
			const cats = await fetchCategories({ space });
			let state: StepState = 'exists';
			for (const rec of await allReportRecords('', { space })) {
				const attrs = (rec.attributes ?? {}) as Stored;
				const body = ((attrs.payload as Stored | undefined)?.body ?? {}) as Stored;
				const t = body.target as { subpath?: unknown; shortname?: unknown } | undefined;
				const target = {
					subpath: typeof t?.subpath === 'string' ? t.subpath : '',
					shortname: typeof t?.shortname === 'string' ? t.shortname : ''
				};
				const want = reportFields(target, cats, body);
				// dmart 1.7.14 and later leave a stored `category: ''` out of what they return
				if ((body.category ?? '') === want.category && body.private === want.private) continue;
				await update(
					'content',
					SUB.reports,
					rec.shortname,
					{
						is_active: attrs.is_active !== false,
						payload: {
							content_type: 'json',
							schema_shortname: 'report',
							body: { ...body, ...want }
						}
					},
					{ space }
				);
				state = 'updated';
			}
			return state;
		}),

		step('permissions', () =>
			sequence(
				buildPermissions(space, {
					threadSchemas: i.settings.post_types.map((pt) => threadSchemaName(pt.key))
				}).map(
					(p) => () =>
						converge('permission', '/permissions', p.shortname, permissionAttrs(p), MGMT, (e) =>
							permissionDrift(p, e)
						)
				)
			)
		),

		step('roles', async () => {
			// The member role follows the approval queue setting (feature 8). An installed forum's
			// stored settings decide, not the input (as anonymous_roles: a re-run, or dev:seed, which
			// always passes defaults, must never turn a queue that is on back off); the input only
			// decides a first install.
			const queue = await storedQueue(space, i.settings);
			return sequence([
				...buildRoles(space, { queue }).map(
					(r) => () =>
						converge(
							'role',
							'/roles',
							r.shortname,
							{ permissions: r.permissions, grantable_by: r.grantable_by },
							MGMT,
							// is_active is left alone: the public role's switch belongs to anonymous_roles
							(e) =>
								same(list(e.permissions), r.permissions) &&
								same(list(e.grantable_by), r.grantable_by)
									? null
									: { permissions: r.permissions, grantable_by: r.grantable_by }
						)
				),
				// Last, once every grant and role is narrowed: the forum is ready for custom roles and
				// private categories (probeCustomRoles). A run that stops earlier leaves it unwritten.
				() =>
					ensure(
						'content',
						SUB.settings,
						ROLES_READY,
						json(null, { grants: 'custom_roles' }),
						space
					),
				// After it: the reply-level grants are in place too (member_reply, member_own limited
				// to schema `reply`, and the wider reads).
				() =>
					ensure(
						'content',
						SUB.settings,
						REPLY_LEVELS_READY,
						json(null, { grants: 'reply_levels' }),
						space
					)
			]);
		}),

		step('anonymous_roles', async () => {
			let state: StepState = 'exists';
			const anon = (await getEntry('user', '/users', 'anonymous', {
				space: MGMT
			})) as Stored | null;
			if (!anon) throw new Error('dmart has no `anonymous` user');
			const roles = list(anon.roles) as string[];
			const wanted = [...roles];
			for (const r of [roleName(space, 'branding'), roleName(space, 'public')])
				if (!wanted.includes(r)) wanted.push(r);
			if (wanted.length !== roles.length) {
				await update('user', '/users', 'anonymous', { roles: wanted }, { space: MGMT });
				state = 'updated';
			}
			// require-login is the public role switched off (spec §8). An installed forum's stored
			// settings decide, not the input: a re-run (or dev:seed, which always passes defaults)
			// must never reopen a members-only forum. The input only decides a first install.
			const pub = roleName(space, 'public');
			const role = (await getEntry('role', '/roles', pub, { space: MGMT })) as Stored | null;
			if (!role) throw new Error(`role ${pub} is missing`);
			const stored = (await getEntry('content', SUB.settings, 'forum', { space })) as Stored | null;
			const storedAccess = ((stored?.payload as Stored | undefined)?.body as Stored | undefined)
				?.access as Stored | undefined;
			const requireLogin =
				typeof storedAccess?.require_login_to_read === 'boolean'
					? storedAccess.require_login_to_read
					: i.settings.access.require_login_to_read;
			const active = !requireLogin;
			if ((role.is_active !== false) !== active) {
				await update('role', '/roles', pub, { is_active: active }, { space: MGMT });
				state = 'updated';
			}
			return state;
		}),

		// The follow plugin's bot (Daftar spec §8): a `bot` account holding its role alone. It is
		// made without a password (dmart refuses one on /managed/request since v1.7.10); the
		// plugin's install sets it on the host with `dmart passwd`.
		step('notifier', () => {
			const name = notifierAccount(space);
			const roles = [name];
			return converge('user', '/users', name, { type: 'bot', roles }, MGMT, (e) => {
				// Anyone may sign up under this name before an upgrade, and would know its password.
				// Sign-ups are always `web`; only a global admin makes a bot. Never adopt one.
				if (e.type !== 'bot')
					throw new Error(
						`the account ${name} exists but is not a bot: remove or rename it, then install again`
					);
				return same(list(e.roles), roles) ? null : { roles };
			});
		}),

		// The scheduled-jobs account (round 2, feature 13): a `bot` holding the forum admin role
		// (posting into any category, lifting suspensions, the log) and its own role (the scheduled
		// folder, the queue, notices). Made without a password: the montada_jobs plugin's install
		// sets it on the host (`dmart passwd`) and keeps it in the plugin's folder; until then nobody
		// signs in as it. Never adopted: a `web` account of that name is anyone's sign-up.
		step('jobs', () => {
			const name = jobsAccount(space);
			const roles = [roleName(space, 'admin'), name];
			return converge('user', '/users', name, { type: 'bot', roles }, MGMT, (e) => {
				if (e.type !== 'bot')
					throw new Error(
						`the account ${name} exists but is not a bot: remove or rename it, then install again`
					);
				return same(list(e.roles), roles) ? null : { roles };
			});
		}),

		// An existing forum keeps its settings, with one exception (Daftar spec §5): a theme still
		// at v1's untouched default switches to the Daftar preset and fonts. A customised theme is
		// kept as stored; normalizeSettings fills the tokens it lacks whenever it is read.
		step('settings', () =>
			converge('content', SUB.settings, 'forum', json('forum_settings', i.settings), space, (e) => {
				const body = ((e.payload as Stored | undefined)?.body ?? {}) as Stored;
				// the built-in member tags are stored too (never only filled in on read)
				const tags = normalizeSettings(body as never).member_tags;
				const next: Stored = { ...body };
				let drift = false;
				if (!same(body.member_tags, tags)) {
					next.member_tags = tags;
					drift = true;
				}
				if (hasV1DefaultTheme(body)) {
					next.theme = themeFromPreset('daftar');
					drift = true;
				}
				return drift ? json('forum_settings', next) : null;
			})
		),

		// The announcement bar: the `schemas` step has made the settings schema take it, so its
		// marker goes in (the admin's Announcement card waits for it; readers need none: nothing
		// is stored before it).
		step('announcement', () =>
			ensure(
				'content',
				SUB.settings,
				ANNOUNCEMENT_READY,
				json(null, { settings: 'announcement' }),
				space
			)
		),

		// The Rules and About pages (model/forumPages.ts): the `schemas` step has made their schema,
		// so the marker goes in (the admin's Pages card waits for it). The entry itself is the
		// card's first save; readers need nothing before it: no page is flagged as written.
		step('pages', () =>
			ensure('content', SUB.settings, PAGES_READY, json(null, { settings: 'pages' }), space)
		),

		// Earned ranks (model/ranks.ts): the `schemas` step has made the settings schema take a
		// ladder, so its marker goes in (the admin's Ranks card waits for it; readers need none:
		// ranks are off until the admin saves them).
		step('ranks', () =>
			ensure('content', SUB.settings, RANKS_READY, json(null, { settings: 'ranks' }), space)
		),

		// Search engines & reply pagination (model/seo.ts): the `schemas` step has updated
		// `forum_settings` with `seo` and `threads.replies_per_page`, and added `seo_status`, so
		// the marker goes in. The Admin SEO cards and Replies per page control wait for it.
		step('seo', () =>
			ensure('content', SUB.settings, SEO_READY, json(null, { settings: 'seo' }), space)
		),

		// The moderation log and moderator notes (2026-12-03 round): their folders, schemas and
		// grants came with the steps above; the marker says so, and the log and notes appear for
		// staff once it is there (probeModLog). A run that stops earlier leaves it unwritten.
		step('modlog', () =>
			ensure('content', SUB.settings, MODLOG_READY, json(null, { feature: 'modlog' }), space)
		),

		// Warnings and suspensions (2026-12-03 round): the suspended role, its grants, the forum
		// admin's widened row filter and /standing came with the steps above; the marker says so.
		step('suspensions', () =>
			ensure(
				'content',
				SUB.settings,
				SUSPENSIONS_READY,
				json(null, { feature: 'suspensions' }),
				space
			)
		),

		// The approval queue (2026-12-03 round): the trusted role, the waiting folder and their
		// grants came with the steps above; the marker says so.
		step('queue', () =>
			ensure('content', SUB.settings, QUEUE_READY, json(null, { feature: 'queue' }), space)
		),

		// Duplicate questions (round 3, model/duplicates.ts): the member grants refusing the mark,
		// notifications taking `duplicate` and the log its actions came with the steps above. Every
		// post type's thread schema takes the mark's keys (the schemas step only makes a missing one;
		// the Post types page rewrites them whole, the keys included); the custom roles' grants
		// refuse the keys too (a role applied before them would not, until its next Apply); every
		// mark a member could write before all this is cleared (no mark of staff's predates the
		// marker); then the marker, last: "Duplicate of…" and the marks shown wait for it.
		step('duplicates', async () => {
			if (await getEntry('content', SUB.settings, DUPLICATES_READY, { space })) return 'exists';
			const states: StepState[] = [];
			for (const pt of i.settings.post_types) {
				states.push(
					await converge(
						'schema',
						SUB.schema,
						threadSchemaName(pt.key),
						json('meta_schema', buildThreadSchema(pt)),
						space,
						(e) => {
							const body = ((e.payload as Stored | undefined)?.body ?? {}) as Stored;
							const props = (body.properties ?? {}) as Stored;
							const fine = Object.entries(duplicateSchemaProps).every(([k, v]) =>
								same(props[k], v)
							);
							if (fine) return null;
							return json('meta_schema', {
								...body,
								properties: { ...props, ...duplicateSchemaProps }
							});
						}
					)
				);
			}
			states.push(await convergeCustomFieldLimits(space));
			states.push(await clearPlantedMarks(space));
			states.push(
				await ensure(
					'content',
					SUB.settings,
					DUPLICATES_READY,
					json(null, { feature: 'duplicates' }),
					space
				)
			);
			return combine(states);
		}),

		// Saved replies for staff (round 3, model/staffReplies.ts): /staff_replies, its schema and
		// the staff grants (mod_replies on the moderator role) came with the steps above; the custom
		// roles with Moderate already on the server get their `replies` grant here (the custom roles
		// step that follows the installer's would, but only once it ran), then the marker goes in,
		// last: the Saved replies button waits for it.
		step('staff_replies', async () => {
			if (await getEntry('content', SUB.settings, STAFF_REPLIES_READY, { space })) return 'exists';
			const states = [await ensureCustomRepliesGrants(space)];
			states.push(
				await ensure(
					'content',
					SUB.settings,
					STAFF_REPLIES_READY,
					json(null, { feature: 'staff_replies' }),
					space
				)
			);
			return combine(states);
		}),

		// Auto-moderation (round 3, feature 11): the /automod folder, its schema, the staff's read
		// grant, admin_space over it and the jobs account's history read (the montada_automod
		// plugin acts as it) came with the steps above, so the marker goes in. The admin's card and
		// the plugin wait for it.
		step('automod', () =>
			ensure('content', SUB.settings, AUTOMOD_READY, json(null, { feature: 'automod' }), space)
		),

		// Slow mode (round 3, feature 12): the category schema took `slow_mode_seconds` in the
		// `schemas` step (a fixed schema), and the member grants refuse it (NO_STAFF_FLAGS). Every
		// post type's thread schema takes it too (the schemas step only makes a missing one), then
		// the marker, last: the category form, the moderation menu and montada_guard wait for it.
		step('slow_mode', async () => {
			if (await getEntry('content', SUB.settings, SLOW_MODE_READY, { space })) return 'exists';
			const states: StepState[] = [];
			for (const pt of i.settings.post_types) {
				states.push(
					await converge(
						'schema',
						SUB.schema,
						threadSchemaName(pt.key),
						json('meta_schema', buildThreadSchema(pt)),
						space,
						(e) => {
							const body = ((e.payload as Stored | undefined)?.body ?? {}) as Stored;
							const props = (body.properties ?? {}) as Stored;
							const fine = Object.entries(slowModeSchemaProps).every(([k, v]) => same(props[k], v));
							if (fine) return null;
							return json('meta_schema', {
								...body,
								properties: { ...props, ...slowModeSchemaProps }
							});
						}
					)
				);
			}
			states.push(
				await ensure(
					'content',
					SUB.settings,
					SLOW_MODE_READY,
					json(null, { feature: 'slow_mode' }),
					space
				)
			);
			return combine(states);
		}),

		// Auto-close (round 3, feature 13, model/autoClose.ts): the `schemas` step has made categories
		// take the setting. Every post type's thread schema takes the auto-close mark (the schemas
		// step only makes a missing one; the Post types page rewrites them whole, the mark included),
		// then the marker, last: the category form and the montada_jobs plugin wait for it.
		step('auto_close', async () => {
			if (await getEntry('content', SUB.settings, AUTO_CLOSE_READY, { space })) return 'exists';
			const states: StepState[] = [];
			for (const pt of i.settings.post_types) {
				states.push(
					await converge(
						'schema',
						SUB.schema,
						threadSchemaName(pt.key),
						json('meta_schema', buildThreadSchema(pt)),
						space,
						(e) => {
							const body = ((e.payload as Stored | undefined)?.body ?? {}) as Stored;
							const props = (body.properties ?? {}) as Stored;
							const fine = Object.entries(autoCloseThreadProps).every(([k, v]) =>
								same(props[k], v)
							);
							if (fine) return null;
							return json('meta_schema', {
								...body,
								properties: { ...props, ...autoCloseThreadProps }
							});
						}
					)
				);
			}
			states.push(
				await ensure(
					'content',
					SUB.settings,
					AUTO_CLOSE_READY,
					json(null, { categories: 'auto_close_days', threads: 'closed_reason' }),
					space
				)
			);
			return combine(states);
		}),

		// Events (model/event.ts): every post type's thread schema takes an event (the schemas step
		// only makes a missing one; the Post types page rewrites them whole, event included), then
		// the first time (no marker yet) the switch goes on: a forum gets events with the update
		// that brings them, and an admin's later "off" stays. The marker comes last.
		step('events', async () => {
			if (await getEntry('content', SUB.settings, EVENTS_READY, { space })) return 'exists';
			const states: StepState[] = [];
			for (const pt of i.settings.post_types) {
				const name = threadSchemaName(pt.key);
				states.push(
					await converge(
						'schema',
						SUB.schema,
						name,
						json('meta_schema', buildThreadSchema(pt)),
						space,
						(e) => {
							const body = ((e.payload as Stored | undefined)?.body ?? {}) as Stored;
							const props = (body.properties ?? {}) as Stored;
							if (same(props.event, eventSchema)) return null;
							return json('meta_schema', { ...body, properties: { ...props, event: eventSchema } });
						}
					)
				);
			}
			const stored = (await getEntry('content', SUB.settings, 'forum', { space })) as Stored | null;
			const body = ((stored?.payload as Stored | undefined)?.body ?? null) as Stored | null;
			const features = (body?.features ?? {}) as Stored;
			if (body && features.events !== true) {
				await update(
					'content',
					SUB.settings,
					'forum',
					json('forum_settings', { ...body, features: { ...features, events: true } }),
					{ space }
				);
				states.push('updated');
			}
			states.push(
				await ensure('content', SUB.settings, EVENTS_READY, json(null, { threads: 'event' }), space)
			);
			return combine(states);
		}),

		// Post templates (model/template.ts): the `schemas` step has made the category schema take a
		// starting text, so its marker goes in (the admin's category form waits for it; readers need
		// none: nothing is stored before it).
		step('templates', () =>
			ensure(
				'content',
				SUB.settings,
				TEMPLATES_READY,
				json(null, { categories: 'template' }),
				space
			)
		),

		// Wiki posts (model/wiki.ts): the wiki grants (member_wiki, member_wiki_log, the `comment`
		// reads) came with the permissions and roles steps. The first time (no marker yet) every
		// post type's thread schema takes the flag (the schemas step only makes a missing one), then
		// the marker goes in: marking a thread wiki and editing someone else's wait for it.
		step('wiki', async () => {
			if (await getEntry('content', SUB.settings, WIKI_READY, { space })) return 'exists';
			const states: StepState[] = [];
			for (const pt of i.settings.post_types) {
				states.push(
					await converge(
						'schema',
						SUB.schema,
						threadSchemaName(pt.key),
						json('meta_schema', buildThreadSchema(pt)),
						space,
						(e) => {
							const body = ((e.payload as Stored | undefined)?.body ?? {}) as Stored;
							const props = (body.properties ?? {}) as Stored;
							if (same(props.wiki, WIKI_FLAG_SCHEMA)) return null;
							return json('meta_schema', {
								...body,
								properties: { ...props, wiki: WIKI_FLAG_SCHEMA }
							});
						}
					)
				);
			}
			states.push(
				await ensure('content', SUB.settings, WIKI_READY, json(null, { threads: 'wiki' }), space)
			);
			return combine(states);
		}),

		// Scheduled posts (round 2, feature 13): /scheduled, its grants, the jobs role and account
		// came with the steps above. Every post type's thread schema takes the publish fields (the
		// schemas step only makes a missing one; the Post types page rewrites them whole, the
		// fields included), then the marker, last: "Publish later" waits for it.
		step('scheduled', async () => {
			if (await getEntry('content', SUB.settings, SCHEDULED_READY, { space })) return 'exists';
			const states: StepState[] = [];
			for (const pt of i.settings.post_types) {
				states.push(
					await converge(
						'schema',
						SUB.schema,
						threadSchemaName(pt.key),
						json('meta_schema', buildThreadSchema(pt)),
						space,
						(e) => {
							const body = ((e.payload as Stored | undefined)?.body ?? {}) as Stored;
							const props = (body.properties ?? {}) as Stored;
							const fine = Object.entries(scheduleSchemaProps).every(([k, v]) => same(props[k], v));
							if (fine) return null;
							return json('meta_schema', {
								...body,
								properties: { ...props, ...scheduleSchemaProps }
							});
						}
					)
				);
			}
			states.push(
				await ensure(
					'content',
					SUB.settings,
					SCHEDULED_READY,
					json(null, { feature: 'scheduled' }),
					space
				)
			);
			return combine(states);
		}),

		// File attachments and voice notes (model/files.ts): the `schemas` step has made the settings
		// schema take them, so the marker goes in. The admin's file settings wait for it; members
		// attach nothing before an admin turns files on there (off until then).
		step('attachments', () =>
			ensure(
				'content',
				SUB.settings,
				ATTACHMENTS_READY,
				json(null, { settings: 'attachments' }),
				space
			)
		),

		// Thread series (round 3, model/series.ts): the /series folder, the `series` schema and the
		// grants (members write their own, everyone who reads the forum reads them, admins delete)
		// came with the steps above, so the marker goes in. "Add to series" waits for it; readers
		// need none (before it the folder and the grants are missing, and a series query is empty).
		step('series', () =>
			ensure('content', SUB.settings, SERIES_READY, json(null, { feature: 'series' }), space)
		),

		// Link previews (round 3, feature 14, model/previews.ts): every post type's thread schema
		// takes `previews` (the schemas step only makes a missing one, and has rewritten the reply
		// schema, which follows the code; the Post types page rewrites them whole, previews
		// included), then the marker, last: the composer and montada_api wait for it.
		step('previews', async () => {
			if (await getEntry('content', SUB.settings, PREVIEWS_READY, { space })) return 'exists';
			const states: StepState[] = [];
			for (const pt of i.settings.post_types) {
				states.push(
					await converge(
						'schema',
						SUB.schema,
						threadSchemaName(pt.key),
						json('meta_schema', buildThreadSchema(pt)),
						space,
						(e) => {
							const body = ((e.payload as Stored | undefined)?.body ?? {}) as Stored;
							const props = (body.properties ?? {}) as Stored;
							if (same(props.previews, previewsSchema)) return null;
							return json('meta_schema', {
								...body,
								properties: { ...props, previews: previewsSchema }
							});
						}
					)
				);
			}
			states.push(
				await ensure(
					'content',
					SUB.settings,
					PREVIEWS_READY,
					json(null, { posts: 'previews' }),
					space
				)
			);
			return combine(states);
		}),

		// Following categories and tags (round 2, forum/followTopics.ts): the `schemas` step has made
		// follow records take a category or a tag and notifications take `follow_thread`, so the
		// marker goes in. The Follow buttons and the follow plugin's new-thread alerts wait for it
		// (members follow in their own folder: no grant changes).
		step('follow_topics', () =>
			ensure(
				'content',
				SUB.settings,
				FOLLOW_TOPICS_READY,
				json(null, { follows: 'category_tag' }),
				space
			)
		),

		// Search alerts (round 3, forum/searchAlerts.ts): the `schemas` step has made follow records
		// take a saved search and notifications take `follow_search`, so the marker goes in. The
		// search page's "Alert me" and the follow plugin's search alerts wait for it (members save in
		// their own folder: no grant changes).
		step('search_alerts', () =>
			ensure('content', SUB.settings, SEARCH_ALERTS_READY, json(null, { follows: 'search' }), space)
		),

		// Notification settings (round 3, model/notifyPrefs.ts): the `schemas` step has made the
		// schema of a member's settings entry (/prefs/<member>/notify, written under member_prefs),
		// so the marker goes in. The notifications page offers the settings only after it, and
		// montada_push reads them only after it.
		step('notify_prefs', () =>
			ensure('content', SUB.settings, NOTIFY_PREFS_READY, json(null, { prefs: 'notify' }), space)
		),

		// Phone notifications (model/push.ts): the `schemas` step has made the schema of a member's
		// devices entry (/prefs/<member>/push, written under member_prefs), so the marker goes in.
		// The notifications page offers the switch only after it, and montada_push sends nothing
		// before it.
		step('push', () =>
			ensure('content', SUB.settings, PUSH_READY, json(null, { prefs: 'push' }), space)
		),

		// Invite links (model/invites.ts): the /invites folder, its schema, the grants (admins write,
		// visitors read one by name, members record their own use, the notifier's for the sign-up
		// plugin) and the notifier came with the steps above, so the marker goes in. The admin's
		// Invites page and the montada_signup plugin wait for it; sign-up reads a code quietly as not
		// valid before it.
		step('invites', () =>
			ensure('content', SUB.settings, INVITES_READY, json(null, { feature: 'invites' }), space)
		),

		// A category whose /categories/<key> entry exists is installed and the admin's from then
		// on (it may have moved tier, or changed post types): it is never touched again, so no
		// folder is resurrected at its old tier. The folder is made before the entry, so an
		// entry always means a finished category, and a crash in between resumes cleanly.
		step('categories', () =>
			sequence(
				i.categories.map((cat) => async () => {
					if (await getEntry('content', SUB.categories, cat.key, { space })) return 'exists';
					await ensure(
						'folder',
						tierPath(cat.tier),
						cat.key,
						json(null, categoryFolderBody(cat)),
						space
					);
					await create(
						'content',
						SUB.categories,
						cat.key,
						{ is_active: true, ...json('category', cat) },
						{ space }
					);
					return 'created';
				})
			)
		),

		step('profile', async () => {
			const p = i.profileFor;
			if (!p) return 'exists';
			return ensure(
				'content',
				profilePath(p.user),
				'profile',
				json('profile', { displayname: p.displayname, bio: '', locale: null }),
				space
			);
		}),

		// The members directory lists forum members only (unlisted.ts): the profile of an account
		// that is gone, banned, or holds no forum role (the global admin whose profile the step
		// above made) gets the unlisted tag, and a member's that has it wrongly loses it. Bans in
		// the forum keep the tag in step themselves; this catches up with the rest (bans before
		// this update, accounts changed in dmart's own admin). Last: it reads that profile.
		step('directory', () => syncDirectory(space))
	];
}

/** Profiles read per query by syncDirectory. */
const PROFILES_PAGE = 500;

/**
 * Brings every profile's unlisted tag in line with its account (shouldUnlist), as the global
 * admin, who reads every account. Writes only the tags of the profiles that differ.
 */
async function syncDirectory(space: string): Promise<StepState> {
	// Only a global admin sees every account: to anyone less, an account it can't see reads as
	// gone, and every member would be unlisted. The steps before this one need a global admin
	// too, but this one checks for itself.
	if (!(await isGlobalAdmin()))
		throw new Error('the members directory step needs a dmart global admin');
	const profiles: { user: string; tags: unknown }[] = [];
	for (let offset = 0; ; offset += PROFILES_PAGE) {
		const { records } = await query(
			{
				type: 'search',
				subpath: SUB.profiles,
				filter_types: ['content'],
				filter_schema_names: ['profile'],
				sort_by: 'created_at',
				sort_type: 'ascending',
				offset,
				limit: PROFILES_PAGE,
				retrieve_total: false
			},
			{ space }
		);
		for (const r of records) {
			// /profiles/<user>/profile; anything else in the folder is not a member's profile
			const parts = (r.subpath ?? '').split('/').filter(Boolean);
			if (r.shortname !== 'profile' || parts.length !== 2) continue;
			profiles.push({ user: parts[1], tags: (r.attributes as Stored | undefined)?.tags });
		}
		if (records.length < PROFILES_PAGE) break;
	}
	const accounts = new Map<string, Stored>();
	const users = [...new Set(profiles.map((p) => p.user))];
	for (let i = 0; i < users.length; i += NAMES_CHUNK) {
		const chunk = users.slice(i, i + NAMES_CHUNK);
		const { records } = await query(
			{
				type: 'search',
				subpath: '/users',
				filter_types: ['user'],
				filter_shortnames: chunk,
				limit: chunk.length,
				retrieve_total: false
			},
			{ space: MGMT }
		);
		for (const r of records)
			if (chunk.includes(r.shortname)) accounts.set(r.shortname, (r.attributes ?? {}) as Stored);
	}
	let changed = false;
	for (const p of profiles) {
		const next = withUnlisted(p.tags, shouldUnlist(accounts.get(p.user), space));
		if (!next) continue;
		await update('content', profilePath(p.user), 'profile', { tags: next }, { space });
		changed = true;
	}
	return changed ? 'updated' : 'exists';
}

export async function runInstall(
	i: InstallInput,
	onStep: (id: string, state: 'running' | StepState | 'failed', err?: Error) => void
): Promise<void> {
	for (const s of installSteps(i)) {
		onStep(s.id, 'running');
		let state: StepState;
		try {
			state = await s.run();
		} catch (e) {
			const err = e instanceof Error ? e : new Error(String(e));
			onStep(s.id, 'failed', err);
			throw err;
		}
		onStep(s.id, state);
	}
}

/**
 * What updating an installed forum runs (the wizard's Update step, review C1): its stored
 * settings (normalized: a v1 body gains today's defaults for what it lacks; the settings step
 * itself still keeps the stored entry, migrating only v1's untouched theme), and no categories
 * or profile (those are the admin's). Every step is create-if-missing or converges to the code,
 * so this brings a v1 forum's folders, schemas, grants, roles and notifier up to date.
 */
export async function updateInput(space: string): Promise<InstallInput> {
	const e = (await getEntry('content', SUB.settings, 'forum', { space })) as Stored | null;
	if (!e) throw new Error('the forum has no settings entry to update: install it instead');
	const body = (e.payload as Stored | undefined)?.body;
	return { space, settings: normalizeSettings((body ?? {}) as never), categories: [] };
}

/** The forum is installed when its settings entry can be read. */
export async function isInstalled(space: string): Promise<boolean> {
	return (await getEntry('content', SUB.settings, 'forum', { space })) !== null;
}
