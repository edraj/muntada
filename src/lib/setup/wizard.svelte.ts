// The first-run setup wizard's state (spec §11). The global admin signs in through
// loginInMemory (no dmart auth cookie) and the token is the client's session in memory only
// (never localStorage). It runs the installer, optionally makes a forum admin, and is signed
// out on the server (session.signOut → POST /user/logout) on finish or when the wizard is left.
// On an installed forum the same wizard runs in `admin` mode: sign in, update the forum (the
// installer with its stored settings, then the custom roles' converge, then member tags'
// Re-apply, then the plugin check: review C1, the upgrade path of an existing forum), then the
// forum-admin step (review C-I4: the first forum admin can be made after the wizard was left).
// In both modes a new forum admin gets their member tags (the Admin tag) as soon as the roles
// are given (ruling R18).
import { getConfig } from '$lib/config';
import {
	activePlugins,
	createUserDetached,
	getEntry,
	loginInMemory,
	montadaStatus,
	selfOps,
	setToken,
	update,
	upload
} from '$lib/dmart/client';
import { markStale, reapplyAll, recalc, type Progress } from '$lib/forum/admin/bookkeeping';
import { repairRoles } from '$lib/forum/admin/customRoles';
import { CATEGORY_KEY, RESERVED_KEYS } from '$lib/forum/admin/keys';
import { authError, UsernameError, validateUsername, type AuthErrorView } from '$lib/forum/auth';
import { updateSettings } from '$lib/forum/admin/settingsAdmin';
import { BRAND_ASSETS, SETTINGS_SHORTNAME } from '$lib/forum/settings';
import { defaultSettings, starterCategories } from '$lib/model/defaults';
import { signupLockOf } from '$lib/model/invites';
import { SUB } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Category, I18nText, Locale } from '$lib/model/types';
import { forum } from '$lib/state/forum.svelte';
import { session } from '$lib/state/session.svelte';
import { isPresetKey, themeFromPreset } from '$lib/theme/presets';
import { installSteps, runInstall, updateInput, type InstallInput } from './installer';

export type WizardStep = 1 | 2 | 3 | 4 | 5 | 6;
/** `install`: every step on an empty dmart. `admin`: sign in, update, then make a forum admin. */
export type WizardMode = 'install' | 'admin';
export type StepStatus = 'pending' | 'running' | 'created' | 'exists' | 'updated' | 'failed';
export type CategoryCheck =
	'ok' | 'empty' | 'duplicate' | 'invalid_key' | 'underscores' | 'reserved_key' | 'missing_name';

export interface WizardBasics {
	name: I18nText;
	locale: Locale;
	preset: string;
	logo: File | null;
}

const MGMT = 'management';
/** Progress id of the optional logo upload that follows the installer's steps. */
export const LOGO_STEP = 'logo';
/**
 * Progress id of member tags' Re-apply, which follows the installer's steps when an installed
 * forum is updated (member tags spec: existing admins and moderators get their tags).
 */
export const REAPPLY_STEP = 'member_tags';
/**
 * Progress id of the custom roles' converge (Repair on the server, as this global admin), which
 * follows the installer's steps and comes before Re-apply when an installed forum is updated.
 */
export const CUSTOM_ROLES_STEP = 'custom_roles';
const LOGO = BRAND_ASSETS[0];

const filled = (s: string | undefined): boolean => !!s && s.trim() !== '';

/**
 * A category key as the back office checks it (CATEGORY_KEY): keys never change, so a key the
 * back office refuses would make the category uneditable for good (review C-I3).
 */
function keyCheck(key: string): 'ok' | 'reserved' | 'invalid' | 'underscores' {
	// `auto` would make dmart mint a random shortname for the category's entry and folder
	if (RESERVED_KEYS.includes(key.toLowerCase())) return 'reserved';
	if (!CATEGORY_KEY.test(key)) return 'invalid';
	// `__` is the separator in custom roles' permission names
	return key.includes('__') ? 'underscores' : 'ok';
}

/** Whether the categories can be installed (first problem wins). */
export function checkCategories(cats: Category[]): CategoryCheck {
	if (cats.length === 0) return 'empty';
	const keyChecks = cats.map((c) => keyCheck(c.key));
	if (keyChecks.includes('invalid')) return 'invalid_key';
	if (keyChecks.includes('underscores')) return 'underscores';
	if (keyChecks.includes('reserved')) return 'reserved_key';
	if (cats.some((c, i) => cats.findIndex((d) => d.key === c.key) !== i)) return 'duplicate';
	if (cats.some((c) => !filled(c.name.en) && !filled(c.name.ar))) return 'missing_name';
	return 'ok';
}

function blankCategory(): Category {
	return {
		key: '',
		name: { en: '', ar: '' },
		description: {},
		icon: 'message-square',
		color: '#0369a1',
		order: 0,
		parent: null,
		post_types: ['discussion'],
		tier: 'pub'
	};
}

const trimmed = (t: I18nText): I18nText => {
	const out: I18nText = {};
	if (filled(t.en)) out.en = t.en!.trim();
	if (filled(t.ar)) out.ar = t.ar!.trim();
	return out;
};

/** Account types that sign in to the forum (dmart's `admin` and `bot` types do not). */
const FORUM_ACCOUNT_TYPES = ['web', 'mobile'];

export function createWizard(opts: { locale?: Locale; mode?: WizardMode; origin?: string } = {}) {
	const mode: WizardMode = opts.mode ?? 'install';
	const origin = opts.origin ?? '';
	const steps: readonly WizardStep[] = mode === 'admin' ? [1, 4, 6] : [1, 2, 3, 4, 5, 6];
	let step = $state<WizardStep>(1);
	const basics = $state<WizardBasics>({
		name: { en: '', ar: '' },
		locale: opts.locale ?? 'ar',
		preset: 'ocean',
		logo: null
	});
	let categories = $state<Category[]>(starterCategories());
	let progress = $state<Record<string, StepStatus>>({});
	let stepErrors = $state<Record<string, string>>({});
	let admin = $state<string | null>(null);
	let needsCode = $state(false);
	let error = $state<AuthErrorView | null>(null);
	let busy = $state(false);
	let installed = $state(false);
	/** Admin mode: an update ran and failed (the admin step stays reachable). */
	let updateFailed = $state(false);
	/** The montada_follow plugin is active in dmart (null until checked, or when the check failed). */
	let followAlerts = $state<boolean | null>(null);
	let pluginCheckFailed = $state(false);
	/** Re-apply's progress while it runs (total 0 while it reads who to recalculate). */
	let reapplyRun = $state<{ done: number; total: number } | null>(null);
	/** The people the last update's Re-apply could not update. */
	let reapplyFailed = $state<string[]>([]);
	/** The last update found that dmart does not enforce folder content rules. */
	let enforceOff = $state(false);
	/** Member tags of the accounts made forum admin (makeAdmin): the run, and who is behind. */
	let adminTagsRun = $state<{ done: number; total: number } | null>(null);
	let adminTagsFailed = $state<string[]>([]);
	let finished = false;

	const space = () => getConfig().space;

	function input(): InstallInput {
		// (not a snapshot of `basics` as a whole: its logo is a File)
		const publicUrl = origin.startsWith('https://') ? origin : null;
		const settings = defaultSettings({
			name: trimmed(basics.name),
			locale: basics.locale,
			preset: basics.preset,
			publicUrl
		});
		// defaultSettings carries the default preset's colors: use the chosen preset's own
		if (isPresetKey(basics.preset)) settings.theme = themeFromPreset(basics.preset);
		return {
			space: space(),
			settings,
			categories: $state.snapshot(categories).map((c, i) => ({
				...c,
				name: trimmed(c.name),
				description: trimmed(c.description),
				order: i + 1
			})),
			...(admin ? { profileFor: { user: admin, displayname: admin } } : {})
		};
	}

	function resetProgress(): void {
		const next: Record<string, StepStatus> = {};
		for (const s of installSteps(input())) next[s.id] = 'pending';
		if (basics.logo) next[LOGO_STEP] = 'pending';
		if (mode === 'admin') {
			next[CUSTOM_ROLES_STEP] = 'pending';
			next[REAPPLY_STEP] = 'pending';
		}
		progress = next;
		stepErrors = {};
		reapplyFailed = [];
		enforceOff = false;
	}

	function canLeave(s: WizardStep): boolean {
		switch (s) {
			case 1:
				return admin !== null;
			case 2:
				return (filled(basics.name.en) || filled(basics.name.ar)) && isPresetKey(basics.preset);
			case 3:
				return checkCategories(categories) === 'ok';
			case 4:
				return installed || (mode === 'admin' && updateFailed);
			case 5:
				return true;
			case 6:
				return false;
		}
	}

	/** Sign in as a dmart global admin; a second call with `code` answers OTP_NEEDED (115). */
	async function signIn(shortname: string, password: string, code?: string): Promise<void> {
		if (busy) return;
		busy = true;
		error = null;
		try {
			const user = shortname.trim();
			const token = await loginInMemory(user, password, code?.trim() || undefined);
			setToken(token);
			admin = user;
			needsCode = false;
		} catch (e) {
			if ((e as { code?: unknown })?.code === 115) needsCode = true;
			else error = authError(e);
		} finally {
			busy = false;
		}
	}

	/** Runs every install step (each create-if-missing, so this is also the retry). */
	async function install(): Promise<void> {
		if (busy || !admin || mode !== 'install') return;
		busy = true;
		error = null;
		resetProgress();
		const i = input();
		try {
			await runInstall(i, (id, state, err) => {
				progress[id] = state;
				if (err) stepErrors[id] = err.message;
			});
			const logo = basics.logo;
			if (logo) {
				progress[LOGO_STEP] = 'running';
				try {
					await upload('media', `${SUB.settings}/${SETTINGS_SHORTNAME}`, LOGO, logo, {
						is_active: true
					});
				} catch (e) {
					progress[LOGO_STEP] = 'failed';
					stepErrors[LOGO_STEP] = (e as Error)?.message ?? String(e);
					throw e;
				}
				progress[LOGO_STEP] = 'created';
			}
			installed = true;
		} catch (e) {
			error = { key: 'setup.install_failed', detail: (e as Error)?.message ?? null };
		} finally {
			busy = false;
		}
	}

	/**
	 * Runs one member tags bookkeeping run (`start`), its progress reported to `onRun` (null
	 * once it ends). People it could not update come back in `failed` (the run flags the status
	 * itself); a run that could not start comes back with its `error`, after the status is
	 * flagged here, so the dashboard asks a forum admin for a Re-apply. Never throws: member
	 * tags never undo the install or update they follow.
	 */
	async function tagsRun(
		start: (o: Progress) => Promise<{ failed: string[] }>,
		onRun: (run: { done: number; total: number } | null) => void
	): Promise<{ failed: string[]; error: string | null }> {
		onRun({ done: 0, total: 0 });
		try {
			const res = await start({ onProgress: (done, total) => onRun({ done, total }) });
			return { failed: res.failed, error: null };
		} catch (e) {
			console.error('montada: the wizard could not apply member tags', e);
			try {
				await markStale();
			} catch (err) {
				console.error('montada: could not flag member tags as out of date', err);
			}
			return { failed: [], error: (e as Error)?.message ?? String(e) };
		} finally {
			onRun(null);
		}
	}

	/**
	 * Re-applies member tags to everyone (bookkeeping's reapplyAll) as the last step of an
	 * update, with its progress and the people it could not update (tagsRun). Neither undoes the
	 * update.
	 */
	async function reapplyTags(): Promise<void> {
		progress[REAPPLY_STEP] = 'running';
		const res = await tagsRun(reapplyAll, (run) => (reapplyRun = run));
		reapplyFailed = res.failed;
		if (res.error) stepErrors[REAPPLY_STEP] = res.error;
		progress[REAPPLY_STEP] = res.failed.length || res.error ? 'failed' : 'updated';
	}

	/**
	 * Converges every custom role on the server as this global admin (repairRoles: applies each
	 * definition, finishes the ones being deleted, removes records no definition explains), after
	 * the installer's grants and before Re-apply, which gives the roles to people. A role it could
	 * not converge fails the step, and so the update; running the update again converges.
	 */
	async function convergeRoles(): Promise<void> {
		progress[CUSTOM_ROLES_STEP] = 'running';
		try {
			const res = await repairRoles(selfOps);
			enforceOff = res.enforceOff;
			if (res.failed.length) throw new Error(res.failed.join(', '));
		} catch (e) {
			progress[CUSTOM_ROLES_STEP] = 'failed';
			stepErrors[CUSTOM_ROLES_STEP] = (e as Error)?.message ?? String(e);
			throw e;
		}
		progress[CUSTOM_ROLES_STEP] = 'updated';
	}

	/**
	 * Gives a new forum admin their member tags (the Admin tag) at once, by recalculating them
	 * (ruling R18): on a fresh forum no one else has any yet, and an update has just re-applied
	 * everyone. Only once the forum is installed or updated (before that it may have no member
	 * tags at all; the Update re-applies everyone). Who it could not update stays listed until a
	 * later run for them succeeds.
	 */
	async function tagAdmin(user: string): Promise<void> {
		if (!installed) return;
		const res = await tagsRun(
			(o) => recalc([user], o),
			(run) => (adminTagsRun = run)
		);
		const behind = res.error !== null || res.failed.includes(user);
		adminTagsFailed = [...adminTagsFailed.filter((u) => u !== user), ...(behind ? [user] : [])];
	}

	/**
	 * Admin mode (an installed forum): runs the installer with the forum's stored settings and no
	 * categories (updateInput), with the same step-by-step progress as an install, then converges
	 * the custom roles (convergeRoles), then re-applies member tags (reapplyTags), then checks the
	 * follow plugin. Each step converges, so this is also the retry.
	 */
	async function updateForum(): Promise<void> {
		if (busy || !admin || mode !== 'admin') return;
		busy = true;
		error = null;
		resetProgress();
		try {
			const i = await updateInput(space());
			await runInstall(i, (id, state, err) => {
				progress[id] = state;
				if (err) stepErrors[id] = err.message;
			});
			await convergeRoles();
			await reapplyTags();
			installed = true;
			updateFailed = false;
		} catch (e) {
			updateFailed = true;
			error = { key: 'setup.update_failed', detail: (e as Error)?.message ?? null };
		} finally {
			busy = false;
		}
		if (installed) await checkPlugin();
	}

	/**
	 * Gives an existing forum account the forum admin roles, keeping roles unrelated to this
	 * forum. Refuses `anonymous` (every visitor would read as a forum admin) and accounts that
	 * do not sign in to the forum (dmart `admin` and `bot` types; review A-M3). Errors are
	 * `setup.*` i18n keys. Then gives the account its member tags (tagAdmin), whose failure is
	 * listed in `adminTags` and never refuses the admin.
	 */
	async function makeAdmin(user: string): Promise<void> {
		const u = user.trim();
		if (!admin) throw new Error('setup.admin_err_signin');
		if (u.toLowerCase() === 'anonymous') throw new Error('setup.admin_err_anonymous');
		if (validateUsername(u) !== 'ok') throw new Error('setup.admin_invalid');
		const existing = (await getEntry('user', 'users', u, { space: MGMT })) as {
			roles?: unknown;
			type?: unknown;
			is_active?: unknown;
			payload?: { body?: unknown } | null;
		} | null;
		if (!existing) throw new Error('setup.admin_err_not_found');
		if (typeof existing.type === 'string' && !FORUM_ACCOUNT_TYPES.includes(existing.type))
			throw new Error('setup.admin_err_type');
		const ranks = rolesForForumRole(space(), 'admin');
		const others = (Array.isArray(existing.roles) ? (existing.roles as string[]) : []).filter(
			(r) => !ranks.includes(r)
		);
		// An account made on the spot while sign-up is closed or invite only is locked at once by the
		// montada_signup plugin (a self-registration to it): naming it the forum admin lets it in,
		// its lock mark taken off (a null in dmart's merged body). A banned account stays banned.
		const body = existing.payload?.body;
		const unlock = existing.is_active === false && signupLockOf(body) !== null;
		await update(
			'user',
			'users',
			u,
			{
				roles: [...others, ...ranks],
				...(unlock
					? {
							is_active: true,
							payload: {
								content_type: 'json',
								body: { ...(body as Record<string, unknown>), signup_lock: null }
							}
						}
					: {})
			},
			{ space: MGMT }
		);
		await tagAdmin(u);
	}

	/**
	 * Creates a forum account on the spot for the forum-admin step: dmart self-registration
	 * (`/user/create` with the code emailed to `email`, since dmart refuses a password set by an
	 * administrator), kept out of this browser (createUserDetached), so the global admin's
	 * session is untouched. The account gets dmart's sign-up role and its forum profile on its
	 * first sign-in; makeAdmin makes it the forum admin. dmart answers a closed sign-up with
	 * SESSION (50), as it does a wrong code: that one is `setup.create_err_closed`. Other
	 * errors are dmart's (authError).
	 */
	async function createAccount(a: {
		username: string;
		email: string;
		password: string;
		code: string;
	}): Promise<void> {
		const u = a.username.trim();
		if (!admin) throw new Error('setup.admin_err_signin');
		const check = validateUsername(u);
		if (check !== 'ok') throw new UsernameError(check);
		try {
			await createUserDetached(u, {
				email: a.email.trim(),
				email_otp: a.code.trim(),
				password: a.password
			});
		} catch (e) {
			const d = e as { code?: unknown; message?: unknown };
			if (
				d?.code === 50 &&
				typeof d.message === 'string' &&
				/register api is disabled/i.test(d.message)
			)
				throw new Error('setup.create_err_closed', { cause: e });
			throw e;
		}
	}

	/**
	 * Checks whether the montada_follow plugin is active (the global admin's session can read
	 * the manifest) and stores `features.follow_alerts` to match. Runs on every entry to the
	 * checklist step, so re-entering re-checks. A failed check leaves the flag as stored and the note unknown.
	 * Montada's plugins are installed for one space: when montada_api says they serve another
	 * forum's, this one's alerts stay off (the client keeps sending the owner's reply notice).
	 */
	async function checkPlugin(): Promise<void> {
		if (!admin) return;
		let on: boolean;
		pluginCheckFailed = false;
		try {
			on = (await activePlugins()).includes('montada_follow');
			if (on) {
				const status = await montadaStatus();
				if (status && status.space !== space()) on = false;
			}
		} catch (e) {
			// unknown, not off: leave the stored flag alone
			console.warn('montada: could not read the dmart plugin list', e);
			followAlerts = null;
			pluginCheckFailed = true;
			return;
		}
		try {
			await updateSettings((s) => ({ ...s, features: { ...s.features, follow_alerts: on } }));
			followAlerts = on;
		} catch (e) {
			// not stored: say so rather than show a state the forum doesn't have
			console.warn('montada: could not store features.follow_alerts', e);
			followAlerts = null;
			pluginCheckFailed = true;
		}
	}

	/** Signs the global admin out (server session and cookie included) and loads the new forum. */
	async function finish(): Promise<void> {
		if (finished) return;
		finished = true;
		admin = null;
		await session.signOut();
		await forum.load().catch((e) => console.warn('montada: could not load the new forum', e));
	}

	/** Leaving the wizard (e.g. navigating away) must not leave a global admin signed in. */
	function dispose(): void {
		if (finished || !admin) return;
		finished = true;
		admin = null;
		void session.signOut();
	}

	return {
		mode,
		/** The steps this mode walks, in order. */
		steps,
		get step() {
			return step;
		},
		basics,
		get categories() {
			return categories;
		},
		set categories(v: Category[]) {
			categories = v;
		},
		get progress() {
			return progress;
		},
		get stepErrors() {
			return stepErrors;
		},
		get admin() {
			return admin;
		},
		get needsCode() {
			return needsCode;
		},
		get error() {
			return error;
		},
		get busy() {
			return busy;
		},
		get installed() {
			return installed;
		},
		get followAlerts() {
			return followAlerts;
		},
		get pluginCheckFailed() {
			return pluginCheckFailed;
		},
		/** Member tags' Re-apply while an update runs it ("12 of 40"), else null. */
		get reapply() {
			return reapplyRun;
		},
		/** The people the update's Re-apply could not update. */
		get reapplyFailed() {
			return reapplyFailed;
		},
		/**
		 * The last update's custom roles step found that dmart does not enforce folder content
		 * rules (ENFORCE_FOLDER_CONTENT_POLICY=false), which custom roles need.
		 */
		get enforceOff() {
			return enforceOff;
		},
		/**
		 * The new forum admins' member tags (ruling R18): the run while it goes ("1 of 1"), and
		 * the admins it could not update.
		 */
		get adminTags() {
			return { run: adminTagsRun, failed: adminTagsFailed };
		},
		get categoryCheck(): CategoryCheck {
			return checkCategories(categories);
		},
		get canNext() {
			return !busy && canLeave(step);
		},
		get canBack() {
			return mode === 'install' && step > 1 && !busy && (!installed || step === 6);
		},
		next(): void {
			if (busy || !canLeave(step) || step === 6) return;
			step = steps[steps.indexOf(step) + 1];
			if (step === 4 && !installed) resetProgress();
		},
		back(): void {
			if (mode !== 'install' || step === 1 || busy || (installed && step !== 6)) return;
			step = (step - 1) as WizardStep;
		},
		addCategory(): void {
			categories.push(blankCategory());
		},
		removeCategory(index: number): void {
			categories.splice(index, 1);
		},
		signIn,
		install,
		/** Admin mode: update the installed forum (see updateForum). */
		update: updateForum,
		makeAdmin,
		createAccount,
		checkPlugin,
		finish,
		dispose
	};
}

export type Wizard = ReturnType<typeof createWizard>;
