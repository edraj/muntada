/* eslint-disable @typescript-eslint/no-explicit-any */
// Events against the live dmart: a member's thread carries an event (the thread schema checks
// it); RSVPs are member-owned json attachments: a member answers, changes and removes their own
// answer, can neither change nor remove another's, and a record they make counts as theirs, never
// someone else's; visitors read the answers of a public thread, not of a members-only one; a
// member can't answer where they may not interact. /events lists the upcoming and past events of
// the readable scopes with one query each. A forum from before events (old thread schemas, no
// marker, no `features.events`) reads with events off until "Update forum" brings the schema, the
// switch and the marker.
import { beforeAll, describe, expect, it } from 'vitest';
import { answers, clearRsvp, eventsPage, listRsvps, setRsvp } from '$lib/forum/events';
import { fetchSettings } from '$lib/forum/settings';
import { storedEvent } from '$lib/model/event';
import { toThread } from '$lib/model/mappers';
import { EVENTS_READY } from '$lib/model/paths';
import { rolesForForumRole } from '$lib/model/permissions';
import { buildThreadSchema } from '$lib/model/schemas';
import type { Thread } from '$lib/model/types';
import { runInstall, updateInput } from '$lib/setup/installer';
import {
	SPACE,
	attachments,
	bodyOnly,
	content,
	failure,
	freshForum,
	list,
	mk,
	req,
	threadBody,
	useClient
} from './forum';
import { adminToken, api, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let ann: U, bob: U, cy: U;
const DAY = 86_400_000;
const NOW = Date.now();

const ev = (start: number, end: number | null = null) =>
	storedEvent({
		start,
		end,
		tz: 'Asia/Baghdad',
		location: 'Hall A',
		link: 'https://meet.example/x'
	});

/** A thread with an event, as `token`, read back as the global admin. */
async function eventThread(
	token: string,
	sub: string,
	title: string,
	event: unknown = ev(NOW + 3 * DAY)
): Promise<Thread> {
	const res = await mk(
		token,
		'content',
		sub,
		'auto',
		content('thread_discussion', { ...threadBody(title), event })
	);
	expect(res.status, JSON.stringify(res.error ?? null)).toBe('success');
	const name = res.records[0].shortname;
	return toThread(
		(await list(await adminToken(), `/${sub}`, true)).find((x: any) => x.shortname === name)
	);
}

async function member(prefix: string): Promise<U> {
	const u = await registerUser(prefix);
	await grantRoles(u.shortname, rolesForForumRole(SPACE, 'member'));
	return u;
}

beforeAll(async () => {
	await freshForum();
	[ann, bob, cy] = await Promise.all([member('itevann'), member('itevbob'), member('itevcy')]);
}, 120_000);

describe('events', () => {
	it('a member’s thread carries an event; the schema refuses a malformed one', async () => {
		const t = await eventThread(ann.token, 'c/pub/general', 'Supper club');
		expect(t.body.event).toMatchObject({ tz: 'Asia/Baghdad', location: 'Hall A' });
		for (const bad of [
			{ start: 'tomorrow', tz: 'UTC', until: 1 },
			{ start: NOW, tz: 'UTC', until: NOW, colour: 'red' },
			{ start: NOW, tz: 'UTC' },
			{ start: NOW, tz: 'UTC', until: NOW, location: 'x'.repeat(201) }
		]) {
			const res = await mk(
				ann.token,
				'content',
				'c/pub/general',
				'auto',
				content('thread_discussion', { ...threadBody('bad'), event: bad })
			);
			expect(res.status, JSON.stringify(bad)).toBe('failed');
		}
	});

	it('only the author (or staff) changes a thread’s event', async () => {
		const t = await eventThread(ann.token, 'c/pub/general', 'Mine to move');
		const moved = ev(NOW + 9 * DAY);
		const refused = await req(
			bob.token,
			'update',
			'content',
			'c/pub/general',
			t.shortname,
			bodyOnly({ event: moved })
		);
		expect(refused.status).toBe('failed');
		const ok = await req(
			ann.token,
			'update',
			'content',
			'c/pub/general',
			t.shortname,
			bodyOnly({ event: moved })
		);
		expect(ok.status, JSON.stringify(ok.error ?? null)).toBe('success');
	});

	describe('RSVPs', () => {
		let t: Thread;
		beforeAll(async () => {
			t = await eventThread(ann.token, 'c/pub/general', 'Picnic');
		});

		it('a member answers, changes and removes their own answer; everyone reads the answers', async () => {
			useClient(bob.token);
			await setRsvp(t, bob.shortname, 'going', []);
			let all = await listRsvps(t.ref);
			expect(answers(all).map((r) => [r.owner, r.answer])).toEqual([[bob.shortname, 'going']]);
			await setRsvp(t, bob.shortname, 'maybe', all);
			all = await listRsvps(t.ref);
			expect(all).toHaveLength(1);
			expect(all[0]).toMatchObject({ owner: bob.shortname, answer: 'maybe' });
			// a visitor reads them too (a public thread)
			useClient(null);
			expect((await listRsvps(t.ref)).map((r) => r.owner)).toEqual([bob.shortname]);
			useClient(bob.token);
			await clearRsvp(t, bob.shortname, all);
			expect(await listRsvps(t.ref)).toEqual([]);
		});

		it('a member can neither change nor remove another member’s answer', async () => {
			useClient(cy.token);
			await setRsvp(t, cy.shortname, 'going', []);
			const [rec] = (await listRsvps(t.ref)).filter((r) => r.owner === cy.shortname);
			const at = `c/pub/general/${t.shortname}`;
			const change = await req(bob.token, 'update', 'json', at, rec.shortname, {
				payload: { content_type: 'json', body: { rsvp: 'no' } }
			});
			expect(change.status).toBe('failed');
			expect(failure(change).code).toBe(401);
			const del = await req(bob.token, 'delete', 'json', at, rec.shortname, {});
			expect(del.status).toBe('failed');
			useClient(null);
			expect(answers(await listRsvps(t.ref)).map((r) => [r.owner, r.answer])).toEqual([
				[cy.shortname, 'going']
			]);
		});

		it('a member cannot answer for someone else: a record they make is theirs', async () => {
			// named after cy, saying "no": dmart makes bob its owner
			const res = await mk(
				bob.token,
				'json',
				`c/pub/general/${t.shortname}`,
				`rsvp_for_${cy.shortname}`,
				{
					payload: { content_type: 'json', body: { rsvp: 'no', owner: cy.shortname } }
				}
			);
			expect(res.status, JSON.stringify(res.error ?? null)).toBe('success');
			useClient(null);
			const mine = answers(await listRsvps(t.ref));
			expect(mine.find((r) => r.owner === cy.shortname)?.answer).toBe('going');
			expect(mine.find((r) => r.owner === bob.shortname)?.answer).toBe('no');
		});

		it('visitors cannot read a members-only thread’s answers; members cannot answer in a staff room', async () => {
			const lounge = await eventThread(ann.token, 'c/mem/lounge', 'Members’ supper');
			useClient(bob.token);
			await setRsvp(lounge, bob.shortname, 'going', []);
			const asVisitor = await api().query({
				type: 'attachments',
				space_name: SPACE,
				subpath: `/c/mem/lounge/${lounge.shortname}`,
				exact_subpath: true,
				filter_types: ['json'],
				limit: 100
			});
			expect(asVisitor.status === 'success' ? (asVisitor.records ?? []) : []).toEqual([]);
			expect(
				(await attachments(await adminToken(), `/c/mem/lounge/${lounge.shortname}`, true)).length
			).toBe(1);

			const admin = await adminToken();
			const room = await eventThread(admin, 'c/staff/team', 'Staff meeting');
			const res = await mk(bob.token, 'json', `c/staff/team/${room.shortname}`, 'rsvp_bobstaff', {
				payload: { content_type: 'json', body: { rsvp: 'going' } }
			});
			expect(res.status).toBe('failed');
		});
	});

	it('/events lists the readable upcoming events soonest first, and the past ones', async () => {
		const soon = await eventThread(ann.token, 'c/pub/general', 'Soon', ev(NOW + 1 * DAY));
		const later = await eventThread(ann.token, 'c/mem/lounge', 'Later', ev(NOW + 2 * DAY));
		const live = await eventThread(
			ann.token,
			'c/pub/general',
			'Live',
			ev(NOW - DAY / 24, NOW + DAY / 12)
		);
		const past = await eventThread(ann.token, 'c/pub/general', 'Past', ev(NOW - 5 * DAY));
		useClient(bob.token);
		const up = await eventsPage(['/c/pub', '/c/mem'], { tab: 'upcoming', limit: 50 });
		const names = up.items.map((x) => x.shortname);
		expect(names.indexOf(live.shortname)).toBeLessThan(names.indexOf(soon.shortname));
		expect(names.indexOf(soon.shortname)).toBeLessThan(names.indexOf(later.shortname));
		expect(names).not.toContain(past.shortname);
		const gone = await eventsPage(['/c/pub', '/c/mem'], { tab: 'past', limit: 50 });
		expect(gone.items.map((x) => x.shortname)).toContain(past.shortname);
		// a visitor reads the public scope only
		useClient(null);
		const pub = await eventsPage(['/c/pub', '/c/mem'], { tab: 'upcoming', limit: 50 });
		expect(pub.items.map((x) => x.shortname)).not.toContain(later.shortname);
		expect(pub.items.map((x) => x.shortname)).toContain(soon.shortname);
	});

	it('a forum from before events reads with them off until "Update forum" brings them', async () => {
		const root = await adminToken();
		// what an older install left: thread schemas without `event`, no switch, no marker
		const old: any = buildThreadSchema({
			key: 'discussion',
			label: {},
			icon: '',
			qa: false,
			fields: []
		});
		delete old.properties.event;
		const put = await req(root, 'update', 'schema', 'schema', 'thread_discussion', {
			payload: { content_type: 'json', schema_shortname: 'meta_schema', body: old }
		});
		expect(put.status, JSON.stringify(put)).toBe('success');
		const e = await api(root).entry(`content/${SPACE}/settings/forum`);
		const body = structuredClone(e.payload?.body ?? e.attributes?.payload?.body);
		delete body.features.events;
		// dmart's update merges objects (a key never leaves that way): make the entry again
		expect((await req(root, 'delete', 'content', 'settings', 'forum', {})).status).toBe('success');
		const rewrite = await mk(root, 'content', 'settings', 'forum', content('forum_settings', body));
		expect(rewrite.status, JSON.stringify(rewrite)).toBe('success');
		expect((await req(root, 'delete', 'content', 'settings', EVENTS_READY, {})).status).toBe(
			'success'
		);
		useClient(null);
		expect((await fetchSettings())?.features.events).toBe(false);

		useClient(root);
		await runInstall(await updateInput(SPACE), () => {});
		useClient(null);
		expect((await fetchSettings())?.features.events).toBe(true);
		const schema = await api(root).entry(`schema/${SPACE}/schema/thread_discussion`);
		const sb = schema.payload?.body ?? schema.attributes?.payload?.body;
		expect(sb.properties.event.required).toEqual(['start', 'tz', 'until']);
		expect((await api(root).entry(`content/${SPACE}/settings/${EVENTS_READY}`)).status).not.toBe(
			'failed'
		);

		// an admin's later "off" survives the next update
		const off = await api(root).entry(`content/${SPACE}/settings/forum`);
		const offBody = structuredClone(off.payload?.body ?? off.attributes?.payload?.body);
		offBody.features.events = false;
		await req(root, 'update', 'content', 'settings', 'forum', {
			payload: { content_type: 'json', schema_shortname: 'forum_settings', body: offBody }
		});
		useClient(root);
		await runInstall(await updateInput(SPACE), () => {});
		useClient(null);
		expect((await fetchSettings())?.features.events).toBe(false);
	});
});
