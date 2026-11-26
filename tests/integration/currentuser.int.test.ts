/* eslint-disable @typescript-eslint/no-explicit-any */
// dmart's `__current_user__` grants match a whole path segment, not a string prefix (review
// probe, 2026-12-03): a member whose name is a prefix of another's reaches nothing of the other's
// own folders (waiting posts, inbox, read marks, mutes, presence), nor does a suspended one reach
// another's suspension record.
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rolesForForumRole } from '$lib/model/permissions';
import { SPACE, content, failure, freshForum, list, mk, req, threadBody } from './forum';
import { adminToken, grantRoles, registerAs, strongPassword } from './http';

type U = Awaited<ReturnType<typeof registerAs>>;
const MEMBER = rolesForForumRole(SPACE, 'member');
let admin: string;
let short: U, long: U;
const everyone: string[] = [];

const refused = (res: any, what: string) => {
	expect(res.status, what).toBe('failed');
	expect([401, 220, 404].includes(failure(res).code as number), JSON.stringify(failure(res))).toBe(
		true
	);
};

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	const tag = randomBytes(3).toString('hex');
	short = await registerAs(`itcu${tag}`, strongPassword());
	long = await registerAs(`itcu${tag}xyz`, strongPassword());
	for (const u of [short, long]) {
		everyone.push(u.shortname);
		await grantRoles(u.shortname, MEMBER);
	}
}, 60_000);

afterAll(async () => {
	for (const u of everyone) await req(admin, 'delete', 'user', 'users', u, {}, 'management');
});

describe('__current_user__ is a whole segment', () => {
	it('a name that prefixes another reaches none of its own folders', async () => {
		const mine = await mk(
			long.token,
			'content',
			`pending/${long.shortname}/general`,
			'auto',
			content('thread_discussion', threadBody('mine'))
		);
		expect(mine.status).toBe('success');
		refused(
			await mk(
				short.token,
				'content',
				`pending/${long.shortname}/general`,
				'auto',
				content('thread_discussion', threadBody('x'))
			),
			'pending create'
		);
		expect(await list(short.token, `/pending/${long.shortname}`)).toEqual([]);
		refused(
			await req(
				short.token,
				'delete',
				'content',
				`pending/${long.shortname}/general`,
				mine.records[0].shortname
			),
			'pending delete'
		);
		const n = await mk(
			admin,
			'content',
			`notifications/${long.shortname}`,
			'auto',
			content('notification', {
				kind: 'mention',
				actor: 'x',
				target: { subpath: 'c/pub/general', shortname: 'x' },
				excerpt: 'x',
				read: false
			})
		);
		expect(await list(short.token, `/notifications/${long.shortname}`)).toEqual([]);
		refused(
			await req(
				short.token,
				'patch',
				'content',
				`notifications/${long.shortname}`,
				n.records[0].shortname,
				{
					payload: { content_type: 'json', body: { read: true } }
				}
			),
			'inbox patch'
		);
		refused(
			await mk(
				short.token,
				'content',
				`reads/${long.shortname}`,
				'k1',
				content('read_record', {
					thread_subpath: 'c/pub/general/x',
					seen: 0,
					read_at: new Date().toISOString()
				})
			),
			'reads'
		);
		refused(
			await mk(
				short.token,
				'content',
				`prefs/${long.shortname}`,
				'mutes',
				content('mute_list', { members: [], categories: [] })
			),
			'prefs'
		);
		refused(
			await mk(short.token, 'content', `profiles/${long.shortname}`, 'presence', {}),
			'presence'
		);
	});

	it('a suspended member reads no other suspension record, a prefixed name included', async () => {
		await grantRoles(short.shortname, [`${SPACE}_suspended`]);
		await grantRoles(long.shortname, [`${SPACE}_suspended`]);
		expect(
			(
				await mk(
					admin,
					'content',
					`standing/${long.shortname}`,
					'suspension',
					content('suspension', { until: Date.now() + 1e6, reason: 'secret', roles: [] })
				)
			).status
		).toBe('success');
		expect(await list(short.token, `/standing/${long.shortname}`)).toEqual([]);
		expect(await list(short.token, '/standing')).toEqual([]);
	});
});
