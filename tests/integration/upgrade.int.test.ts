/* eslint-disable @typescript-eslint/no-explicit-any */
// Review C1: a forum installed by v1 (before Daftar) converges through the wizard's Update step
// (runInstall with updateInput: the stored settings, no categories). Starts from a fresh `ittest`,
// turns it back into what v1 left (grants, roles, folders, schemas, no notifier, v1 settings), then
// updates it as the dmart global admin.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setFollow } from '$lib/forum/follows';
import { fetchReads } from '$lib/forum/reads';
import { fetchMutes, saveMutes } from '$lib/forum/mutes';
import { savedKeys, setSaved } from '$lib/forum/saved';
import { needsForumUpdate } from '$lib/forum/upgrade';
import { toThread } from '$lib/model/mappers';
import { notifierAccount } from '$lib/model/names';
import { threadKey } from '$lib/model/paths';
import {
	ADMIN_SUBPATHS,
	buildPermissions,
	buildRoles,
	rolesForForumRole
} from '$lib/model/permissions';
import { previewsSchema } from '$lib/model/schemas';
import { runInstall, updateInput } from '$lib/setup/installer';
import { themeFromPreset } from '$lib/theme/presets';
import { SPACE, content, freshForum, list, mk, req, thread, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

const MGMT = 'management';
const NOTIFIER = notifierAccount(SPACE);
/** The grants Daftar (spec §7, §8), saved posts and mutes added: v1 had none of them. */
const DAFTAR_PERMISSIONS = [
	'member_reads',
	'member_follows',
	'member_saved',
	'member_prefs',
	'notifier_follows',
	'notifier_notify',
	'notifier_read'
].map((p) => `${SPACE}_${p}`);

/** Frozen: the theme v1's installer stored (as installer.int.test.ts has it). */
const V1_THEME = {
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

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let carol: U;

const ok = (res: { status?: string; error?: unknown }, what: string) =>
	expect(res.status, `${what}: ${JSON.stringify(res.error)}`).toBe('success');

async function storedSettings(): Promise<Record<string, any>> {
	return (await api(admin).entry(`content/${SPACE}/settings/forum`)).payload.body;
}

/** Turns the fresh forum into what v1's installer left behind. */
async function downgradeToV1(): Promise<void> {
	// grants and roles: no reads/follows/notifier grants, the forum admin's grant over the whole space
	for (const p of DAFTAR_PERMISSIONS)
		ok(await req(admin, 'delete', 'permission', 'permissions', p, {}, MGMT), p);
	const wide = await req(
		admin,
		'update',
		'permission',
		'permissions',
		`${SPACE}_admin_space`,
		{ subpaths: { [SPACE]: ['__all_subpaths__'] } },
		MGMT
	);
	ok(wide, 'admin_space');
	for (const r of buildRoles(SPACE)) {
		if (r.shortname === NOTIFIER) continue;
		const v1 = r.permissions.filter((p) => !DAFTAR_PERMISSIONS.includes(p));
		ok(
			await req(admin, 'update', 'role', 'roles', r.shortname, { permissions: v1 }, MGMT),
			r.shortname
		);
	}
	ok(await req(admin, 'delete', 'user', 'users', NOTIFIER, {}, MGMT), 'notifier bot');
	ok(await req(admin, 'delete', 'role', 'roles', NOTIFIER, {}, MGMT), 'notifier role');
	// folders and schemas Daftar, saved posts and mutes added
	for (const f of ['reads', 'follows', 'saved', 'prefs'])
		ok(await req(admin, 'delete', 'folder', '/', f), f);
	for (const s of ['read_record', 'follow_record', 'saved_record', 'mute_list', 'follow_status'])
		ok(await req(admin, 'delete', 'schema', 'schema', s), s);
	// phone notifications (round 2): the devices schema and its marker
	ok(await req(admin, 'delete', 'schema', 'schema', 'push_devices'), 'push_devices');
	ok(await req(admin, 'delete', 'content', 'settings', 'push_ready'), 'push_ready');
	// notification settings (round 3): their schema and marker
	ok(await req(admin, 'delete', 'schema', 'schema', 'notify_prefs'), 'notify_prefs');
	ok(await req(admin, 'delete', 'content', 'settings', 'notify_prefs_ready'), 'notify_prefs_ready');
	// link previews (round 3): their marker, and a thread schema without the field (delete and
	// create: an update would deep-merge)
	ok(await req(admin, 'delete', 'content', 'settings', 'previews_ready'), 'previews_ready');
	const discussion = (await api(admin).entry(`schema/${SPACE}/schema/thread_discussion`)).payload
		.body;
	const withoutPreviews = { ...discussion, properties: { ...discussion.properties } };
	delete withoutPreviews.properties.previews;
	ok(await req(admin, 'delete', 'schema', 'schema', 'thread_discussion'), 'thread_discussion');
	ok(
		await mk(admin, 'schema', 'schema', 'thread_discussion', {
			payload: { content_type: 'json', schema_shortname: 'meta_schema', body: withoutPreviews }
		}),
		'thread_discussion without previews'
	);
	// v1's settings body: its default theme, no follow_alerts flag (delete and create: an update
	// would deep-merge)
	const body = await storedSettings();
	const features = { ...body.features };
	delete features.follow_alerts;
	ok(await req(admin, 'delete', 'content', 'settings', 'forum'), 'settings');
	ok(
		await mk(
			admin,
			'content',
			'settings',
			'forum',
			content('forum_settings', { ...body, features, theme: V1_THEME })
		),
		'v1 settings'
	);
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	carol = await registerUser('itupgc');
	await grantRoles(carol.shortname, rolesForForumRole(SPACE, 'member'));
	await downgradeToV1();
}, 180_000);

afterAll(async () => {
	if (carol) await req(admin, 'delete', 'user', 'users', carol.shortname, {}, MGMT);
});

describe('updating a v1 forum (review C1)', () => {
	it('before the update, a member’s read marks, follows, saves and mutes are refused as "needs an update"', async () => {
		const short = await thread(carol.token, 'pub', 'general', 'v1 era thread');
		const rec = (await list(admin, '/c/pub/general', true)).find((r) => r.shortname === short);
		const t = toThread(rec);
		useClient(carol.token);
		const read = await fetchReads(carol.shortname, ['0123456789abcdef0123456789abcdef']).then(
			() => null,
			(e: unknown) => e
		);
		const follow = await setFollow(carol.shortname, t, 'following').then(
			() => null,
			(e: unknown) => e
		);
		const save = await setSaved(carol.shortname, t, true).then(
			() => null,
			(e: unknown) => e
		);
		const mute = await saveMutes(carol.shortname, { members: ['x'], categories: [] }, false).then(
			() => null,
			(e: unknown) => e
		);
		// the follow, save and mute writes are refused; the read query may come back empty or refused
		expect(needsForumUpdate(follow), String(follow)).toBe(true);
		expect(needsForumUpdate(save), String(save)).toBe(true);
		expect(needsForumUpdate(mute), String(mute)).toBe(true);
		// the lists' read of the member's mutes is quiet: none, not an error
		expect(await fetchMutes(carol.shortname)).toMatchObject({
			exists: false,
			list: { members: [], categories: [] }
		});
		// the bookmark toggles' read of the member's saved keys is quiet: empty, not an error
		expect((await savedKeys(carol.shortname)).size).toBe(0);
		if (read !== null) expect(needsForumUpdate(read), String(read)).toBe(true);
	});

	it('the Update step converges it: grants, roles, folders, schemas, notifier, theme', async () => {
		useClient(admin);
		const before = await storedSettings();
		const cats = (await list(admin, '/categories', true)).map((r) => r.shortname).sort();
		const states = new Map<string, string>();
		await runInstall(await updateInput(SPACE), (id, state) => {
			if (state !== 'running') states.set(id, state);
		});
		expect(states.get('folders')).toBe('created');
		expect(states.get('schemas')).toBe('created');
		expect(states.get('permissions')).toBe('created');
		expect(states.get('roles')).toBe('created'); // the notifier's role is new, the rest updated
		expect(states.get('notifier')).toBe('created');
		expect(states.get('settings')).toBe('updated');
		expect(states.get('categories')).toBe('exists');

		const a = api(admin);
		for (const p of buildPermissions(SPACE)) {
			const got = await a.entry(`permission/${MGMT}/permissions/${p.shortname}`);
			expect(got.shortname, p.shortname).toBe(p.shortname);
			expect(got.subpaths, p.shortname).toEqual(p.subpaths);
		}
		expect((await a.entry(`permission/${MGMT}/permissions/${SPACE}_admin_space`)).subpaths).toEqual(
			{ [SPACE]: [...ADMIN_SUBPATHS] }
		);
		for (const r of buildRoles(SPACE))
			expect((await a.entry(`role/${MGMT}/roles/${r.shortname}`)).permissions, r.shortname).toEqual(
				r.permissions
			);
		expect(await a.entry(`user/${MGMT}/users/${NOTIFIER}`)).toMatchObject({
			type: 'bot',
			roles: [NOTIFIER]
		});
		for (const f of ['reads', 'follows', 'saved', 'prefs'])
			expect((await a.entry(`folder/${SPACE}/__root__/${f}`)).shortname).toBe(f);
		for (const s of ['read_record', 'follow_record', 'saved_record', 'mute_list', 'follow_status'])
			expect((await a.entry(`schema/${SPACE}/schema/${s}`)).shortname).toBe(s);
		expect(states.get('push')).toBe('created');
		expect((await a.entry(`schema/${SPACE}/schema/push_devices`)).shortname).toBe('push_devices');
		expect((await a.entry(`content/${SPACE}/settings/push_ready`)).shortname).toBe('push_ready');
		expect(states.get('notify_prefs')).toBe('created');
		expect((await a.entry(`schema/${SPACE}/schema/notify_prefs`)).shortname).toBe('notify_prefs');
		expect((await a.entry(`content/${SPACE}/settings/notify_prefs_ready`)).shortname).toBe(
			'notify_prefs_ready'
		);
		expect(states.get('previews')).toBe('created');
		expect((await a.entry(`content/${SPACE}/settings/previews_ready`)).shortname).toBe(
			'previews_ready'
		);
		expect(
			(await a.entry(`schema/${SPACE}/schema/reply`)).payload.body.properties.previews
		).toEqual(previewsSchema);
		// the thread schema that lacked it has it again, the rest kept
		const discussion = (await a.entry(`schema/${SPACE}/schema/thread_discussion`)).payload.body;
		expect(discussion.properties.previews).toEqual(previewsSchema);
		expect(discussion.properties.title).toEqual({ type: 'string' });

		// the settings are the forum's own, with v1's untouched theme switched to Daftar
		const after = await storedSettings();
		expect(after.theme).toEqual(themeFromPreset('daftar'));
		expect({ ...after, theme: null }).toEqual({ ...before, theme: null });
		// no category made or dropped
		expect((await list(admin, '/categories', true)).map((r) => r.shortname).sort()).toEqual(cats);

		// and a second run is quiet
		const again = new Map<string, string>();
		await runInstall(await updateInput(SPACE), (id, state) => {
			if (state !== 'running') again.set(id, state);
		});
		for (const [id, state] of again) expect({ id, state }).toEqual({ id, state: 'exists' });
	});

	it('after the update, the member’s read marks, follows, saves and mutes work', async () => {
		const short = await thread(carol.token, 'pub', 'general', 'after the update');
		const rec = (await list(admin, '/c/pub/general', true)).find((r) => r.shortname === short);
		const t = toThread(rec);
		useClient(carol.token);
		await setFollow(carol.shortname, t, 'following');
		expect((await fetchReads(carol.shortname, ['0123456789abcdef0123456789abcdef'])).size).toBe(0);
		await setSaved(carol.shortname, t, true);
		expect([...(await savedKeys(carol.shortname))]).toEqual([threadKey(t)]);
		await saveMutes(carol.shortname, { members: ['x'], categories: [] }, false);
		expect((await fetchMutes(carol.shortname)).list.members).toEqual(['x']);
	});
});
