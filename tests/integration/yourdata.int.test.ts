// Download my data, delete my account (round 2, feature 5) against the live dmart 1.8.2:
// - the export finds, by owner and per reading scope, every live thread and reply a member wrote
//   (a reply with its thread's title), its waiting post, saved post, follows, mutes, poll vote,
//   RSVP and reaction, and nothing of another member's;
// - "Delete my account" wipes the profile, then `/user/delete`: the account can't sign in, its
//   posts stay readable to members and visitors, its profile shows the wiped fields and no
//   picture, and the members directory and @mention suggestions leave it out at once ("Update
//   forum" then tags it unlisted too);
// - dmart itself lets a moderator delete itself (the app's guard is what refuses staff), and a
//   suspended member can't wipe its profile (so the app refuses it too).
/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it, vi } from 'vitest';

const me = vi.hoisted(() => ({
	session: {
		user: null as { shortname: string } | null,
		access: { canModerate: () => false }
	}
}));
vi.mock('$lib/state/session.svelte', () => me);
vi.mock('$lib/config', async () => {
	const { DMART_URL, SPACE } = await import('./env');
	return {
		getConfig: () => ({ dmartUrl: DMART_URL, space: SPACE }),
		loadConfig: async () => ({ dmartUrl: DMART_URL, space: SPACE })
	};
});
import { deleteOwnAccount, getEntry } from '$lib/dmart/client';
import { deleteRefusal, wipeOwnProfile } from '$lib/forum/deleteAccount';
import { followTopic } from '$lib/forum/followTopics';
import { setFollow } from '$lib/forum/follows';
import { membersPage } from '$lib/forum/members';
import { saveMutes } from '$lib/forum/mutes';
import { suggestUsers } from '$lib/forum/posting';
import { forgetProfile, getProfile, setOwnAvatar, updateOwnProfile } from '$lib/forum/profiles';
import { setSaved } from '$lib/forum/saved';
import { createSeries } from '$lib/forum/series';
import { gatherYourData, type ExportProgress } from '$lib/forum/yourData';
import { toReply, toThread } from '$lib/model/mappers';
import { rolesForForumRole } from '$lib/model/permissions';
import { installSteps, updateInput } from '$lib/setup/installer';
import {
	SPACE,
	content,
	freshForum,
	ittestInput,
	list,
	mk,
	reply,
	req,
	thread,
	threadBody,
	useClient
} from './forum';
import { adminToken, api, grantRoles, login, registerUser } from './http';

/** A scheduled thread's publish time (a day after the test's own clock). */
const PUBLISH_AT = Date.now() + 86_400_000;

type U = Awaited<ReturnType<typeof registerUser>>;
const SCOPES = ['/c/pub', '/c/mem'];
const LINK = (p: string) => `https://forum.test${p}`;
const DELETED = 'Deleted member';

/** A 1x1 PNG. */
const PNG = Uint8Array.from(
	atob(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
	),
	(ch) => ch.charCodeAt(0)
);

let del: U, oth: U;
/** del's threads (public and members-only) and oth's poll thread. */
let pubThread: string, memThread: string, othThread: string;

async function member(prefix: string, displayname: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	const res = await mk(
		u.token,
		'content',
		`profiles/${u.shortname}`,
		'profile',
		content('profile', { displayname, bio: 'About me', locale: null, signature: 'Bye' })
	);
	expect(res.status).toBe('success');
	return u;
}

beforeAll(async () => {
	await freshForum();
	del = await member('itydel', 'Dalia');
	oth = await member('ityoth', 'Omar');
	pubThread = await thread(del.token, 'pub', 'general', 'Dalia in public');
	memThread = await thread(del.token, 'mem', 'lounge', 'Dalia among members');
	// oth's thread with a poll, which del answers in every way the export lists
	const res = await mk(
		oth.token,
		'content',
		'c/pub/general',
		'auto',
		content('thread_discussion', {
			...threadBody('Omar asks'),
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
	othThread = res.records[0].shortname;
}, 120_000);

describe('download my data', () => {
	it('lists what the member wrote and keeps, by owner, and nothing of anyone else', async () => {
		const at = `c/pub/general/${othThread}`;
		const kept = await reply(del.token, at, 'I would say tea');
		const gone = await reply(del.token, at, 'A reply taken back');
		expect(
			(
				await req(del.token, 'patch', 'content', at, gone, {
					payload: { content_type: 'json', body: { deleted: true, body: '' } }
				})
			).status
		).toBe('success');
		await reply(oth.token, at, 'Not Dalia’s');
		for (const [rt, name, body] of [
			['json', `vote_${del.shortname}`, { options: ['o1'] }],
			['json', 'rsvp_aaaabbbbccccdddd', { rsvp: 'going' }],
			['reaction', `${del.shortname}_like`, { kind: 'like' }]
		] as const) {
			const r = await mk(del.token, rt, at, name, { payload: { content_type: 'json', body } });
			expect(r.status, JSON.stringify(r.error ?? null)).toBe('success');
		}
		// a reaction on oth's reply is not del's
		expect(
			(
				await mk(oth.token, 'reaction', at, `${oth.shortname}_like`, {
					payload: { content_type: 'json', body: { kind: 'like' } }
				})
			).status
		).toBe('success');
		// a post waiting for review, in del's own folder
		const waiting = await mk(
			del.token,
			'content',
			`pending/${del.shortname}/general`,
			'auto',
			content('thread_discussion', threadBody('Dalia waits'))
		);
		expect(waiting.status, JSON.stringify(waiting.error ?? null)).toBe('success');
		// a thread scheduled for later (feature 13): in its author's own /scheduled folder
		const later = await mk(
			del.token,
			'content',
			`scheduled/${del.shortname}/general`,
			'auto',
			content('thread_discussion', { ...threadBody('Dalia later'), publish_at: PUBLISH_AT })
		);
		expect(later.status, JSON.stringify(later.error ?? null)).toBe('success');

		const admin = await adminToken();
		const othT = toThread(
			(await list(admin, '/c/pub/general', true)).find((x) => x.shortname === othThread)
		);
		const keptR = toReply((await list(admin, `/${at}`, true)).find((x) => x.shortname === kept));
		useClient(del.token);
		await setSaved(del.shortname, keptR, true);
		await setFollow(del.shortname, othT, 'following');
		await followTopic(del.shortname, 'tag', 'road-trips');
		await saveMutes(del.shortname, { members: [oth.shortname], categories: ['lounge'] }, false);
		// a thread series (round 3), in del's own /series folder
		const pubT = toThread(
			(await list(admin, '/c/pub/general', true)).find((x) => x.shortname === pubThread)
		);
		await createSeries(del.shortname, 'Dalia’s guide', pubT);

		const steps: ExportProgress[] = [];
		const file = await gatherYourData({
			user: del.shortname,
			scopes: SCOPES,
			categories: ittestInput().categories,
			locale: 'en',
			forum: { name: 'IT', address: LINK('/') },
			link: LINK,
			onProgress: (p) => steps.push(p)
		});

		expect(file.incomplete).toEqual([]);
		expect(file.account).toMatchObject({ username: del.shortname, email: del.email });
		expect(file.profile).toMatchObject({
			display_name: 'Dalia',
			bio: 'About me',
			signature: 'Bye'
		});
		expect(file.threads.map((t) => t.title).sort()).toEqual([
			'Dalia among members',
			'Dalia in public'
		]);
		const pub = file.threads.find((t) => t.title === 'Dalia in public')!;
		expect(pub).toMatchObject({
			body: 'Dalia in public body',
			category: { key: 'general' },
			post_type: 'discussion',
			link: LINK(`/t/general/${pubThread}`)
		});
		expect(file.threads.find((t) => t.title === 'Dalia among members')!.link).toBe(
			LINK(`/t/lounge/${memThread}`)
		);
		// the live reply, with its thread's title; the deleted one and oth's are not there
		expect(file.replies).toEqual([
			expect.objectContaining({
				body: 'I would say tea',
				thread: { title: 'Omar asks', link: LINK(`/t/general/${othThread}`) },
				link: LINK(`/t/general/${othThread}#${kept}`)
			})
		]);
		expect(file.poll_votes).toEqual([
			expect.objectContaining({ question: 'Tea or coffee?', options: ['Tea'] })
		]);
		expect(file.rsvps).toEqual([
			expect.objectContaining({
				answer: 'going',
				thread: expect.objectContaining({ title: 'Omar asks' })
			})
		]);
		expect(file.reactions).toEqual([expect.objectContaining({ kind: 'like', on: 'thread' })]);
		expect(file.waiting_posts).toEqual([
			expect.objectContaining({
				kind: 'thread',
				title: 'Dalia waits',
				category: expect.objectContaining({ key: 'general' })
			})
		]);
		expect(file.scheduled_posts).toEqual([
			expect.objectContaining({
				title: 'Dalia later',
				publish_at: new Date(PUBLISH_AT).toISOString(),
				category: expect.objectContaining({ key: 'general' })
			})
		]);
		expect(file.series).toEqual([
			{
				title: 'Dalia’s guide',
				threads: [
					{ category: { key: 'general', path: ['General'] }, link: LINK(`/t/general/${pubThread}`) }
				],
				updated_at: expect.any(String)
			}
		]);
		expect(file.saved_posts).toEqual([
			{ kind: 'reply', link: LINK(`/t/general/${othThread}#${kept}`), saved_at: expect.any(String) }
		]);
		expect(file.follows).toEqual([
			{
				kind: 'thread',
				state: 'following',
				thread: LINK(`/t/general/${othThread}`),
				since: expect.any(String)
			},
			{
				kind: 'tag',
				state: 'following',
				tag: 'road-trips',
				link: LINK('/tag/road-trips'),
				since: expect.any(String)
			}
		]);
		expect(file.mutes).toEqual({
			ignored_members: [oth.shortname],
			muted_categories: [{ key: 'lounge', path: ['lounge'] }]
		});
		// progress went through the steps, with counts
		expect(steps.find((s) => s.step === 'threads' && s.count === 1)).toBeTruthy();
		// (titles: oth's thread, which del's reply, vote, RSVP and reaction belong to)
		expect(new Set(steps.map((s) => s.step))).toEqual(
			new Set([
				'account',
				'threads',
				'replies',
				'votes',
				'titles',
				'waiting',
				'scheduled',
				'series',
				'saved',
				'follows',
				'mutes',
				'devices',
				'notify'
			])
		);
		// no phone notifications turned on: none (and the read did not fail: see `incomplete` above)
		expect(file.phone_notification_devices).toEqual([]);
		// no notification settings saved: none
		expect(file.notification_settings).toBeNull();
	});
});

describe('delete my account', () => {
	it('wipes the profile, deletes the account, and leaves the posts readable', async () => {
		useClient(del.token);
		await setOwnAvatar(del.shortname, new File([PNG], 'a.png', { type: 'image/png' }));
		useClient(oth.token);
		expect((await membersPage({ sort: 'newest' })).rows.map((r) => r.user)).toContain(
			del.shortname
		);
		expect((await suggestUsers('Dal')).map((p) => p.shortname)).toEqual([del.shortname]);

		useClient(del.token);
		await wipeOwnProfile(del.shortname, DELETED);
		// a second run (a retry after a failure) finishes without error
		await wipeOwnProfile(del.shortname, DELETED);
		await deleteOwnAccount();

		// the account is gone: no sign-in, no session, unreadable even to the global admin
		const again = await login(del.shortname, del.password);
		expect(again.status).toBe('failed');
		expect(again.error?.code).toBe(10);
		expect((await api(del.token).raw('GET', '/user/profile')).status).toBe(401);
		const account = await api(await adminToken()).entry(`user/management/users/${del.shortname}`);
		expect(account.status).toBe('failed');

		// its posts stay, for members and for visitors
		const asMember = await list(oth.token, '/c/pub/general', true);
		expect(asMember.find((x) => x.shortname === pubThread)?.attributes.owner_shortname).toBe(
			del.shortname
		);
		expect((await list(oth.token, '/c/mem/lounge', true)).map((x) => x.shortname)).toContain(
			memThread
		);
		const asVisitor = await api().entry(`content/${SPACE}/c/pub/general/${pubThread}`);
		expect(asVisitor.payload?.body?.title).toBe('Dalia in public');

		// the profile: the forum's "Deleted member", nothing else, no picture, marked deleted
		const stored = await api().entry(`content/${SPACE}/profiles/${del.shortname}/profile`);
		expect(stored.is_active).toBe(false);
		expect(stored.payload.body.displayname).toBe(DELETED);
		expect(stored.payload.body.bio ?? '').toBe('');
		expect(stored.payload.body.signature ?? '').toBe('');
		expect(stored.payload.body.show_online).toBe(false);
		expect(JSON.stringify(stored.attachments ?? {})).not.toContain('avatar');
		useClient(null);
		forgetProfile(del.shortname);
		expect(await getProfile(del.shortname)).toMatchObject({
			displayname: DELETED,
			bio: '',
			signature: '',
			avatar: null,
			deleted: true
		});

		// out of the directory and the mention suggestions at once
		useClient(oth.token);
		expect((await membersPage({ sort: 'newest' })).rows.map((r) => r.user)).not.toContain(
			del.shortname
		);
		expect(await suggestUsers('Dal')).toEqual([]);
		expect(await suggestUsers(del.shortname.slice(0, 5))).toEqual([]);

		// the name stays taken
		const taken = await api().raw(
			'GET',
			`/user/check-existing?shortname=${encodeURIComponent(del.shortname)}`
		);
		expect((await taken.json()).attributes?.unique).toBe(false);

		// "Update forum" tags the profile unlisted too (its account is gone)
		useClient(await adminToken());
		const directory = installSteps(await updateInput(SPACE)).find((s) => s.id === 'directory')!;
		await directory.run();
		const after = (await getEntry('content', `/profiles/${del.shortname}`, 'profile')) as any;
		expect(after.tags).toContain('unlisted');
	});

	it('a profile wiped for a delete that did not happen comes back with the next save', async () => {
		const rev = await member('ityrev', 'Rania');
		useClient(rev.token);
		await wipeOwnProfile(rev.shortname, DELETED);
		useClient(oth.token);
		expect((await membersPage({ sort: 'newest' })).rows.map((r) => r.user)).not.toContain(
			rev.shortname
		);
		// a save with nothing changed but the mark
		useClient(rev.token);
		await updateOwnProfile(rev.shortname, {}, { revive: true });
		let stored = await api().entry(`content/${SPACE}/profiles/${rev.shortname}/profile`);
		expect(stored.is_active).toBe(true);
		expect(stored.payload.body.displayname).toBe(DELETED);
		useClient(oth.token);
		expect((await membersPage({ sort: 'newest' })).rows.map((r) => r.user)).toContain(
			rev.shortname
		);
		// and a save with a change
		useClient(rev.token);
		await wipeOwnProfile(rev.shortname, DELETED);
		await updateOwnProfile(rev.shortname, { displayname: 'Rania again' }, { revive: true });
		stored = await api().entry(`content/${SPACE}/profiles/${rev.shortname}/profile`);
		expect(stored.is_active).toBe(true);
		expect(stored.payload.body.displayname).toBe('Rania again');
	});

	it('dmart lets a moderator delete itself: the refusal of staff is the app’s own', async () => {
		const mod = await registerUser('itymod');
		await grantRoles(mod.shortname, rolesForForumRole(SPACE, 'moderator'));
		expect(
			deleteRefusal({ role: 'moderator', moderatesAny: true, suspended: false, globalAdmin: false })
		).toBe('staff');
		const res = await api(mod.token).raw('POST', '/user/delete', {});
		expect(res.status).toBe(200);
		expect((await login(mod.shortname, mod.password)).status).toBe('failed');
	});

	it('a suspended member can’t wipe its profile, and the app refuses its delete', async () => {
		const sus = await member('itysus', 'Suspended');
		await grantRoles(sus.shortname, [`${SPACE}_suspended`]);
		useClient(sus.token);
		await expect(wipeOwnProfile(sus.shortname, DELETED)).rejects.toThrow();
		const stored = await api().entry(`content/${SPACE}/profiles/${sus.shortname}/profile`);
		expect(stored.payload.body.displayname).toBe('Suspended');
		expect(stored.is_active).toBe(true);
		expect(
			deleteRefusal({ role: 'member', moderatesAny: false, suspended: true, globalAdmin: false })
		).toBe('suspended');
		// the account itself is untouched
		expect((await login(sus.shortname, sus.password)).status).toBe('success');
	});
});
