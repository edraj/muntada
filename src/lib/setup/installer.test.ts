import { beforeEach, describe, expect, it, vi } from 'vitest';

const c = vi.hoisted(() => ({
	getEntry: vi.fn(),
	create: vi.fn(),
	update: vi.fn(),
	patch: vi.fn(),
	query: vi.fn(),
	remove: vi.fn(),
	isGlobalAdmin: vi.fn()
}));

vi.mock('$lib/dmart/client', () => ({
	...c,
	DmartError: class DmartError extends Error {}
}));

import { installSteps, isInstalled, runInstall, type InstallInput } from './installer';
import { normalizeSettings } from '$lib/forum/settings';
import { defaultSettings, starterCategories } from '$lib/model/defaults';
import { buildThreadSchema, eventSchema, replySchema } from '$lib/model/schemas';
import { buildPermissions, buildRoles } from '$lib/model/permissions';
import { themeFromPreset } from '$lib/theme/presets';

const input = (over: Partial<InstallInput> = {}): InstallInput => ({
	space: 'montada',
	settings: defaultSettings({ name: { en: 'Montada' }, locale: 'en', preset: 'ocean' }),
	categories: starterCategories(),
	profileFor: { user: 'boss', displayname: 'The Boss' },
	...over
});

const step = (id: string, i = input()) => {
	const s = installSteps(i).find((x) => x.id === id);
	if (!s) throw new Error(`no step ${id}`);
	return s;
};

/** Every create call as `<rt> <subpath>/<shortname>`. */
const created = () =>
	c.create.mock.calls.map(([rt, sp, sn]) => `${rt} ${String(sp).replace(/\/$/, '')}/${sn}`);

beforeEach(() => {
	Object.values(c).forEach((f) => f.mockReset());
	c.getEntry.mockResolvedValue(null);
	c.create.mockResolvedValue({});
	c.update.mockResolvedValue(undefined);
	c.patch.mockResolvedValue(undefined);
	c.query.mockResolvedValue({ records: [], total: 0 });
	c.isGlobalAdmin.mockResolvedValue(true);
});

describe('installSteps', () => {
	it('returns the seventeen steps in order, each with a label key', () => {
		const steps = installSteps(input());
		expect(steps.map((s) => s.id)).toEqual([
			'space',
			'folders',
			'schemas',
			'reports',
			'permissions',
			'roles',
			'modlog',
			'suspensions',
			'queue',
			'notifier',
			'anonymous_roles',
			'settings',
			'announcement',
			'events',
			'categories',
			'profile',
			'directory'
		]);
		for (const s of steps) expect(s.labelKey).toMatch(/\S/);
		// a feature's step is named in its own message area
		expect(steps.find((s) => s.id === 'announcement')?.labelKey).toBe('announcement.install_step');
		expect(steps.find((s) => s.id === 'events')?.labelKey).toBe('events.install_step');
		expect(steps.find((s) => s.id === 'roles')?.labelKey).toBe('setup.install.roles');
		expect(steps.find((s) => s.id === 'modlog')!.labelKey).toBe('modlog.install_step');
		expect(steps.find((s) => s.id === 'suspensions')!.labelKey).toBe('suspensions.install_step');
	});

	describe('events', () => {
		const thread = (withEvent: boolean) => {
			const body = buildThreadSchema({
				key: 'discussion',
				label: {},
				icon: '',
				qa: false,
				fields: []
			}) as {
				properties: Record<string, unknown>;
			};
			if (!withEvent) delete body.properties.event;
			return { shortname: 'thread_discussion', payload: { body } };
		};
		const stored = (features: Record<string, unknown>) => ({
			shortname: 'forum',
			payload: { body: { name: { en: 'X' }, features } }
		});

		it('on an older forum: adds the event to thread schemas, switches events on, then the marker', async () => {
			c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) => {
				if (sn === 'events_ready') return null;
				if (rt === 'schema') return thread(false);
				if (sn === 'forum') return stored({ polls: true });
				return null;
			});
			expect(await step('events').run()).toBe('created');
			const schemaWrites = c.update.mock.calls.filter(([rt]) => rt === 'schema');
			expect(schemaWrites.length).toBe(input().settings.post_types.length);
			expect(schemaWrites[0][3].payload.body.properties.event).toEqual(eventSchema);
			// the rest of the schema is kept
			expect(schemaWrites[0][3].payload.body.properties.title).toEqual({ type: 'string' });
			const settings = c.update.mock.calls.find(([rt, , sn]) => rt === 'content' && sn === 'forum');
			expect(settings![3].payload.body.features).toEqual({ polls: true, events: true });
			expect(created()).toEqual(['content /settings/events_ready']);
			// the marker is the last write
			const order = [...c.update.mock.invocationCallOrder, ...c.create.mock.invocationCallOrder];
			expect(Math.max(...order)).toBe(c.create.mock.invocationCallOrder[0]);
		});

		it('switches events on the first time even when an older save stored them off', async () => {
			c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) =>
				sn === 'events_ready'
					? null
					: rt === 'schema'
						? thread(true)
						: sn === 'forum'
							? stored({ events: false })
							: null
			);
			await step('events').run();
			expect(c.update.mock.calls.filter(([rt]) => rt === 'schema')).toEqual([]);
			const settings = c.update.mock.calls.find(([, , sn]) => sn === 'forum');
			expect(settings![3].payload.body.features.events).toBe(true);
		});

		it('once its marker is there, touches nothing (an admin’s later “off” stays)', async () => {
			c.getEntry.mockImplementation(async (_rt: string, _sp: string, sn: string) =>
				sn === 'events_ready'
					? { shortname: sn }
					: sn === 'forum'
						? stored({ events: false })
						: thread(false)
			);
			expect(await step('events').run()).toBe('exists');
			expect(c.update).not.toHaveBeenCalled();
			expect(c.create).not.toHaveBeenCalled();
		});
	});

	it('announcement: writes its marker once (the settings schema takes the bar by then)', async () => {
		expect(await step('announcement').run()).toBe('created');
		expect(c.create).toHaveBeenCalledWith(
			'content',
			'/settings',
			'announcement_ready',
			expect.objectContaining({ is_active: true }),
			{ space: 'montada' }
		);
		c.getEntry.mockResolvedValue({ shortname: 'announcement_ready' });
		c.create.mockClear();
		expect(await step('announcement').run()).toBe('exists');
		expect(c.create).not.toHaveBeenCalled();
	});

	it('modlog: writes the marker once the log and notes are in place', async () => {
		expect(await step('modlog').run()).toBe('created');
		const call = c.create.mock.calls.find(
			([rt, sp, sn]) => rt === 'content' && sp === '/settings' && sn === 'modlog_ready'
		);
		expect(call).toBeDefined();
	});

	it('categories: creates /c/pubstaff/announcements limited to announcement threads', async () => {
		expect(await step('categories').run()).toBe('created');
		const call = c.create.mock.calls.find(
			([rt, sp, sn]) => rt === 'folder' && sp === '/c/pubstaff' && sn === 'announcements'
		);
		expect(call).toBeDefined();
		expect(call![3]).toMatchObject({
			payload: {
				body: {
					content_resource_types: ['content'],
					content_schema_shortnames: ['thread_announcement']
				}
			}
		});
		expect(call![4]).toEqual({ space: 'montada' });
		// and the category entry itself
		const entry = c.create.mock.calls.find(
			([rt, sp, sn]) => rt === 'content' && sp === '/categories' && sn === 'announcements'
		);
		expect(entry![3]).toMatchObject({
			payload: { schema_shortname: 'category', body: { tier: 'pubstaff' } }
		});
	});

	it('a step whose records already exist yields "exists" and creates nothing', async () => {
		c.getEntry.mockImplementation(async (rt: string, sp: string) =>
			rt === 'folder' && sp === '/c'
				? { shortname: 'x', payload: { body: { content_resource_types: ['folder'] } } }
				: {
						shortname: 'x',
						payload: { body: { member_tags: normalizeSettings({} as never).member_tags } }
					}
		);
		for (const id of ['space', 'folders', 'settings', 'categories', 'profile']) {
			expect(await step(id).run()).toBe('exists');
		}
		expect(c.create).not.toHaveBeenCalled();
	});

	it('space: creates the space when it is missing', async () => {
		expect(await step('space').run()).toBe('created');
		expect(c.create).toHaveBeenCalledWith('space', '/', 'montada', expect.any(Object), {
			space: 'montada'
		});
	});

	it('folders: settings, categories, c, the eight tiers, profiles, notifications, reports, reads, follows, saved, prefs, badges, groups, people', async () => {
		expect(await step('folders').run()).toBe('created');
		expect(created()).toEqual(
			expect.arrayContaining([
				'folder /reads',
				'folder /follows',
				'folder /saved',
				'folder /prefs',
				'folder /settings',
				'folder /categories',
				'folder /c',
				'folder /c/pub',
				'folder /c/pubreply',
				'folder /c/pubstaff',
				'folder /c/mem',
				'folder /c/memreply',
				'folder /c/memstaff',
				'folder /c/staff',
				'folder /c/priv',
				'folder /profiles',
				'folder /notifications',
				'folder /reports',
				'folder /badges',
				'folder /groups',
				'folder /people'
			])
		);
	});

	it('folders: the tier folders accept only folders (no content at /c/<tier> itself)', async () => {
		await step('folders').run();
		const tiers = c.create.mock.calls.filter(([rt, sp]) => rt === 'folder' && sp === '/c');
		expect(tiers.map(([, , sn]) => sn)).toEqual([
			'pub',
			'pubreply',
			'pubstaff',
			'mem',
			'memreply',
			'memstaff',
			'staff',
			'priv'
		]);
		for (const [, , , attrs] of tiers)
			expect(attrs).toMatchObject({ payload: { body: { content_resource_types: ['folder'] } } });
	});

	it('folders: an existing tier folder without that policy gets it ("updated")', async () => {
		c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) =>
			rt === 'folder' && sp === '/c' && sn === 'mem'
				? { shortname: sn }
				: {
						shortname: sn,
						payload: {
							body: rt === 'folder' && sp === '/c' ? { content_resource_types: ['folder'] } : {}
						}
					}
		);
		expect(await step('folders').run()).toBe('updated');
		expect(c.create).not.toHaveBeenCalled();
		expect(c.update).toHaveBeenCalledTimes(1);
		expect(c.update).toHaveBeenCalledWith(
			'folder',
			'/c',
			'mem',
			expect.objectContaining({
				payload: { content_type: 'json', body: { content_resource_types: ['folder'] } }
			}),
			{ space: 'montada' }
		);
	});

	it('schemas: the fixed schemas plus one thread schema per post type', async () => {
		expect(await step('schemas').run()).toBe('created');
		const names = c.create.mock.calls.filter(([rt]) => rt === 'schema').map(([, , sn]) => sn);
		expect(names.sort()).toEqual(
			[
				'forum_settings',
				'category',
				'reply',
				'profile',
				'notification',
				'report',
				'read_record',
				'follow_record',
				'saved_record',
				'mute_list',
				'follow_status',
				'badge',
				'member_group',
				'person',
				'badges_status',
				'mod_log',
				'mod_note',
				'suspension',
				'thread_discussion',
				'thread_question',
				'thread_announcement'
			].sort()
		);
	});

	it('permissions and roles: created in management from the permission model', async () => {
		expect(await step('permissions').run()).toBe('created');
		expect(await step('roles').run()).toBe('created');
		const perms = c.create.mock.calls.filter(([rt]) => rt === 'permission');
		expect(perms.map(([, , sn]) => sn)).toEqual(
			buildPermissions('montada').map((p) => p.shortname)
		);
		for (const [, sp, , , opts] of perms) {
			expect(sp).toBe('/permissions');
			expect(opts).toEqual({ space: 'management' });
		}
		const roles = c.create.mock.calls.filter(([rt]) => rt === 'role');
		expect(roles.map(([, , sn]) => sn)).toEqual(buildRoles('montada').map((r) => r.shortname));
	});

	it('roles: the member role follows the stored approval queue setting (an update never turns it off)', async () => {
		const settings = defaultSettings({ name: { en: 'M' }, locale: 'en', preset: 'ocean' });
		settings.features.review_new = true;
		expect(await step('roles', input({ settings })).run()).toBe('created');
		const member = c.create.mock.calls.find(
			([rt, , sn]) => rt === 'role' && sn === 'montada_member'
		)!;
		expect((member[3] as { permissions: string[] }).permissions).not.toContain(
			'montada_member_post'
		);
		expect(
			c.create.mock.calls.some(([rt, , sn]) => rt === 'role' && sn === 'montada_trusted')
		).toBe(true);
		c.create.mockClear();
		expect(await step('roles').run()).toBe('created');
		const open = c.create.mock.calls.find(
			([rt, , sn]) => rt === 'role' && sn === 'montada_member'
		)!;
		expect((open[3] as { permissions: string[] }).permissions).toContain('montada_member_post');
	});

	it('roles: an installed forum’s stored queue setting wins over the input (a re-run, dev:seed)', async () => {
		const stored = (on: boolean) =>
			c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) =>
				rt === 'content' && sp === '/settings' && sn === 'forum'
					? { payload: { body: { features: { review_new: on } } } }
					: null
			);
		const memberPerms = () =>
			(
				c.create.mock.calls.find(([rt, , sn]) => rt === 'role' && sn === 'montada_member')![3] as {
					permissions: string[];
				}
			).permissions;
		// the input (defaults) says off, the stored settings say on: the queue stays on
		stored(true);
		await step('roles').run();
		expect(memberPerms()).not.toContain('montada_member_post');
		// an unfinished turn-on (its setting saved first) does not take the grants off yet
		c.create.mockClear();
		c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) =>
			rt === 'content' && sp === '/settings' && sn === 'forum'
				? { payload: { body: { features: { review_new: true, review_applying: 'on' } } } }
				: null
		);
		await step('roles').run();
		expect(memberPerms()).toContain('montada_member_post');
		// and the other way round
		c.create.mockClear();
		stored(false);
		const settings = defaultSettings({ name: { en: 'M' }, locale: 'en', preset: 'ocean' });
		settings.features.review_new = true;
		await step('roles', input({ settings })).run();
		expect(memberPerms()).toContain('montada_member_post');
	});

	it('permissions: newcomers wait with the forum’s own post types (member_pending)', async () => {
		const settings = defaultSettings({ name: { en: 'M' }, locale: 'en', preset: 'ocean' });
		settings.post_types = settings.post_types.filter((pt) => pt.key === 'question');
		await step('permissions', input({ settings })).run();
		const pending = c.create.mock.calls.find(
			([rt, , sn]) => rt === 'permission' && sn === 'montada_member_pending'
		)!;
		expect((pending[3] as { allowed_fields_values: unknown }).allowed_fields_values).toEqual({
			'payload.schema_shortname': ['thread_question', 'reply']
		});
	});

	it('roles: writes the custom roles marker, then the reply levels one, after every role', async () => {
		expect(await step('roles').run()).toBe('created');
		const writes = c.create.mock.calls.map(([rt, sp, sn]) => `${rt} ${sp}/${sn}`);
		expect(writes.slice(-2)).toEqual([
			'content /settings/custom_roles_ready',
			'content /settings/reply_levels_ready'
		]);
		expect(writes.filter((w) => w.startsWith('role ')).length).toBe(buildRoles('montada').length);
		const [, , , attrs, opts] = c.create.mock.calls.at(-1)!;
		expect(opts).toEqual({ space: 'montada' });
		expect(attrs).toMatchObject({ is_active: true });
		// no step before it writes the marker (the update's first step makes /c/priv)
		c.create.mockClear();
		for (const id of ['space', 'folders', 'schemas', 'reports', 'permissions'])
			await step(id).run();
		expect(created()).not.toContain('content /settings/custom_roles_ready');
		expect(created()).not.toContain('content /settings/reply_levels_ready');
	});

	it('roles: a failing role write leaves the marker unwritten', async () => {
		c.create.mockImplementation(async (rt: string) => {
			if (rt === 'role') throw new Error('refused');
			return {};
		});
		await expect(step('roles').run()).rejects.toThrow('refused');
		expect(c.create.mock.calls.some(([rt]) => rt === 'content')).toBe(false);
	});

	it('permissions: an existing grant that differs is rewritten ("updated")', async () => {
		const defs = buildPermissions('montada');
		c.getEntry.mockImplementation(async (_rt: string, _sp: string, sn: string) => {
			const d = defs.find((p) => p.shortname === sn)!;
			// dmart strips empty lists from responses; a stale grant lacks a restricted field
			return sn === 'montada_member_own'
				? { ...d, is_active: true, restricted_fields: ['payload.body.pinned'] }
				: { ...d, is_active: true, conditions: d.conditions.length ? d.conditions : undefined };
		});
		expect(await step('permissions').run()).toBe('updated');
		expect(c.update).toHaveBeenCalledTimes(1);
		expect(c.update.mock.calls[0][2]).toBe('montada_member_own');
		expect(c.create).not.toHaveBeenCalled();
	});

	it('schemas: a stored reply schema without parent is rewritten ("updated")', async () => {
		const properties: Record<string, unknown> = { ...replySchema.properties };
		delete properties.parent;
		const stale = { ...replySchema, properties };
		// every other fixed schema is stored as the code has it: first run the step on an empty
		// space to learn the bodies it writes, then serve them back
		await step('schemas').run();
		const written = new Map(
			c.create.mock.calls
				.filter(([rt]) => rt === 'schema')
				.map(([, , sn, attrs]) => [sn, attrs.payload.body])
		);
		c.create.mockClear();
		c.getEntry.mockImplementation(async (_rt: string, _sp: string, sn: string) => ({
			shortname: sn,
			payload: { body: sn === 'reply' ? stale : written.get(sn) }
		}));
		expect(await step('schemas').run()).toBe('updated');
		expect(c.update).toHaveBeenCalledTimes(1);
		expect(c.update.mock.calls[0][2]).toBe('reply');
		expect(c.update.mock.calls[0][3].payload.body).toEqual(replySchema);
		expect(c.create).not.toHaveBeenCalled();
	});

	it('roles: an existing role with a stale permission list is brought in line ("updated")', async () => {
		const roles = buildRoles('montada');
		c.getEntry.mockImplementation(async (_rt: string, _sp: string, sn: string) => {
			const r = roles.find((x) => x.shortname === sn)!;
			// the member role as an older install wrote it: without branding_read
			return sn === 'montada_member'
				? {
						...r,
						is_active: true,
						permissions: r.permissions.filter((p) => p !== 'montada_branding_read')
					}
				: { ...r, is_active: true };
		});
		expect(await step('roles').run()).toBe('updated');
		expect(c.create).not.toHaveBeenCalled();
		expect(c.update).toHaveBeenCalledTimes(1);
		expect(c.update).toHaveBeenCalledWith(
			'role',
			'/roles',
			'montada_member',
			{
				permissions: roles.find((r) => r.shortname === 'montada_member')!.permissions,
				grantable_by: ['montada_admin']
			},
			{ space: 'management' }
		);
	});

	it('roles: stale grantable_by is brought in line too; matching roles are left alone', async () => {
		const roles = buildRoles('montada');
		c.getEntry.mockImplementation(async (_rt: string, _sp: string, sn: string) => {
			const r = roles.find((x) => x.shortname === sn)!;
			return sn === 'montada_admin' ? { ...r, grantable_by: [] } : { ...r };
		});
		expect(await step('roles').run()).toBe('updated');
		expect(c.update.mock.calls.map(([, , sn]) => sn)).toEqual(['montada_admin']);
	});

	it('anonymous_roles: keeps existing roles, adds branding and public, sets public active', async () => {
		c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) => {
			if (rt === 'user' && sn === 'anonymous') return { shortname: 'anonymous', roles: ['world'] };
			if (rt === 'role' && sn === 'montada_public') return { shortname: sn, is_active: true };
			return null;
		});
		expect(await step('anonymous_roles').run()).toBe('updated');
		expect(c.update).toHaveBeenCalledWith(
			'user',
			'/users',
			'anonymous',
			{ roles: ['world', 'montada_branding', 'montada_public'] },
			{ space: 'management' }
		);
		// the public role is already active and login is not required: no role write
		expect(c.update.mock.calls.filter(([rt]) => rt === 'role')).toHaveLength(0);
	});

	it('anonymous_roles: require_login_to_read switches the public role off', async () => {
		const i = input();
		i.settings.access.require_login_to_read = true;
		c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) => {
			if (rt === 'user')
				return { shortname: sn, roles: ['world', 'montada_branding', 'montada_public'] };
			if (rt === 'role') return { shortname: sn, is_active: true };
			return null;
		});
		expect(await step('anonymous_roles', i).run()).toBe('updated');
		expect(c.update).toHaveBeenCalledTimes(1);
		expect(c.update).toHaveBeenCalledWith(
			'role',
			'/roles',
			'montada_public',
			{ is_active: false },
			{ space: 'management' }
		);
	});

	it('anonymous_roles: the stored settings win over the input (re-run of a members-only forum)', async () => {
		const stored = defaultSettings({ name: { en: 'M' }, locale: 'en', preset: 'ocean' });
		stored.access.require_login_to_read = true;
		for (const publicActive of [false, true]) {
			c.update.mockReset();
			c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) => {
				if (rt === 'user')
					return { shortname: sn, roles: ['world', 'montada_branding', 'montada_public'] };
				if (rt === 'role') return { shortname: sn, is_active: publicActive };
				if (rt === 'content' && sp === '/settings' && sn === 'forum')
					return { shortname: sn, payload: { body: stored } };
				return null;
			});
			// the input says "public" (require_login_to_read: false), as dev:seed always does
			await step('anonymous_roles').run();
			const roleWrites = c.update.mock.calls.filter(([rt]) => rt === 'role');
			if (publicActive) {
				expect(roleWrites).toEqual([
					['role', '/roles', 'montada_public', { is_active: false }, { space: 'management' }]
				]);
			} else {
				expect(roleWrites).toEqual([]);
			}
		}
	});

	it('anonymous_roles: without stored settings (first install) the input decides', async () => {
		const i = input();
		i.settings.access.require_login_to_read = true;
		c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) => {
			if (rt === 'user') return { shortname: sn, roles: ['world'] };
			if (rt === 'role') return { shortname: sn, is_active: true };
			return null;
		});
		await step('anonymous_roles', i).run();
		expect(c.update).toHaveBeenCalledWith(
			'role',
			'/roles',
			'montada_public',
			{ is_active: false },
			{ space: 'management' }
		);
	});

	it('categories: an installed category is never touched (no resurrected folder at its old tier)', async () => {
		// general was moved to `mem` by an admin; the input still says `pub`
		c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) =>
			rt === 'content' && sp === '/categories' && sn === 'general'
				? { shortname: sn, payload: { body: { ...starterCategories()[0], tier: 'mem' } } }
				: null
		);
		await step('categories').run();
		expect(created()).not.toContain('folder /c/pub/general');
		expect(created()).not.toContain('content /categories/general');
		expect(created()).toContain('content /categories/qa');
	});

	it('categories: the folder is made before the entry, so an entry means a finished category', async () => {
		await step('categories').run();
		const order = created();
		for (const k of ['general', 'announcements', 'qa']) {
			const folder = order.findIndex((x) => x.startsWith('folder ') && x.endsWith(`/${k}`));
			const entry = order.indexOf(`content /categories/${k}`);
			expect(folder).toBeGreaterThanOrEqual(0);
			expect(folder).toBeLessThan(entry);
		}
	});

	it('anonymous_roles: nothing to change yields "exists"', async () => {
		c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) =>
			rt === 'user'
				? { shortname: sn, roles: ['world', 'montada_branding', 'montada_public'] }
				: { shortname: sn, is_active: true }
		);
		expect(await step('anonymous_roles').run()).toBe('exists');
		expect(c.update).not.toHaveBeenCalled();
	});

	it('settings and profile: written with their schemas', async () => {
		expect(await step('settings').run()).toBe('created');
		expect(await step('profile').run()).toBe('created');
		expect(c.create).toHaveBeenCalledWith(
			'content',
			'/settings',
			'forum',
			expect.objectContaining({
				payload: expect.objectContaining({ schema_shortname: 'forum_settings' })
			}),
			{ space: 'montada' }
		);
		expect(c.create).toHaveBeenCalledWith(
			'content',
			'/profiles/boss',
			'profile',
			expect.objectContaining({
				payload: expect.objectContaining({
					schema_shortname: 'profile',
					body: expect.objectContaining({ displayname: 'The Boss' })
				})
			}),
			{ space: 'montada' }
		);
	});

	describe('notifier', () => {
		const NOTIFIER = 'montada_notifier';
		const userCalls = (f: typeof c.create) => f.mock.calls.filter(([rt]) => rt === 'user');

		it('creates the bot account with the notifier role and no password', async () => {
			expect(await step('notifier').run()).toBe('created');
			expect(c.getEntry).toHaveBeenCalledWith('user', '/users', NOTIFIER, { space: 'management' });
			expect(userCalls(c.create)).toEqual([
				[
					'user',
					'/users',
					NOTIFIER,
					{ is_active: true, type: 'bot', roles: [NOTIFIER] },
					{ space: 'management' }
				]
			]);
		});

		it('an existing bot holding exactly that role is left alone ("exists")', async () => {
			c.getEntry.mockResolvedValue({ shortname: NOTIFIER, type: 'bot', roles: [NOTIFIER] });
			expect(await step('notifier').run()).toBe('exists');
			expect(c.create).not.toHaveBeenCalled();
			expect(c.update).not.toHaveBeenCalled();
		});

		it('an existing bot with other roles is brought back to that role alone ("updated")', async () => {
			for (const roles of [undefined, ['world'], [NOTIFIER, 'montada_admin']]) {
				c.update.mockReset();
				c.getEntry.mockResolvedValue({ shortname: NOTIFIER, type: 'bot', roles });
				expect(await step('notifier').run()).toBe('updated');
				expect(c.update.mock.calls).toEqual([
					['user', '/users', NOTIFIER, { roles: [NOTIFIER] }, { space: 'management' }]
				]);
			}
			expect(c.create).not.toHaveBeenCalled();
		});

		it('refuses to adopt an account of that name that is not a bot (a squatted sign-up)', async () => {
			for (const type of ['web', 'mobile', 'admin', undefined]) {
				c.getEntry.mockResolvedValue({ shortname: NOTIFIER, type, roles: ['montada_member'] });
				await expect(step('notifier').run()).rejects.toThrow(/montada_notifier.*not a bot/);
			}
			expect(c.create).not.toHaveBeenCalled();
			expect(c.update).not.toHaveBeenCalled();
		});
	});

	describe('settings: v1’s untouched default theme becomes Daftar', () => {
		/**
		 * Frozen: the theme v1's installer stored (model/defaults.ts before Daftar). The ocean preset,
		 * its 18 colors, 0.5rem and Inter, with no highlight or success token and no reading font.
		 * Never build it from today's OCEAN_THEME.
		 */
		const V1_THEME = Object.freeze({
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
		});
		const storedWith = (theme: object) => {
			const body = { ...input().settings, name: { en: 'Old forum' }, theme };
			c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) =>
				rt === 'content' && sp === '/settings' && sn === 'forum'
					? { shortname: sn, payload: { content_type: 'json', body } }
					: null
			);
			return body;
		};

		it('switches the stored theme to the Daftar preset and fonts, keeping the rest', async () => {
			const body = storedWith(structuredClone(V1_THEME));
			expect(await step('settings').run()).toBe('updated');
			expect(c.create).not.toHaveBeenCalled();
			expect(c.update.mock.calls).toEqual([
				[
					'content',
					'/settings',
					'forum',
					{
						payload: {
							content_type: 'json',
							schema_shortname: 'forum_settings',
							body: { ...body, theme: themeFromPreset('daftar') }
						}
					},
					{ space: 'montada' }
				]
			]);
			expect(themeFromPreset('daftar')).toMatchObject({
				preset: 'daftar',
				font: 'noto-sans',
				readingFont: 'daftar-serif'
			});
		});

		it('keeps an Ocean theme saved by Daftar-era code (picked in the wizard or the editor)', async () => {
			// every Daftar-era save writes a reading font (and the new tokens): a choice, not v1's default
			for (const theme of [
				themeFromPreset('ocean'),
				{ ...structuredClone(V1_THEME), readingFont: 'daftar-serif' }
			]) {
				storedWith(theme);
				expect(await step('settings').run()).toBe('exists');
			}
			expect(c.update).not.toHaveBeenCalled();
		});

		it('keeps any theme an admin customised (its gaps are normalizeSettings’ job)', async () => {
			const v1 = structuredClone(V1_THEME);
			for (const theme of [
				{ ...v1, light: { ...v1.light, primary: '#123456' } },
				{ ...v1, dark: { ...v1.dark, primary: '#123456' } },
				{ ...v1, font: 'cairo' },
				{ ...v1, radius: 1 },
				{ ...v1, preset: 'sand' },
				{ ...v1, light: { ...v1.light, success: '#15803d' } },
				{ ...themeFromPreset('ocean'), readingFont: 'ui' },
				themeFromPreset('forest'),
				themeFromPreset('daftar')
			]) {
				storedWith(theme);
				expect(await step('settings').run(), JSON.stringify(theme).slice(0, 80)).toBe('exists');
			}
			expect(c.update).not.toHaveBeenCalled();
			expect(c.create).not.toHaveBeenCalled();
		});
	});

	it('profile: without profileFor there is nothing to do', async () => {
		expect(await step('profile', input({ profileFor: undefined })).run()).toBe('exists');
		expect(c.create).not.toHaveBeenCalled();
	});
});

describe('runInstall', () => {
	it('reports running then the result of each step, in order', async () => {
		c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) =>
			rt === 'user' && sn === 'anonymous'
				? { shortname: sn, roles: ['world'] }
				: rt === 'role'
					? { shortname: sn }
					: null
		);
		const events: string[] = [];
		await runInstall(input(), (id, state) => events.push(`${id}:${state}`));
		expect(events[0]).toBe('space:running');
		expect(events[1]).toBe('space:created');
		expect(events).toContain('notifier:created');
		expect(events.filter((e) => e.endsWith(':running'))).toHaveLength(17);
		expect(events.at(-1)).toMatch(/^directory:/);
	});

	it('stops at the first failing step and reports it', async () => {
		c.create.mockImplementation(async (rt: string) => {
			if (rt === 'schema') throw new Error('boom');
			return {};
		});
		const events: [string, string, Error | undefined][] = [];
		await expect(
			runInstall(input(), (id, state, err) => events.push([id, state, err]))
		).rejects.toThrow('boom');
		expect(events.at(-1)?.[0]).toBe('schemas');
		expect(events.at(-1)?.[1]).toBe('failed');
		expect(events.at(-1)?.[2]?.message).toBe('boom');
		expect(events.some(([id]) => id === 'permissions')).toBe(false);
	});

	it('a failing reports step stops the run before permissions', async () => {
		c.query.mockImplementation(async (q: { subpath: string }) => {
			if (q.subpath === '/reports') throw new Error('no reports');
			return { records: [], total: 0 };
		});
		const events: [string, string][] = [];
		await expect(runInstall(input(), (id, state) => events.push([id, state]))).rejects.toThrow(
			'no reports'
		);
		expect(events.at(-1)).toEqual(['reports', 'failed']);
		expect(events.some(([id]) => id === 'permissions')).toBe(false);
		expect(c.create.mock.calls.some(([rt]) => rt === 'permission')).toBe(false);
	});

	it('reports: fills missing fields, converges private to the category tier, leaves matching reports untouched', async () => {
		const cat = (key: string, tier: string) => ({
			shortname: key,
			resource_type: 'content',
			attributes: { payload: { body: { ...starterCategories()[0], key, tier } } }
		});
		const report = (shortname: string, subpath: string, extra: object = {}) => ({
			shortname,
			resource_type: 'content',
			attributes: {
				payload: {
					body: { target: { subpath, shortname: 't' }, reason: 'spam', status: 'open', ...extra }
				}
			}
		});
		const rows = [
			report('old', '/c/pub/a'),
			report('stale', '/c/pub/f', { category: 'f', private: false }),
			report('fine', '/c/pub/a', { category: 'a', private: false }),
			report('junk', '/profiles/x'),
			// a deleted category's report, its key since reused by the shared category `a`
			report('gone', '/c/priv/a', { category: '~a', private: true }),
			// filed while `a` was on its way into priv: the path rule keeps it private
			report('moving', '/c/priv/a/t', { category: 'a', private: true })
		];
		c.query.mockImplementation(async (q: { subpath: string; offset?: number }) => {
			if (q.subpath === '/categories')
				return { records: [cat('a', 'pub'), cat('f', 'priv')], total: 2 };
			return { records: q.offset ? [] : rows, total: rows.length };
		});
		expect(await step('reports').run()).toBe('updated');
		const bodies = Object.fromEntries(
			c.update.mock.calls.map(([rt, sp, sn, attrs, opts]) => {
				expect([rt, sp, opts]).toEqual(['content', '/reports', { space: 'montada' }]);
				return [sn, attrs.payload.body];
			})
		);
		expect(Object.keys(bodies).sort()).toEqual(['junk', 'old', 'stale']);
		expect(bodies.old).toMatchObject({ category: 'a', private: false, reason: 'spam' });
		expect(bodies.stale).toMatchObject({ category: 'f', private: true });
		expect(bodies.junk).toMatchObject({ category: '', private: true });
	});

	it('reports: a report backfilled with no category is left alone when dmart leaves out its empty category', async () => {
		// stored { category: '', private: true }; dmart 1.7.14 and later return it without the ''
		const junk = {
			shortname: 'junk',
			resource_type: 'content',
			attributes: {
				payload: {
					body: {
						target: { subpath: '/profiles/x', shortname: 't' },
						reason: 'spam',
						private: true
					}
				}
			}
		};
		c.query.mockImplementation(async (q: { subpath: string; offset?: number }) =>
			q.subpath === '/categories' || q.offset
				? { records: [], total: 0 }
				: { records: [junk], total: 1 }
		);
		expect(await step('reports').run()).toBe('exists');
		expect(c.update).not.toHaveBeenCalled();
	});

	it('reports: a forum whose reports already match reads as exists', async () => {
		c.query.mockResolvedValue({ records: [], total: 0 });
		expect(await step('reports').run()).toBe('exists');
		expect(c.update).not.toHaveBeenCalled();
	});
});

describe('isInstalled', () => {
	it('is true when the settings entry is readable', async () => {
		c.getEntry.mockResolvedValue({ shortname: 'forum' });
		expect(await isInstalled('montada')).toBe(true);
		expect(c.getEntry).toHaveBeenCalledWith('content', '/settings', 'forum', { space: 'montada' });
	});
	it('is false when it is not', async () => {
		c.getEntry.mockResolvedValue(null);
		expect(await isInstalled('montada')).toBe(false);
	});
});

describe('the directory step', () => {
	const prof = (user: string, tags?: string[]) => ({
		resource_type: 'content',
		shortname: 'profile',
		subpath: `/profiles/${user}`,
		attributes: { ...(tags ? { tags } : {}) }
	});
	const acct = (shortname: string, roles: string[], is_active = true) => ({
		resource_type: 'user',
		shortname,
		subpath: '/users',
		attributes: { is_active, roles }
	});
	const serve = (profiles: unknown[], users: ReturnType<typeof acct>[]) =>
		c.query.mockImplementation(
			async (q: { subpath: string; filter_shortnames?: string[] }, o?: { space?: string }) => {
				if (q.subpath === '/profiles' && o?.space === 'montada')
					return { records: profiles, total: profiles.length };
				if (q.subpath === '/users' && o?.space === 'management') {
					const hit = users.filter((u) => q.filter_shortnames?.includes(u.shortname));
					return { records: hit, total: hit.length };
				}
				return { records: [], total: 0 };
			}
		);
	const tagWrites = () =>
		c.update.mock.calls
			.filter(([rt, , sn]) => rt === 'content' && sn === 'profile')
			.map(([, sp, , attrs, o]) => [sp, (attrs as { tags: string[] }).tags, o]);

	it('unlists the banned, the gone and the accounts with no forum role, and relists a member', async () => {
		serve(
			[
				prof('carol'),
				prof('dmart'),
				prof('banned1', ['x']),
				prof('gone1'),
				prof('back1', ['unlisted', 'x']),
				prof('susp1'),
				// not a member's profile: another record in the folder
				{ ...prof('carol'), shortname: 'presence' },
				{ ...prof('carol'), subpath: '/profiles/carol/deeper' }
			],
			[
				acct('carol', ['montada_member']),
				acct('dmart', ['super_admin']),
				acct('banned1', ['montada_member'], false),
				acct('back1', ['montada_member', 'montada_moderator']),
				acct('susp1', ['montada_suspended'])
			]
		);
		expect(await step('directory').run()).toBe('updated');
		expect(tagWrites()).toEqual([
			['/profiles/dmart', ['unlisted'], { space: 'montada' }],
			['/profiles/banned1', ['x', 'unlisted'], { space: 'montada' }],
			['/profiles/gone1', ['unlisted'], { space: 'montada' }],
			['/profiles/back1', ['x'], { space: 'montada' }]
		]);
		// one users query for the profiles' accounts, in the management space
		const usersQ = c.query.mock.calls.filter(
			([q]) => (q as { subpath: string }).subpath === '/users'
		);
		expect(usersQ).toHaveLength(1);
		expect((usersQ[0][0] as { filter_shortnames: string[] }).filter_shortnames.sort()).toEqual([
			'back1',
			'banned1',
			'carol',
			'dmart',
			'gone1',
			'susp1'
		]);
	});

	it('writes nothing when every profile already says so', async () => {
		serve(
			[prof('carol'), prof('dmart', ['unlisted'])],
			[acct('carol', ['montada_member']), acct('dmart', ['super_admin'])]
		);
		expect(await step('directory').run()).toBe('exists');
		expect(c.update).not.toHaveBeenCalled();
	});

	it('refuses to run as anyone but a global admin, before reading or writing', async () => {
		c.isGlobalAdmin.mockResolvedValue(false);
		await expect(step('directory').run()).rejects.toThrow(/global admin/);
		expect(c.query).not.toHaveBeenCalled();
		expect(c.update).not.toHaveBeenCalled();
	});

	it('reads every page of profiles', async () => {
		const many = Array.from({ length: 501 }, (_, i) => prof(`m${i}`));
		c.query.mockImplementation(
			async (q: { subpath: string; offset?: number; filter_shortnames?: string[] }) => {
				if (q.subpath === '/profiles') {
					const page = many.slice(q.offset ?? 0, (q.offset ?? 0) + 500);
					return { records: page, total: many.length };
				}
				const hit = (q.filter_shortnames ?? []).map((u) => acct(u, ['montada_member']));
				return { records: hit, total: hit.length };
			}
		);
		expect(await step('directory').run()).toBe('exists');
		const offsets = c.query.mock.calls
			.filter(([q]) => (q as { subpath: string }).subpath === '/profiles')
			.map(([q]) => (q as { offset: number }).offset);
		expect(offsets).toEqual([0, 500]);
		const names = c.query.mock.calls
			.filter(([q]) => (q as { subpath: string }).subpath === '/users')
			.flatMap(([q]) => (q as { filter_shortnames: string[] }).filter_shortnames);
		expect(names).toHaveLength(501);
	});
});
