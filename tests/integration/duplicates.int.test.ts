/* eslint-disable @typescript-eslint/no-explicit-any */
// Duplicate questions (round 3, feature 9), against the live dmart. What dmart enforces, every
// request sent as that account through dmart's API: a member can neither set nor clear the mark
// (`duplicate_of`, `duplicate_locked`) on its own thread (not on create, not by patch, not by a
// whole update, not through the approval queue's or the scheduled folder, nor as a custom role's
// Start holder), and a wiki editor neither, while each one's ordinary write of the same thread is
// let through. Staff, and a custom role with Moderate, mark and unmark through the app's own code:
// the thread is locked by the mark and unlocked only when the mark locked it, the author gets a
// `duplicate` alert and the log an entry. The picker offers only other live threads in categories
// at least as open. A forum installed before duplicates keeps working until "Update forum", which
// brings them.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// The app's session, driven by hand: whoever `session.user` names is acting.
const sess = vi.hoisted(() => ({
	session: {
		user: null as { shortname: string } | null,
		isMember: true,
		access: {
			canModerate: () => true,
			canReply: () => true,
			// a moderator's readable scopes (model/access.ts: one per tier it reads)
			scopes: ['pub', 'pubreply', 'pubstaff', 'mem', 'memreply', 'memstaff', 'staff'].map(
				(t) => `/c/${t}`
			)
		}
	}
}));
vi.mock('$lib/state/session.svelte', () => sess);

import {
	findOriginals,
	markDuplicate,
	probeDuplicates,
	unmarkDuplicate
} from '$lib/forum/duplicates';
import { moveThread, setLocked } from '$lib/forum/admin/moderation';
import { customPermissionName } from '$lib/model/customRoles';
import { forgetModLogState, listLog } from '$lib/forum/modlog';
import { DUPLICATE_FIELDS, duplicateSchemaProps } from '$lib/model/duplicates';
import { toThread } from '$lib/model/mappers';
import { MOD_LOG_ACTIONS } from '$lib/model/moderationSchemas';
import { threadSchemaName } from '$lib/model/names';
import { DUPLICATES_READY, inboxPath, pendingPath, scheduledPath } from '$lib/model/paths';
import { buildPermissions, rolesForForumRole } from '$lib/model/permissions';
import type { Category, Thread, TierKey } from '$lib/model/types';
import { wikiRestrictedFields } from '$lib/model/wiki';
import { runInstall, updateInput } from '$lib/setup/installer';
import {
	SPACE,
	bodyOnly,
	content,
	freshForum,
	ittestInput,
	list,
	mk,
	putCustomRole,
	req,
	threadBody,
	useClient
} from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
const MGMT = 'management';
let admin: string;
let own: U, oth: U, mod: U, fa: U, crMod: U, crStart: U;
const everyone: string[] = [];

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
/** A private category, reached through a custom role. */
const VAULT = cat('dvault', 'priv', 40);
const PUB = 'c/pub/general';
const MEM = 'c/mem/lounge';
const STAFF = 'c/staff/team';
const PRIV = 'c/priv/dvault';

async function user(prefix: string, roles: string[]): Promise<U> {
	const u = await registerUser(prefix);
	everyone.push(u.shortname);
	await grantRoles(u.shortname, roles);
	return u;
}

const ok = (res: any, what = '') =>
	expect(res.status, `${what} ${JSON.stringify(res.error ?? null)}`).toBe('success');
const refused = (res: any, what = '') =>
	expect(res.status, `${what} should be refused, got ${JSON.stringify(res)}`).toBe('failed');

/** A thread in `folder` by `token` (its creator's own create), with `extra` body keys. */
async function newThread(
	token: string,
	folder: string,
	title: string,
	extra: Record<string, unknown> = {}
): Promise<string> {
	const res = await mk(
		token,
		'content',
		folder,
		'auto',
		content('thread_discussion', { ...threadBody(title), ...extra })
	);
	ok(res, `thread in ${folder}`);
	return res.records[0].shortname;
}

async function storedBody(folder: string, shortname: string): Promise<Record<string, any>> {
	const e = await api(admin).entry(`content/${SPACE}/${folder}/${shortname}`);
	return e.payload.body;
}

async function readThread(folder: string, shortname: string): Promise<Thread> {
	const rec = (await list(admin, `/${folder}`, true)).find((r) => r.shortname === shortname);
	if (!rec) throw new Error(`no thread ${folder}/${shortname}`);
	return toThread(rec);
}

/** Acts in the app as `u` (its token and its session's name). */
function actAs(u: U): void {
	useClient(u.token);
	sess.session.user = { shortname: u.shortname };
}

/** A mark's value, as a request would send it. */
const MARK = { category: 'general', shortname: 'somewhere', title: 'Somewhere else' };

/** Every way the tests try to send the mark's keys (each must be refused). */
const SENDS: [string, Record<string, unknown>][] = [
	['a mark', { duplicate_of: MARK }],
	['a mark with its lock', { duplicate_of: MARK, duplicate_locked: true, body: 'x' }],
	['a nested key of the mark', { duplicate_of: { title: 'Renamed' } }],
	['the lock flag', { duplicate_locked: true }],
	['the mark cleared', { duplicate_of: null }],
	['the lock flag cleared', { duplicate_locked: null }],
	['the lock flag false', { duplicate_locked: false }]
];

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	useClient(admin);
	await runInstall({ ...ittestInput(), categories: [VAULT] }, () => {});
	forgetModLogState();
	[own, oth, mod, fa, crMod, crStart] = await Promise.all([
		user('itdown', rolesForForumRole(SPACE, 'member')),
		user('itdoth', rolesForForumRole(SPACE, 'member')),
		user('itdmod', rolesForForumRole(SPACE, 'moderator')),
		user('itdadm', rolesForForumRole(SPACE, 'admin')),
		user('itdcrm', rolesForForumRole(SPACE, 'member')),
		user('itdcrs', rolesForForumRole(SPACE, 'member'))
	]);
	// a custom role that moderates `general` only, and one that starts threads in the vault
	const moderates = await putCustomRole({
		key: 'rdupmoder',
		name: { en: 'General moderators' },
		powers: { general: 'moderate' }
	});
	const starts = await putCustomRole({
		key: 'rdupstart',
		name: { en: 'Vault starters' },
		powers: { dvault: 'start' }
	});
	await grantRoles(crMod.shortname, [...rolesForForumRole(SPACE, 'member'), moderates]);
	await grantRoles(crStart.shortname, [...rolesForForumRole(SPACE, 'member'), starts]);
}, 120_000);

afterAll(async () => {
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, MGMT);
});

describe('the forum', () => {
	it('has the marker, the thread schemas’ keys, the alert kind and the log actions', async () => {
		useClient(own.token);
		expect(await probeDuplicates()).toBe('ready');
		for (const pt of ittestInput().settings.post_types) {
			const got = await api(admin).entry(`schema/${SPACE}/schema/${threadSchemaName(pt.key)}`);
			expect(got.payload.body.properties.duplicate_of).toEqual(duplicateSchemaProps.duplicate_of);
			expect(got.payload.body.properties.duplicate_locked).toEqual(
				duplicateSchemaProps.duplicate_locked
			);
		}
		const note = await api(admin).entry(`schema/${SPACE}/schema/notification`);
		expect(note.payload.body.properties.kind.enum).toContain('duplicate');
		const log = await api(admin).entry(`schema/${SPACE}/schema/mod_log`);
		expect(log.payload.body.properties.action.enum).toEqual(
			expect.arrayContaining(['duplicate', 'not_duplicate'])
		);
		// the wiki editors' grant refuses them too (derived from the thread schema)
		for (const f of DUPLICATE_FIELDS) expect(wikiRestrictedFields()).toContain(f);
	});
});

describe('a member and its own thread', () => {
	it('cannot create a thread that carries the mark, in any shape', async () => {
		for (const [what, extra] of SENDS.filter(([, x]) => !Object.values(x).includes(null))) {
			refused(
				await mk(
					own.token,
					'content',
					PUB,
					'auto',
					content('thread_discussion', { ...threadBody('Planted'), ...extra })
				),
				what
			);
		}
		// the control: the same create without it
		await newThread(own.token, PUB, 'Plain');
	});

	it('cannot set the mark on its own thread, by patch or by a whole update', async () => {
		const t = await newThread(own.token, PUB, 'Mine to edit');
		for (const [what, attrs] of SENDS)
			refused(await req(own.token, 'patch', 'content', PUB, t, bodyOnly(attrs)), what);
		// a whole update (the body without a schema, as the member's own grant allows one)
		refused(
			await req(
				own.token,
				'update',
				'content',
				PUB,
				t,
				bodyOnly({ ...threadBody('Mine to edit'), duplicate_of: MARK, duplicate_locked: true })
			),
			'whole update'
		);
		// the control: its ordinary edit of the same thread
		ok(await req(own.token, 'patch', 'content', PUB, t, bodyOnly({ body: 'edited' })), 'edit');
		const got = await storedBody(PUB, t);
		expect(got.body).toBe('edited');
		expect('duplicate_of' in got).toBe(false);
		expect('duplicate_locked' in got).toBe(false);
	});

	it('cannot clear the mark staff put on its own thread, nor unlock it', async () => {
		const original = await newThread(oth.token, PUB, 'The original question');
		const t = await newThread(own.token, PUB, 'The same question again');
		actAs(mod);
		await markDuplicate(await readThread(PUB, t), await readThread(PUB, original));
		const marked = await storedBody(PUB, t);
		expect(marked.duplicate_of).toEqual({
			category: 'general',
			shortname: original,
			title: 'The original question'
		});
		expect(marked.locked).toBe(true);
		expect(marked.duplicate_locked).toBe(true);
		for (const [what, attrs] of SENDS)
			refused(await req(own.token, 'patch', 'content', PUB, t, bodyOnly(attrs)), what);
		refused(
			await req(own.token, 'patch', 'content', PUB, t, bodyOnly({ locked: false })),
			'unlock'
		);
		// an empty object changes nothing in dmart's deep merge: refused or a no-op
		await req(own.token, 'patch', 'content', PUB, t, bodyOnly({ duplicate_of: {} }));
		// a whole update leaves the keys out: dmart's update merges, so the mark stays (verified)
		const whole = await req(
			own.token,
			'update',
			'content',
			PUB,
			t,
			bodyOnly({ ...threadBody('The same question again'), body: 'rewritten whole' })
		);
		ok(whole, 'whole update');
		expect((await storedBody(PUB, t)).duplicate_of).toEqual(marked.duplicate_of);
		// the control: the owner's ordinary edit of the marked thread goes through
		ok(await req(own.token, 'patch', 'content', PUB, t, bodyOnly({ body: 'still mine' })), 'edit');
		const got = await storedBody(PUB, t);
		expect(got.body).toBe('still mine');
		expect(got.duplicate_of).toEqual(marked.duplicate_of);
		expect(got.locked).toBe(true);
		expect(got.duplicate_locked).toBe(true);
	});

	it('cannot plant it through the approval queue’s or the scheduled folder', async () => {
		const waiting = pendingPath(own.shortname, 'general').replace(/^\//, '');
		const later = scheduledPath(own.shortname, 'general').replace(/^\//, '');
		for (const folder of [waiting, later]) {
			for (const [what, extra] of SENDS.filter(([, x]) => !Object.values(x).includes(null)))
				refused(
					await mk(
						own.token,
						'content',
						folder,
						'auto',
						content('thread_discussion', { ...threadBody('Planted'), ...extra })
					),
					`${folder}: ${what}`
				);
			// the control
			const sn = await newThread(own.token, folder, 'Waiting');
			for (const [what, attrs] of SENDS)
				refused(
					await req(own.token, 'patch', 'content', folder, sn, bodyOnly(attrs)),
					`${folder}: ${what}`
				);
			ok(await req(own.token, 'delete', 'content', folder, sn), 'clean up');
		}
	});

	it('cannot plant it as a custom role’s Start holder', async () => {
		refused(
			await mk(
				crStart.token,
				'content',
				PRIV,
				'auto',
				content('thread_discussion', { ...threadBody('Vault'), duplicate_of: MARK })
			)
		);
		refused(
			await mk(
				crStart.token,
				'content',
				PRIV,
				'auto',
				content('thread_discussion', { ...threadBody('Vault'), duplicate_locked: true })
			)
		);
		await newThread(crStart.token, PRIV, 'Vault');
	});
});

describe('a wiki editor', () => {
	it('cannot set the mark on someone else’s wiki thread, while its text edit goes through', async () => {
		const w = await newThread(own.token, PUB, 'A wiki', { wiki: true });
		for (const [what, attrs] of SENDS)
			refused(
				await req(
					oth.token,
					'patch',
					'content',
					PUB,
					w,
					bodyOnly({ body: 'x', edited_at: new Date().toISOString(), ...attrs })
				),
				what
			);
		ok(
			await req(
				oth.token,
				'patch',
				'content',
				PUB,
				w,
				bodyOnly({ body: 'wiki text', edited_at: new Date().toISOString() })
			),
			'wiki edit'
		);
		const got = await storedBody(PUB, w);
		expect(got.body).toBe('wiki text');
		expect('duplicate_of' in got).toBe(false);
	});

	it('cannot clear the mark on a marked wiki thread (unlocked by staff), while its text edit goes through', async () => {
		const original = await newThread(fa.token, PUB, 'Wiki original');
		const w = await newThread(own.token, PUB, 'A marked wiki', { wiki: true });
		actAs(mod);
		await markDuplicate(await readThread(PUB, w), await readThread(PUB, original));
		// locked by the mark: the wiki grant's row filter refuses every edit
		refused(
			await req(
				oth.token,
				'patch',
				'content',
				PUB,
				w,
				bodyOnly({ body: 'while locked', edited_at: new Date().toISOString() })
			),
			'locked'
		);
		// staff unlock it by hand (the lock is theirs now), so only the field limits stand
		await setLocked(await readThread(PUB, w), false);
		const unlocked = await storedBody(PUB, w);
		expect(unlocked.locked).toBe(false);
		expect('duplicate_locked' in unlocked).toBe(false);
		expect(unlocked.duplicate_of.shortname).toBe(original);
		for (const [what, attrs] of SENDS)
			refused(
				await req(
					oth.token,
					'patch',
					'content',
					PUB,
					w,
					bodyOnly({ body: 'x', edited_at: new Date().toISOString(), ...attrs })
				),
				what
			);
		ok(
			await req(
				oth.token,
				'patch',
				'content',
				PUB,
				w,
				bodyOnly({ body: 'wiki text', edited_at: new Date().toISOString() })
			),
			'wiki edit'
		);
		const got = await storedBody(PUB, w);
		expect(got.body).toBe('wiki text');
		expect(got.duplicate_of).toEqual(unlocked.duplicate_of);
	});
});

describe('staff mark and unmark', () => {
	it('lock with the mark, tell the author, log it; "Not a duplicate" removes both keys and unlocks', async () => {
		const original = await newThread(oth.token, PUB, 'How do I bake bread');
		const t = await newThread(own.token, PUB, 'Bread baking question');
		actAs(mod);
		await markDuplicate(await readThread(PUB, t), await readThread(PUB, original));
		const inbox = await list(own.token, inboxPath(own.shortname), true);
		const alert = inbox.find(
			(r) =>
				r.attributes.payload.body.kind === 'duplicate' &&
				r.attributes.payload.body.target.shortname === t
		);
		expect(alert?.attributes.owner_shortname).toBe(mod.shortname);
		expect(alert?.attributes.payload.body.excerpt).toBe('Bread baking question');
		expect((await readThread(PUB, t)).body.duplicate_of?.shortname).toBe(original);

		await unmarkDuplicate(await readThread(PUB, t));
		const got = await storedBody(PUB, t);
		// null removed the keys (and the schema took the write)
		expect('duplicate_of' in got).toBe(false);
		expect('duplicate_locked' in got).toBe(false);
		expect(got.locked).toBe(false);
		expect(got.title).toBe('Bread baking question');

		useClient(fa.token);
		const { items } = await listLog({ member: own.shortname });
		const actions = items.filter((e) => e.target?.shortname === t).map((e) => e.action);
		expect(actions).toEqual(['not_duplicate', 'duplicate']);
		const entry = items.find((e) => e.action === 'duplicate' && e.target?.shortname === t)!;
		expect(entry.actor).toBe(mod.shortname);
		expect(entry.detail.of).toMatchObject({ shortname: original, category: 'general' });
	});

	it('keep a lock staff made: the mark doesn’t take it over, and "Not a duplicate" leaves it', async () => {
		const original = await newThread(oth.token, PUB, 'Locked original');
		const t = await newThread(own.token, PUB, 'Locked before the mark');
		actAs(mod);
		await setLocked(await readThread(PUB, t), true);
		await markDuplicate(await readThread(PUB, t), await readThread(PUB, original));
		let got = await storedBody(PUB, t);
		expect(got.locked).toBe(true);
		expect('duplicate_locked' in got).toBe(false);
		await unmarkDuplicate(await readThread(PUB, t));
		got = await storedBody(PUB, t);
		expect(got.locked).toBe(true);
		expect('duplicate_of' in got).toBe(false);
	});

	it('a custom role with Moderate marks in its category (and logs it)', async () => {
		const original = await newThread(oth.token, PUB, 'Moderated original');
		const t = await newThread(own.token, PUB, 'Moderated repeat');
		actAs(crMod);
		forgetModLogState();
		await markDuplicate(await readThread(PUB, t), await readThread(PUB, original));
		expect((await storedBody(PUB, t)).duplicate_of.shortname).toBe(original);
		await unmarkDuplicate(await readThread(PUB, t));
		expect('duplicate_of' in (await storedBody(PUB, t))).toBe(false);
		useClient(fa.token);
		const { items } = await listLog({ moderator: crMod.shortname });
		expect(items.filter((e) => e.target?.shortname === t).map((e) => e.action)).toEqual([
			'not_duplicate',
			'duplicate'
		]);
		// outside its category it writes nothing
		const elsewhere = await newThread(own.token, MEM, 'Members only repeat');
		refused(
			await req(
				crMod.token,
				'patch',
				'content',
				MEM,
				elsewhere,
				bodyOnly({ duplicate_of: MARK, locked: true })
			)
		);
	});

	it('refuses an original less open than the duplicate, and the thread itself', async () => {
		const hidden = await newThread(fa.token, STAFF, 'Staff only original');
		const t = await newThread(own.token, PUB, 'Public repeat');
		actAs(mod);
		await expect(
			markDuplicate(await readThread(PUB, t), await readThread(STAFF, hidden))
		).rejects.toMatchObject({ type: 'wider' });
		await expect(
			markDuplicate(await readThread(PUB, t), await readThread(PUB, t))
		).rejects.toMatchObject({ type: 'self' });
		expect('duplicate_of' in (await storedBody(PUB, t))).toBe(false);
	});
});

describe('a move keeps the marks true', () => {
	const general = cat('general', 'pub', 0);
	const lounge = cat('lounge', 'mem', 10);
	const movable = cat('movable', 'pub', 13);

	it('the duplicates of a moved original follow it, or lose the mark where their readers can’t', async () => {
		const original = await newThread(oth.token, PUB, 'Moving original');
		const pubDup = await newThread(own.token, PUB, 'Public repeat');
		const memDup = await newThread(own.token, MEM, 'Members repeat');
		actAs(mod);
		await markDuplicate(await readThread(PUB, pubDup), await readThread(PUB, original));
		await markDuplicate(await readThread(MEM, memDup), await readThread(PUB, original));
		// to another public category: both follow it
		await moveThread(await readThread(PUB, original), movable);
		expect((await storedBody(PUB, pubDup)).duplicate_of).toMatchObject({
			category: 'movable',
			shortname: original
		});
		// members-only: the public duplicate can't show its title any more; the mark and the lock
		// it made go, the members-only one follows
		await moveThread(await readThread('c/pub/movable', original), lounge);
		const pub = await storedBody(PUB, pubDup);
		expect(pub).not.toHaveProperty('duplicate_of');
		expect(pub.locked).toBe(false);
		expect((await storedBody(MEM, memDup)).duplicate_of).toMatchObject({
			category: 'lounge',
			shortname: original
		});
	});

	it('a duplicate moved somewhere more open than its original loses the mark', async () => {
		const original = await newThread(oth.token, MEM, 'Members original');
		const dup = await newThread(own.token, MEM, 'Members repeat too');
		actAs(mod);
		await markDuplicate(await readThread(MEM, dup), await readThread(MEM, original));
		await moveThread(await readThread(MEM, dup), general);
		const b = await storedBody(PUB, dup);
		expect(b).not.toHaveProperty('duplicate_of');
		expect(b.locked).toBe(false);
		// one moved where its readers still read the original keeps it
		const kept = await newThread(own.token, PUB, 'Public repeat kept');
		const pubOriginal = await newThread(oth.token, PUB, 'Public original');
		await markDuplicate(await readThread(PUB, kept), await readThread(PUB, pubOriginal));
		await moveThread(await readThread(PUB, kept), lounge);
		expect((await storedBody(MEM, kept)).duplicate_of).toMatchObject({
			category: 'general',
			shortname: pubOriginal
		});
	});
});

describe('the picker', () => {
	it('offers other live threads matching the words, in categories at least as open', async () => {
		const word = `zebra${Date.now().toString(36).replace(/\d/g, '')}`;
		const dup = await newThread(own.token, MEM, `Striped ${word} question`);
		const pub = await newThread(oth.token, PUB, `About the ${word} stripes`);
		const mem = await newThread(oth.token, MEM, `More ${word} talk`);
		const staff = await newThread(fa.token, STAFF, `Staff ${word} notes`);
		const deleted = await newThread(oth.token, PUB, `Deleted ${word} thread`, { deleted: true });
		const already = await newThread(oth.token, PUB, `Another ${word} repeat`);
		actAs(mod);
		await markDuplicate(await readThread(PUB, already), await readThread(PUB, pub));
		const categories = new Map(
			[...ittestInput().categories, VAULT].map((c) => [c.key, c] as const)
		);
		const found = await findOriginals(word, await readThread(MEM, dup), {
			scopes: ['/c/pub', '/c/mem', '/c/staff'],
			category: (k) => categories.get(k)
		});
		const names = found.map((t) => t.shortname);
		expect(names).toEqual(expect.arrayContaining([pub, mem]));
		for (const no of [dup, staff, deleted, already]) expect(names).not.toContain(no);
		// a pasted link names one thread
		const linked = await findOriginals(
			`https://forum.example/t/general/${pub}`,
			await readThread(MEM, dup),
			{
				scopes: [],
				category: (k) => categories.get(k)
			}
		);
		expect(linked.map((t) => t.shortname)).toEqual([pub]);
	});
});

describe('a forum installed before duplicate questions (init 58e35c9), then updated', () => {
	const MEMBER_PERMS = [
		'member_post',
		'member_reply',
		'member_own',
		'member_pending',
		'member_scheduled'
	];
	const ok2 = (res: any, what: string) =>
		expect(res.status, `${what} ${JSON.stringify(res.error ?? null)}`).toBe('success');

	beforeAll(async () => {
		// what 58e35c9 stored: member grants that knew no mark, schemas without it
		for (const p of buildPermissions(SPACE).filter((x) =>
			MEMBER_PERMS.some((n) => x.shortname === `${SPACE}_${n}`)
		))
			ok2(
				await req(
					admin,
					'update',
					'permission',
					'permissions',
					p.shortname,
					{ restricted_fields: p.restricted_fields.filter((f) => !DUPLICATE_FIELDS.includes(f)) },
					MGMT
				),
				p.shortname
			);
		for (const pt of ittestInput().settings.post_types) {
			const name = threadSchemaName(pt.key);
			const got = await api(admin).entry(`schema/${SPACE}/schema/${name}`);
			const body = got.payload.body;
			delete body.properties.duplicate_of;
			delete body.properties.duplicate_locked;
			ok2(
				await req(admin, 'update', 'schema', 'schema', name, {
					payload: { content_type: 'json', schema_shortname: 'meta_schema', body }
				}),
				name
			);
		}
		for (const [name, path, values] of [
			['notification', ['kind'], (v: string[]) => v.filter((x) => x !== 'duplicate')],
			[
				'mod_log',
				['action'],
				(v: string[]) => v.filter((x) => !['duplicate', 'not_duplicate'].includes(x))
			]
		] as const) {
			const got = await api(admin).entry(`schema/${SPACE}/schema/${name}`);
			const body = got.payload.body;
			body.properties[path[0]].enum = values(body.properties[path[0]].enum);
			ok2(
				await req(admin, 'update', 'schema', 'schema', name, {
					payload: { content_type: 'json', schema_shortname: 'meta_schema', body }
				}),
				name
			);
		}
		// and a custom role applied then: its Start grant knew no mark either
		const start = customPermissionName(SPACE, 'rdupstart', 'start');
		const got = await api(admin).entry(`permission/${MGMT}/permissions/${start}`);
		ok2(
			await req(
				admin,
				'update',
				'permission',
				'permissions',
				start,
				{
					restricted_fields: got.restricted_fields.filter(
						(f: string) => !DUPLICATE_FIELDS.includes(f)
					)
				},
				MGMT
			),
			start
		);
		ok2(await req(admin, 'delete', 'content', 'settings', DUPLICATES_READY), 'marker');
	}, 60_000);

	/** The marks members wrote before the update (thread → what it holds). */
	const planted: [string, string, Record<string, unknown>][] = [];

	it('keeps working before "Update forum": posting and editing as before, no mark offered', async () => {
		useClient(own.token);
		expect(await probeDuplicates()).toBe('needs_update');
		const t = await newThread(own.token, PUB, 'Still posting');
		ok(await req(own.token, 'patch', 'content', PUB, t, bodyOnly({ body: 'still editing' })));
		expect((await readThread(PUB, t)).body.duplicate_of).toBeUndefined();
		// what the update closes: without the field limits a member plants the mark on its own
		// thread (so the refusals above are the grants'), in any shape, and so does a custom
		// role's Start holder; no mark shows before the update (DuplicateBanner, the lists)
		ok(await req(own.token, 'patch', 'content', PUB, t, bodyOnly({ duplicate_of: MARK })));
		planted.push([PUB, t, { duplicate_of: MARK }]);
		const other = await newThread(own.token, PUB, 'Another mark', {
			duplicate_of: { ...MARK, title: 'Elsewhere' },
			duplicate_locked: true
		});
		planted.push([PUB, other, { duplicate_of: { ...MARK, title: 'Elsewhere' } }]);
		const flag = await newThread(own.token, MEM, 'Lock flag', { duplicate_locked: true });
		planted.push([MEM, flag, { duplicate_locked: true }]);
		const vault = await newThread(crStart.token, PRIV, 'Vault mark', { duplicate_of: MARK });
		planted.push([PRIV, vault, { duplicate_of: MARK }]);
		for (const [folder, sn, keys] of planted)
			expect(await storedBody(folder, sn), sn).toMatchObject(keys);
	});

	it('"Update forum" brings them: grants, the schemas’ keys, the alert kind, the marker', async () => {
		useClient(admin);
		await runInstall(await updateInput(SPACE), () => {});
		useClient(own.token);
		expect(await probeDuplicates()).toBe('ready');
		// every mark written before it is gone (no staff mark can predate the marker), the rest
		// of the thread kept
		for (const [folder, sn] of planted) {
			const b = await storedBody(folder, sn);
			expect(b, sn).not.toHaveProperty('duplicate_of');
			expect(b, sn).not.toHaveProperty('duplicate_locked');
			expect(typeof b.title).toBe('string');
		}
		// the custom role's grant refuses the keys again, before the marker went in
		const start = customPermissionName(SPACE, 'rdupstart', 'start');
		const grant = await api(admin).entry(`permission/${MGMT}/permissions/${start}`);
		for (const f of DUPLICATE_FIELDS) expect(grant.restricted_fields).toContain(f);
		refused(
			await mk(
				crStart.token,
				'content',
				PRIV,
				'auto',
				content('thread_discussion', { ...threadBody('Vault again'), duplicate_of: MARK })
			)
		);
		for (const n of MEMBER_PERMS) {
			const p = await api(admin).entry(`permission/${MGMT}/permissions/${SPACE}_${n}`);
			for (const f of DUPLICATE_FIELDS) expect(p.restricted_fields, n).toContain(f);
		}
		for (const pt of ittestInput().settings.post_types) {
			const got = await api(admin).entry(`schema/${SPACE}/schema/${threadSchemaName(pt.key)}`);
			expect(got.payload.body.properties.duplicate_of).toEqual(duplicateSchemaProps.duplicate_of);
		}
		const note = await api(admin).entry(`schema/${SPACE}/schema/notification`);
		expect(note.payload.body.properties.kind.enum).toContain('duplicate');
		const log = await api(admin).entry(`schema/${SPACE}/schema/mod_log`);
		expect(log.payload.body.properties.action.enum).toEqual([...MOD_LOG_ACTIONS]);
		// and the mark works
		const original = await newThread(oth.token, PUB, 'After the update original');
		const t = await newThread(own.token, PUB, 'After the update repeat');
		refused(await req(own.token, 'patch', 'content', PUB, t, bodyOnly({ duplicate_of: MARK })));
		actAs(mod);
		await markDuplicate(await readThread(PUB, t), await readThread(PUB, original));
		expect((await storedBody(PUB, t)).duplicate_of.shortname).toBe(original);
		// a later "Update forum" leaves staff's marks alone (it clears only before the marker)
		useClient(admin);
		await runInstall(await updateInput(SPACE), () => {});
		expect((await storedBody(PUB, t)).duplicate_of.shortname).toBe(original);
	});
});
