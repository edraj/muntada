/* eslint-disable @typescript-eslint/no-explicit-any */
// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	INDEXNOW_ENDPOINT,
	activeIndexNow,
	classifyEvent,
	flushIndexNow,
	plugin,
	resetForTests
} from './seo.mjs';

let dir = '';

beforeEach(() => {
	resetForTests();
	dir = mkdtempSync(join(tmpdir(), 'montada-seo-plugin-'));
});

afterEach(() => {
	resetForTests();
	if (dir) rmSync(dir, { recursive: true, force: true });
	dir = '';
});

function makeCtx(
	overrides: {
		settings?: Record<string, any> | null;
		conf?: Record<string, any>;
		fetch?: typeof fetch;
		now?: () => number;
	} = {}
) {
	const savedEntries: any[] = [];
	const logs: string[] = [];
	const settingsBody =
		overrides.settings !== undefined
			? overrides.settings
			: {
					access: { require_login_to_read: false },
					seo: {
						public_url: 'https://forum.example',
						allow_indexing: true,
						indexnow: { enabled: true, key: 'abcdef1234567890' }
					}
				};
	const ctx = {
		space: 'montada',
		dir,
		conf: {
			plugin: 'montada_seo',
			space: 'montada',
			dmart_url: 'http://127.0.0.1:8383',
			origin: 'https://forum.example',
			bot: 'montada_notifier',
			seo_invalidate_url: 'http://127.0.0.1:3000/_seo/invalidate',
			seo_invalidate_secret: 'sec123',
			...(overrides.conf ?? {})
		},
		now: overrides.now ?? (() => 1_700_000_000_000),
		log: (m: string) => logs.push(m),
		fetch: overrides.fetch ?? (vi.fn(async () => new Response('', { status: 200 })) as any),
		settings: vi.fn(async () => settingsBody),
		loadEntry: vi.fn(async () => null),
		callback: vi.fn(async (op: string, args: any) => {
			if (op === 'save_entry') savedEntries.push(args.entry);
			return { code: 0 };
		})
	};
	return { ctx, savedEntries, logs };
}

describe('montada_seo plugin', () => {
	it('classifies only public tiers and ignores private tiers, pending, and scheduled', () => {
		expect(
			classifyEvent(
				{
					space_name: 'montada',
					resource_type: 'content',
					action_type: 'create',
					subpath: '/c/pub/general',
					shortname: 't1',
					schema_shortname: 'thread_discussion'
				},
				'montada'
			)
		).toEqual({
			kind: 'post',
			pingPaths: ['/t/general/t1'],
			invalidatePaths: ['/t/general/t1', '/c/general']
		});

		expect(
			classifyEvent(
				{
					space_name: 'montada',
					resource_type: 'content',
					action_type: 'create',
					subpath: '/c/pubreply/general/t1',
					shortname: 'r1',
					schema_shortname: 'reply'
				},
				'montada'
			)
		).toEqual({
			kind: 'post',
			pingPaths: ['/t/general/t1'],
			invalidatePaths: ['/t/general/t1', '/c/general']
		});

		for (const privatePath of [
			'/c/mem/vip',
			'/c/memreply/vip/t1',
			'/c/staff/mod',
			'/c/priv/secret',
			'/pending/general',
			'/scheduled/alice/general',
			'/drafts/alice'
		]) {
			expect(
				classifyEvent(
					{
						space_name: 'montada',
						resource_type: 'content',
						action_type: 'create',
						subpath: privatePath,
						shortname: 'x1',
						schema_shortname: 'thread_discussion'
					},
					'montada'
				)
			).toBeNull();
		}

		// Move from public to staff: only old public URL is invalidated/pinged, never the staff path
		expect(
			classifyEvent(
				{
					space_name: 'montada',
					resource_type: 'content',
					action_type: 'move',
					subpath: '/c/staff/mod',
					shortname: 't1',
					schema_shortname: 'thread_discussion',
					attributes: { src_subpath: '/c/pub/general' }
				},
				'montada'
			)
		).toEqual({
			kind: 'post',
			pingPaths: ['/t/general/t1'],
			invalidatePaths: ['/t/general/t1', '/c/general']
		});
	});

	it('pings IndexNow with URLs only (never body text), invalidates montada-serve, and writes status', async () => {
		const calls: { url: string; body: any; headers: any }[] = [];
		const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
			calls.push({
				url: String(url),
				body: JSON.parse(String(init?.body ?? '{}')),
				headers: init?.headers
			});
			return new Response('', { status: 202 });
		}) as any;
		const { ctx, savedEntries } = makeCtx({ fetch: fetchMock });

		const res = await plugin.hook!(
			{
				space_name: 'montada',
				resource_type: 'content',
				action_type: 'create',
				subpath: '/c/pub/general',
				shortname: 'hello1',
				schema_shortname: 'thread_discussion',
				attributes: { payload: { body: { body: 'SENSITIVE_TEXT_NEVER_SENT' } } }
			},
			ctx
		);
		expect(res).toEqual({ status: 'ok' });

		// 1st call: cache invalidation; 2nd call: IndexNow
		expect(calls).toHaveLength(2);
		expect(calls[0].url).toBe('http://127.0.0.1:3000/_seo/invalidate');
		expect(calls[0].headers['x-seo-secret']).toBe('sec123');
		expect(calls[0].body).toEqual({ paths: ['/t/general/hello1', '/c/general'] });

		expect(calls[1].url).toBe(INDEXNOW_ENDPOINT);
		expect(calls[1].body).toEqual({
			host: 'forum.example',
			key: 'abcdef1234567890',
			keyLocation: 'https://forum.example/abcdef1234567890.txt',
			urlList: ['https://forum.example/t/general/hello1']
		});
		expect(JSON.stringify(calls[1].body)).not.toContain('SENSITIVE_TEXT_NEVER_SENT');

		// Wrote both state.json and /settings/seo_status
		const st = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
		expect(st.ok).toBe(true);
		expect(st.last_count).toBe(1);
		expect(savedEntries).toHaveLength(1);
		expect(savedEntries[0].shortname).toBe('seo_status');
		expect(savedEntries[0].payload.body.last_ok).toBe(true);
	});

	it('invalidates all cache on /settings/forum change without bulk-pinging IndexNow', async () => {
		const calls: { url: string; body: any }[] = [];
		const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
			calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) });
			return new Response('', { status: 200 });
		}) as any;
		const { ctx } = makeCtx({ fetch: fetchMock });

		await plugin.hook!(
			{
				space_name: 'montada',
				resource_type: 'content',
				action_type: 'update',
				subpath: '/settings',
				shortname: 'forum'
			},
			ctx
		);
		expect(calls).toEqual([{ url: 'http://127.0.0.1:3000/_seo/invalidate', body: { all: true } }]);
	});

	it('never pings when require_login_to_read or allow_indexing=false', async () => {
		const fetchMock = vi.fn(async () => new Response('', { status: 200 })) as any;
		const c1 = makeCtx({
			fetch: fetchMock,
			settings: {
				access: { require_login_to_read: true },
				seo: {
					public_url: 'https://forum.example',
					allow_indexing: true,
					indexnow: { enabled: true, key: 'abcdef1234567890' }
				}
			}
		});
		const c2 = makeCtx({
			fetch: fetchMock,
			settings: {
				access: { require_login_to_read: false },
				seo: {
					public_url: 'https://forum.example',
					allow_indexing: false,
					indexnow: { enabled: true, key: 'abcdef1234567890' }
				}
			}
		});
		const ev = {
			space_name: 'montada',
			resource_type: 'content',
			action_type: 'create',
			subpath: '/c/pub/general',
			shortname: 't1',
			schema_shortname: 'thread_discussion'
		};
		await plugin.hook!(ev, c1.ctx);
		await plugin.hook!(ev, c2.ctx);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('coalesces burst posts within FLUSH_MS into one batched IndexNow POST and stays fail-open', async () => {
		let clock = 1_700_000_000_000;
		const indexNowBatches: string[][] = [];
		const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
			if (String(url) === INDEXNOW_ENDPOINT) {
				indexNowBatches.push(JSON.parse(String(init?.body ?? '{}')).urlList);
				return new Response('err', { status: 500 });
			}
			return new Response('', { status: 200 });
		}) as any;
		const { ctx } = makeCtx({
			fetch: fetchMock,
			now: () => clock,
			conf: { seo_invalidate_url: '' }
		});

		// 1st post flushes immediately (leading edge) — even on HTTP 500, hook returns ok
		const r1 = await plugin.hook!(
			{
				space_name: 'montada',
				resource_type: 'content',
				action_type: 'create',
				subpath: '/c/pub/general',
				shortname: 'p1',
				schema_shortname: 'thread_discussion'
			},
			ctx
		);
		expect(r1).toEqual({ status: 'ok' });
		expect(indexNowBatches).toEqual([['https://forum.example/t/general/p1']]);

		// Next 3 posts within 5s are queued (no immediate extra IndexNow call)
		clock += 5_000;
		for (const sn of ['p2', 'p3', 'p2']) {
			await plugin.hook!(
				{
					space_name: 'montada',
					resource_type: 'content',
					action_type: 'create',
					subpath: '/c/pub/general',
					shortname: sn,
					schema_shortname: 'thread_discussion'
				},
				ctx
			);
		}
		expect(indexNowBatches).toHaveLength(1);

		// Manual flush sends deduplicated batch of p2 + p3
		const cfg = activeIndexNow(await ctx.settings(), ctx.conf)!;
		const status = await flushIndexNow(ctx as any, cfg, { inExchange: true });
		expect(status?.last_ok).toBe(false);
		expect(status?.last_error).toBe('HTTP 500');
		expect(indexNowBatches[1]).toEqual([
			'https://forum.example/t/general/p2',
			'https://forum.example/t/general/p3'
		]);
	});
});
