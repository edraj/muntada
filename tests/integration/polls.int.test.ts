// Poll votes against the live dmart, through the app's own calls (forum/polls.ts): a member votes
// on another member's poll, changes the vote and takes it back. In a tier where members reply, the
// wiki grant (member_wiki, an update grant with a row filter) reaches the thread, and dmart then
// judges a create over the member's own vote as an update of it held to the thread's update
// grants, which a member lacks on someone else's thread: the change removes the vote and writes it
// again. (Events' RSVPs, the other answer a member changes, are in events.int.test.ts.)
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// The app's session, driven by hand: whoever `session.user` names is the member voting.
const sess = vi.hoisted(() => ({ session: { user: null as { shortname: string } | null } }));
vi.mock('$lib/state/session.svelte', () => sess);

import { listVotes, retractVote, vote } from '$lib/forum/polls';
import { toThread } from '$lib/model/mappers';
import { rolesForForumRole } from '$lib/model/permissions';
import { WIKI_TIERS } from '$lib/model/wiki';
import type { Thread } from '$lib/model/types';
import { SPACE, content, freshForum, list, mk, req, threadBody, useClient } from './forum';
import { adminToken, grantRoles, registerUser } from './http';

const { session } = sess;
type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let ann: U, bob: U;
let t: Thread;

beforeAll(async () => {
	admin = await adminToken();
	await freshForum();
	[ann, bob] = await Promise.all([registerUser('itpolla'), registerUser('itpollb')]);
	for (const u of [ann, bob]) await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	const res = await mk(
		ann.token,
		'content',
		'c/pub/general',
		'auto',
		content('thread_discussion', {
			...threadBody('Ann asks'),
			poll: {
				question: 'Tea or coffee?',
				options: [
					{ key: 'o1', label: 'Tea' },
					{ key: 'o2', label: 'Coffee' }
				],
				multiple: false,
				closes_at: null
			}
		})
	);
	expect(res.status).toBe('success');
	const rec = (await list(admin, '/c/pub/general', true)).find(
		(r) => r.shortname === res.records[0].shortname
	);
	t = toThread(rec);
}, 90_000);

afterAll(async () => {
	for (const u of [ann, bob])
		if (u) await req(admin, 'delete', 'user', 'users', u.shortname, {}, 'management');
});

describe('a poll vote on someone else’s thread', () => {
	it('is cast, changed and taken back by its member, in a tier with wiki editing', async () => {
		expect(WIKI_TIERS).toContain('pub');
		useClient(bob.token);
		session.user = { shortname: bob.shortname };
		const mine = async () =>
			(await listVotes(t)).filter((v) => v.owner === bob.shortname).map((v) => v.options);
		await vote(t, ['o1']);
		expect(await mine()).toEqual([['o1']]);
		await vote(t, ['o2'], true);
		expect(await mine()).toEqual([['o2']]);
		await retractVote(t);
		expect(await mine()).toEqual([]);
	});
});
