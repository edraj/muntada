/* eslint-disable @typescript-eslint/no-explicit-any */
// The back-office customize services (src/lib/forum/admin/*) against the dev dmart, run as a
// non-super forum admin (<space>_admin) in the throwaway ITTEST_SPACE (`ittest`).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});

import {
	PostTypesInUseError,
	createCategory,
	deleteCategory,
	findSplitMove,
	findUnfinishedMove,
	inspectCategory,
	saveCategoryEdit,
	updateCategory
} from '$lib/forum/admin/categoriesAdmin';
import { setLocked, setPinned } from '$lib/forum/admin/moderation';
import {
	deletePostType,
	permissiveThreadSchema,
	replacementBody,
	savePostType
} from '$lib/forum/admin/postTypesAdmin';
import { setRequireLogin, updateSettings, uploadBrandAsset } from '$lib/forum/admin/settingsAdmin';
import { isGlobalAdmin, openElevatedSession } from '$lib/dmart/client';
import { fetchCategories, fetchForumEntry } from '$lib/forum/settings';
import { toThread } from '$lib/model/mappers';
import { rolesForForumRole } from '$lib/model/permissions';
import { buildThreadSchema } from '$lib/model/schemas';
import type { Category, PostType } from '$lib/model/types';
import {
	SPACE,
	bodyOnly,
	content,
	freshForum,
	list,
	mk,
	req,
	thread,
	threadBody,
	useClient
} from './forum';
import { loadDevSecrets } from './env';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;

let admin: string;
let fa: U;
let member: U;
const everyone: string[] = [];

const asAdmin = (path: string) => api(admin).entry(path);
const names = (recs: any[]) => recs.map((r) => r.shortname);
const stored = async (key: string): Promise<Category> => {
	const c = (await fetchCategories()).find((x) => x.key === key);
	if (!c) throw new Error(`category ${key} not found`);
	return c;
};

const JOB: PostType = {
	key: 'job',
	label: { en: 'Job', ar: 'وظيفة' },
	icon: 'briefcase',
	qa: false,
	fields: [
		{ key: 'company', label: { en: 'Company' }, type: 'text', required: true },
		{
			key: 'kind',
			label: { en: 'Kind' },
			type: 'select',
			required: false,
			options: [
				{ value: 'full_time', label: { en: 'Full time' } },
				{ value: 'part_time', label: { en: 'Part time' } }
			]
		}
	]
};

const JOBS: Category = {
	key: 'jobs',
	name: { en: 'Jobs', ar: 'وظائف' },
	description: {},
	icon: 'briefcase',
	color: '#0369a1',
	order: 50,
	parent: null,
	post_types: ['discussion'],
	tier: 'mem'
};

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[fa, member] = await Promise.all([registerUser('itcfa'), registerUser('itcm')]);
	everyone.push(fa.shortname, member.shortname);
	await grantRoles(fa.shortname, rolesForForumRole(SPACE, 'admin'));
	await grantRoles(member.shortname, rolesForForumRole(SPACE, 'member'));
	useClient(fa.token);
}, 60_000);

afterAll(async () => {
	await req(admin, 'update', 'role', 'roles', `${SPACE}_public`, { is_active: true }, 'management');
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, 'management');
});

describe('categories, post types and tier moves (as the forum admin)', () => {
	let jobThread = '';

	it('createCategory writes the folder content policy and the entry', async () => {
		await createCategory(JOBS);
		const folder = await asAdmin(`folder/${SPACE}/c/mem/jobs`);
		expect(folder.payload?.body).toEqual({
			content_resource_types: ['content'],
			content_schema_shortnames: ['thread_discussion']
		});
		expect((await stored('jobs')).tier).toBe('mem');
	});

	it('savePostType adds "job" with its schema; the category then accepts Job threads', async () => {
		await savePostType(JOB);
		const schema = await asAdmin(`schema/${SPACE}/schema/thread_job`);
		expect(schema.payload?.schema_shortname).toBe('meta_schema');
		expect(schema.payload?.body?.properties?.fields?.required).toEqual(['company']);

		await updateCategory(await stored('jobs'), { ...JOBS, post_types: ['discussion', 'job'] });
		const folder = await asAdmin(`folder/${SPACE}/c/mem/jobs`);
		expect([...folder.payload.body.content_schema_shortnames].sort()).toEqual([
			'thread_discussion',
			'thread_job'
		]);

		const ok = await mk(
			member.token,
			'content',
			'c/mem/jobs',
			'auto',
			content('thread_job', {
				...threadBody('Hiring'),
				fields: { company: 'ACME', kind: 'full_time' }
			})
		);
		expect(ok.status, JSON.stringify(ok.error)).toBe('success');
		jobThread = ok.records[0].shortname;

		// the generated schema is enforced: a value outside the select's options is refused
		const bad = await mk(
			member.token,
			'content',
			'c/mem/jobs',
			'auto',
			content('thread_job', { ...threadBody('Bad'), fields: { company: 'X', kind: 'gig' } })
		);
		expect(bad.status).toBe('failed');
	});

	it('editing "job" rewrites its stored schema: no stale required, enum or removed field', async () => {
		const post = (fields: Record<string, unknown>) =>
			mk(
				member.token,
				'content',
				'c/mem/jobs',
				'auto',
				content('thread_job', { ...threadBody('Edit'), fields })
			);
		const storedSchema = async () =>
			(await asAdmin(`schema/${SPACE}/schema/thread_job`)).payload?.body;

		// 1. nothing required any more: a thread without `company` is accepted
		const optional: PostType = {
			...JOB,
			fields: JOB.fields.map((f) => ({ ...f, required: false }))
		};
		await savePostType(optional);
		expect(await storedSchema()).toEqual(buildThreadSchema(optional));
		const noCompany = await post({ kind: 'part_time' });
		expect(noCompany.status, JSON.stringify(noCompany.error)).toBe('success');

		// 2. `kind` turns from a list into free text: any value is accepted
		const text: PostType = {
			...optional,
			fields: optional.fields.map((f) =>
				f.key === 'kind' ? { key: 'kind', label: f.label, type: 'text', required: false } : f
			)
		};
		await savePostType(text);
		expect(await storedSchema()).toEqual(buildThreadSchema(text));
		const free = await post({ kind: 'gig economy' });
		expect(free.status, JSON.stringify(free.error)).toBe('success');

		// 3. back to the original definition. Threads posted under the looser rules exist (one
		//    without a company, one with a free-text kind), so the STORED schema stays permissive
		//    for them (review C-I2); the definition the composer enforces is the original one.
		await savePostType(JOB);
		const permissive = permissiveThreadSchema(buildThreadSchema(text), buildThreadSchema(JOB));
		expect(await storedSchema()).toEqual(permissive);
		expect((await storedSchema()).properties.fields.required).toBeUndefined();
		expect((await storedSchema()).properties.fields.properties.kind).toEqual({ type: 'string' });
		expect((await fetchForumEntry())?.settings.post_types.find((p) => p.key === 'job')).toEqual(
			JOB
		);

		const at = async (sn: string) =>
			toThread((await list(admin, '/c/mem/jobs', true)).find((r) => r.shortname === sn));
		const freeSn: string = free.records[0].shortname;
		const noCompanySn: string = noCompany.records[0].shortname;

		// control: had the schema been rewritten exactly, staff could not pin the old thread
		const writeSchema = async (body: unknown) => {
			const res = await req(admin, 'update', 'schema', 'schema', 'thread_job', {
				payload: { content_type: 'json', schema_shortname: 'meta_schema', body }
			});
			expect(res.status, JSON.stringify(res.error)).toBe('success');
		};
		await writeSchema(replacementBody(permissive, buildThreadSchema(JOB)));
		expect(await storedSchema()).toEqual(buildThreadSchema(JOB));
		await expect(setPinned(await at(freeSn), true)).rejects.toThrow();
		await writeSchema(replacementBody(buildThreadSchema(JOB), permissive));
		expect(await storedSchema()).toEqual(permissive);

		// staff still pin and lock both older threads; the author can still delete theirs
		await setPinned(await at(freeSn), true);
		await setLocked(await at(noCompanySn), true);
		const rows = await list(admin, '/c/mem/jobs', true);
		const bodyOf = (sn: string) => rows.find((r) => r.shortname === sn).attributes.payload.body;
		expect(bodyOf(freeSn).pinned).toBe(true);
		expect(bodyOf(noCompanySn).locked).toBe(true);
		const del = await req(
			member.token,
			'patch',
			'content',
			'c/mem/jobs',
			noCompanySn,
			bodyOnly({ deleted: true, body: '' })
		);
		expect(del.status, JSON.stringify(del.error)).toBe('success');
		// a new thread is held to the composer's rules, and the server still checks the types
		const bad = await post({ company: 42 });
		expect(bad.status).toBe('failed');
	});

	it('deleteCategory and deletePostType refuse while still in use', async () => {
		await expect(deleteCategory(await stored('jobs'))).rejects.toThrow('customize.err_not_empty');
		await expect(deletePostType('job')).rejects.toThrow('customize.err_type_in_use');
	});

	it('updateCategory mem → pub moves the threads; anonymous can then read them', async () => {
		expect(names(await list(undefined, '/c/pub/jobs', true))).toEqual([]);
		const progress: [number, number][] = [];
		const prev = await stored('jobs');
		await updateCategory(prev, { ...prev, tier: 'pub' }, (d, t) => progress.push([d, t]));

		expect((await stored('jobs')).tier).toBe('pub');
		expect(progress.at(-1)?.[0]).toBe(progress.at(-1)?.[1]);
		expect(names(await list(undefined, '/c/pub/jobs', true))).toContain(jobThread);
		expect((await asAdmin(`folder/${SPACE}/c/mem/jobs`)).status).toBe('failed');
		const folder = await asAdmin(`folder/${SPACE}/c/pub/jobs`);
		expect([...folder.payload.body.content_schema_shortnames].sort()).toEqual([
			'thread_discussion',
			'thread_job'
		]);
	}, 60_000);
});

describe('category edits against what is stored (review C-C1, C-I1)', () => {
	it('unticking a post type that still has threads is refused, nothing written', async () => {
		const before = await stored('jobs');
		expect(before.post_types).toContain('job');
		const folderBefore = (await asAdmin(`folder/${SPACE}/c/${before.tier}/jobs`)).payload.body;
		const err = await saveCategoryEdit(before, {
			...before,
			post_types: before.post_types.filter((k) => k !== 'job')
		}).catch((e) => e);
		expect(err).toBeInstanceOf(PostTypesInUseError);
		expect(err.inUse).toEqual([{ type: 'job', count: expect.any(Number) }]);
		expect(err.inUse[0].count).toBeGreaterThanOrEqual(3);
		expect((await stored('jobs')).post_types).toEqual(before.post_types);
		expect((await asAdmin(`folder/${SPACE}/c/${before.tier}/jobs`)).payload.body).toEqual(
			folderBefore
		);
	});

	it('a tier move gets past an older narrowed policy: the target accepts the threads there', async () => {
		// the state an earlier unticking left (before the refusal above existed): neither the
		// folder policy nor the entry lists `job`, while job threads remain
		const before = await stored('jobs');
		const jobThreads = names(await list(admin, `/c/${before.tier}/jobs`, true));
		expect(jobThreads.length).toBeGreaterThanOrEqual(3);
		const narrow = {
			content_resource_types: ['content'],
			content_schema_shortnames: ['thread_discussion']
		};
		const f = await req(admin, 'update', 'folder', `c/${before.tier}`, 'jobs', {
			payload: { content_type: 'json', body: narrow }
		});
		expect(f.status, JSON.stringify(f.error)).toBe('success');
		const e = await req(
			admin,
			'patch',
			'content',
			'categories',
			'jobs',
			content('category', { post_types: ['discussion'] })
		);
		expect(e.status, JSON.stringify(e.error)).toBe('success');

		const legacy = await stored('jobs');
		await updateCategory(legacy, { ...legacy, tier: 'memstaff' });
		expect((await stored('jobs')).tier).toBe('memstaff');
		expect(names(await list(admin, '/c/memstaff/jobs', true)).sort()).toEqual(
			[...jobThreads].sort()
		);
		expect((await asAdmin(`folder/${SPACE}/c/${before.tier}/jobs`)).status).toBe('failed');
	}, 60_000);

	it('C1: a form opened before another admin moved the category saves without moving it back', async () => {
		const t = await thread(member.token, 'pub', 'movable', 'stays staff');
		const snapshot = await stored('movable');
		expect(snapshot.tier).toBe('pub');

		// another admin (or another tab) moves it to staff
		await saveCategoryEdit(
			snapshot,
			{ ...snapshot, tier: 'staff' },
			{ confirmed: { from: 'pub', to: 'staff' } }
		);
		expect(names(await list(admin, '/c/staff/movable', true))).toContain(t);

		// the stale form fixes a typo: the description is saved, the tier stays staff
		const plan = await saveCategoryEdit(snapshot, {
			...snapshot,
			description: { en: 'Typo fixed' }
		});
		expect(plan.keptTier).toBe('staff');
		const after = await stored('movable');
		expect(after.tier).toBe('staff');
		expect(after.description).toEqual({ en: 'Typo fixed' });
		expect(names(await list(admin, '/c/staff/movable', true))).toContain(t);
		expect(await list(undefined, '/c/pub/movable', true)).toEqual([]);

		// and a tier picked in the stale form is refused, nothing moves
		await expect(
			saveCategoryEdit(
				snapshot,
				{ ...snapshot, tier: 'mem' },
				{ confirmed: { from: 'pub', to: 'mem' } }
			)
		).rejects.toThrow('customize.err_tier_changed');
		expect((await stored('movable')).tier).toBe('staff');
		expect(names(await list(admin, '/c/staff/movable', true))).toContain(t);
	}, 60_000);
});

describe('settings (as the forum admin)', () => {
	it('saves a theme change that anonymous visitors read', async () => {
		await updateSettings((s) => ({ ...s, theme: { ...s.theme, radius: 1 } }));
		useClient(null);
		try {
			expect((await fetchForumEntry())?.settings.theme.radius).toBe(1);
		} finally {
			useClient(fa.token);
		}
	});

	it('uploads the logo as the settings attachment `logo`', async () => {
		// a 1×1 PNG
		const png = Uint8Array.from(
			atob(
				'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
			),
			(ch) => ch.charCodeAt(0)
		);
		await uploadBrandAsset('logo', new File([png], 'logo.png', { type: 'image/png' }));
		expect((await fetchForumEntry())?.logo).toMatch(/\/settings\/forum\/logo\.png\?v=/);
	});

	it('require-login off through an elevated session as dmart; a wrong password is refused and nothing changes', async () => {
		const t = await thread(member.token, 'pub', 'general', 'gated');
		const anonSees = async () => names(await list(undefined, '/c/pub/general', true)).includes(t);
		/** dmart caches auth for up to AUTH_CACHE_TTL (5 s): poll until `want`. */
		const settle = async (want: boolean) => {
			for (let i = 0; i < 20 && (await anonSees()) !== want; i++)
				await new Promise((r) => setTimeout(r, 500));
			return anonSees();
		};
		expect(await anonSees()).toBe(true);

		await setRequireLogin(true);
		expect((await asAdmin(`role/management/roles/${SPACE}_public`)).is_active).toBe(false);
		expect((await fetchForumEntry())?.settings.access.require_login_to_read).toBe(true);
		expect(await settle(false)).toBe(false);

		// a wrong password changes nothing
		await expect(
			openElevatedSession({ shortname: 'dmart', password: 'Wrong-password-1' })
		).rejects.toThrow();
		expect((await asAdmin(`role/management/roles/${SPACE}_public`)).is_active).toBe(false);
		expect((await fetchForumEntry())?.settings.access.require_login_to_read).toBe(true);

		const session = await openElevatedSession({
			shortname: 'dmart',
			password: loadDevSecrets().adminPassword
		});
		try {
			await setRequireLogin(false, session.ops);
		} finally {
			await session.close();
		}
		expect(session.open).toBe(false);
		expect((await asAdmin(`role/management/roles/${SPACE}_public`)).is_active).not.toBe(false);
		expect((await fetchForumEntry())?.settings.access.require_login_to_read).toBe(false);
		expect(await settle(true)).toBe(true);
		// the forum admin's own session is still alive
		expect((await api(fa.token).raw('GET', '/user/profile')).ok).toBe(true);
	}, 30_000);

	it("isGlobalAdmin is false for the forum admin's session and true for dmart's", async () => {
		useClient(fa.token);
		expect(await isGlobalAdmin()).toBe(false);
		useClient(admin);
		try {
			expect(await isGlobalAdmin()).toBe(true);
		} finally {
			useClient(fa.token);
		}
	});
});

describe('interrupted-move detection on the dev dmart (review A4), as the forum admin', () => {
	const SPLIT: Category = { ...JOBS, key: 'split1', tier: 'pub', order: 60 };

	it('a thread in a same-key folder of another tier is a split, then an unfinished move', async () => {
		useClient(fa.token);
		await createCategory(SPLIT);
		const kept = await thread(admin, 'pub', 'split1', 'kept');
		// a folder for the same key in another tier, holding a thread (a move stopped half-way)
		const made = await req(admin, 'create', 'folder', 'c/mem', 'split1', {
			is_active: true,
			payload: {
				content_type: 'json',
				body: {
					content_resource_types: ['content'],
					content_schema_shortnames: ['thread_discussion']
				}
			}
		});
		expect(made.status, JSON.stringify(made.error)).toBe('success');
		await thread(admin, 'mem', 'split1', 'elsewhere');

		const c = await stored('split1');
		let r = inspectCategory(c);
		expect({ threads: await r.threads, move: await r.move }).toEqual({
			threads: 1,
			move: { tier: 'mem', count: 1 }
		});
		expect(await findSplitMove(c)).toEqual({ tier: 'mem', count: 1 });
		expect(await findUnfinishedMove(c)).toBeNull();

		// the entry tier's folder emptied: the threads sit only elsewhere
		const gone = await req(admin, 'delete', 'content', 'c/pub/split1', kept);
		expect(gone.status, JSON.stringify(gone.error)).toBe('success');
		r = inspectCategory(c);
		expect({ threads: await r.threads, move: await r.move }).toEqual({
			threads: 0,
			move: { tier: 'mem', count: null }
		});
		expect(await findUnfinishedMove(c)).toBe('mem');
		expect(await findSplitMove(c)).toBeNull();
		await expect(deleteCategory(c)).rejects.toThrow('customize.err_move_unfinished');
	}, 30_000);
});
