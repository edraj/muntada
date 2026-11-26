/* eslint-disable @typescript-eslint/no-explicit-any */
// Thread series (round 3), against the live dmart: the install makes the folder, the schema, the
// grants and the marker; a member makes a series of its own threads, which visitors and members
// read and a thread page finds with one query; nobody else writes it (another member can't
// create, update or delete there, a forum admin only deletes it); nothing is moved in; the schema
// keeps an entry to a title and 50 parts; a series naming someone else's thread never shows on it;
// a forum that requires sign-in hides series from visitors; and a forum from before series reads
// as "needs update", quietly, until "Update forum".
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	addToSeries,
	createSeries,
	deleteSeries,
	findSeries,
	listMySeries,
	probeSeries,
	resolveParts,
	saveSeries
} from '$lib/forum/series';
import { toThread } from '$lib/model/mappers';
import { SERIES_READY, seriesPath, threadKey } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import {
	SERIES_PARTS_MAX,
	partOf,
	seriesTag,
	seriesView,
	type Series,
	type SeriesPart
} from '$lib/model/series';
import { seriesSchema } from '$lib/model/schemas';
import type { Thread } from '$lib/model/types';
import { runInstall, updateInput } from '$lib/setup/installer';
import { SPACE, content, failure, freshForum, list, mk, req, thread, useClient } from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
const MGMT = 'management';
let admin: string;
let ann: U, bob: U, fa: U, mod: U, sam: U;
/** Ann's threads: two public ones and a members-only one. */
let a1: Thread, a2: Thread, a3: Thread;
/** Bob's public thread. */
let b1: Thread;
/** Ann's series of a1, a3, a2. */
let annSeries: Series;

const PUBLIC_SCOPES = ['/c/pub', '/c/pubreply', '/c/pubstaff'];
const MEMBER_SCOPES = [...PUBLIC_SCOPES, '/c/mem', '/c/memreply', '/c/memstaff'];

const ok = (res: any, what = '') =>
	expect(res.status, `${what}: ${JSON.stringify(res.error)}`).toBe('success');
const refused = (res: any, what = '') =>
	expect(res.status, `${what} should be refused: ${JSON.stringify(res)}`).toBe('failed');

async function user(prefix: string, role: 'member' | 'moderator' | 'admin' = 'member') {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, role));
	return u;
}

/** A thread `u` starts in `tier/cat`, as the app reads it. */
async function started(u: U, tier: 'pub' | 'mem', cat: string, title: string): Promise<Thread> {
	const name = await thread(u.token, tier, cat, title);
	const e = await api(admin).entry(`content/${SPACE}/c/${tier}/${cat}/${name}`);
	return toThread({
		resource_type: 'content',
		shortname: name,
		subpath: `/c/${tier}/${cat}`,
		uuid: e.uuid,
		attributes: e
	} as any);
}

/** The stored series entry, as the global admin reads it. */
const stored = (author: string, shortname: string) =>
	api(admin).entry(`content/${SPACE}/${seriesPath(author).slice(1)}/${shortname}`);

const seriesBody = (title: string, parts: SeriesPart[]) => content('series', { title, parts });

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[ann, bob, sam] = await Promise.all([user('itsea'), user('itseb'), user('itses')]);
	mod = await user('itsem', 'moderator');
	fa = await user('itsef', 'admin');
	// sam is suspended: the suspended role alone, in place of its forum roles
	await grantRoles(sam.shortname, [`${SPACE}_suspended`]);
	a1 = await started(ann, 'pub', 'general', 'Part one');
	a2 = await started(ann, 'pub', 'general', 'Part two');
	a3 = await started(ann, 'mem', 'lounge', 'Members part');
	b1 = await started(bob, 'pub', 'general', 'Bob thread');
}, 180_000);

afterAll(() => useClient(null));

describe('thread series', () => {
	it('the install makes the folder, the schema and the marker', async () => {
		expect((await api(admin).entry(`folder/${SPACE}/__root__/series`)).shortname).toBe('series');
		expect((await api(admin).entry(`schema/${SPACE}/schema/series`)).payload.body).toEqual(
			JSON.parse(JSON.stringify(seriesSchema))
		);
		expect((await api(admin).entry(`content/${SPACE}/settings/${SERIES_READY}`)).shortname).toBe(
			SERIES_READY
		);
		useClient(ann.token);
		expect(await probeSeries()).toBe('ready');
	});

	it('a member makes a series of its own threads: made untagged, then tagged by its update', async () => {
		useClient(ann.token);
		const made = await createSeries(ann.shortname, '  A guide   in parts ', a1);
		expect(made.title).toBe('A guide in parts');
		expect(await addToSeries(ann.shortname, made.shortname, a3)).toBe(true);
		expect(await addToSeries(ann.shortname, made.shortname, a2)).toBe(true);
		// again: already there, nothing changes
		expect(await addToSeries(ann.shortname, made.shortname, a2)).toBe(true);
		const e = await stored(ann.shortname, made.shortname);
		expect(e.owner_shortname).toBe(ann.shortname);
		expect(e.payload.body).toEqual({
			title: 'A guide in parts',
			parts: [partOf(a1), partOf(a3), partOf(a2)]
		});
		expect(e.tags).toEqual([a1, a3, a2].map((t) => seriesTag(threadKey(t))));
		const mine = await listMySeries(ann.shortname);
		expect(mine.map((s) => s.shortname)).toEqual([made.shortname]);
		annSeries = mine[0];
	});

	it('visitors and members read it, and the thread page finds it with one query', async () => {
		// the one query, as a visitor: the tag, in the folder of the thread's author
		const res = await api().query({
			space_name: SPACE,
			subpath: seriesPath(ann.shortname),
			exact_subpath: true,
			filter_schema_names: ['series'],
			search: `@tags:${seriesTag(threadKey(a2))}`,
			retrieve_json_payload: true
		});
		ok(res, 'visitor query');
		expect(res.records.map((r: any) => r.shortname)).toEqual([annSeries.shortname]);
		for (const token of [null, bob.token, sam.token, mod.token]) {
			useClient(token);
			const s = await findSeries(a2);
			expect(s?.shortname, String(token)).toBe(annSeries.shortname);
			expect(s?.title).toBe('A guide in parts');
		}
		// a thread in no series
		useClient(null);
		expect(await findSeries(b1)).toBeNull();
	});

	it('readers see only the parts they can read, numbered among them', async () => {
		useClient(null);
		const asVisitor = seriesView(annSeries, await resolveParts(annSeries, PUBLIC_SCOPES), a2);
		expect(asVisitor.parts.map((p) => [p.n, p.thread.shortname])).toEqual([
			[1, a1.shortname],
			[2, a2.shortname]
		]);
		expect(asVisitor.at).toBe(1);
		expect(asVisitor.prev?.shortname).toBe(a1.shortname);
		expect(asVisitor.next).toBeNull();
		useClient(bob.token);
		const asMember = seriesView(annSeries, await resolveParts(annSeries, MEMBER_SCOPES), a2);
		expect(asMember.parts.map((p) => p.thread.shortname)).toEqual([
			a1.shortname,
			a3.shortname,
			a2.shortname
		]);
		expect(asMember.at).toBe(2);
		expect(asMember.prev?.shortname).toBe(a3.shortname);
	});

	it('another member writes nothing in it: no create, update, patch or delete', async () => {
		const sp = seriesPath(ann.shortname).slice(1);
		refused(await mk(bob.token, 'content', sp, 'bobs', seriesBody('Mine', [partOf(b1)])), 'create');
		refused(
			await req(bob.token, 'update', 'content', sp, annSeries.shortname, seriesBody('Taken', [])),
			'update'
		);
		refused(
			await req(bob.token, 'patch', 'content', sp, annSeries.shortname, {
				payload: { content_type: 'json', body: { title: 'Taken' } }
			}),
			'patch'
		);
		refused(await req(bob.token, 'delete', 'content', sp, annSeries.shortname), 'delete');
		// a suspended member reads, but writes not even its own
		refused(
			await mk(
				sam.token,
				'content',
				seriesPath(sam.shortname).slice(1),
				'sams',
				seriesBody('S', [])
			),
			'suspended create'
		);
		expect((await stored(ann.shortname, annSeries.shortname)).payload.body.title).toBe(
			'A guide in parts'
		);
	});

	it('a member moves nothing into its series folder, and its create carries no tags', async () => {
		const sp = seriesPath(ann.shortname).slice(1);
		const mv = await req(ann.token, 'move', 'content', 'c/pub/general', a1.shortname, {
			src_subpath: 'c/pub/general',
			src_shortname: a1.shortname,
			dest_subpath: sp,
			dest_shortname: a1.shortname
		});
		refused(mv, 'move a thread in');
		expect((await api(admin).entry(`content/${SPACE}/c/pub/general/${a1.shortname}`)).uuid).toBe(
			a1.uuid
		);
		refused(
			await mk(ann.token, 'content', sp, 'tagged', {
				tags: [seriesTag(threadKey(a1))],
				...seriesBody('Tagged', [partOf(a1)])
			}),
			'create with tags'
		);
	});

	it('the entry is JSON of the series schema: a title of 120 at most, 50 parts at most', async () => {
		const sp = seriesPath(ann.shortname).slice(1);
		refused(
			await mk(ann.token, 'content', sp, 'other', content('saved_record', { post_subpath: '/x' })),
			'another schema'
		);
		refused(
			await mk(ann.token, 'content', sp, 'page', {
				payload: { content_type: 'html', body: '<script>alert(1)</script>' }
			}),
			'an html payload'
		);
		refused(await mk(ann.token, 'content', sp, 'long', seriesBody('x'.repeat(121), [])), 'title');
		const many = Array.from({ length: SERIES_PARTS_MAX + 1 }, (_, i) => ({
			...partOf(a1),
			shortname: `p${i}`
		}));
		refused(await mk(ann.token, 'content', sp, 'many', seriesBody('Many', many)), '51 parts');
		refused(
			await mk(
				ann.token,
				'content',
				sp,
				'extra',
				content('series', { title: 'X', parts: [], x: 1 })
			),
			'an unknown key'
		);
		useClient(ann.token);
		await expect(
			saveSeries(ann.shortname, annSeries.shortname, 'A guide in parts', many)
		).rejects.toThrow();
	});

	it('an update replaces the parts and their tags: a removed part is no longer found', async () => {
		useClient(ann.token);
		await saveSeries(ann.shortname, annSeries.shortname, 'A guide, renamed', [
			partOf(a2),
			partOf(a1)
		]);
		const e = await stored(ann.shortname, annSeries.shortname);
		expect(e.payload.body).toEqual({ title: 'A guide, renamed', parts: [partOf(a2), partOf(a1)] });
		expect(e.tags).toEqual([a2, a1].map((t) => seriesTag(threadKey(t))));
		useClient(null);
		expect(await findSeries(a3)).toBeNull();
		expect((await findSeries(a1))?.parts.map((p) => p.shortname)).toEqual([
			a2.shortname,
			a1.shortname
		]);
	});

	it('a series naming someone else’s thread never shows on it', async () => {
		// Bob's series names Ann's a1 (and is tagged with it): dmart can't refuse that
		useClient(bob.token);
		const bobs = await createSeries(bob.shortname, 'Borrowed', b1);
		await saveSeries(bob.shortname, bobs.shortname, 'Borrowed', [partOf(b1), partOf(a1)]);
		expect((await stored(bob.shortname, bobs.shortname)).tags).toContain(seriesTag(threadKey(a1)));
		useClient(null);
		// a1's page looks in Ann's folder only: it finds Ann's series, never Bob's
		expect((await findSeries(a1))?.shortname).toBe(annSeries.shortname);
		// on Bob's own thread, Ann's a1 is no part of his series
		const s = await findSeries(b1);
		expect(s?.shortname).toBe(bobs.shortname);
		const view = seriesView(s!, await resolveParts(s!, PUBLIC_SCOPES), b1);
		expect(view.parts.map((p) => p.thread.shortname)).toEqual([b1.shortname]);
		useClient(bob.token);
		await deleteSeries(bob.shortname, bobs.shortname);
		expect(await listMySeries(bob.shortname)).toEqual([]);
	});

	it('a forum that requires sign-in shows visitors no series', async () => {
		try {
			ok(
				await req(admin, 'update', 'role', 'roles', `${SPACE}_public`, { is_active: false }, MGMT),
				'require login'
			);
			expect(await list(undefined, seriesPath(ann.shortname), true)).toEqual([]);
			useClient(null);
			expect(await findSeries(a1)).toBeNull();
			useClient(bob.token);
			expect((await findSeries(a1))?.shortname).toBe(annSeries.shortname);
		} finally {
			await req(admin, 'update', 'role', 'roles', `${SPACE}_public`, { is_active: true }, MGMT);
		}
	});

	it('a forum admin deletes any series but edits none; a moderator does neither', async () => {
		const sp = seriesPath(ann.shortname).slice(1);
		refused(
			await req(fa.token, 'update', 'content', sp, annSeries.shortname, seriesBody('Admin', [])),
			'admin update'
		);
		refused(await req(mod.token, 'delete', 'content', sp, annSeries.shortname), 'moderator delete');
		useClient(fa.token);
		await deleteSeries(ann.shortname, annSeries.shortname);
		useClient(null);
		expect(await findSeries(a1)).toBeNull();
		expect(failure(await stored(ann.shortname, annSeries.shortname)).code).toBeDefined();
	});

	it('a forum from before series needs "Update forum": quiet for readers until then', async () => {
		// what an older install left: no folder, schema, grants or marker (no series yet: the
		// tests above deleted theirs)
		for (const [rt, sp, sn, space] of [
			['content', 'settings', SERIES_READY, SPACE],
			['folder', '/', 'series', SPACE],
			['schema', 'schema', 'series', SPACE],
			['permission', 'permissions', `${SPACE}_member_series`, MGMT],
			['permission', 'permissions', `${SPACE}_member_series_edit`, MGMT],
			['permission', 'permissions', `${SPACE}_admin_series`, MGMT]
		])
			ok(await req(admin, 'delete', rt, sp, sn, {}, space), sn);
		const pub = await api(admin).entry(`permission/${MGMT}/permissions/${SPACE}_public_read`);
		const without = pub.subpaths[SPACE].filter((p: string) => p !== 'series');
		ok(
			await req(
				admin,
				'update',
				'permission',
				'permissions',
				`${SPACE}_public_read`,
				{ subpaths: { [SPACE]: without } },
				MGMT
			),
			'public_read'
		);
		useClient(ann.token);
		expect(await probeSeries()).toBe('needs_update');
		await expect(createSeries(ann.shortname, 'Refused', a1)).rejects.toThrow();
		useClient(null);
		expect(await findSeries(a1)).toBeNull();
		useClient(bob.token);
		expect(await findSeries(a1)).toBeNull();

		useClient(admin);
		await runInstall(await updateInput(SPACE), () => {});
		useClient(ann.token);
		expect(await probeSeries()).toBe('ready');
		const again = await createSeries(ann.shortname, 'After', a1);
		useClient(null);
		expect((await findSeries(a1))?.shortname).toBe(again.shortname);
	});
});
