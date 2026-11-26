// npm run dev:seed — installs the `montada` forum on the dev dmart and fills it with demo
// content: a little general chatter, and the cooking content of dev/seed-content (a Recipe post
// type, Kitchen and Baking, long English and Arabic threads with pictures and rich Markdown),
// and a demo inbox of every kind of notification for SEED_INBOX (splimter by default).
// Idempotent: everything is create-if-missing, so a second run creates nothing.
// It is the only thing that writes the `montada` space (integration tests use `ittest`).
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import {
	create,
	getEntry,
	initDmart,
	patch,
	payloadUrl,
	setToken,
	update,
	upload
} from '../src/lib/dmart/client';
import { DEFAULT_POST_TYPES, defaultSettings, starterCategories } from '../src/lib/model/defaults';
import { inboxPath } from '../src/lib/model/paths';
import { rolesForForumRole } from '../src/lib/model/permissions';
import type { PostType, TierKey } from '../src/lib/model/types';
import { runInstall } from '../src/lib/setup/installer';
import { DMART_URL, loadDevSecrets, resolveSecretsFile } from '../tests/integration/env';
import { adminToken, login, registerAs, tokenOf } from '../tests/integration/http';
import {
	COOKING_REACTIONS,
	COOKING_THREADS,
	COOKING_USERS,
	KITCHEN_CATEGORIES,
	RECIPE_POST_TYPE
} from './seed-content/cooking';
import { inboxDemo, plainExcerpt } from './seed-content/notifications';
import type { SeedReaction, SeedReply, SeedThread, SeedUser } from './seed-content/types';

const SPACE = 'montada';
const tally = { created: 0, existing: 0 };
const count = (created: boolean) => (created ? tally.created++ : tally.existing++);

/** DEV_USER_PASSWORD, appended to the same secrets file loadDevSecrets() read when missing. */
function devUserPassword(): string {
	const current = loadDevSecrets().userPassword;
	if (current) return current;
	const file = resolveSecretsFile();
	// dmart's rule: 8-64 chars with a digit and an uppercase letter
	const pw = `Dev9${randomBytes(18).toString('base64url')}`;
	const text = readFileSync(file, 'utf8');
	appendFileSync(
		file,
		`${text.endsWith('\n') || text === '' ? '' : '\n'}DEV_USER_PASSWORD=${pw}\n`
	);
	console.log(`  appended DEV_USER_PASSWORD to ${file}`);
	return pw;
}

function useToken(token: string): void {
	setToken(token);
}

const USERS: SeedUser[] = [
	{ name: 'alice', role: 'member', displayname: 'Alice' },
	{ name: 'bob', role: 'member', displayname: 'Bob' },
	{ name: 'mod1', role: 'moderator', displayname: 'Moderator One' },
	{ name: 'admin1', role: 'admin', displayname: 'Admin One' },
	...COOKING_USERS
];

async function ensureUser(admin: string, u: SeedUser, password: string): Promise<string> {
	useToken(admin);
	const existing = (await getEntry('user', '/users', u.name, { space: 'management' })) as {
		roles?: string[];
	} | null;
	let token: string;
	if (existing) {
		const res = await login(u.name, password);
		if (res.status !== 'success')
			throw new Error(
				`user ${u.name} exists but DEV_USER_PASSWORD does not sign it in; run dev/reset.sh to start over`
			);
		token = tokenOf(res);
	} else {
		token = (await registerAs(u.name, password, `${u.name}@montada.test`)).token;
	}
	count(!existing);
	const want = rolesForForumRole(SPACE, u.role);
	const have = existing?.roles ?? [];
	if (want.length !== have.length || want.some((r) => !have.includes(r))) {
		useToken(admin);
		await update('user', '/users', u.name, { roles: want }, { space: 'management' });
	}
	console.log(`  ${existing ? 'exists ' : 'created'} ${u.name} (${u.role})`);
	return token;
}

/**
 * Whether the content entry at `parent` (its full path) has a `rt` attachment `shortname`:
 * attachments are not served by the entry route, so it is looked for among the parent's.
 */
async function hasAttachment(parent: string, rt: string, shortname: string): Promise<boolean> {
	const path = parent.split('/');
	const owner = path.pop()!;
	const entry = (await getEntry('content', path.join('/'), owner, { attachments: true })) as {
		attachments?: Record<string, { shortname: string }[]>;
	} | null;
	if (!entry) throw new Error(`no entry at ${parent} to attach ${rt} ${shortname} to`);
	return entry.attachments?.[rt]?.some((a) => a.shortname === shortname) ?? false;
}

/** Create as `token` unless the global admin already sees the record. */
async function ensure(
	tokens: { admin: string; as: string },
	rt: string,
	subpath: string,
	shortname: string,
	attributes: Record<string, unknown>
): Promise<boolean> {
	useToken(tokens.admin);
	if (rt === 'reaction' || rt === 'json') {
		if (await hasAttachment(subpath, rt, shortname)) {
			count(false);
			return false;
		}
	} else if (await getEntry(rt, subpath, shortname)) {
		count(false);
		return false;
	}
	useToken(tokens.as);
	try {
		await create(rt, subpath, shortname, { is_active: true, ...attributes });
	} catch (e) {
		throw new Error(`creating ${rt} ${subpath}/${shortname}: ${(e as Error).message}`, {
			cause: e
		});
	}
	count(true);
	return true;
}

const json = (schema: string | null, body: unknown) => ({
	payload: { content_type: 'json', ...(schema ? { schema_shortname: schema } : {}), body }
});

/** Seed pictures: dev/seed-content/img/<name>.jpg (dev/seed-content/make-images.py). */
const imageFile = (name: string) => new URL(`./seed-content/img/${name}.jpg`, import.meta.url);
const IMAGE = /\{\{img:([a-z0-9_]+)\}\}/g;

/** The `{{img:<name>}}` pictures a post's markdown embeds. */
const imagesOf = (md: string) => [...new Set([...md.matchAll(IMAGE)].map((m) => m[1]))];

/** `{{img:<name>}}` → the payload URL of the post's `media` attachment `<name>` (media.ts). */
const withImages = (md: string, post: string) =>
	md.replace(IMAGE, (_m, name: string) => payloadUrl('media', post, name, 'jpg'));

/**
 * Uploads a seed picture as the `media` attachment `shortname` of the entry at `parent` (its
 * full path), as `tokens.as`, the way the app does (uploadMedia, setOwnAvatar); a fixed
 * shortname instead of "auto", so a second run finds it.
 */
async function ensureMedia(
	tokens: { admin: string; as: string },
	parent: string,
	shortname: string,
	name: string
): Promise<boolean> {
	useToken(tokens.admin);
	if (await hasAttachment(parent, 'media', shortname)) {
		count(false);
		return false;
	}
	const file = imageFile(name);
	if (!existsSync(file)) throw new Error(`missing ${file.pathname}: run make-images.py`);
	useToken(tokens.as);
	const image = new File([readFileSync(file)], `${shortname}.jpg`, { type: 'image/jpeg' });
	try {
		await upload('media', parent, shortname, image, { is_active: true });
	} catch (e) {
		throw new Error(`uploading ${parent}/${shortname}: ${(e as Error).message}`, { cause: e });
	}
	count(true);
	return true;
}

/** posting.ts quoteMarkdown (that module needs the app's runtime state): `> ` on every line. */
function quoteMarkdown(md: string): string {
	const text = md.trim();
	if (!text) return '';
	return (
		text
			.split('\n')
			.map((l) => (l.trim() ? `> ${l}` : '>'))
			.join('\n') + '\n\n'
	);
}

const replyOf = (r: SeedReply) => (Array.isArray(r) ? { by: r[0], body: r[1] } : r);

/** Settings get only what the installer never adds: a post type missing from the stored list. */
async function ensurePostType(admin: string, pt: PostType): Promise<void> {
	useToken(admin);
	const e = (await getEntry('content', '/settings', 'forum')) as {
		payload?: { body?: { post_types?: PostType[] } };
	} | null;
	const types = e?.payload?.body?.post_types ?? [];
	const missing = !types.some((t) => t.key === pt.key);
	if (missing) {
		// dmart's update replaces arrays: send the whole list, and nothing else
		await update('content', '/settings', 'forum', {
			payload: {
				content_type: 'json',
				schema_shortname: 'forum_settings',
				body: { post_types: [...types, pt] }
			}
		});
	}
	count(missing);
	console.log(`  ${missing ? 'created' : 'exists '} post type ${pt.key}`);
}

const THREADS: SeedThread[] = [
	{
		key: 'seed_welcome',
		tier: 'pub',
		category: 'general',
		type: 'discussion',
		by: 'admin1',
		title: 'مرحبا بكم في منتدى',
		body: 'Welcome! Introduce yourself and **say hello**.',
		pinned: true,
		replies: [
			['alice', 'Happy to be here.'],
			['bob', 'مرحبا!'],
			['mod1', 'Please read the rules in Announcements.'],
			['alice', 'Will do.']
		]
	},
	{
		key: 'seed_intro',
		tier: 'pub',
		category: 'general',
		type: 'discussion',
		by: 'alice',
		title: 'Hi, I am Alice',
		body: 'I like _markdown_ and long walks.',
		replies: [
			['bob', 'Hi Alice!'],
			['admin1', 'Welcome aboard.'],
			['alice', 'Thanks @bob'],
			['mod1', 'Nice to meet you.']
		]
	},
	{
		key: 'seed_poll',
		tier: 'pub',
		category: 'general',
		type: 'discussion',
		by: 'bob',
		title: 'Light or dark theme?',
		body: 'Vote below.',
		poll: {
			question: 'Which theme do you use?',
			options: [
				{ key: 'light', label: 'Light' },
				{ key: 'dark', label: 'Dark' }
			],
			multiple: false,
			closes_at: null
		},
		votes: [
			['alice', ['dark']],
			['mod1', ['light']]
		],
		replies: [
			['alice', 'Dark, always.'],
			['mod1', 'Light during the day.'],
			['bob', 'Interesting split so far.']
		]
	},
	{
		key: 'seed_q1',
		tier: 'pub',
		category: 'qa',
		type: 'question',
		by: 'alice',
		title: 'How do I change my display name?',
		body: 'I could not find the setting.',
		accept: 2,
		replies: [
			['bob', 'Open your profile page.'],
			['mod1', 'Profile → Edit → Display name.'],
			['alice', 'Found it, thanks!'],
			['admin1', 'Marked as answered.']
		]
	},
	{
		key: 'seed_q2',
		tier: 'pub',
		category: 'qa',
		type: 'question',
		by: 'bob',
		title: 'هل يدعم المنتدى اللغة العربية؟',
		body: 'Does the forum support Arabic?',
		replies: [
			['alice', 'نعم، بالكامل.'],
			['mod1', 'Yes, with right-to-left layout.'],
			['bob', 'رائع!']
		]
	},
	{
		key: 'seed_news',
		tier: 'pubstaff',
		category: 'announcements',
		type: 'announcement',
		by: 'mod1',
		title: 'Forum rules',
		body: '1. Be kind.\n2. Stay on topic.',
		// pubstaff: only staff post here; members may only react (spec §7)
		replies: [
			['admin1', 'Questions about the rules go to General.'],
			['mod1', 'Updated: rule 3, no spam.']
		]
	},
	...COOKING_THREADS
];

const REACTIONS: SeedReaction[] = [
	['alice', 'seed_welcome', null, 'like'],
	['bob', 'seed_welcome', null, 'love'],
	['mod1', 'seed_q1', 2, 'like'],
	['alice', 'seed_news', null, 'insightful'],
	['bob', 'seed_intro', 1, 'laugh'],
	...COOKING_REACTIONS
];

/**
 * The demo inbox (seed-content/notifications.ts) of `user`, when they have an account: the two
 * replies that name them, then the notices, each written by its actor as the app does (dmart
 * makes the writer the notice's actor).
 */
async function seedInbox(
	admin: string,
	tokens: Record<string, string>,
	user: string,
	threads: SeedThread[],
	pathOf: (t: SeedThread) => string
): Promise<void> {
	console.log(`notifications for ${user}:`);
	useToken(admin);
	if (!(await getEntry('user', '/users', user, { space: 'management' }))) {
		console.log(`  skipped: no user ${user} (SEED_INBOX names whose inbox to fill)`);
		return;
	}
	const demo = inboxDemo(user);
	const byKey = new Map(threads.map((t) => [t.key, t]));
	// what each post says, for the excerpts: a thread's title (as the app's notices use), a reply's body
	const texts = new Map<string, string>();
	for (const t of threads) {
		texts.set(t.key, t.title);
		t.replies.map(replyOf).forEach((r, i) => texts.set(`${t.key}_r${i + 1}`, r.body));
	}
	for (const r of demo.replies) {
		const t = byKey.get(r.thread);
		if (!t) continue;
		await ensure({ admin, as: tokens[r.by] }, 'content', `${pathOf(t)}/${t.key}`, r.shortname, {
			...json('reply', {
				body: r.body,
				quote_of: null,
				deleted: false,
				...(r.parent ? { parent: r.parent } : {})
			})
		});
		texts.set(r.shortname, r.body);
	}
	let n = 0;
	for (const x of demo.notices) {
		const t = byKey.get(x.thread);
		if (!t) continue;
		const at = pathOf(t);
		const target =
			x.target === t.key
				? { subpath: at, shortname: t.key }
				: { subpath: `${at}/${t.key}`, shortname: x.target };
		const text = x.kind === 'accepted' ? t.title : (texts.get(x.target) ?? '');
		await ensure({ admin, as: tokens[x.actor] }, 'content', inboxPath(user), x.key, {
			...json('notification', {
				kind: x.kind,
				actor: x.actor,
				target,
				excerpt: plainExcerpt(text),
				read: x.read === true,
				...(x.action ? { action: x.action } : {})
			})
		});
		n++;
	}
	console.log(`  ${demo.replies.length} replies naming ${user}, ${n} notifications`);
}

async function main(): Promise<void> {
	console.log(`dev:seed → ${DMART_URL}, space ${SPACE}`);
	const password = devUserPassword();
	initDmart({ dmartUrl: DMART_URL, space: SPACE }, () => {});
	const admin = await adminToken();
	useToken(admin);

	console.log('install:');
	await runInstall(
		{
			space: SPACE,
			// a fresh install stores these; an installed forum keeps its settings, but gets the
			// recipe's thread schema and any category that is missing
			settings: {
				...defaultSettings({
					name: { en: 'Montada', ar: 'منتدى' },
					locale: 'ar',
					preset: 'ocean'
				}),
				post_types: [...structuredClone(DEFAULT_POST_TYPES), RECIPE_POST_TYPE]
			},
			categories: [...starterCategories(), ...KITCHEN_CATEGORIES]
		},
		(id, state, err) => {
			if (state !== 'running')
				console.log(`  ${state.padEnd(7)} ${id}${err ? `: ${err.message}` : ''}`);
		}
	);
	await ensurePostType(admin, RECIPE_POST_TYPE);

	console.log('users:');
	const tokens: Record<string, string> = {};
	for (const u of USERS) tokens[u.name] = await ensureUser(admin, u, password);
	for (const u of USERS) {
		const as = { admin, as: tokens[u.name] };
		await ensure(as, 'content', `/profiles/${u.name}`, 'profile', {
			...json('profile', { displayname: u.displayname, bio: u.bio ?? '', locale: u.locale ?? null })
		});
		// the avatar is the profile's `avatar` media attachment (profiles.ts setOwnAvatar)
		if (u.avatar) await ensureMedia(as, `/profiles/${u.name}/profile`, 'avatar', u.avatar);
	}

	console.log('content:');
	const before = { ...tally };
	// Where each category lives now: an admin may have moved one to another tier (its threads
	// went along) or deleted it. Seeding at the starter tier would duplicate or orphan threads.
	useToken(admin);
	const where = new Map<string, string>();
	for (const key of new Set(THREADS.map((t) => t.category))) {
		const c = (await getEntry('content', '/categories', key)) as {
			payload?: { body?: { tier?: TierKey } };
		} | null;
		if (c?.payload?.body?.tier) where.set(key, `/c/${c.payload.body.tier}/${key}`);
		else console.log(`  skipped: category ${key} is gone`);
	}
	const threads = THREADS.filter((t) => where.has(t.category));
	const pathOf = (t: SeedThread) => where.get(t.category)!;
	let images = 0;
	for (const t of threads) {
		const at = pathOf(t);
		const thread = `${at}/${t.key}`;
		// creates carry pinned/locked only when set: staff may, members never (posting.ts)
		await ensure({ admin, as: tokens[t.by] }, 'content', at, t.key, {
			...json(`thread_${t.type}`, {
				title: t.title,
				body: withImages(t.body, thread),
				tags: t.tags ?? [],
				...(t.pinned ? { pinned: true } : {}),
				...(t.locked ? { locked: true } : {}),
				deleted: false,
				accepted_reply: null,
				poll: t.poll ?? null,
				fields: t.fields ?? {}
			})
		});
		for (const name of imagesOf(t.body)) {
			await ensureMedia({ admin, as: tokens[t.by] }, thread, name, name);
			images++;
		}
		// as stored, so a quote holds what the quoted post holds (image URLs included)
		const bodies = [withImages(t.body, thread)];
		for (const [i, r] of t.replies.map(replyOf).entries()) {
			const shortname = `${t.key}_r${i + 1}`;
			const reply = `${thread}/${shortname}`;
			const quoted = r.quote === undefined ? null : r.quote === 0 ? t.key : `${t.key}_r${r.quote}`;
			const quote = r.quote === undefined ? '' : quoteMarkdown(bodies[r.quote]);
			const body = quote + withImages(r.body, reply);
			bodies.push(body);
			await ensure({ admin, as: tokens[r.by] }, 'content', thread, shortname, {
				...json('reply', { body, quote_of: quoted, deleted: false })
			});
			for (const name of imagesOf(r.body)) {
				await ensureMedia({ admin, as: tokens[r.by] }, reply, name, name);
				images++;
			}
		}
		// the question's author accepts an answer (a member patch: only the changed field)
		if (t.accept) {
			useToken(admin);
			const q = (await getEntry('content', at, t.key)) as {
				payload?: { body?: { accepted_reply?: string | null } };
			} | null;
			if (q && !q.payload?.body?.accepted_reply) {
				useToken(tokens[t.by]);
				await patch('content', at, t.key, json(null, { accepted_reply: `${t.key}_r${t.accept}` }));
			}
		}
		for (const [by, options] of t.votes ?? []) {
			await ensure({ admin, as: tokens[by] }, 'json', thread, `vote_${by}`, {
				...json(null, { options })
			});
		}
	}
	for (const [by, thread, reply, kind] of REACTIONS) {
		const t = threads.find((x) => x.key === thread);
		if (!t) continue;
		const post = `${pathOf(t)}/${thread}${reply ? `/${thread}_r${reply}` : ''}`;
		await ensure(
			{ admin, as: tokens[by] },
			'reaction',
			post,
			`${by}_${kind}`,
			json(null, { kind })
		);
	}
	const sum = (f: (t: SeedThread) => number) => threads.reduce((n, t) => n + f(t), 0);
	console.log(
		`  ${threads.length} threads, ${sum((t) => t.replies.length)} replies, ${images} pictures, ` +
			`${REACTIONS.length} reactions, ${sum((t) => (t.poll ? 1 : 0))} polls with ` +
			`${sum((t) => t.votes?.length ?? 0)} votes ` +
			`(${tally.created - before.created} created, ${tally.existing - before.existing} already there)`
	);
	await seedInbox(admin, tokens, process.env.SEED_INBOX || 'splimter', threads, pathOf);
	console.log(`done: ${tally.created} created, ${tally.existing} already there`);
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
