// Jawab's related questions on the dev dmart (src/lib/layouts/jawab/related.ts): a thread that
// shares one significant word with the title is found, best match first (a blank sort_by), live
// threads only (no reply, no deleted thread, not the thread itself), one query per scope.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// the real client, with its queries recorded
vi.mock('$lib/dmart/client', async (orig) => {
	const real = await orig<typeof import('$lib/dmart/client')>();
	return { ...real, query: vi.fn(real.query) };
});

import { query } from '$lib/dmart/client';
import { findRelated } from '$lib/layouts/jawab/related';
import { rolesForForumRole } from '$lib/model/permissions';
import type { Thread } from '$lib/model/types';
import { runInstall } from '$lib/setup/installer';
import {
	SPACE,
	bodyOnly,
	dropAllCustomRoles,
	dropSpace,
	ittestInput,
	reply,
	req,
	thread,
	useClient
} from './forum';
import { adminToken, grantRoles, registerUser } from './http';

type U = Awaited<ReturnType<typeof registerUser>>;
let admin: string;
let alice: U;

const TITLE = 'How to bake sourdough bread';
let self: string, starter: string, board: string, ginger: string, bike: string, gone: string;

const asThread = (subpath: string, shortname: string, title: string): Thread =>
	({
		uuid: shortname,
		ref: { subpath, shortname },
		shortname,
		body: { title }
	}) as unknown as Thread;

beforeAll(async () => {
	admin = await adminToken();
	await dropAllCustomRoles();
	await dropSpace();
	useClient(admin);
	await runInstall(ittestInput(), () => {});
	alice = await registerUser('itrel');
	await grantRoles(alice.shortname, rolesForForumRole(SPACE, 'member'));

	// oldest first: "bread" inside a longer word, the word itself in the thread being read and in
	// "Sourdough starter…", then "bread" inside a longer word again (the newest)
	board = await thread(alice.token, 'pub', 'general', 'Breadboard wiring tips');
	starter = await thread(alice.token, 'pub', 'qa', 'Sourdough starter smells strange', 'question');
	self = await thread(alice.token, 'pub', 'qa', TITLE, 'question');
	ginger = await thread(alice.token, 'pub', 'general', 'Gingerbread house plans');
	// unrelated, with a reply that names the word: a reply is never a related question
	bike = await thread(alice.token, 'pub', 'general', 'Fixing a flat bicycle tyre');
	await reply(alice.token, `c/pub/general/${bike}`, 'I bake sourdough when I wait for the glue');
	// a deleted thread with the word
	gone = await thread(alice.token, 'pub', 'qa', 'Sourdough crust too hard', 'question');
	const res = await req(
		alice.token,
		'update',
		'content',
		'c/pub/qa',
		gone,
		bodyOnly({ deleted: true, body: '' })
	);
	expect(res.status).toBe('success');
}, 120_000);

afterAll(async () => {
	if (alice) await req(admin, 'delete', 'user', 'users', alice.shortname, {}, 'management');
});

describe('findRelated on the dev dmart', () => {
	it('finds a thread sharing one significant word, best match first, in one query', async () => {
		useClient(alice.token);
		vi.mocked(query).mockClear();
		const found = await findRelated(asThread('/c/pub/qa', self, TITLE), ['/c/pub']);
		expect(vi.mocked(query)).toHaveBeenCalledTimes(1);
		const names = found.map((t) => t.shortname);
		// "sourdough" alone links them
		expect(names).toContain(starter);
		// the whole word before words that only hold it; neither the oldest nor the newest first
		expect(names[0]).toBe(starter);
		// never the thread itself, a deleted thread, or a thread whose reply holds the words
		expect(names).not.toContain(self);
		expect(names).not.toContain(gone);
		expect(names).not.toContain(bike);
		expect(names.length).toBeLessThanOrEqual(4);
		// the records come back as threads
		const s = found.find((t) => t.shortname === starter)!;
		expect(s.category).toBe('qa');
		expect(s.postType).toBe('question');
		expect(s.body.title).toBe('Sourdough starter smells strange');
		// (the partial matches, when dmart's word list has them, follow)
		for (const n of names.slice(1)) expect([board, ginger]).toContain(n);
	});

	it('reads once per scope', async () => {
		useClient(alice.token);
		vi.mocked(query).mockClear();
		await findRelated(asThread('/c/pub/qa', self, TITLE), ['/c/pub', '/c/mem']);
		expect(vi.mocked(query)).toHaveBeenCalledTimes(2);
	});
});
