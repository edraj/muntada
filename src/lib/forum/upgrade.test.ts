import { describe, expect, it, vi } from 'vitest';

const c = vi.hoisted(() => ({ getEntry: vi.fn() }));
vi.mock('$lib/dmart/client', async (orig) => ({
	...(await orig<typeof import('$lib/dmart/client')>()),
	getEntry: c.getEntry
}));

import { DmartError } from '$lib/dmart/client';
import { REPLY_LEVELS_READY, ROLES_READY } from '$lib/model/paths';
import {
	memberTagsState,
	needsForumUpdate,
	probeCustomRoles,
	probeMemberTags,
	probeReplyLevels
} from './upgrade';

describe('needsForumUpdate', () => {
	it('is a permission refusal, never an expired session or another failure', () => {
		expect(needsForumUpdate(new DmartError('not allowed', 401, 'request', 401))).toBe(true);
		expect(needsForumUpdate(new DmartError('not allowed', 401, 'request', null))).toBe(true);
		expect(needsForumUpdate(new DmartError('forbidden', 0, 'http', 403))).toBe(true);
		expect(needsForumUpdate(new DmartError('expired', 49, 'jwtauth', 401))).toBe(false);
		expect(needsForumUpdate(new DmartError('network', 0, 'network', null))).toBe(false);
		expect(needsForumUpdate(new DmartError('boom', 500, 'request', 500))).toBe(false);
		expect(needsForumUpdate(new Error('401'))).toBe(false);
	});
});

describe('memberTagsState', () => {
	it('is ready when the /people folder is there', () => {
		expect(memberTagsState({ found: true })).toBe('ready');
	});

	it('needs an update when the folder is missing or its read is refused', () => {
		expect(memberTagsState({ found: false })).toBe('needs_update');
		expect(memberTagsState({ error: new DmartError('not allowed', 401, 'request', 401) })).toBe(
			'needs_update'
		);
		expect(memberTagsState({ error: new DmartError('forbidden', 0, 'http', 403) })).toBe(
			'needs_update'
		);
	});

	it('is unknown after any other failure (the next check decides)', () => {
		expect(memberTagsState({ error: new DmartError('network', 0, 'network', null) })).toBe(
			'unknown'
		);
		expect(memberTagsState({ error: new DmartError('boom', 500, 'request', 500) })).toBe('unknown');
		expect(memberTagsState({ error: new DmartError('expired', 49, 'jwtauth', 401) })).toBe(
			'unknown'
		);
		expect(memberTagsState({ error: new Error('offline') })).toBe('unknown');
	});
});

describe('probeMemberTags', () => {
	it('reads the /people folder entry at the space root', async () => {
		c.getEntry.mockResolvedValue({ shortname: 'people' });
		expect(await probeMemberTags()).toBe('ready');
		expect(c.getEntry).toHaveBeenCalledWith('folder', '/', 'people');
	});

	it('needs an update when the folder is missing (getEntry: null) or refused', async () => {
		c.getEntry.mockResolvedValue(null);
		expect(await probeMemberTags()).toBe('needs_update');
		c.getEntry.mockRejectedValue(new DmartError('not allowed', 401, 'request', 401));
		expect(await probeMemberTags()).toBe('needs_update');
	});

	it('is unknown when the read fails otherwise', async () => {
		c.getEntry.mockRejectedValue(new DmartError('network', 0, 'network', null));
		expect(await probeMemberTags()).toBe('unknown');
	});
});

describe('probeCustomRoles', () => {
	it('reads the marker Update forum writes after its roles step (one read), not the /c/priv folder its first step makes', async () => {
		c.getEntry.mockReset();
		c.getEntry.mockResolvedValue({ shortname: ROLES_READY });
		expect(await probeCustomRoles()).toBe('ready');
		expect(c.getEntry).toHaveBeenCalledTimes(1);
		expect(c.getEntry).toHaveBeenCalledWith('content', '/settings', ROLES_READY);
		expect(ROLES_READY).toBe('custom_roles_ready');
	});

	it('needs an update when the marker is missing (getEntry: null) or refused', async () => {
		c.getEntry.mockResolvedValue(null);
		expect(await probeCustomRoles()).toBe('needs_update');
		c.getEntry.mockRejectedValue(new DmartError('not allowed', 401, 'request', 401));
		expect(await probeCustomRoles()).toBe('needs_update');
	});

	it('is unknown when the read fails otherwise', async () => {
		c.getEntry.mockRejectedValue(new DmartError('network', 0, 'network', null));
		expect(await probeCustomRoles()).toBe('unknown');
	});
});

describe('probeReplyLevels', () => {
	it('is ready when the reply-levels marker exists (one read)', async () => {
		c.getEntry.mockReset();
		c.getEntry.mockResolvedValue({ shortname: REPLY_LEVELS_READY });
		expect(await probeReplyLevels()).toBe('ready');
		expect(c.getEntry).toHaveBeenCalledTimes(1);
		expect(c.getEntry).toHaveBeenCalledWith('content', '/settings', REPLY_LEVELS_READY);
	});

	it('needs an update when the marker is missing or refused', async () => {
		c.getEntry.mockResolvedValue(null);
		expect(await probeReplyLevels()).toBe('needs_update');
		c.getEntry.mockRejectedValue(new DmartError('not allowed', 401, 'request', 401));
		expect(await probeReplyLevels()).toBe('needs_update');
	});

	it('is unknown when the read fails otherwise', async () => {
		c.getEntry.mockRejectedValue(new DmartError('network', 0, 'network', null));
		expect(await probeReplyLevels()).toBe('unknown');
	});
});
