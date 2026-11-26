import { beforeAll, describe, expect, it } from 'vitest';
import { jobsAccount, notifierAccount, roleName } from '$lib/model/names';
import { buildPermissions, buildRoles } from '$lib/model/permissions';
import {
	followRecordSchema,
	followStatusSchema,
	muteListSchema,
	readRecordSchema,
	savedRecordSchema
} from '$lib/model/schemas';
import { modLogSchema, modNoteSchema } from '$lib/model/moderationSchemas';
import { staffReplySchema } from '$lib/model/staffReplies';
import { probeCustomRoles } from '$lib/forum/upgrade';
import { ROLES_READY } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import { installSteps, isInstalled, runInstall } from '$lib/setup/installer';
import { themeFromPreset } from '$lib/theme/presets';
import { SPACE, content, dropSpace, ittestInput, list, mk, req, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

const NOTIFIER = notifierAccount(SPACE);
const JOBS = jobsAccount(SPACE);

async function install(): Promise<Map<string, string>> {
	const states = new Map<string, string>();
	await runInstall(ittestInput(), (id, state) => {
		if (state !== 'running') states.set(id, state);
	});
	return states;
}

describe('installer against the dev dmart', () => {
	beforeAll(async () => {
		const admin = await adminToken();
		await dropSpace();
		// the throwaway forum's bot outlives its space (management): drop it too, so the first
		// install below makes it
		await req(admin, 'delete', 'user', 'users', NOTIFIER, {}, 'management');
		useClient(admin);
	});

	it('installs, and a second run finds everything already in place', async () => {
		expect(await isInstalled(SPACE)).toBe(false);

		const first = await install();
		expect(first.get('space')).toBe('created');
		expect(first.get('folders')).toBe('created');
		expect(first.get('settings')).toBe('created');
		expect(first.get('categories')).toBe('created');
		expect(first.get('notifier')).toBe('created');
		expect(first.get('modlog')).toBe('created');
		expect(first.get('suspensions')).toBe('created');
		expect(first.get('queue')).toBe('created');
		expect(first.get('announcement')).toBe('created');
		expect(first.get('events')).toBe('created');
		expect(first.get('templates')).toBe('created');
		expect(first.get('pages')).toBe('created');
		expect(first.get('ranks')).toBe('created');
		expect(first.get('wiki')).toBe('created');
		expect(first.get('follow_topics')).toBe('created');
		expect(first.get('search_alerts')).toBe('created');
		expect(first.get('push')).toBe('created');
		expect(first.get('notify_prefs')).toBe('created');
		// the jobs account outlives its space too, but is kept: a plugin-on run's host may have set
		// its password (plugins/install.sh), which a delete would lose
		expect(['created', 'exists']).toContain(first.get('jobs'));
		expect(first.get('scheduled')).toBe('created');
		expect(first.get('attachments')).toBe('created');
		expect(first.get('series')).toBe('created');
		expect(first.get('duplicates')).toBe('created');
		expect(first.get('staff_replies')).toBe('created');
		expect(first.get('auto_close')).toBe('created');
		expect(first.get('previews')).toBe('created');

		const second = await install();
		// by checklist category (setup/checklist.ts)
		expect([...second.keys()]).toEqual([
			'space',
			'folders',
			'schemas',
			'reports',
			'permissions',
			'roles',
			'anonymous_roles',
			'notifier',
			'jobs',
			'settings',
			'announcement',
			'pages',
			'ranks',
			'seo',
			'modlog',
			'suspensions',
			'queue',
			'duplicates',
			'staff_replies',
			'automod',
			'slow_mode',
			'auto_close',
			'events',
			'templates',
			'wiki',
			'scheduled',
			'attachments',
			'series',
			'previews',
			'follow_topics',
			'search_alerts',
			'notify_prefs',
			'push',
			'invites',
			'categories',
			'profile',
			'directory'
		]);
		for (const [id, state] of second) expect({ id, state }).toEqual({ id, state: 'exists' });

		expect(await isInstalled(SPACE)).toBe(true);
	});

	it('makes the reads, follows, saved and prefs folders, their schemas and the notifier bot', async () => {
		const a = api(await adminToken());
		for (const f of ['reads', 'follows', 'saved', 'prefs'])
			expect((await a.entry(`folder/${SPACE}/__root__/${f}`)).shortname, f).toBe(f);
		for (const [name, schema] of [
			['read_record', readRecordSchema],
			['follow_record', followRecordSchema],
			['saved_record', savedRecordSchema],
			['mute_list', muteListSchema],
			['follow_status', followStatusSchema]
		] as const)
			expect((await a.entry(`schema/${SPACE}/schema/${name}`)).payload?.body, name).toEqual(schema);
		const bot = await a.entry(`user/management/users/${NOTIFIER}`);
		expect(bot).toMatchObject({ shortname: NOTIFIER, type: 'bot', roles: [NOTIFIER] });
		expect(bot.is_active).toBe(true);
		const role = await a.entry(`role/management/roles/${NOTIFIER}`);
		expect(role.permissions).toEqual(
			buildRoles(SPACE).find((r) => r.shortname === NOTIFIER)!.permissions
		);
		expect(role.grantable_by ?? []).toEqual([]);
	});

	it('makes the scheduled folder, its marker, and the jobs bot (admin role and its own, no password)', async () => {
		const a = api(await adminToken());
		expect((await a.entry(`folder/${SPACE}/__root__/scheduled`)).shortname).toBe('scheduled');
		expect((await a.entry(`content/${SPACE}/settings/scheduled_ready`)).shortname).toBe(
			'scheduled_ready'
		);
		const bot = await a.entry(`user/management/users/${JOBS}`);
		expect(bot).toMatchObject({ shortname: JOBS, type: 'bot', roles: [`${SPACE}_admin`, JOBS] });
		const role = await a.entry(`role/management/roles/${JOBS}`);
		expect(role.permissions).toEqual(
			buildRoles(SPACE).find((r) => r.shortname === JOBS)!.permissions
		);
		expect(role.grantable_by ?? []).toEqual([]);
	});

	it('makes the moderation log and notes folders and schemas, and the marker', async () => {
		const a = api(await adminToken());
		for (const f of ['modlog', 'modnotes'])
			expect((await a.entry(`folder/${SPACE}/__root__/${f}`)).shortname, f).toBe(f);
		for (const [name, schema] of [
			['mod_log', modLogSchema],
			['mod_note', modNoteSchema]
		] as const)
			expect((await a.entry(`schema/${SPACE}/schema/${name}`)).payload?.body, name).toEqual(schema);
		expect((await a.entry(`content/${SPACE}/settings/modlog_ready`)).shortname).toBe(
			'modlog_ready'
		);
	});

	it('makes the saved replies folder, its schema, and the marker', async () => {
		const a = api(await adminToken());
		expect((await a.entry(`folder/${SPACE}/__root__/staff_replies`)).shortname).toBe(
			'staff_replies'
		);
		expect((await a.entry(`schema/${SPACE}/schema/staff_reply`)).payload?.body).toEqual(
			staffReplySchema
		);
		expect((await a.entry(`content/${SPACE}/settings/staff_replies_ready`)).shortname).toBe(
			'staff_replies_ready'
		);
	});

	it('a re-run brings a drifted notifier bot back to its role alone ("updated")', async () => {
		const admin = await adminToken();
		const a = api(admin);
		const set = await req(
			admin,
			'update',
			'user',
			'users',
			NOTIFIER,
			{ roles: [NOTIFIER, `${SPACE}_member`] },
			'management'
		);
		expect(set.status, JSON.stringify(set.error)).toBe('success');
		expect((await install()).get('notifier')).toBe('updated');
		expect((await a.entry(`user/management/users/${NOTIFIER}`)).roles).toEqual([NOTIFIER]);
		expect((await install()).get('notifier')).toBe('exists');
	});

	it('a re-run switches v1’s untouched default theme to Daftar, and keeps any other', async () => {
		const admin = await adminToken();
		const stored = async () =>
			(await api(admin).entry(`content/${SPACE}/settings/forum`)).payload.body;
		/**
		 * Store the settings again with `theme`, the rest as stored. Delete and create, since an
		 * update deep-merges the payload body: tokens it leaves out would survive.
		 */
		const write = async (theme: object) => {
			const body = { ...(await stored()), theme };
			const gone = await req(admin, 'delete', 'content', 'settings', 'forum');
			expect(gone.status, JSON.stringify(gone.error)).toBe('success');
			const res = await mk(admin, 'content', 'settings', 'forum', content('forum_settings', body));
			expect(res.status, JSON.stringify(res.error)).toBe('success');
		};
		// Frozen: what v1's installer stored (model/defaults.ts before Daftar). The ocean preset, its
		// 18 colors, 0.5rem and Inter: no highlight or success token, no reading font.
		const v1Theme = {
			preset: 'ocean',
			light: {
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
			},
			dark: {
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
			},
			radius: 0.5,
			font: 'inter'
		};

		await write(v1Theme);
		const before = await stored();
		expect(before.theme).toEqual(v1Theme);
		expect((await install()).get('settings')).toBe('updated');
		const after = await stored();
		expect(after.theme).toEqual(themeFromPreset('daftar'));
		// nothing else in the settings moved
		expect({ ...after, theme: null }).toEqual({ ...before, theme: null });
		expect((await install()).get('settings')).toBe('exists');

		// kept: a customised v1 theme, and Ocean picked in Daftar-era code (wizard or editor),
		// however many times the installer runs
		for (const kept of [
			{ ...v1Theme, light: { ...v1Theme.light, primary: '#7c3aed' } },
			themeFromPreset('ocean')
		]) {
			await write(kept);
			for (let run = 0; run < 2; run++) expect((await install()).get('settings')).toBe('exists');
			expect((await stored()).theme).toEqual(kept);
		}
	});

	it('a re-run brings drifted roles and permissions back in line ("updated")', async () => {
		const a = api(await adminToken());
		const mgmt = (rt: string, folder: string, shortname: string, attributes: object) =>
			a.request({
				request_type: 'update',
				space_name: 'management',
				records: [{ resource_type: rt, subpath: folder, shortname, attributes }]
			});
		// an older install: the member role without the branding grant, and a looser member_own
		const member = buildRoles(SPACE).find((r) => r.shortname === `${SPACE}_member`)!;
		const stale = member.permissions.filter((p) => p !== `${SPACE}_branding_read`);
		expect((await mgmt('role', 'roles', member.shortname, { permissions: stale })).status).toBe(
			'success'
		);
		const own = buildPermissions(SPACE).find((p) => p.shortname === `${SPACE}_member_own`)!;
		expect(
			(await mgmt('permission', 'permissions', own.shortname, { restricted_fields: [] })).status
		).toBe('success');

		const third = await install();
		expect(third.get('roles')).toBe('updated');
		expect(third.get('permissions')).toBe('updated');
		expect((await a.entry(`role/management/roles/${member.shortname}`)).permissions).toEqual(
			member.permissions
		);
		expect(
			(await a.entry(`permission/management/permissions/${own.shortname}`)).restricted_fields
		).toEqual(own.restricted_fields);
		// and once in line, it is quiet again
		const fourth = await install();
		expect(fourth.get('roles')).toBe('exists');
		expect(fourth.get('permissions')).toBe('exists');
	});

	it('leaves the tree the spec describes', async () => {
		const admin = await adminToken();
		const tiers = (await list(admin, '/c', true)).map((r) => r.shortname).sort();
		expect(tiers).toEqual([
			'mem',
			'memreply',
			'memstaff',
			'priv',
			'pub',
			'pubreply',
			'pubstaff',
			'staff'
		]);
		const folder = await api(admin).entry(`folder/${SPACE}/c/pub/qa`);
		expect(folder.payload.body).toEqual({
			content_resource_types: ['content'],
			content_schema_shortnames: ['thread_question']
		});
		const anon = await api(admin).entry('user/management/users/anonymous');
		expect(anon.roles).toEqual(
			expect.arrayContaining(['world', roleName(SPACE, 'branding'), roleName(SPACE, 'public')])
		);
		// the branded entry is public
		const settings = await api().entry(`content/${SPACE}/settings/forum`);
		expect(settings.shortname).toBe('forum');
		expect(settings.payload.body.name.en).toBe('IT');
	});

	it('custom roles are ready only once the roles step has run: a run stopped earlier leaves them not ready', async () => {
		const admin = await adminToken();
		const fa = await registerUser('itinsfa');
		try {
			await grantRoles(fa.shortname, rolesForForumRole(SPACE, 'admin'));
			const asForumAdmin = async () => {
				useClient(fa.token);
				try {
					return await probeCustomRoles();
				} finally {
					useClient(admin);
				}
			};
			// installed: the marker is there, and the forum admin reads it
			expect(await asForumAdmin()).toBe('ready');

			// an update that stops after `permissions` (its first step made /c/priv long ago)
			const del = await req(admin, 'delete', 'content', 'settings', ROLES_READY);
			expect(del.status, JSON.stringify(del.error)).toBe('success');
			for (const s of installSteps(ittestInput())) {
				if (s.id === 'roles') break;
				await s.run();
			}
			expect((await api(admin).entry(`folder/${SPACE}/c/priv`)).shortname).toBe('priv');
			expect(await asForumAdmin()).toBe('needs_update');

			// the update run to the end makes it ready
			expect((await install()).get('roles')).toBe('created');
			expect(await asForumAdmin()).toBe('ready');
		} finally {
			await req(admin, 'delete', 'user', 'users', fa.shortname, {}, 'management');
		}
	});
});
