/* eslint-disable @typescript-eslint/no-explicit-any */
// Reports carry their category (spec "Reports carry their category", "Base grants change too"),
// proven against the live dev dmart in the default `ittest` space. A built-in moderator lists only
// reports whose body says `private: false` (the `mod_reports` row filter: a report without the
// field never matches, so it fails closed); a custom Moderate holder lists the reports of its
// categories (the `reports` permission's `@payload.body.category:…` filter). As in
// customroles.int.test.ts, a refusal or an absence counts only once the global admin sees the
// same record.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Nobody is signed in to the app here (the tests drive dmart with tokens): the session only
// answers moveThread's own check, which dmart's grants make true for these moderators anyway.
vi.mock('$lib/state/session.svelte', () => ({
	session: { user: null, access: { canModerate: () => true } }
}));
import { createCategory, deleteCategory, updateCategory } from '$lib/forum/admin/categoriesAdmin';
import { listReports, moveThread, resolveReport } from '$lib/forum/admin/moderation';
import { fetchCategories } from '$lib/forum/settings';
import { query } from '$lib/dmart/client';
import { toThread } from '$lib/model/mappers';
import { newKey } from '$lib/forum/badges/keys';
import { rolesForForumRole } from '$lib/model/permissions';
import { reportSchema } from '$lib/model/schemas';
import type { Category, TierKey } from '$lib/model/types';
import { runInstall, updateInput } from '$lib/setup/installer';
import {
	SPACE,
	content,
	dropAllCustomRoles,
	failure,
	freshForum,
	ittestInput,
	list,
	mk,
	putCustomRole,
	req,
	thread,
	useClient
} from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
const MEMBER = rolesForForumRole(SPACE, 'member');
const MODERATOR = rolesForForumRole(SPACE, 'moderator');

let admin: string;
let member: U, mod: U, scoped: U;
const everyone: string[] = [];
let scopedRole: string;

const cat = (key: string, tier: TierKey, order: number): Category => ({
	key,
	name: { en: key, ar: key },
	description: {},
	icon: 'message-square',
	color: '#0369a1',
	order,
	parent: null,
	post_types: ['discussion'],
	tier
});
const CATS = [
	cat('founders', 'priv', 30),
	cat('ra', 'pub', 31),
	cat('rb', 'pub', 32),
	cat('rc', 'mem', 33)
];

async function user(prefix: string, roles: string[]): Promise<U> {
	const u = await registerUser(prefix);
	everyone.push(u.shortname);
	await grantRoles(u.shortname, roles);
	return u;
}

const ok = (res: any) => expect(res.status, JSON.stringify(res.error)).toBe('success');
const names = (recs: any[]) => recs.map((r) => r.shortname);
const asAdmin = (path: string) => api(admin).entry(path);
const reportBody = async (n: string) =>
	(await asAdmin(`content/${SPACE}/reports/${n}`)).payload?.body;
const AUTH_MESSAGE = /no \w+ access|not allowed|not permitted|requires a global admin|not found/i;
const refused = (res: any) => {
	const f = failure(res);
	expect(res.status, 'expected a refusal').toBe('failed');
	expect(
		[401, 220, 404].includes(f.code as number) || AUTH_MESSAGE.test(f.message),
		JSON.stringify(f)
	).toBe(true);
};

/** A report as the front end files it (a member creates it). */
async function file(
	subpath: string,
	category: string,
	isPrivate: boolean,
	note = ''
): Promise<string> {
	const res = await mk(
		member.token,
		'content',
		'reports',
		'auto',
		content('report', {
			target: { subpath, shortname: 'x' },
			reason: 'spam',
			note,
			category,
			private: isPrivate,
			status: 'open',
			resolution: null
		})
	);
	ok(res);
	return res.records[0].shortname;
}

/**
 * A report "from before": the old `report` schema (no category, no private) is written for a
 * moment as the global admin, the report created, and the current schema restored.
 */
async function plantOldReport(body: Record<string, unknown>): Promise<string> {
	const OLD = {
		...reportSchema,
		properties: Object.fromEntries(
			Object.entries(reportSchema.properties).filter(([k]) => k !== 'category' && k !== 'private')
		),
		required: ['target', 'reason']
	};
	const schema = (b: object) =>
		req(admin, 'update', 'schema', 'schema', 'report', {
			payload: { content_type: 'json', schema_shortname: 'meta_schema', body: b }
		});
	ok(await schema(OLD));
	try {
		const res = await mk(admin, 'content', 'reports', 'auto', content('report', body));
		ok(res);
		return res.records[0].shortname;
	} finally {
		ok(await schema(reportSchema));
	}
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	await dropAllCustomRoles();
	useClient(admin);
	await runInstall({ ...ittestInput(), categories: CATS }, () => {});
	[member, mod] = await Promise.all([user('itrpm', MEMBER), user('itrpmod', MODERATOR)]);
	scopedRole = await putCustomRole({
		key: newKey('r'),
		name: { en: 'RA mods', ar: 'مشرفو ra' },
		powers: { ra: 'moderate' }
	});
	scoped = await user('itrps', [...MEMBER, scopedRole]);
}, 60_000);

afterAll(async () => {
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, 'management');
	await dropAllCustomRoles();
}, 60_000);

describe('the report schema', () => {
	it('refuses a report without category or without private', async () => {
		const base = {
			target: { subpath: '/c/pub/ra', shortname: 'x' },
			reason: 'spam',
			note: '',
			status: 'open',
			resolution: null
		};
		for (const extra of [{ private: false }, { category: 'ra' }, {}]) {
			const res = await mk(
				member.token,
				'content',
				'reports',
				'auto',
				content('report', { ...base, ...extra })
			);
			expect(res.status, JSON.stringify(extra)).toBe('failed');
		}
		ok(
			await mk(
				member.token,
				'content',
				'reports',
				'auto',
				content('report', { ...base, category: 'ra', private: false })
			)
		);
	});
});

describe('a built-in moderator', () => {
	it('lists private:false reports only: not private:true, not one without the field', async () => {
		const open = await file('/c/pub/ra', 'ra', false, 'open one');
		const secret = await file('/c/priv/founders', 'founders', true, 'secret note');
		const old = await plantOldReport({
			target: { subpath: '/c/pub/ra', shortname: 'x' },
			reason: 'spam',
			note: 'old one',
			status: 'open',
			resolution: null
		});
		// the global admin sees all three, so the absences below are the row filter at work
		const all = names(await list(admin, '/reports', true));
		expect(all).toEqual(expect.arrayContaining([open, secret, old]));
		const seen = names(await list(mod.token, '/reports', true));
		expect(seen).toContain(open);
		expect(seen).not.toContain(secret);
		expect(seen).not.toContain(old);
		// and it cannot read the private one directly either
		refused(await api(mod.token).entry(`content/${SPACE}/reports/${secret}`));
		expect((await asAdmin(`content/${SPACE}/reports/${secret}`)).shortname).toBe(secret);
		refused(await api(mod.token).entry(`content/${SPACE}/reports/${old}`));
		expect((await asAdmin(`content/${SPACE}/reports/${old}`)).shortname).toBe(old);
	});
});

describe('the forum admin', () => {
	it('lists every report', async () => {
		const fa = await user('itrpadm', rolesForForumRole(SPACE, 'admin'));
		const a = await file('/c/pub/rb', 'rb', false);
		const b = await file('/c/priv/founders', 'founders', true);
		const seen = names(await list(fa.token, '/reports', true));
		expect(seen).toEqual(expect.arrayContaining([a, b]));
		expect(seen.length).toBe(names(await list(admin, '/reports', true)).length);
	});
});

describe('a scoped moderator', () => {
	it("lists and resolves only its categories' reports, and cannot re-route one out of them", async () => {
		const mine = await file('/c/pub/ra', 'ra', false, 'in ra');
		const other = await file('/c/pub/rb', 'rb', false, 'in rb');
		expect((await reportBody(other)).category).toBe('rb');
		const seen = names(await list(scoped.token, '/reports', true));
		expect(seen).toContain(mine);
		expect(seen).not.toContain(other);
		refused(await api(scoped.token).entry(`content/${SPACE}/reports/${other}`));
		expect((await asAdmin(`content/${SPACE}/reports/${other}`)).shortname).toBe(other);

		// re-routing its own report to a category it does not moderate is refused
		const stored = await reportBody(mine);
		const reroute = await req(
			scoped.token,
			'update',
			'content',
			'reports',
			mine,
			content('report', { ...stored, category: 'rb' })
		);
		refused(reroute);
		expect((await reportBody(mine)).category).toBe('ra');
		// resolving the report of its own category works
		ok(
			await req(
				scoped.token,
				'update',
				'content',
				'reports',
				mine,
				content('report', { ...stored, status: 'resolved', resolution: 'removed' })
			)
		);
		expect(await reportBody(mine)).toMatchObject({ status: 'resolved', category: 'ra' });
		// the other category's report cannot be resolved
		refused(
			await req(
				scoped.token,
				'update',
				'content',
				'reports',
				other,
				content('report', { ...(await reportBody(other)), status: 'resolved' })
			)
		);
		expect((await reportBody(other)).status).toBe('open');
	});
});

describe('resolving', () => {
	it('keeps category and private', async () => {
		const n = await file('/c/pub/ra', 'ra', false, 'resolve me');
		useClient(mod.token);
		try {
			const r = (await listReports('open')).find((x) => x.shortname === n);
			expect(r).toMatchObject({ category: 'ra', private: false });
			await resolveReport(r!, 'removed');
		} finally {
			useClient(admin);
		}
		expect(await reportBody(n)).toMatchObject({
			status: 'resolved',
			resolution: 'removed',
			category: 'ra',
			private: false
		});
	});
});

describe('Update forum', () => {
	it('on a forum with old reports backfills them before mod_reports applies', async () => {
		await thread(admin, 'pub', 'ra', 'reported');
		const old = (subpath: string) =>
			plantOldReport({
				target: { subpath, shortname: 'x' },
				reason: 'spam',
				note: '',
				status: 'open',
				resolution: null
			});
		const pubOne = await old('/c/pub/ra');
		const privOne = await old('/c/priv/founders');
		const junk = await old('/profiles/nobody');
		const before = names(await list(mod.token, '/reports', true));
		expect([pubOne, privOne, junk].filter((n) => before.includes(n))).toEqual([]);

		const events: string[] = [];
		await runInstall(await updateInput(SPACE), (id, state) => events.push(`${id}:${state}`));
		expect(events.indexOf('reports:updated')).toBeGreaterThan(-1);
		expect(events.indexOf('reports:updated')).toBeLessThan(events.indexOf('permissions:running'));

		expect(await reportBody(pubOne)).toMatchObject({ category: 'ra', private: false });
		expect(await reportBody(privOne)).toMatchObject({ category: 'founders', private: true });
		const junkBody = await reportBody(junk);
		expect(junkBody.private).toBe(true);
		expect(junkBody.category ?? '').toBe(''); // dmart 1.7.14 and later leave the '' out
		const after = names(await list(mod.token, '/reports', true));
		expect([pubOne, privOne, junk].filter((n) => after.includes(n))).toEqual([pubOne]);
	});
});

describe('reports follow moves and access-level changes', () => {
	it('a scoped moderator moves a thread from A to private B: its reports read B and private:true, and a built-in moderator no longer lists them', async () => {
		const both = await putCustomRole({
			key: newKey('r'),
			name: { en: 'RA and founders mods', ar: 'مشرفو ra' },
			powers: { ra: 'moderate', founders: 'moderate' }
		});
		const mover = await user('itrpmv', [...MEMBER, both]);
		const t = await thread(admin, 'pub', 'ra', 'to be moved');
		const onThread = await file('/c/pub/ra', 'ra', false, 'the thread');
		// the stored target names the thread by its real shortname
		const rec = await mk(
			member.token,
			'content',
			'reports',
			'auto',
			content('report', {
				target: { subpath: '/c/pub/ra', shortname: t },
				reason: 'spam',
				note: 'real',
				category: 'ra',
				private: false,
				status: 'open',
				resolution: null
			})
		);
		ok(rec);
		const mine = rec.records[0].shortname;
		expect(names(await list(mod.token, '/reports', true))).toContain(mine);

		const { records } = await query({
			subpath: '/c/pub/ra',
			exact_subpath: true,
			filter_types: ['content'],
			filter_shortnames: [t],
			retrieve_json_payload: true,
			limit: 1
		});
		const founders = CATS.find((c) => c.key === 'founders')!;
		useClient(mover.token);
		try {
			await moveThread(toThread(records[0]), founders);
		} finally {
			useClient(admin);
		}
		expect(await reportBody(mine)).toMatchObject({ category: 'founders', private: true });
		// not about this thread: untouched
		expect(await reportBody(onThread)).toMatchObject({ category: 'ra', private: false });
		expect(names(await list(mod.token, '/reports', true))).not.toContain(mine);
		expect(names(await list(mover.token, '/reports', true))).toContain(mine);
	});

	it('an access level going shared → private → staff sets its reports private:true, then private:false', async () => {
		const n = await file('/c/mem/rc', 'rc', false, 'follows rc');
		const stored = async () => (await fetchCategories()).find((c) => c.key === 'rc')!;
		const before = await stored();
		await updateCategory(before, { ...before, tier: 'priv' });
		expect(await reportBody(n)).toMatchObject({ category: 'rc', private: true });
		expect(names(await list(mod.token, '/reports', true))).not.toContain(n);
		const mid = await stored();
		expect(mid.tier).toBe('priv');
		await updateCategory(mid, { ...mid, tier: 'staff' });
		expect(await reportBody(n)).toMatchObject({ category: 'rc', private: false });
		expect(names(await list(mod.token, '/reports', true))).toContain(n);
	});
});

describe("a deleted category's reports", () => {
	it('stay admin-only after a shared category with the same key is created and edited, and after Update forum', async () => {
		const priv = cat('tomb', 'priv', 40);
		await createCategory(priv);
		// a scoped moderator of the old category: its row filter names the key
		const tombMods = await putCustomRole({
			key: newKey('r'),
			name: { en: 'Tomb mods', ar: 'مشرفو tomb' },
			powers: { tomb: 'moderate' }
		});
		const tombMod = await user('itrptm', [...MEMBER, tombMods]);
		const open = await file('/c/priv/tomb', 'tomb', true, 'about a private post');
		const done = await file('/c/priv/tomb', 'tomb', true, 'resolved one');
		ok(
			await req(
				admin,
				'update',
				'content',
				'reports',
				done,
				content('report', { ...(await reportBody(done)), status: 'resolved' })
			)
		);
		expect(names(await list(tombMod.token, '/reports', true))).toEqual(
			expect.arrayContaining([open, done])
		);

		await deleteCategory(priv);
		for (const n of [open, done])
			expect(await reportBody(n)).toMatchObject({ category: '~tomb', private: true });
		expect((await reportBody(done)).status).toBe('resolved');

		// the key is reused by a shared category, which is then edited (its reports sweep runs)
		const pub = cat('tomb', 'pub', 41);
		await createCategory(pub);
		const stored = (await fetchCategories()).find((c) => c.key === 'tomb')!;
		expect(stored.tier).toBe('pub');
		await updateCategory(stored, { ...stored, name: { en: 'Tomb, reused', ar: 'tomb' } });
		const seen = async (token: string) => names(await list(token, '/reports', true));
		const check = async () => {
			for (const n of [open, done])
				expect(await reportBody(n)).toMatchObject({ category: '~tomb', private: true });
			// the global admin lists them: the absences below are the row filters at work
			expect(await seen(admin)).toEqual(expect.arrayContaining([open, done]));
			const modSees = await seen(mod.token);
			expect([open, done].filter((n) => modSees.includes(n))).toEqual([]);
			const tombModSees = await seen(tombMod.token);
			expect([open, done].filter((n) => tombModSees.includes(n))).toEqual([]);
		};
		await check();

		await runInstall(await updateInput(SPACE), () => {});
		await check();
	});
});
