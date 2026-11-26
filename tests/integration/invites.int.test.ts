/* eslint-disable @typescript-eslint/no-explicit-any */
// Invite links (/invites/<code>, model/invites.ts) against the live dmart, with or without
// Montada's plugins (this file never changes the sign-up mode): the install writes the folder,
// schema and marker; forum admins make, list and revoke invites; a visitor reads one invite and its
// uses by the exact code and can't list or search the folder in any way, nor can a member; a member
// records its own use once and can't count one for someone else, make an invite or change one; the
// schema refuses a bad invite; the sign-up page's check reads each state as a visitor; an account
// the sign-up plugin locked shows on the Users page and a forum admin lets it in; and a forum from
// before invites reads as "needs update" until "Update forum".
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});
// the Users page's service reads the signed-in admin from the session
const sess = vi.hoisted(() => ({ session: { user: null as { shortname: string } | null } }));
vi.mock('$lib/state/session.svelte', () => sess);

import {
	createInvite,
	listInvites,
	probeInvites,
	revokeInvite
} from '$lib/forum/admin/invitesAdmin';
import { activateAccount, listForumUsers } from '$lib/forum/admin/users';
import { checkInvite, redeemInvite } from '$lib/forum/invites';
import { INVITE_CODE } from '$lib/model/invites';
import { INVITES_READY } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import { inviteSchema } from '$lib/model/schemas';
import { runInstall, updateInput } from '$lib/setup/installer';
import { SPACE, content, freshForum, mk, req, useClient } from './forum';
import { adminToken, api, grantRoles, login, registerUser, wsFrames } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let fa: U, m: U, m2: U;
const DAY = 24 * 60 * 60 * 1000;

/** An invite made by the forum admin through the app's own service. */
async function invite(maxUses: number, expiry: 1 | 7 | 30 | null = 7): Promise<string> {
	useClient(fa.token);
	return createInvite(maxUses, expiry);
}

/** The invite entry as a visitor reads it (GET /public/entry, with its attachments). */
async function visitorRead(code: string): Promise<{ http: number; body: any }> {
	const res = await api().raw(
		'GET',
		`/public/entry/content/${SPACE}/invites/${code}?retrieve_json_payload=true&retrieve_attachments=true`
	);
	return { http: res.status, body: res.ok ? await res.json() : null };
}

const use = (token: string, code: string, name: string) =>
	mk(token, 'json', `invites/${code}`, name, {
		payload: { content_type: 'json', body: { at: Date.now() } }
	});

beforeAll(async () => {
	await freshForum();
	[fa, m, m2] = await Promise.all([
		registerUser('itinvfa'),
		registerUser('itinvm'),
		registerUser('itinvn')
	]);
	await grantRoles(fa.shortname, rolesForForumRole(SPACE, 'admin'));
	await grantRoles(m.shortname, rolesForForumRole(SPACE, 'member'));
	await grantRoles(m2.shortname, rolesForForumRole(SPACE, 'member'));
	sess.session.user = { shortname: fa.shortname };
}, 120_000);

describe('invite links', () => {
	it('the install writes the folder, the schema and the marker', async () => {
		const root = await adminToken();
		expect((await api(root).entry(`folder/${SPACE}/__root__/invites`)).shortname).toBe('invites');
		const schema = await api(root).entry(`schema/${SPACE}/schema/invite`);
		expect(schema.payload?.body).toEqual(inviteSchema);
		useClient(fa.token);
		expect(await probeInvites()).toBe('ready');
	});

	it('a forum admin makes, lists and revokes invites', async () => {
		const a = await invite(3, 30);
		const b = await invite(1, null);
		expect(a).toMatch(INVITE_CODE);
		useClient(fa.token);
		const { items } = await listInvites({});
		const got = items.find((i) => i.code === a)!;
		expect(got).toMatchObject({ maxUses: 3, revoked: false, creator: fa.shortname, uses: [] });
		expect(got.expiresAt! - Date.now()).toBeGreaterThan(29 * DAY);
		expect(items.find((i) => i.code === b)?.expiresAt).toBeNull();
		// newest first
		expect(items.findIndex((i) => i.code === b)).toBeLessThan(items.findIndex((i) => i.code === a));

		await revokeInvite(got);
		const again = (await listInvites({})).items.find((i) => i.code === a)!;
		expect(again.revoked).toBe(true);
		expect(again.maxUses).toBe(3);
	});

	it('a visitor reads one invite, and its uses, by its exact code', async () => {
		const code = await invite(2);
		await use(m.token, code, m.shortname);
		const r = await visitorRead(code);
		expect(r.http).toBe(200);
		expect(r.body.payload.body.max_uses).toBe(2);
		expect(r.body.attachments.json.map((x: any) => x.shortname)).toEqual([m.shortname]);
		expect((await visitorRead('ee'.repeat(15))).http).toBe(404);
	});

	it('nobody but admins lists or searches /invites: visitors and members get nothing', async () => {
		const code = await invite(1);
		await use(m.token, code, m.shortname);
		const asks = [
			{ subpath: '/invites' },
			{ subpath: '/invites', exact_subpath: true },
			{ subpath: '/invites', filter_shortnames: [code] },
			{ subpath: '/', filter_shortnames: [code] },
			{ subpath: '/', search: code.slice(0, 8) },
			{ subpath: '/invites', search: code.slice(0, 8) },
			{ subpath: '/invites', type: 'attachments' },
			{ subpath: `/invites/${code}`, type: 'attachments' },
			{ subpath: '/invites', type: 'counters' },
			{ subpath: '/invites', type: 'subpath' },
			{ subpath: '/invites', type: 'random' },
			{ subpath: '/invites', type: 'tags' },
			{ subpath: '/invites', type: 'history', filter_shortnames: [code] },
			{
				subpath: '/invites',
				type: 'aggregation',
				aggregation_data: { group_by: ['@shortname'] }
			},
			{
				subpath: `/invites/${code}`,
				type: 'attachments_aggregation',
				aggregation_data: { group_by: ['@shortname'] }
			}
		];
		for (const who of [undefined, m.token]) {
			for (const q of asks) {
				const res = await api(who).query({ space_name: SPACE, ...q });
				const text = JSON.stringify(res);
				const what = `${who ? 'member' : 'visitor'} ${JSON.stringify(q)}`;
				// nothing at all of the invite: no row, no count, no name
				expect(text.includes(code), what).toBe(false);
				expect(text.includes(m.shortname), what).toBe(false);
				expect(res.records?.length ?? 0, what).toBe(0);
			}
		}
		// dmart's semantic search (members only; off without embeddings) finds nothing either
		const semantic = await api(m.token).raw('POST', '/managed/semantic-search', {
			query: code,
			space_name: SPACE
		});
		expect((await semantic.text()).includes(code)).toBe(false);
		// the admin does list it
		const all = await api(fa.token).query({
			space_name: SPACE,
			subpath: '/invites',
			filter_shortnames: [code]
		});
		expect(all.attributes?.total).toBe(1);
		// and a member hears nothing of new invites over the live socket
		const ws = await wsFrames(m.token, 'invites', 1200, () => invite(1));
		expect(ws.frames).toEqual([]);
	});

	it('a member counts one use, its own, whatever it writes, and changes nothing else', async () => {
		const code = await invite(2);
		expect((await use(m.token, code, m.shortname)).status).toBe('success');
		// more records, one named after someone else: still one use, m's
		await use(m.token, code, m2.shortname);
		await use(m.token, code, 'auto');
		useClient(null);
		expect(await checkInvite(code)).toBe('valid');
		useClient(fa.token);
		expect((await listInvites({})).items.find((i) => i.code === code)!.uses).toEqual([m.shortname]);
		// m2's own record, as the sign-up page writes it (dmart names it): not blocked by the record
		// named after m2, and it counts for m2
		useClient(m2.token);
		await redeemInvite(code);
		useClient(null);
		expect(await checkInvite(code)).toBe('used_up');
		useClient(fa.token);
		expect((await listInvites({})).items.find((i) => i.code === code)!.uses).toEqual(
			[m.shortname, m2.shortname].sort()
		);

		// no invite of its own, no change to one, no use taken back
		const fake = await mk(
			m.token,
			'content',
			'invites',
			'ff'.repeat(15),
			content('invite', { max_uses: 50 })
		);
		expect(fake.status).toBe('failed');
		const bare = await mk(m.token, 'content', 'invites', 'fe'.repeat(15), {
			payload: { content_type: 'json', body: { max_uses: 50 } }
		});
		expect(bare.status).toBe('failed');
		const change = await req(
			m.token,
			'update',
			'content',
			'invites',
			code,
			content('invite', { max_uses: 100 })
		);
		expect(change.status).toBe('failed');
		const undo = await req(m.token, 'delete', 'json', `invites/${code}`, m.shortname);
		expect(undo.status).toBe('failed');
		// a visitor writes nothing at all
		const anon = await api().request({
			request_type: 'create',
			space_name: SPACE,
			records: [
				{
					resource_type: 'json',
					subpath: `invites/${code}`,
					shortname: 'auto',
					attributes: { is_active: true, payload: { content_type: 'json', body: {} } }
				}
			]
		});
		expect(anon.status).toBe('failed');
	});

	it('the schema refuses an invite of no uses, too many, or an unknown key', async () => {
		for (const body of [{ max_uses: 0 }, { max_uses: 101 }, { max_uses: 1, note: 'x' }, {}]) {
			const res = await mk(
				fa.token,
				'content',
				'invites',
				'ac'.repeat(15),
				content('invite', body)
			);
			expect(res.status, JSON.stringify(body)).toBe('failed');
		}
	});

	it('the sign-up page reads each state as a visitor', async () => {
		const root = await adminToken();
		const valid = await invite(2);
		const used = await invite(1);
		await use(m.token, used, m.shortname);
		const revoked = await invite(5);
		useClient(fa.token);
		await revokeInvite((await listInvites({})).items.find((i) => i.code === revoked)!);
		// expired: an end in the past, as the global admin writes it
		const expired = 'ad'.repeat(15);
		const made = await mk(
			root,
			'content',
			'invites',
			expired,
			content('invite', { max_uses: 3, expires_at: Date.now() - 1000 })
		);
		expect(made.status, JSON.stringify(made)).toBe('success');

		useClient(null);
		expect(await checkInvite(valid)).toBe('valid');
		expect(await checkInvite(used)).toBe('used_up');
		expect(await checkInvite(revoked)).toBe('revoked');
		expect(await checkInvite(expired)).toBe('expired');
		expect(await checkInvite('ee'.repeat(15))).toBe('invalid');
		expect(await checkInvite('not-a-code')).toBe('invalid');
		// a record named after a member, written by someone else, counts for its writer
		const other = await invite(2);
		const byRoot = await mk(root, 'json', `invites/${other}`, m2.shortname, {
			payload: { content_type: 'json', body: { at: 1 } }
		});
		expect(byRoot.status).toBe('success');
		expect(await checkInvite(other)).toBe('valid');
		useClient(fa.token);
		expect((await listInvites({})).items.find((i) => i.code === other)!.uses).toEqual(['dmart']);
	});

	it('an account the sign-up plugin locked shows as such, and a forum admin lets it in', async () => {
		const root = await adminToken();
		const x = await registerUser('itinvx');
		await grantRoles(x.shortname, rolesForForumRole(SPACE, 'member'));
		// what montada_signup leaves (here written by the global admin)
		const locked = await api(root).request({
			request_type: 'update',
			space_name: 'management',
			records: [
				{
					resource_type: 'user',
					subpath: 'users',
					shortname: x.shortname,
					attributes: {
						is_active: false,
						payload: {
							content_type: 'json',
							body: { invite: 'ee'.repeat(15), signup_lock: { reason: 'unknown_code', at: 1 } }
						}
					}
				}
			]
		});
		expect(locked.status, JSON.stringify(locked)).toBe('success');
		expect((await login(x.shortname, x.password)).error?.code).toBe(110);

		useClient(fa.token);
		const row = (await listForumUsers({ search: x.shortname })).items.find(
			(u) => u.shortname === x.shortname
		);
		expect(row).toMatchObject({ banned: true, signupLock: 'unknown_code' });
		await activateAccount(x.shortname, []);
		const after = (await listForumUsers({ search: x.shortname })).items.find(
			(u) => u.shortname === x.shortname
		);
		expect(after).toMatchObject({ banned: false, signupLock: null });
		expect((await login(x.shortname, x.password)).status).toBe('success');
		const stored = await api(root).entry(`user/management/users/${x.shortname}`);
		expect(stored.payload?.body).toEqual({ invite: 'ee'.repeat(15) });
	});

	it('a forum from before invites needs "Update forum", which brings the folder, schema, grants and marker', async () => {
		const root = await adminToken();
		const code = await invite(1);
		for (const [rt, sp, sn] of [
			['content', 'settings', INVITES_READY],
			['schema', 'schema', 'invite']
		]) {
			const del = await req(root, 'delete', rt, sp, sn, {});
			expect(del.status, `${sn}: ${JSON.stringify(del)}`).toBe('success');
		}
		useClient(fa.token);
		expect(await probeInvites()).toBe('needs_update');
		useClient(root);
		await runInstall(await updateInput(SPACE), () => {});
		useClient(fa.token);
		expect(await probeInvites()).toBe('ready');
		useClient(null);
		expect(await checkInvite(code)).toBe('valid');
	});
});
