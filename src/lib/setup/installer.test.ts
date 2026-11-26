import { MEMBER_PAYLOAD_TYPES } from '$lib/model/payloadTypes';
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
import { autoCloseThreadProps } from '$lib/model/autoClose';
import {
	buildThreadSchema,
	categorySchema,
	eventSchema,
	previewsSchema,
	replySchema,
	scheduleSchemaProps
} from '$lib/model/schemas';
import { buildPermissions, buildRoles } from '$lib/model/permissions';
import { duplicateSchemaProps } from '$lib/model/duplicates';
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
	it('returns the steps in order, each with a label key', () => {
		const steps = installSteps(input());
		expect(steps.map((s) => s.id)).toEqual([
			// forum basics
			'space',
			'folders',
			'schemas',
			'reports',
			// roles and access
			'permissions',
			'roles',
			'anonymous_roles',
			'notifier',
			'jobs',
			// settings and pages
			'settings',
			'announcement',
			'pages',
			'ranks',
			'seo',
			// moderation
			'modlog',
			'suspensions',
			'queue',
			'duplicates',
			'staff_replies',
			'automod',
			'slow_mode',
			'auto_close',
			// threads and posts
			'events',
			'templates',
			'wiki',
			'scheduled',
			'attachments',
			'series',
			'previews',
			// notifications and invites
			'follow_topics',
			'search_alerts',
			'notify_prefs',
			'push',
			'invites',
			// categories and members
			'categories',
			'profile',
			'directory'
		]);
		for (const s of steps) expect(s.labelKey).toMatch(/\S/);
		expect(steps.find((s) => s.id === 'slow_mode')?.labelKey).toBe('slowmode.install_step');
		expect(steps.find((s) => s.id === 'automod')?.labelKey).toBe('automod.install_step');
		expect(steps.find((s) => s.id === 'push')?.labelKey).toBe('push.install_step');
		expect(steps.find((s) => s.id === 'search_alerts')?.labelKey).toBe('searchalerts.install_step');
		expect(steps.find((s) => s.id === 'notify_prefs')?.labelKey).toBe('notifyprefs.install_step');
		// a feature's step is named in its own message area
		expect(steps.find((s) => s.id === 'announcement')?.labelKey).toBe('announcement.install_step');
		expect(steps.find((s) => s.id === 'events')?.labelKey).toBe('events.install_step');
		expect(steps.find((s) => s.id === 'templates')?.labelKey).toBe('templates.install_step');
		expect(steps.find((s) => s.id === 'pages')?.labelKey).toBe('sitepages.install_step');
		expect(steps.find((s) => s.id === 'ranks')?.labelKey).toBe('ranks.install_step');
		expect(steps.find((s) => s.id === 'follow_topics')?.labelKey).toBe('followtopics.install_step');
		expect(steps.find((s) => s.id === 'invites')?.labelKey).toBe('invites.install_step');
		expect(steps.find((s) => s.id === 'attachments')?.labelKey).toBe('attachfiles.install_step');
		expect(steps.find((s) => s.id === 'duplicates')?.labelKey).toBe('duplicates.install_step');
		expect(steps.find((s) => s.id === 'staff_replies')?.labelKey).toBe('savedreplies.install_step');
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

	describe('wiki', () => {
		const thread = (withWiki: boolean) => {
			const body = buildThreadSchema({
				key: 'discussion',
				label: {},
				icon: '',
				qa: false,
				fields: []
			}) as { properties: Record<string, unknown> };
			if (!withWiki) delete body.properties.wiki;
			return { shortname: 'thread_discussion', payload: { body } };
		};

		it('is named in its own message area', () => {
			expect(step('wiki').labelKey).toBe('wiki.install_step');
		});

		it('on an older forum: adds the flag to every thread schema, keeping the rest, then the marker', async () => {
			c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) =>
				sn === 'wiki_ready' ? null : rt === 'schema' ? thread(false) : null
			);
			expect(await step('wiki').run()).toBe('created');
			const writes = c.update.mock.calls.filter(([rt]) => rt === 'schema');
			expect(writes.length).toBe(input().settings.post_types.length);
			expect(writes[0][3].payload.body.properties.wiki).toEqual({ type: 'boolean' });
			expect(writes[0][3].payload.body.properties.title).toEqual({ type: 'string' });
			expect(created()).toEqual(['content /settings/wiki_ready']);
			const order = [...c.update.mock.invocationCallOrder, ...c.create.mock.invocationCallOrder];
			expect(Math.max(...order)).toBe(c.create.mock.invocationCallOrder[0]);
		});

		it('leaves a schema that has the flag, and does nothing once its marker is there', async () => {
			c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) =>
				sn === 'wiki_ready' ? null : rt === 'schema' ? thread(true) : null
			);
			await step('wiki').run();
			expect(c.update).not.toHaveBeenCalled();
			c.create.mockClear();
			c.getEntry.mockImplementation(async (_rt: string, _sp: string, sn: string) =>
				sn === 'wiki_ready' ? { shortname: sn } : thread(false)
			);
			expect(await step('wiki').run()).toBe('exists');
			expect(c.update).not.toHaveBeenCalled();
			expect(c.create).not.toHaveBeenCalled();
		});
	});

	describe('attachments', () => {
		it('writes its marker once (the schemas step made the settings schema take files)', async () => {
			c.getEntry.mockResolvedValue(null);
			expect(await step('attachments').run()).toBe('created');
			expect(created()).toEqual(['content /settings/attachments_ready']);
			c.create.mockClear();
			c.getEntry.mockImplementation(async (_rt: string, _sp: string, sn: string) =>
				sn === 'attachments_ready' ? { shortname: sn } : null
			);
			expect(await step('attachments').run()).toBe('exists');
			expect(c.create).not.toHaveBeenCalled();
		});
	});

	describe('auto_close', () => {
		const thread = (withMark: boolean) => {
			const body = buildThreadSchema({
				key: 'discussion',
				label: {},
				icon: '',
				qa: false,
				fields: []
			}) as { properties: Record<string, unknown> };
			if (!withMark) for (const k of Object.keys(autoCloseThreadProps)) delete body.properties[k];
			return { shortname: 'thread_discussion', payload: { body } };
		};

		it('is named in its own message area; categories take the setting with the fixed schemas', () => {
			expect(step('auto_close').labelKey).toBe('autoclose.install_step');
			expect(categorySchema.properties.auto_close_days).toEqual({
				type: ['integer', 'null'],
				enum: [7, 14, 30, 60, 90, 180, 365, null]
			});
		});

		it('on an older forum: adds the mark to every thread schema, then the marker', async () => {
			c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) =>
				sn === 'auto_close_ready' ? null : rt === 'schema' ? thread(false) : null
			);
			expect(await step('auto_close').run()).toBe('created');
			const schemaWrites = c.update.mock.calls.filter(([rt]) => rt === 'schema');
			expect(schemaWrites.length).toBe(input().settings.post_types.length);
			const props = schemaWrites[0][3].payload.body.properties;
			for (const [k, v] of Object.entries(autoCloseThreadProps)) expect(props[k]).toEqual(v);
			// the rest of the schema is kept
			expect(props.title).toEqual({ type: 'string' });
			expect(props.publish_at).toEqual(scheduleSchemaProps.publish_at);
			expect(created()).toEqual(['content /settings/auto_close_ready']);
			const order = [...c.update.mock.invocationCallOrder, ...c.create.mock.invocationCallOrder];
			expect(Math.max(...order)).toBe(c.create.mock.invocationCallOrder[0]);
		});

		it('schemas that have it are left alone; once the marker is there, nothing is touched', async () => {
			c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) =>
				sn === 'auto_close_ready' ? null : rt === 'schema' ? thread(true) : null
			);
			await step('auto_close').run();
			expect(c.update).not.toHaveBeenCalled();
			c.create.mockClear();
			c.getEntry.mockImplementation(async (_rt: string, _sp: string, sn: string) =>
				sn === 'auto_close_ready' ? { shortname: sn } : thread(false)
			);
			expect(await step('auto_close').run()).toBe('exists');
			expect(c.update).not.toHaveBeenCalled();
			expect(c.create).not.toHaveBeenCalled();
		});
	});

	describe('previews', () => {
		const thread = (withPreviews: boolean) => {
			const body = buildThreadSchema({
				key: 'discussion',
				label: {},
				icon: '',
				qa: false,
				fields: []
			}) as { properties: Record<string, unknown> };
			if (!withPreviews) delete body.properties.previews;
			return { shortname: 'thread_discussion', payload: { body } };
		};

		it('is named in its own message area', () => {
			expect(step('previews').labelKey).toBe('linkpreviews.install_step');
		});

		it('on an older forum: adds previews to every thread schema, then the marker', async () => {
			c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) =>
				sn === 'previews_ready' ? null : rt === 'schema' ? thread(false) : null
			);
			expect(await step('previews').run()).toBe('created');
			const schemaWrites = c.update.mock.calls.filter(([rt]) => rt === 'schema');
			expect(schemaWrites.length).toBe(input().settings.post_types.length);
			const props = schemaWrites[0][3].payload.body.properties;
			expect(props.previews).toEqual(previewsSchema);
			// the rest of the schema is kept
			expect(props.title).toEqual({ type: 'string' });
			expect(props.event).toEqual(eventSchema);
			expect(created()).toEqual(['content /settings/previews_ready']);
			const order = [...c.update.mock.invocationCallOrder, ...c.create.mock.invocationCallOrder];
			expect(Math.max(...order)).toBe(c.create.mock.invocationCallOrder[0]);
		});

		it('schemas that have them are left alone; once the marker is there, nothing is touched', async () => {
			c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) =>
				sn === 'previews_ready' ? null : rt === 'schema' ? thread(true) : null
			);
			await step('previews').run();
			expect(c.update).not.toHaveBeenCalled();
			c.create.mockClear();
			c.getEntry.mockImplementation(async (_rt: string, _sp: string, sn: string) =>
				sn === 'previews_ready' ? { shortname: sn } : thread(false)
			);
			expect(await step('previews').run()).toBe('exists');
			expect(c.update).not.toHaveBeenCalled();
			expect(c.create).not.toHaveBeenCalled();
		});

		it('the reply schema and every thread schema the installer builds take previews', () => {
			expect(replySchema.properties.previews).toEqual(previewsSchema);
			for (const pt of input().settings.post_types)
				expect(
					(buildThreadSchema(pt) as { properties: Record<string, unknown> }).properties.previews
				).toEqual(previewsSchema);
		});
	});

	describe('scheduled', () => {
		const thread = (withSchedule: boolean) => {
			const body = buildThreadSchema({
				key: 'discussion',
				label: {},
				icon: '',
				qa: false,
				fields: []
			}) as { properties: Record<string, unknown> };
			if (!withSchedule)
				for (const k of Object.keys(scheduleSchemaProps)) delete body.properties[k];
			return { shortname: 'thread_discussion', payload: { body } };
		};

		it('is named in its own message area, as is the jobs account', () => {
			expect(step('scheduled').labelKey).toBe('scheduled.install_step');
			expect(step('jobs').labelKey).toBe('scheduled.install_jobs');
		});

		it('on an older forum: adds the publish fields to every thread schema, then the marker', async () => {
			c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) =>
				sn === 'scheduled_ready' ? null : rt === 'schema' ? thread(false) : null
			);
			expect(await step('scheduled').run()).toBe('created');
			const schemaWrites = c.update.mock.calls.filter(([rt]) => rt === 'schema');
			expect(schemaWrites.length).toBe(input().settings.post_types.length);
			const props = schemaWrites[0][3].payload.body.properties;
			for (const [k, v] of Object.entries(scheduleSchemaProps)) expect(props[k]).toEqual(v);
			// the rest of the schema is kept
			expect(props.title).toEqual({ type: 'string' });
			expect(props.event).toEqual(eventSchema);
			expect(created()).toEqual(['content /settings/scheduled_ready']);
			const order = [...c.update.mock.invocationCallOrder, ...c.create.mock.invocationCallOrder];
			expect(Math.max(...order)).toBe(c.create.mock.invocationCallOrder[0]);
		});

		it('schemas that have them are left alone; once the marker is there, nothing is touched', async () => {
			c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) =>
				sn === 'scheduled_ready' ? null : rt === 'schema' ? thread(true) : null
			);
			await step('scheduled').run();
			expect(c.update).not.toHaveBeenCalled();
			c.create.mockClear();
			c.getEntry.mockImplementation(async (_rt: string, _sp: string, sn: string) =>
				sn === 'scheduled_ready' ? { shortname: sn } : thread(false)
			);
			expect(await step('scheduled').run()).toBe('exists');
			expect(c.update).not.toHaveBeenCalled();
			expect(c.create).not.toHaveBeenCalled();
		});

		it('every thread schema the installer builds takes the publish fields', () => {
			for (const pt of input().settings.post_types) {
				const s = buildThreadSchema(pt) as { properties: Record<string, unknown> };
				for (const k of ['publish_at', 'publish_failed', 'publish_error'])
					expect(s.properties[k], `${pt.key}.${k}`).toBeDefined();
			}
		});

		it('jobs: a bot account holding the forum admin role and its own, made without a password', async () => {
			expect(await step('jobs').run()).toBe('created');
			expect(c.create.mock.calls.filter(([rt]) => rt === 'user')).toEqual([
				[
					'user',
					'/users',
					'montada_jobs',
					{ is_active: true, type: 'bot', roles: ['montada_admin', 'montada_jobs'] },
					{ space: 'management' }
				]
			]);
			c.create.mockClear();
			c.getEntry.mockResolvedValue({
				shortname: 'montada_jobs',
				type: 'bot',
				roles: ['montada_admin', 'montada_jobs']
			});
			expect(await step('jobs').run()).toBe('exists');
			c.getEntry.mockResolvedValue({ shortname: 'montada_jobs', type: 'bot', roles: ['world'] });
			expect(await step('jobs').run()).toBe('updated');
			expect(c.update.mock.calls).toEqual([
				[
					'user',
					'/users',
					'montada_jobs',
					{ roles: ['montada_admin', 'montada_jobs'] },
					{ space: 'management' }
				]
			]);
		});

		it('jobs: never adopts an account of that name that is not a bot (a squatted sign-up)', async () => {
			for (const type of ['web', 'admin', undefined]) {
				c.getEntry.mockResolvedValue({
					shortname: 'montada_jobs',
					type,
					roles: ['montada_member']
				});
				await expect(step('jobs').run()).rejects.toThrow(/montada_jobs.*not a bot/);
			}
			expect(c.create).not.toHaveBeenCalled();
			expect(c.update).not.toHaveBeenCalled();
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

	it('templates: writes its marker once, after the schemas step gave categories a starting text', async () => {
		const ids = installSteps(input()).map((s) => s.id);
		expect(ids.indexOf('templates')).toBeGreaterThan(ids.indexOf('schemas'));
		expect(await step('templates').run()).toBe('created');
		expect(c.create).toHaveBeenCalledWith(
			'content',
			'/settings',
			'templates_ready',
			expect.objectContaining({ is_active: true }),
			{ space: 'montada' }
		);
		c.getEntry.mockResolvedValue({ shortname: 'templates_ready' });
		c.create.mockClear();
		expect(await step('templates').run()).toBe('exists');
		expect(c.create).not.toHaveBeenCalled();
	});

	it('ranks: writes its marker once, after the schemas step gave the settings a ladder', async () => {
		const ids = installSteps(input()).map((s) => s.id);
		expect(ids.indexOf('ranks')).toBeGreaterThan(ids.indexOf('schemas'));
		expect(await step('ranks').run()).toBe('created');
		expect(c.create).toHaveBeenCalledWith(
			'content',
			'/settings',
			'ranks_ready',
			expect.objectContaining({ is_active: true }),
			{ space: 'montada' }
		);
		c.getEntry.mockResolvedValue({ shortname: 'ranks_ready' });
		c.create.mockClear();
		expect(await step('ranks').run()).toBe('exists');
		expect(c.create).not.toHaveBeenCalled();
	});

	it('follow_topics: writes its marker once, after the schemas step', async () => {
		const ids = installSteps(input()).map((s) => s.id);
		expect(ids.indexOf('follow_topics')).toBeGreaterThan(ids.indexOf('schemas'));
		expect(await step('follow_topics').run()).toBe('created');
		expect(c.create).toHaveBeenCalledWith(
			'content',
			'/settings',
			'follow_topics_ready',
			expect.objectContaining({ is_active: true }),
			{ space: 'montada' }
		);
		c.getEntry.mockResolvedValue({ shortname: 'follow_topics_ready' });
		c.create.mockClear();
		expect(await step('follow_topics').run()).toBe('exists');
		expect(c.create).not.toHaveBeenCalled();
	});

	it('schemas: follow records take a category or a tag; notifications take follow_thread', async () => {
		await step('schemas').run();
		const body = (name: string) =>
			c.create.mock.calls.find(
				([rt, sp, sn]) => rt === 'schema' && sp === '/schema' && sn === name
			)?.[3].payload.body;
		const follow = body('follow_record');
		expect(follow.properties.kind.enum).toEqual(['thread', 'category', 'tag', 'search']);
		expect(follow.properties.target).toMatchObject({ type: 'string', maxLength: 64 });
		expect(follow.required).toEqual(['state', 'since']);
		const note = body('notification');
		expect(note.properties.kind.enum).toContain('follow_thread');
		expect(note.properties.via.enum).toEqual(['category', 'tag']);
	});

	it('search_alerts: writes its marker once, after the schemas step', async () => {
		const ids = installSteps(input()).map((s) => s.id);
		expect(ids.indexOf('search_alerts')).toBeGreaterThan(ids.indexOf('schemas'));
		expect(await step('search_alerts').run()).toBe('created');
		expect(c.create).toHaveBeenCalledWith(
			'content',
			'/settings',
			'search_alerts_ready',
			expect.objectContaining({ is_active: true }),
			{ space: 'montada' }
		);
		c.getEntry.mockResolvedValue({ shortname: 'search_alerts_ready' });
		c.create.mockClear();
		expect(await step('search_alerts').run()).toBe('exists');
		expect(c.create).not.toHaveBeenCalled();
	});

	it('schemas: follow records take a saved search; notifications take follow_search', async () => {
		await step('schemas').run();
		const body = (name: string) =>
			c.create.mock.calls.find(
				([rt, sp, sn]) => rt === 'schema' && sp === '/schema' && sn === name
			)?.[3].payload.body;
		const follow = body('follow_record');
		expect(follow.properties.query).toEqual({ type: 'string', minLength: 1, maxLength: 100 });
		expect(follow.properties.category).toEqual({ type: 'string', pattern: '^[a-z0-9_]{1,64}$' });
		expect(follow.properties.tag).toMatchObject({ type: 'string', maxLength: 64 });
		const note = body('notification');
		expect(note.properties.kind.enum).toContain('follow_search');
		expect(note.properties.query).toEqual({ type: 'string', maxLength: 100 });
	});

	it("push: writes its marker once, after the schemas step made the devices entry's schema", async () => {
		const ids = installSteps(input()).map((s) => s.id);
		expect(ids.indexOf('push')).toBeGreaterThan(ids.indexOf('schemas'));
		expect(await step('push').run()).toBe('created');
		expect(c.create).toHaveBeenCalledWith(
			'content',
			'/settings',
			'push_ready',
			expect.objectContaining({ is_active: true }),
			{ space: 'montada' }
		);
		c.getEntry.mockResolvedValue({ shortname: 'push_ready' });
		c.create.mockClear();
		expect(await step('push').run()).toBe('exists');
		expect(c.create).not.toHaveBeenCalled();
	});

	it("notify_prefs: writes its marker once, after the schemas step made the settings entry's schema", async () => {
		const ids = installSteps(input()).map((s) => s.id);
		expect(ids.indexOf('notify_prefs')).toBeGreaterThan(ids.indexOf('schemas'));
		expect(await step('notify_prefs').run()).toBe('created');
		expect(c.create).toHaveBeenCalledWith(
			'content',
			'/settings',
			'notify_prefs_ready',
			expect.objectContaining({ is_active: true }),
			{ space: 'montada' }
		);
		c.getEntry.mockResolvedValue({ shortname: 'notify_prefs_ready' });
		c.create.mockClear();
		expect(await step('notify_prefs').run()).toBe('exists');
		expect(c.create).not.toHaveBeenCalled();
	});

	it('schemas: a member switches alert groups off and keeps quiet hours as times and a zone', async () => {
		await step('schemas').run();
		const call = c.create.mock.calls.find(
			([rt, sp, sn]) => rt === 'schema' && sp === '/schema' && sn === 'notify_prefs'
		);
		const body = call?.[3].payload.body;
		expect(body.required).toEqual(['quiet']);
		expect(body.properties.off).toMatchObject({ type: 'array', maxItems: 32 });
		expect(body.properties.quiet.properties.from.pattern).toBe('^(?:[01][0-9]|2[0-3]):[0-5][0-9]$');
		expect(body.properties.quiet.required).toEqual(['on', 'from', 'to']);
	});

	it('schemas: a member keeps 10 phone notification devices at most', async () => {
		await step('schemas').run();
		const call = c.create.mock.calls.find(
			([rt, sp, sn]) => rt === 'schema' && sp === '/schema' && sn === 'push_devices'
		);
		const devices = call?.[3].payload.body.properties.devices;
		expect(devices.maxItems).toBe(10);
		expect(devices.items.required).toEqual(['endpoint', 'keys', 'created']);
	});

	it('invites: writes its marker once, after the folder, its schema, the grants and the notifier', async () => {
		const ids = installSteps(input()).map((s) => s.id);
		for (const before of ['folders', 'schemas', 'permissions', 'roles', 'notifier'])
			expect(ids.indexOf('invites')).toBeGreaterThan(ids.indexOf(before));
		expect(await step('invites').run()).toBe('created');
		expect(c.create).toHaveBeenCalledWith(
			'content',
			'/settings',
			'invites_ready',
			expect.objectContaining({ is_active: true }),
			{ space: 'montada' }
		);
		c.getEntry.mockResolvedValue({ shortname: 'invites_ready' });
		c.create.mockClear();
		expect(await step('invites').run()).toBe('exists');
		expect(c.create).not.toHaveBeenCalled();
	});

	it('series: writes its marker once, after the folder, its schema and the grants', async () => {
		const ids = installSteps(input()).map((s) => s.id);
		for (const before of ['folders', 'schemas', 'permissions', 'roles'])
			expect(ids.indexOf('series')).toBeGreaterThan(ids.indexOf(before));
		expect(step('series').labelKey).toBe('series.install_step');
		expect(await step('series').run()).toBe('created');
		expect(created()).toEqual(['content /settings/series_ready']);
		c.getEntry.mockResolvedValue({ shortname: 'series_ready' });
		c.create.mockClear();
		expect(await step('series').run()).toBe('exists');
		expect(c.create).not.toHaveBeenCalled();
	});

	it('folders and schemas: the /series folder and the series schema', async () => {
		await step('folders').run();
		expect(created()).toContain('folder /series');
		c.create.mockClear();
		await step('schemas').run();
		const call = c.create.mock.calls.find(
			([rt, sp, sn]) => rt === 'schema' && sp === '/schema' && sn === 'series'
		);
		const body = call?.[3].payload.body;
		expect(body).toMatchObject({ required: ['title', 'parts'], additionalProperties: false });
		expect(body.properties.title.maxLength).toBe(120);
		expect(body.properties.parts.maxItems).toBe(50);
		expect(body.properties.parts.items.required).toEqual(['category', 'shortname', 'uuid']);
	});

	it('folders and schemas: the /invites folder and the invite schema', async () => {
		await step('folders').run();
		expect(created()).toContain('folder /invites');
		c.create.mockClear();
		await step('schemas').run();
		const call = c.create.mock.calls.find(
			([rt, sp, sn]) => rt === 'schema' && sp === '/schema' && sn === 'invite'
		);
		expect(call?.[3].payload.body).toMatchObject({
			required: ['max_uses'],
			additionalProperties: false,
			properties: { max_uses: { type: 'integer', minimum: 1, maximum: 100 } }
		});
	});

	it('staff_replies: writes its marker once, after the folder, its schema and the grants', async () => {
		const ids = installSteps(input()).map((s) => s.id);
		for (const before of ['folders', 'schemas', 'permissions', 'roles'])
			expect(ids.indexOf('staff_replies')).toBeGreaterThan(ids.indexOf(before));
		expect(await step('staff_replies').run()).toBe('created');
		expect(c.create).toHaveBeenCalledWith(
			'content',
			'/settings',
			'staff_replies_ready',
			expect.objectContaining({ is_active: true }),
			{ space: 'montada' }
		);
		c.getEntry.mockResolvedValue({ shortname: 'staff_replies_ready' });
		c.create.mockClear();
		expect(await step('staff_replies').run()).toBe('exists');
		expect(c.create).not.toHaveBeenCalled();
	});

	it('staff_replies: a custom role with Moderate gets its saved replies grant before the marker', async () => {
		const role = (perms: string[]) => ({
			shortname: 'x',
			is_active: true,
			permissions: perms,
			grantable_by: ['montada_admin'],
			displayname: { en: 'Mods' }
		});
		c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) => {
			if (rt === 'role' && sn === 'montada_cr_rmoder001')
				return role(['montada_crp_rmoder001_read', 'montada_crp_rmoder001_mod']);
			if (rt === 'role' && sn === 'montada_cr_rstart001')
				return role(['montada_crp_rstart001_read', 'montada_crp_rstart001_start']);
			return null;
		});
		c.query.mockImplementation(async (q: { filter_types: string[] }) =>
			q.filter_types[0] === 'role'
				? {
						records: [{ shortname: 'montada_cr_rmoder001' }, { shortname: 'montada_cr_rstart001' }],
						total: 2
					}
				: { records: [], total: 0 }
		);
		expect(await step('staff_replies').run()).toBe('created');
		expect(created()).toEqual([
			'permission /permissions/montada_crp_rmoder001_replies',
			'content /settings/staff_replies_ready'
		]);
		const roles = c.update.mock.calls.filter(([rt]) => rt === 'role');
		expect(roles.map((r) => r[2])).toEqual(['montada_cr_rmoder001']);
		expect(roles[0][3]).toMatchObject({
			permissions: [
				'montada_crp_rmoder001_read',
				'montada_crp_rmoder001_mod',
				'montada_crp_rmoder001_replies'
			],
			grantable_by: ['montada_admin'],
			displayname: { en: 'Mods' }
		});
		expect(Math.max(...c.update.mock.invocationCallOrder)).toBeLessThan(
			c.create.mock.invocationCallOrder.at(-1)!
		);
	});

	it('staff_replies: on a space too long for custom roles, just the marker', async () => {
		const long = input({ space: `s${'x'.repeat(41)}` });
		expect(await step('staff_replies', long).run()).toBe('created');
		expect(created()).toEqual(['content /settings/staff_replies_ready']);
	});

	it('folders and schemas: the /staff_replies folder and the staff_reply schema', async () => {
		await step('folders').run();
		expect(created()).toContain('folder /staff_replies');
		c.create.mockClear();
		await step('schemas').run();
		const call = c.create.mock.calls.find(
			([rt, sp, sn]) => rt === 'schema' && sp === '/schema' && sn === 'staff_reply'
		);
		expect(call?.[3].payload.body).toMatchObject({
			required: ['title', 'body'],
			additionalProperties: false,
			properties: {
				title: { type: 'string', minLength: 1, maxLength: 120 },
				body: { type: 'string', minLength: 1, maxLength: 5000 }
			}
		});
	});

	it('schemas: the settings schema takes a ladder of 10 rungs at most', async () => {
		await step('schemas').run();
		const call = c.create.mock.calls.find(
			([rt, sp, sn]) => rt === 'schema' && sp === '/schema' && sn === 'forum_settings'
		);
		const ranks = call?.[3].payload.body.properties.ranks;
		expect(ranks.type).toEqual(['object', 'null']);
		expect(ranks.properties.ladder.maxItems).toBe(10);
	});

	it('schemas: the category schema takes a starting text of 4000 characters at most', async () => {
		await step('schemas').run();
		const call = c.create.mock.calls.find(
			([rt, sp, sn]) => rt === 'schema' && sp === '/schema' && sn === 'category'
		);
		expect(call?.[3].payload.body.properties.template).toEqual({
			type: ['string', 'null'],
			maxLength: 4000
		});
	});

	it('pages: writes its marker once (the schemas step made the pages schema), no pages entry', async () => {
		expect(await step('pages').run()).toBe('created');
		expect(created()).toEqual(['content /settings/pages_ready']);
		c.getEntry.mockResolvedValue({ shortname: 'pages_ready' });
		c.create.mockClear();
		expect(await step('pages').run()).toBe('exists');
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
				'seo_status',
				'mute_list',
				'follow_status',
				'badge',
				'member_group',
				'person',
				'badges_status',
				'mod_log',
				'mod_note',
				'suspension',
				'forum_pages',
				'push_devices',
				'notify_prefs',
				'invite',
				'series',
				'staff_reply',
				'automod',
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
			'payload.schema_shortname': ['thread_question', 'reply'],
			'payload.content_type': [...MEMBER_PAYLOAD_TYPES]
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

	describe('duplicates', () => {
		const thread = (withMark: boolean) => {
			const body = buildThreadSchema({
				key: 'discussion',
				label: {},
				icon: '',
				qa: false,
				fields: []
			}) as { properties: Record<string, unknown> };
			if (!withMark) for (const k of Object.keys(duplicateSchemaProps)) delete body.properties[k];
			return { shortname: 'thread_discussion', payload: { body } };
		};

		it('on an older forum: adds the mark’s keys to every thread schema, then the marker', async () => {
			c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) =>
				sn === 'duplicates_ready' ? null : rt === 'schema' ? thread(false) : null
			);
			expect(await step('duplicates').run()).toBe('created');
			const schemaWrites = c.update.mock.calls.filter(([rt]) => rt === 'schema');
			expect(schemaWrites.length).toBe(input().settings.post_types.length);
			const props = schemaWrites[0][3].payload.body.properties;
			for (const [k, v] of Object.entries(duplicateSchemaProps)) expect(props[k]).toEqual(v);
			// the rest of the schema is kept
			expect(props.title).toEqual({ type: 'string' });
			expect(props.event).toEqual(eventSchema);
			expect(props.publish_at).toEqual(scheduleSchemaProps.publish_at);
			expect(created()).toEqual(['content /settings/duplicates_ready']);
			const order = [...c.update.mock.invocationCallOrder, ...c.create.mock.invocationCallOrder];
			expect(Math.max(...order)).toBe(c.create.mock.invocationCallOrder[0]);
		});

		it('schemas that have them are left alone; once the marker is there, nothing is touched', async () => {
			c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) =>
				sn === 'duplicates_ready' ? null : rt === 'schema' ? thread(true) : null
			);
			await step('duplicates').run();
			expect(c.update).not.toHaveBeenCalled();
			c.create.mockClear();
			c.getEntry.mockImplementation(async (_rt: string, _sp: string, sn: string) =>
				sn === 'duplicates_ready' ? { shortname: sn } : thread(false)
			);
			expect(await step('duplicates').run()).toBe('exists');
			expect(c.update).not.toHaveBeenCalled();
			expect(c.create).not.toHaveBeenCalled();
		});

		it('on a space too long for custom roles, there are none to converge', async () => {
			c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) =>
				sn === 'duplicates_ready' ? null : rt === 'schema' ? thread(true) : null
			);
			const long = input({ space: `s${'x'.repeat(41)}` });
			expect(await step('duplicates', long).run()).toBe('created');
			expect(c.query.mock.calls.some(([q]) => q.filter_types?.[0] === 'permission')).toBe(false);
		});

		it('comes after the permissions, roles and schemas steps that bring the rest of it', () => {
			const ids = installSteps(input()).map((x) => x.id);
			for (const before of ['schemas', 'permissions', 'roles'])
				expect(ids.indexOf(before)).toBeLessThan(ids.indexOf('duplicates'));
		});

		it('before the marker: the custom roles refuse the keys, and every mark written so far goes', async () => {
			const old = ['payload.body.pinned', 'tags', 'acl'];
			const planted = new Map<string, Record<string, unknown>>([
				['c/pub/general/t1', { title: 'Mine', duplicate_of: { category: 'x' }, tags: ['a'] }],
				['pending/bob/general/t2', { title: 'Queued', duplicate_locked: true }]
			]);
			c.getEntry.mockImplementation(async (rt: string, _sp: string, sn: string) => {
				if (sn === 'duplicates_ready') return null;
				if (rt === 'schema') return thread(true);
				if (rt === 'permission')
					return {
						shortname: sn,
						subpaths: { montada: ['c/pub/general'] },
						resource_types: ['content'],
						actions: ['create'],
						conditions: [],
						restricted_fields: sn.endsWith('_read') ? [] : old,
						allowed_fields_values: { 'payload.schema_shortname': ['reply'] }
					};
				return null;
			});
			c.query.mockImplementation(async (q: { filter_types: string[]; search: string }) => {
				if (q.filter_types[0] === 'permission')
					return {
						records: [
							{ shortname: 'montada_crp_rabcd1234_reply' },
							{ shortname: 'montada_crp_rabcd1234_read' },
							{ shortname: 'montada_crp_bogus' }
						],
						total: 3
					};
				const field = q.search.slice(1, -2).replace('payload.body.', '');
				const records = [...planted]
					.filter(([, b]) => field in b)
					.map(([at, body]) => ({
						subpath: at.slice(0, at.lastIndexOf('/')),
						shortname: at.slice(at.lastIndexOf('/') + 1),
						attributes: {
							is_active: true,
							payload: { schema_shortname: 'thread_discussion', body }
						}
					}));
				return { records, total: records.length };
			});
			c.update.mockImplementation(
				async (
					rt: string,
					sp: string,
					sn: string,
					attrs: { payload: { body: Record<string, unknown> } }
				) => {
					// dmart's update drops a key sent as null (and keeps one left out)
					if (rt === 'content')
						planted.set(
							`${sp}/${sn}`,
							Object.fromEntries(
								Object.entries({ ...planted.get(`${sp}/${sn}`), ...attrs.payload.body }).filter(
									([, v]) => v !== null
								)
							)
						);
				}
			);
			expect(await step('duplicates').run()).toBe('created');
			const grants = c.update.mock.calls.filter(([rt]) => rt === 'permission');
			// the reply grant gets the keys, all else kept; the read grant limits nothing, as before
			expect(grants.map((g) => g[2])).toEqual(['montada_crp_rabcd1234_reply']);
			expect(grants[0][3].restricted_fields).toEqual(
				expect.arrayContaining(['payload.body.duplicate_of', 'payload.body.duplicate_locked'])
			);
			expect(grants[0][3]).toMatchObject({
				subpaths: { montada: ['c/pub/general'] },
				allowed_fields_values: { 'payload.schema_shortname': ['reply'] }
			});
			expect(grants[0][4]).toEqual({ space: 'management' });
			// the marks: gone, whatever their shape, the rest of the post kept
			expect(planted.get('c/pub/general/t1')).toEqual({ title: 'Mine', tags: ['a'] });
			expect(planted.get('pending/bob/general/t2')).toEqual({ title: 'Queued' });
			// all before the marker
			const marker = c.create.mock.invocationCallOrder[0];
			expect(Math.max(...c.update.mock.invocationCallOrder)).toBeLessThan(marker);
		});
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
		expect(events.filter((e) => e.endsWith(':running'))).toHaveLength(37);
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
