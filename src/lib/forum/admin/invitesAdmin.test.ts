import { beforeEach, describe, expect, it, vi } from 'vitest';

const c = vi.hoisted(() => {
	class DmartError extends Error {
		code: number;
		type: string;
		status: number | null;
		constructor(message: string, code = 0, type = 'unknown', status: number | null = null) {
			super(message);
			this.code = code;
			this.type = type;
			this.status = status;
		}
	}
	return {
		DmartError,
		getEntry: vi.fn(),
		create: vi.fn(),
		update: vi.fn(),
		query: vi.fn()
	};
});
vi.mock('$lib/dmart/client', () => c);
vi.mock('$lib/config', () => ({
	getConfig: () => ({ dmartUrl: 'http://dmart.test', space: 'montada' })
}));

import { INVITE_CODE } from '$lib/model/invites';
import { createInvite, listInvites, probeInvites, revokeInvite, toInvite } from './invitesAdmin';

const CODE = 'cd'.repeat(15);
const NOW = Date.UTC(2026, 11, 9);
const DAY = 24 * 60 * 60 * 1000;
const record = (body: Record<string, unknown>, uses: string[] = [], schema = 'invite') => ({
	resource_type: 'content',
	shortname: CODE,
	subpath: '/invites',
	attributes: {
		owner_shortname: 'fa',
		created_at: '2026-12-09T10:00:00.123456',
		payload: { content_type: 'json', schema_shortname: schema, body }
	},
	attachments: {
		json: uses.map((u) => ({
			resource_type: 'json',
			shortname: u,
			attributes: { owner_shortname: u }
		}))
	}
});

beforeEach(() => {
	Object.values(c).forEach((f) => typeof f === 'function' && 'mockReset' in f && f.mockReset());
	c.create.mockResolvedValue({});
	c.update.mockResolvedValue(undefined);
});

describe('the invites list', () => {
	it('reads each invite with its uses, creator and dates', () => {
		expect(toInvite(record({ max_uses: 3, expires_at: NOW }, ['bob', 'ann']) as never)).toEqual({
			code: CODE,
			maxUses: 3,
			expiresAt: NOW,
			revoked: false,
			creator: 'fa',
			createdAt: new Date('2026-12-09T10:00:00.123'),
			uses: ['ann', 'bob']
		});
		expect(toInvite(record({ max_uses: 3 }, [], 'other') as never)).toBeNull();
		expect(toInvite(record({}) as never)).toBeNull();
	});

	it('asks for the folder’s invites, newest first, with attachments', async () => {
		c.query.mockResolvedValue({ records: [record({ max_uses: 1 })], total: 7 });
		const page = await listInvites({ offset: 25 });
		expect(page.total).toBe(7);
		expect(page.items).toHaveLength(1);
		expect(c.query.mock.calls[0][0]).toMatchObject({
			subpath: '/invites',
			exact_subpath: true,
			filter_schema_names: ['invite'],
			retrieve_attachments: true,
			sort_by: 'created_at',
			sort_type: 'descending',
			offset: 25
		});
	});
});

describe('making and revoking', () => {
	it('a new invite gets a fresh 120-bit code and its body', async () => {
		const code = await createInvite(5, 7, NOW);
		expect(code).toMatch(INVITE_CODE);
		expect(c.create).toHaveBeenCalledWith('content', '/invites', code, {
			is_active: true,
			payload: {
				content_type: 'json',
				schema_shortname: 'invite',
				body: { max_uses: 5, expires_at: NOW + 7 * DAY }
			}
		});
		await expect(createInvite(0, null, NOW)).rejects.toThrow('invites.err_uses');
	});

	it('revoking keeps the uses and expiry and stamps when', async () => {
		await revokeInvite(
			{
				code: CODE,
				maxUses: 2,
				expiresAt: null,
				revoked: false,
				creator: 'fa',
				createdAt: new Date(0),
				uses: ['bob']
			},
			NOW
		);
		expect(c.update).toHaveBeenCalledWith('content', '/invites', CODE, {
			payload: {
				content_type: 'json',
				schema_shortname: 'invite',
				body: { max_uses: 2, revoked: true, revoked_at: NOW }
			}
		});
	});
});

describe('probeInvites', () => {
	it('ready once the marker is there; needs the update before', async () => {
		c.getEntry.mockResolvedValue({ shortname: 'invites_ready' });
		expect(await probeInvites()).toBe('ready');
		expect(c.getEntry).toHaveBeenCalledWith('content', '/settings', 'invites_ready');
		c.getEntry.mockResolvedValue(null);
		expect(await probeInvites()).toBe('needs_update');
	});
});
