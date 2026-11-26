/* eslint-disable @typescript-eslint/no-explicit-any */
// Wiki posts (round 2, feature 10; probe §4), against the live dmart, everything sent as the
// restricted member through dmart's API. A member who isn't the author edits a wiki thread's text
// in every tier where members reply, and nothing else: not a thread that isn't a wiki, not one
// that is locked or deleted, not a reply marked wiki, not any other key (each one the grant lists
// is tried), not in a tier where members don't reply (staff tiers, the private tier a custom role
// reaches) nor as an account without the forum's member role, nor while the approval queue holds
// the member's posts. Its history record is a `comment` on the thread, which it can't change or
// take back. The author's own edits and the staff's are unaffected. A forum installed before wiki
// posts keeps working until "Update forum", which brings them.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { editPost } from '$lib/forum/posting';
import { editWiki, listWikiEdits, probeWiki, setWiki } from '$lib/forum/wiki';
import { toThread } from '$lib/model/mappers';
import { threadSchemaName } from '$lib/model/names';
import { WIKI_READY } from '$lib/model/paths';
import { buildPermissions, buildRoles, rolesForForumRole } from '$lib/model/permissions';
import { editHistory } from '$lib/model/revisions';
import type { Category, Thread, TierKey } from '$lib/model/types';
import { WIKI_TIERS, wikiRestrictedFields } from '$lib/model/wiki';
import { runInstall, updateInput } from '$lib/setup/installer';
import {
	SPACE,
	attachments,
	list,
	bodyOnly,
	content,
	freshForum,
	ittestInput,
	mk,
	putCustomRole,
	reply,
	req,
	threadBody,
	useClient
} from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
const MGMT = 'management';
let admin: string;
let own: U, oth: U, norole: U, mod: U, fa: U, crHolder: U;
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
/** One category per tier this suite needs beyond the defaults (general: pub, lounge: mem, …). */
const EXTRA: Category[] = [
	cat('wpubreply', 'pubreply', 30),
	cat('wmemreply', 'memreply', 31),
	cat('wpubstaff', 'pubstaff', 32),
	cat('wvault', 'priv', 33)
];
/** A category of each tier. */
const IN: Record<TierKey, string> = {
	pub: 'general',
	pubreply: 'wpubreply',
	pubstaff: 'wpubstaff',
	mem: 'lounge',
	memreply: 'wmemreply',
	memstaff: 'insiders',
	staff: 'team',
	priv: 'wvault'
};
const folder = (tier: TierKey) => `c/${tier}/${IN[tier]}`;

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

/** A thread in `tier` by `token`, a wiki unless `wiki` is false (its creator's own create). */
async function wikiThread(token: string, tier: TierKey, wiki = true, title = 'W'): Promise<string> {
	const res = await mk(
		token,
		'content',
		folder(tier),
		'auto',
		content('thread_discussion', { ...threadBody(title), ...(wiki ? { wiki: true } : {}) })
	);
	ok(res, `thread in ${tier}`);
	return res.records[0].shortname;
}

/** The app's wiki edit of the text: a body-only patch of `body` and `edited_at`. */
const editText = (token: string, subpath: string, shortname: string, text: string) =>
	req(
		token,
		'patch',
		'content',
		subpath,
		shortname,
		bodyOnly({ body: text, edited_at: new Date().toISOString() })
	);

async function stored(subpath: string, shortname: string): Promise<any> {
	return api(admin).entry(`content/${SPACE}/${subpath}/${shortname}`);
}

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	useClient(admin);
	await runInstall({ ...ittestInput(), categories: EXTRA }, () => {});
	[own, oth, norole, mod, fa, crHolder] = await Promise.all([
		user('itwown', rolesForForumRole(SPACE, 'member')),
		user('itwoth', rolesForForumRole(SPACE, 'member')),
		// signed in, without the forum's member role (dmart's sign-up default is another space's)
		user('itwnone', []),
		user('itwmod', rolesForForumRole(SPACE, 'moderator')),
		user('itwadm', rolesForForumRole(SPACE, 'admin')),
		user('itwcr', rolesForForumRole(SPACE, 'member'))
	]);
	// a custom role that may reply in the private category (and moderate nothing)
	const role = await putCustomRole({
		key: 'rwikirepl',
		name: { en: 'Vault repliers' },
		powers: { wvault: 'reply' }
	});
	await grantRoles(crHolder.shortname, [...rolesForForumRole(SPACE, 'member'), role]);
}, 120_000);

afterAll(async () => {
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, MGMT);
});

describe('a wiki thread, edited by a member who is not its author', () => {
	it('edits the text of a wiki thread in each tier where members reply', async () => {
		expect([...WIKI_TIERS].sort()).toEqual(['mem', 'memreply', 'pub', 'pubreply']);
		for (const tier of WIKI_TIERS) {
			// staff start the threads of the members-reply levels; members their own tiers'
			const author = tier === 'pubreply' || tier === 'memreply' ? fa : own;
			const w = await wikiThread(author.token, tier);
			ok(await editText(oth.token, folder(tier), w, `edited in ${tier}`), tier);
			const got = await stored(folder(tier), w);
			expect(got.payload.body.body).toBe(`edited in ${tier}`);
			expect(got.payload.body.title).toBe('W');
			expect(got.owner_shortname).toBe(author.shortname);
		}
	});

	it('is refused on a thread that is not a wiki', async () => {
		const n = await wikiThread(own.token, 'pub', false);
		refused(await editText(oth.token, folder('pub'), n, 'nope'));
		expect((await stored(folder('pub'), n)).payload.body.body).toBe('W body');
	});

	it('is refused every key but the text and its edit date, and a whole update', async () => {
		const w = await wikiThread(own.token, 'pub');
		const fields = wikiRestrictedFields();
		// every thread key but the text, the wiki flag and revisions among them
		for (const k of ['title', 'wiki', 'tags', 'locked', 'pinned', 'deleted', 'revisions'])
			expect(fields).toContain(`payload.body.${k}`);
		for (const k of ['payload.schema_shortname', 'tags', 'acl', 'displayname', 'is_active'])
			expect(fields).toContain(k);
		expect(fields).not.toContain('payload.body.body');
		expect(fields).not.toContain('payload.body.edited_at');
		for (const f of fields) {
			let attrs: Record<string, unknown>;
			if (f.startsWith('payload.body.')) {
				const k = f.slice('payload.body.'.length);
				// a value of the key's own kind where it has one; null removes it, which is refused too
				const v: Record<string, unknown> = {
					title: 'renamed',
					wiki: false,
					tags: ['x'],
					locked: false,
					pinned: false,
					deleted: false,
					revisions: null,
					accepted_reply: null,
					poll: null,
					event: null,
					// an empty object changes nothing in dmart's deep merge (and is let through)
					fields: { x: 'y' },
					quote_of: null,
					parent: null
				};
				attrs = bodyOnly({ body: 'sneaky', [k]: k in v ? v[k] : 'x' });
			} else if (f === 'payload.schema_shortname')
				attrs = {
					payload: {
						content_type: 'json',
						schema_shortname: 'thread_discussion',
						body: { body: 's' }
					}
				};
			else {
				const v: Record<string, unknown> = {
					tags: ['x'],
					is_active: true,
					displayname: { en: 'x' },
					description: { en: 'x' },
					relationships: [],
					collaborators: {},
					acl: [],
					is_open: true
				};
				attrs = { [f]: f in v ? v[f] : 'x', ...bodyOnly({ body: 'sneaky' }) };
			}
			refused(await req(oth.token, 'patch', 'content', folder('pub'), w, attrs), f);
		}
		// the kept versions, sent empty
		refused(
			await req(oth.token, 'patch', 'content', folder('pub'), w, bodyOnly({ revisions: [] }))
		);
		// an unchanged title is refused too: a listed key, whatever its value
		refused(
			await req(
				oth.token,
				'patch',
				'content',
				folder('pub'),
				w,
				bodyOnly({ title: 'W', body: 'x' })
			)
		);
		// another content type
		refused(
			await req(oth.token, 'patch', 'content', folder('pub'), w, {
				payload: { content_type: 'text', body: { body: 'x' } }
			})
		);
		// a whole update carries the title and schema
		refused(
			await req(
				oth.token,
				'update',
				'content',
				folder('pub'),
				w,
				content('thread_discussion', { ...threadBody('W'), wiki: true, body: 'replaced' })
			)
		);
		// and no delete or move
		refused(await req(oth.token, 'delete', 'content', folder('pub'), w));
		const got = await stored(folder('pub'), w);
		expect(got.payload.body).toMatchObject({ title: 'W', body: 'W body', wiki: true });
	});

	it('changes nothing it lists through an empty object (dmart’s deep merge of {})', async () => {
		const w = await wikiThread(own.token, 'pub');
		// a thread with kept versions, the staff flags stored and an accepted answer
		ok(
			await req(
				own.token,
				'patch',
				'content',
				folder('pub'),
				w,
				bodyOnly({
					body: 'second',
					revisions: [{ at: new Date().toISOString(), title: 'W', body: 'W body' }]
				})
			)
		);
		ok(
			await req(
				mod.token,
				'patch',
				'content',
				folder('pub'),
				w,
				bodyOnly({ locked: false, pinned: false })
			)
		);
		const before = (await stored(folder('pub'), w)).payload.body;
		expect(before.revisions).toHaveLength(1);
		for (const f of wikiRestrictedFields()) {
			const attrs = f.startsWith('payload.body.')
				? bodyOnly({ [f.slice('payload.body.'.length)]: {} })
				: f === 'payload.schema_shortname'
					? null
					: { [f]: {} };
			if (!attrs) continue;
			await req(oth.token, 'patch', 'content', folder('pub'), w, attrs);
			// refused, or a no-op: either way the stored thread is as it was
			const after = (await stored(folder('pub'), w)).payload.body;
			expect(after, `${f}: {}`).toEqual(before);
		}
		const meta = await stored(folder('pub'), w);
		expect(meta.is_active).toBe(true);
		expect(meta.displayname ?? null).toBeNull();
	});

	it('is refused where members do not reply, and to an account without the member role', async () => {
		for (const tier of ['pubstaff', 'memstaff', 'staff', 'priv'] as TierKey[]) {
			const w = await wikiThread(fa.token, tier);
			refused(await editText(oth.token, folder(tier), w, 'nope'), tier);
			// the custom role's Reply in the private category gives no wiki editing either
			if (tier === 'priv') refused(await editText(crHolder.token, folder(tier), w, 'nope'));
			expect((await stored(folder(tier), w)).payload.body.body).toBe('W body');
		}
		for (const tier of ['pub', 'mem'] as TierKey[]) {
			const w = await wikiThread(own.token, tier);
			refused(await editText(norole.token, folder(tier), w, 'nope'), `no role, ${tier}`);
		}
	});

	it('is refused on a locked or deleted wiki thread, and again allowed once unlocked', async () => {
		const w = await wikiThread(own.token, 'pub');
		ok(await req(mod.token, 'patch', 'content', folder('pub'), w, bodyOnly({ locked: true })));
		refused(await editText(oth.token, folder('pub'), w, 'while locked'));
		ok(await req(mod.token, 'patch', 'content', folder('pub'), w, bodyOnly({ locked: false })));
		ok(await editText(oth.token, folder('pub'), w, 'after unlock'));
		// the author's soft delete (the app's: text cleared, versions dropped)
		ok(
			await req(
				own.token,
				'patch',
				'content',
				folder('pub'),
				w,
				bodyOnly({ deleted: true, body: '', revisions: null })
			)
		);
		refused(await editText(oth.token, folder('pub'), w, 'brought back'));
		expect((await stored(folder('pub'), w)).payload.body.body ?? '').toBe('');
	});

	it('gives a reply marked wiki no editors, nor a record without a thread schema', async () => {
		const w = await wikiThread(own.token, 'pub');
		const sub = `${folder('pub')}/${w}`;
		const r = await mk(
			own.token,
			'content',
			sub,
			'auto',
			content('reply', { body: 'a reply', quote_of: null, deleted: false, wiki: true })
		);
		ok(r, 'reply with wiki');
		refused(await editText(oth.token, sub, r.records[0].shortname, 'nope'), 'wiki reply');
		const bare = await mk(own.token, 'content', sub, 'auto', {
			payload: { content_type: 'json', body: { body: 'bare', wiki: true } }
		});
		ok(bare, 'schema-less record');
		refused(await editText(oth.token, sub, bare.records[0].shortname, 'nope'), 'schema-less');
		// A record with a thread schema under a thread (member_post sets no schema, and no folder
		// policy binds below a category) passes the filter: it is its maker's own, never listed as
		// a reply or a thread by the app, so others editing its text reaches nothing.
		const odd = await mk(
			own.token,
			'content',
			sub,
			'auto',
			content('thread_discussion', { ...threadBody('odd'), wiki: true })
		);
		ok(odd, 'thread-schema record under a thread');
		ok(await editText(oth.token, sub, odd.records[0].shortname, 'reachable'), 'documented');
	});

	it('leaves the author and the staff free: title, versions, the flag itself', async () => {
		const w = await wikiThread(own.token, 'pub');
		ok(
			await req(
				own.token,
				'patch',
				'content',
				folder('pub'),
				w,
				bodyOnly({
					title: 'Renamed',
					body: 'mine',
					revisions: [{ at: new Date().toISOString(), title: 'W', body: 'W body' }]
				})
			)
		);
		ok(await req(own.token, 'patch', 'content', folder('pub'), w, bodyOnly({ wiki: false })));
		refused(await editText(oth.token, folder('pub'), w, 'after wiki off'));
		ok(await req(mod.token, 'patch', 'content', folder('pub'), w, bodyOnly({ wiki: true })));
		ok(await editText(oth.token, folder('pub'), w, 'wiki again'));
		ok(
			await req(
				mod.token,
				'patch',
				'content',
				folder('pub'),
				w,
				bodyOnly({ title: 'Staff title', body: 'staff text' })
			)
		);
		// staff edit a wiki thread in a staff tier
		const s = await wikiThread(fa.token, 'staff');
		ok(await editText(mod.token, folder('staff'), s, 'staff wiki edit'));
		// a member still edits its own reply and its own plain thread
		const n = await wikiThread(oth.token, 'pub', false);
		ok(await req(oth.token, 'patch', 'content', folder('pub'), n, bodyOnly({ title: 'mine' })));
		const rp = await reply(oth.token, `${folder('pub')}/${w}`, 'my reply');
		ok(
			await req(oth.token, 'patch', 'content', `${folder('pub')}/${w}`, rp, bodyOnly({ body: 'x' }))
		);
		// a member who is not the author never turns the flag on, on someone else's thread
		const plain = await wikiThread(own.token, 'pub', false);
		refused(
			await req(oth.token, 'patch', 'content', folder('pub'), plain, bodyOnly({ wiki: true }))
		);
	});
});

describe('a wiki edit’s record', () => {
	let w = '';
	let sub = '';
	let rec = '';
	const record = (token: string, shortname = 'auto', subpath = sub) =>
		mk(token, 'comment', subpath, shortname, {
			payload: {
				content_type: 'json',
				body: {
					at: new Date().toISOString(),
					body: 'new text',
					prev_at: new Date(Date.now() - 60_000).toISOString(),
					prev: 'old text'
				}
			}
		});

	beforeAll(async () => {
		w = await wikiThread(own.token, 'pub');
		sub = `${folder('pub')}/${w}`;
	});

	it('is a comment on the thread the editor creates, owned by it, which everyone reads', async () => {
		const res = await record(oth.token);
		ok(res);
		rec = res.records[0].shortname;
		// the create's answer dates the record (with the host's zone, which a read leaves out)
		expect(res.records[0].attributes?.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+/);
		for (const token of [oth.token, own.token, undefined]) {
			const found = (await attachments(token, sub, true)).find((r) => r.shortname === rec);
			expect(found?.resource_type).toBe('comment');
			expect(found?.attributes?.owner_shortname).toBe(oth.shortname);
			expect(typeof found?.attributes?.created_at).toBe('string');
		}
	});

	it('is changed or taken back by no member, its writer included; staff delete one', async () => {
		const patchIt = (token: string) =>
			req(token, 'patch', 'comment', sub, rec, {
				payload: { content_type: 'json', body: { prev: 'rewritten' } }
			});
		for (const token of [oth.token, own.token]) {
			refused(await patchIt(token), 'patch');
			refused(await req(token, 'delete', 'comment', sub, rec), 'delete');
			// a create at the same address is an update of it
			refused(await record(token, rec), 're-create');
		}
		const found = (await attachments(admin, sub, true)).find((r) => r.shortname === rec);
		expect(found?.attributes?.payload?.body?.prev).toBe('old text');
		// staff remove one (an abusive text)
		const extra = await record(oth.token);
		ok(extra);
		ok(await req(mod.token, 'delete', 'comment', sub, extra.records[0].shortname));
	});

	it('is made only where members reply, and never by an account without the member role', async () => {
		const s = await wikiThread(fa.token, 'staff');
		refused(await record(oth.token, 'auto', `${folder('staff')}/${s}`), 'staff tier');
		refused(await record(norole.token), 'no role');
		// staff record their wiki edits in a staff tier
		ok(await record(mod.token, 'auto', `${folder('staff')}/${s}`), 'staff');
	});
});

describe('a member lock on a wiki thread (dmart: update implies lock)', () => {
	it('lets a member who may edit the text lock it for dmart’s lock period; staff break it', async () => {
		const w = await wikiThread(own.token, 'pub');
		const path = `${SPACE}/${folder('pub')}/${w}`;
		const lock = await (await api(oth.token).raw('PUT', `/managed/lock/content/${path}`)).json();
		// a residual risk (model/wiki.ts): csdmart's LockService takes `update` as `lock`
		ok(lock, 'member lock');
		expect(lock.attributes?.locked_by).toBe(oth.shortname);
		refused(
			await req(own.token, 'patch', 'content', folder('pub'), w, bodyOnly({ body: 'mine' })),
			'author while locked'
		);
		// staff break it (mod_all's `unlock`), and the author edits again
		ok(await (await api(mod.token).raw('DELETE', `/managed/lock/${path}`)).json(), 'unlock');
		ok(await req(own.token, 'patch', 'content', folder('pub'), w, bodyOnly({ body: 'mine' })));
		// no lock on a thread that isn't a wiki
		const n = await wikiThread(own.token, 'pub', false);
		const none = await (
			await api(oth.token).raw('PUT', `/managed/lock/content/${SPACE}/${folder('pub')}/${n}`)
		).json();
		refused(none, 'lock on a plain thread');
	});
});

describe('the approval queue', () => {
	it('takes wiki editing off a member it holds, and the trusted role gives it back', async () => {
		const member = `${SPACE}_member`;
		const queued = buildRoles(SPACE, { queue: true }).find((r) => r.shortname === member)!;
		const open = buildRoles(SPACE).find((r) => r.shortname === member)!;
		expect(queued.permissions).not.toContain(`${SPACE}_member_wiki`);
		expect(queued.permissions).not.toContain(`${SPACE}_member_wiki_log`);
		const w = await wikiThread(own.token, 'pub');
		ok(
			await req(admin, 'update', 'role', 'roles', member, { permissions: queued.permissions }, MGMT)
		);
		try {
			refused(await editText(oth.token, folder('pub'), w, 'held'));
			await grantRoles(oth.shortname, [...rolesForForumRole(SPACE, 'member'), `${SPACE}_trusted`]);
			ok(await editText(oth.token, folder('pub'), w, 'trusted'));
		} finally {
			ok(
				await req(admin, 'update', 'role', 'roles', member, { permissions: open.permissions }, MGMT)
			);
			await grantRoles(oth.shortname, rolesForForumRole(SPACE, 'member'));
		}
	});
});

/** The thread as the app reads it (the global admin's read of the record, through the mapper). */
async function readThread(tier: TierKey, shortname: string): Promise<Thread> {
	const rec = (await list(admin, `/${folder(tier)}`, true)).find((r) => r.shortname === shortname);
	return toThread(rec);
}

describe('the app’s wiki flow', () => {
	it('the author marks it, another member edits the text, the history names both', async () => {
		const w = await wikiThread(own.token, 'pub', false, 'App flow');
		useClient(own.token);
		expect(await probeWiki()).toBe('ready');
		await setWiki(await readThread('pub', w), true);
		expect((await readThread('pub', w)).body.wiki).toBe(true);

		useClient(oth.token);
		expect(await editWiki(await readThread('pub', w), 'Edited by another member', [])).toEqual([]);
		const t1 = await readThread('pub', w);
		expect(t1.body.body).toBe('Edited by another member');
		expect(t1.body.title).toBe('App flow');
		expect(t1.body.revisions).toEqual([]);
		// dated by dmart's stamp of its record: dmart's local time, no zone
		expect(t1.body.edited_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}$/);

		// the author edits again: its own versions kept, and recorded as well
		useClient(own.token);
		await editPost(t1, { body: 'The author again' });
		const t2 = await readThread('pub', w);

		// a visitor reads the records and the history
		useClient(null);
		const edits = await listWikiEdits(t2);
		expect(edits.map((e) => e.editor)).toEqual([oth.shortname, own.shortname]);
		const h = editHistory(t2, edits);
		expect(h.versions.map((v) => [v.kind, v.by, v.wiki])).toEqual([
			['current', own.shortname, true],
			['earlier', oth.shortname, true],
			['original', own.shortname, false]
		]);
		expect(
			h.versions[1].lines.some((l) => l.kind === 'add' && l.text === 'Edited by another member')
		).toBe(true);
	});

	it('a wiki edit of a thread that isn’t one is refused, and its stray record is left out', async () => {
		const n = await wikiThread(own.token, 'pub', false, 'Plain');
		useClient(oth.token);
		await expect(editWiki(await readThread('pub', n), 'nope', [])).rejects.toThrow();
		const t = await readThread('pub', n);
		expect(t.body.body).toBe('Plain body');
		useClient(null);
		const edits = await listWikiEdits(t);
		expect(edits).toHaveLength(1);
		expect(editHistory(t, edits).versions).toHaveLength(1);
	});
});

describe('a forum installed before wiki posts (init 1231af6), then updated', () => {
	// frozen: what 1231af6 stored (its read and moderator grants knew no `comment`)
	const OLD_READ_TYPES = ['content', 'folder', 'reaction', 'media', 'json'];
	const OLD_MOD_TYPES = ['content', 'reaction', 'media', 'json'];
	const WIKI_PERMS = [`${SPACE}_member_wiki`, `${SPACE}_member_wiki_log`];
	let old: string;

	const ok2 = (res: any, what: string) =>
		expect(res.status, `${what} ${JSON.stringify(res.error ?? null)}`).toBe('success');

	beforeAll(async () => {
		// a wiki-flagged thread from before (only the API could make one)
		old = await wikiThread(own.token, 'pub', true, 'Before');
		for (const name of WIKI_PERMS)
			ok2(await req(admin, 'delete', 'permission', 'permissions', name, {}, MGMT), name);
		for (const [name, types] of [
			[`${SPACE}_public_read`, OLD_READ_TYPES],
			[`${SPACE}_member_read`, OLD_READ_TYPES],
			[`${SPACE}_mod_all`, OLD_MOD_TYPES]
		] as const)
			ok2(
				await req(
					admin,
					'update',
					'permission',
					'permissions',
					name,
					{ resource_types: types },
					MGMT
				),
				name
			);
		for (const r of buildRoles(SPACE).filter(
			(x) => x.shortname.endsWith('_member') || x.shortname.endsWith('_trusted')
		))
			ok2(
				await req(
					admin,
					'update',
					'role',
					'roles',
					r.shortname,
					{
						permissions: r.permissions.filter((p) => !WIKI_PERMS.includes(p))
					},
					MGMT
				),
				r.shortname
			);
		for (const pt of ittestInput().settings.post_types) {
			const name = threadSchemaName(pt.key);
			const got = await api(admin).entry(`schema/${SPACE}/schema/${name}`);
			const body = got.payload.body;
			delete body.properties.wiki;
			ok2(
				await req(admin, 'update', 'schema', 'schema', name, {
					payload: { content_type: 'json', schema_shortname: 'meta_schema', body }
				}),
				name
			);
		}
		ok2(await req(admin, 'delete', 'content', 'settings', WIKI_READY), 'marker');
	}, 60_000);

	it('keeps working before "Update forum": posting and editing as before, no wiki editing', async () => {
		useClient(oth.token);
		expect(await probeWiki()).toBe('needs_update');
		const mine = await wikiThread(oth.token, 'pub', false, 'Still posting');
		const t = await readThread('pub', mine);
		await editPost(t, { title: 'Still editing', body: 'edited' });
		expect((await readThread('pub', mine)).body.title).toBe('Still editing');
		refused(await editText(oth.token, folder('pub'), old, 'not yet'));
		// the history of a post reads as before
		expect(editHistory(await readThread('pub', mine)).versions).toHaveLength(2);
		// the approval queue's role write names the wiki grants before they exist: harmless
		const member = buildRoles(SPACE).find((r) => r.shortname === `${SPACE}_member`)!;
		ok2(
			await req(
				admin,
				'update',
				'role',
				'roles',
				member.shortname,
				{ permissions: member.permissions },
				MGMT
			),
			'role'
		);
		await thread2(oth.token);
		ok2(
			await req(
				admin,
				'update',
				'role',
				'roles',
				member.shortname,
				{
					permissions: member.permissions.filter((p) => !WIKI_PERMS.includes(p))
				},
				MGMT
			),
			'role back'
		);
	});

	it('"Update forum" brings them: grants, the schemas’ flag, the marker', async () => {
		useClient(admin);
		await runInstall(await updateInput(SPACE), () => {});
		useClient(oth.token);
		expect(await probeWiki()).toBe('ready');
		for (const pt of ittestInput().settings.post_types) {
			const got = await api(admin).entry(`schema/${SPACE}/schema/${threadSchemaName(pt.key)}`);
			expect(got.payload.body.properties.wiki).toEqual({ type: 'boolean' });
		}
		const names = new Set(buildPermissions(SPACE).map((p) => p.shortname));
		for (const n of WIKI_PERMS) expect(names.has(n)).toBe(true);
		await editWiki(await readThread('pub', old), 'after the update', []);
		expect((await readThread('pub', old)).body.body).toBe('after the update');
		useClient(null);
		expect((await listWikiEdits(await readThread('pub', old))).map((e) => e.editor)).toEqual([
			oth.shortname
		]);
	});
});

/** A member's plain thread in `general` (throws on refusal). */
async function thread2(token: string): Promise<void> {
	const res = await mk(
		token,
		'content',
		folder('pub'),
		'auto',
		content('thread_discussion', threadBody('x'))
	);
	ok(res, 'post');
}
