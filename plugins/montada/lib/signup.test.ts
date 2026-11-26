// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { judge, lockedAccount, plugin, redeemers, selfRegistration } from './signup.mjs';

const CODE = 'ab'.repeat(15);
const NOW = Date.UTC(2026, 11, 9);
const invite = (body: Record<string, unknown>, schema = 'invite') => ({
	shortname: CODE,
	payload: { content_type: 'json', schema_shortname: schema, body }
});

describe('which events are self-registrations', () => {
	const ev = (o: Record<string, unknown> = {}) => ({
		space_name: 'management',
		subpath: '/users',
		shortname: 'newbie',
		action_type: 'create',
		resource_type: 'user',
		user_shortname: 'newbie',
		...o
	});

	it('an account made in management/users by itself', () => {
		expect(selfRegistration(ev())).toBe('newbie');
		expect(selfRegistration(ev({ subpath: 'users' }))).toBe('newbie');
	});

	it('never one an admin made, nor anything else', () => {
		expect(selfRegistration(ev({ user_shortname: 'fa_admin' }))).toBeNull();
		expect(selfRegistration(ev({ user_shortname: 'dmart' }))).toBeNull();
		expect(selfRegistration(ev({ action_type: 'update' }))).toBeNull();
		expect(selfRegistration(ev({ resource_type: 'content' }))).toBeNull();
		expect(selfRegistration(ev({ space_name: 'montada' }))).toBeNull();
		expect(selfRegistration(ev({ subpath: '/users/x' }))).toBeNull();
		expect(selfRegistration(ev({ shortname: 'a b', user_shortname: 'a b' }))).toBeNull();
		expect(selfRegistration(null)).toBeNull();
	});
});

describe('who used an invite', () => {
	it('each record counts for its owner, the notifier’s for the member it names, once each', () => {
		const rec = (shortname: string, owner: string) => ({
			resource_type: 'json',
			shortname,
			attributes: { owner_shortname: owner }
		});
		expect(
			redeemers(
				{
					json: [
						rec('bob', 'bob'),
						rec('carol', 'montada_notifier'),
						rec('dave', 'mallory'),
						rec('a b', 'a b'),
						rec('bob', 'montada_notifier')
					],
					media: [rec('eve', 'eve')]
				},
				'montada_notifier'
			)
		).toEqual(['bob', 'carol', 'mallory']);
		expect(redeemers(undefined, 'montada_notifier')).toEqual([]);
	});
});

describe('the verdict on a sign-up', () => {
	const base = {
		mode: 'invite',
		code: CODE,
		invite: invite({ max_uses: 2 }),
		uses: [] as string[] | null,
		user: 'newbie',
		now: NOW
	};

	it('open (or anything unknown) does nothing; closed locks', () => {
		expect(judge({ ...base, mode: 'open' })).toEqual({ do: 'nothing' });
		expect(judge({ ...base, mode: undefined })).toEqual({ do: 'nothing' });
		expect(judge({ ...base, mode: 'closed' })).toEqual({ do: 'lock', reason: 'closed' });
	});

	it('invite: a missing or malformed code, or an invite that is not one, locks', () => {
		expect(judge({ ...base, code: undefined })).toEqual({ do: 'lock', reason: 'no_code' });
		expect(judge({ ...base, code: 'ABAB' })).toEqual({ do: 'lock', reason: 'no_code' });
		expect(judge({ ...base, invite: null })).toEqual({ do: 'lock', reason: 'unknown_code' });
		expect(judge({ ...base, invite: invite({ max_uses: 2 }, 'other') })).toEqual({
			do: 'lock',
			reason: 'unknown_code'
		});
		expect(judge({ ...base, invite: invite({ max_uses: 0 }) })).toEqual({
			do: 'lock',
			reason: 'unknown_code'
		});
	});

	it('invite: revoked, then expired, then used up', () => {
		expect(judge({ ...base, invite: invite({ max_uses: 2, revoked: true }) })).toEqual({
			do: 'lock',
			reason: 'revoked'
		});
		expect(judge({ ...base, invite: invite({ max_uses: 2, expires_at: NOW }) })).toEqual({
			do: 'lock',
			reason: 'expired'
		});
		expect(judge({ ...base, invite: invite({ max_uses: 2, expires_at: NOW + 1 }) })).toEqual({
			do: 'accept',
			record: true
		});
		expect(judge({ ...base, uses: ['a', 'b'] })).toEqual({ do: 'lock', reason: 'used_up' });
		expect(judge({ ...base, uses: ['a'] })).toEqual({ do: 'accept', record: true });
	});

	it('a use already recorded for this member is not counted again; unknown uses let it through', () => {
		expect(judge({ ...base, uses: ['a', 'newbie'] })).toEqual({ do: 'accept', record: false });
		expect(judge({ ...base, uses: null })).toEqual({ do: 'accept', record: true });
	});
});

describe('the locked account', () => {
	it('is inactive, keeps everything else, and carries why in its payload', () => {
		const a = {
			shortname: 'newbie',
			is_active: true,
			roles: ['montada_member'],
			email: 'n@x.test',
			payload: { content_type: 'json', body: { invite: CODE } }
		};
		expect(lockedAccount(a, 'used_up', NOW)).toEqual({
			...a,
			is_active: false,
			payload: {
				content_type: 'json',
				body: { invite: CODE, signup_lock: { reason: 'used_up', at: NOW } }
			}
		});
		expect(lockedAccount({ shortname: 'x', payload: null }, 'closed', NOW).payload).toEqual({
			content_type: 'json',
			body: { signup_lock: { reason: 'closed', at: NOW } }
		});
	});
});

interface World {
	ready?: boolean;
	mode?: string;
	account?: Record<string, unknown> | null;
	invite?: Record<string, unknown> | null;
	uses?: any;
	usesHttp?: number;
	token?: string | null;
	write?: Record<string, unknown>;
	fail?: 'load_user';
}

function world(w: World) {
	const calls: string[] = [];
	const updates: any[] = [];
	const writes: any[] = [];
	const ctx = {
		space: 'montada',
		conf: { bot: 'montada_notifier' },
		now: () => NOW,
		log: () => {},
		loadEntry: async (subpath: string, shortname: string) => {
			calls.push(`load_entry ${subpath}/${shortname}`);
			if (shortname === 'invites_ready') return w.ready === false ? null : { shortname };
			if (shortname === 'forum')
				return { shortname, payload: { body: { access: { signup: w.mode ?? 'invite' } } } };
			if (subpath === '/invites')
				return w.invite === undefined ? invite({ max_uses: 1 }) : w.invite;
			return null;
		},
		callback: async (op: string, args: any) => {
			calls.push(op);
			if (op === 'load_user') {
				if (w.fail === 'load_user') throw new Error('stdin closed');
				return w.account === undefined
					? {
							shortname: 'newbie',
							is_active: true,
							payload: { content_type: 'json', body: { invite: CODE } }
						}
					: w.account;
			}
			if (op === 'update_user') {
				updates.push(args.user);
				return { code: 0 };
			}
			return null;
		},
		token: async () => (w.token === undefined ? 'tok' : w.token),
		entry: async () => {
			calls.push('entry');
			return {
				http: w.usesHttp ?? 200,
				shortname: CODE,
				attachments: { json: w.uses ?? [] }
			};
		},
		request: async (_type: string, record: any) => {
			calls.push('request');
			writes.push(record);
			return w.write ?? { status: 'success' };
		}
	};
	const ev = (o: Record<string, unknown> = {}) => ({
		space_name: 'management',
		subpath: '/users',
		shortname: 'newbie',
		action_type: 'create',
		resource_type: 'user',
		user_shortname: 'newbie',
		...o
	});
	return { ctx, calls, updates, writes, ev };
}

describe('the hook', () => {
	it('with a valid invite: lets the account be and records its use as the notifier', async () => {
		const w = world({});
		expect(await plugin.hook!(w.ev(), w.ctx)).toEqual({ status: 'ok' });
		expect(w.updates).toEqual([]);
		expect(w.writes).toEqual([
			expect.objectContaining({
				resource_type: 'json',
				subpath: `/invites/${CODE}`,
				shortname: 'newbie'
			})
		]);
	});

	it('locks a sign-up with a used-up invite, and records nothing', async () => {
		const used = [{ shortname: 'bob', attributes: { owner_shortname: 'bob' } }];
		const w = world({ uses: used });
		await plugin.hook!(w.ev(), w.ctx);
		expect(w.updates).toHaveLength(1);
		expect(w.updates[0]).toMatchObject({
			shortname: 'newbie',
			is_active: false,
			payload: { body: { invite: CODE, signup_lock: { reason: 'used_up', at: NOW } } }
		});
		expect(w.writes).toEqual([]);
	});

	it('locks every self-registration while sign-up is closed, without reading an invite', async () => {
		const w = world({ mode: 'closed' });
		await plugin.hook!(w.ev(), w.ctx);
		expect(w.updates[0]).toMatchObject({ is_active: false });
		expect(w.calls).not.toContain('entry');
	});

	it('does nothing in open mode, before Update forum, or for an account an admin made', async () => {
		for (const w of [world({ mode: 'open' }), world({ ready: false })]) {
			await plugin.hook!(w.ev(), w.ctx);
			expect(w.calls).not.toContain('load_user');
			expect(w.updates).toEqual([]);
		}
		const w = world({ mode: 'closed' });
		await plugin.hook!(w.ev({ user_shortname: 'fa_admin' }), w.ctx);
		expect(w.calls).toEqual([]);
	});

	it('locks only on a positive finding: unreadable uses let the sign-up through', async () => {
		for (const w of [world({ usesHttp: 404 }), world({ token: null })]) {
			await plugin.hook!(w.ev(), w.ctx);
			expect(w.updates).toEqual([]);
		}
		// an invite that is not there is a finding
		const gone = world({ invite: null });
		await plugin.hook!(gone.ev(), gone.ctx);
		expect(gone.updates[0]).toMatchObject({
			payload: { body: { signup_lock: { reason: 'unknown_code' } } }
		});
	});

	it('never throws: a failing callback answers ok', async () => {
		const w = world({ fail: 'load_user' });
		expect(await plugin.hook!(w.ev(), w.ctx)).toEqual({ status: 'ok' });
		expect(plugin.failed!(new Error('x'), 'hook')).toEqual({ status: 'ok' });
	});

	it('an account already inactive, or a redelivered sign-up already counted, is left alone', async () => {
		const off = world({
			account: { shortname: 'newbie', is_active: false, payload: { body: { invite: CODE } } }
		});
		await plugin.hook!(off.ev(), off.ctx);
		expect(off.updates).toEqual([]);
		const again = world({
			uses: [{ shortname: 'newbie', attributes: { owner_shortname: 'montada_notifier' } }]
		});
		await plugin.hook!(again.ev(), again.ctx);
		expect(again.updates).toEqual([]);
		expect(again.writes).toEqual([]);
	});
});
