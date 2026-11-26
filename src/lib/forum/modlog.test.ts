import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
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
		create: vi.fn(),
		query: vi.fn(),
		remove: vi.fn(),
		getEntry: vi.fn(),
		invalidate: vi.fn()
	};
});

vi.mock('$lib/dmart/client', () => ({
	DmartError: h.DmartError,
	create: h.create,
	query: h.query,
	remove: h.remove,
	getEntry: h.getEntry
}));
vi.mock('$lib/state/cache.svelte', () => ({ invalidate: h.invalidate, cached: vi.fn() }));

import {
	HISTORY_ACTIONS,
	addNote,
	forgetModLogState,
	countFor,
	listLog,
	listNotes,
	logAction,
	logBody,
	logSearch,
	memberLog,
	probeModLog
} from './modlog';

beforeEach(() => {
	vi.clearAllMocks();
	h.query.mockResolvedValue({ records: [], total: 0 });
});

describe('logBody', () => {
	it('stores every field, taking the category and privacy from the target', () => {
		expect(
			logBody({
				action: 'pin',
				member: 'alice',
				target: { subpath: '/c/pub/general', shortname: 't1' },
				title: 'Hello'
			})
		).toEqual({
			action: 'pin',
			member: 'alice',
			target: { subpath: '/c/pub/general', shortname: 't1' },
			title: 'Hello',
			category: 'general',
			reason: '',
			detail: {},
			private: false
		});
	});

	it('is private for a target in c/priv, or when said so', () => {
		expect(
			logBody({ action: 'delete', target: { subpath: 'c/priv/vault/t1', shortname: 'r1' } })
		).toMatchObject({ category: 'vault', private: true });
		expect(logBody({ action: 'warn', member: 'bob', private: true }).private).toBe(true);
		expect(logBody({ action: 'warn', member: 'bob' })).toMatchObject({
			private: false,
			category: null,
			target: null,
			member: 'bob'
		});
	});

	it('keeps an explicit category, and cuts long titles and reasons', () => {
		const b = logBody({
			action: 'report_resolved',
			category: 'news',
			target: { subpath: '/c/pub/general', shortname: 't' },
			title: 'x'.repeat(400),
			reason: 'y'.repeat(1200)
		});
		expect(b.category).toBe('news');
		expect((b.title as string).length).toBe(300);
		expect((b.reason as string).length).toBe(1000);
	});
});

describe('logAction', () => {
	beforeEach(() => {
		forgetModLogState();
		h.getEntry.mockResolvedValue({ shortname: 'modlog_ready' });
	});

	it('sends nothing on a forum without the log yet (its marker missing), and asks once', async () => {
		h.getEntry.mockResolvedValue(null);
		await logAction({ action: 'pin' });
		await logAction({ action: 'lock' });
		expect(h.create).not.toHaveBeenCalled();
		expect(h.getEntry).toHaveBeenCalledTimes(1);
		expect(h.getEntry).toHaveBeenCalledWith('content', '/settings', 'modlog_ready');
	});

	it('asks again after a failed check', async () => {
		h.getEntry.mockRejectedValueOnce(new Error('offline'));
		await logAction({ action: 'pin' });
		expect(h.create).not.toHaveBeenCalled();
		h.create.mockResolvedValue({});
		await logAction({ action: 'pin' });
		expect(h.create).toHaveBeenCalledTimes(1);
	});

	it('creates one mod_log entry in /modlog and refreshes its readers', async () => {
		h.create.mockResolvedValue({ shortname: 'x' });
		await logAction({ action: 'ban', member: 'bob' });
		expect(h.create).toHaveBeenCalledWith('content', '/modlog', 'auto', {
			is_active: true,
			payload: {
				content_type: 'json',
				schema_shortname: 'mod_log',
				body: expect.objectContaining({ action: 'ban', member: 'bob', private: false })
			}
		});
		expect(h.invalidate).toHaveBeenCalledWith('/modlog');
	});

	it('never rejects: a refused or failed write is only logged', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		h.create.mockRejectedValue(new h.DmartError('no create access', 401, 'auth', 400));
		await expect(logAction({ action: 'pin' })).resolves.toBeUndefined();
		h.create.mockRejectedValue(new Error('network'));
		await expect(logAction({ action: 'pin' })).resolves.toBeUndefined();
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});
});

describe('logSearch', () => {
	it('filters by a known action, a moderator and a member', () => {
		expect(logSearch({ action: 'warn', moderator: 'mod1', member: '@alice' })).toBe(
			'@payload.body.action:warn @owner_shortname:mod1 @payload.body.member:alice'
		);
		expect(logSearch({})).toBe('');
	});

	it('lets nothing but real shortnames and known actions into the search', () => {
		expect(
			logSearch({
				action: 'nope' as never,
				moderator: 'a b',
				member: 'x|y'
			})
		).toBe('');
		expect(logSearch({ moderator: '@owner_shortname:*' })).toBe('');
	});
});

describe('readers', () => {
	const rec = (sn: string, body: Record<string, unknown>, owner = 'mod1') => ({
		shortname: sn,
		subpath: 'modlog',
		resource_type: 'content',
		attributes: {
			owner_shortname: owner,
			created_at: '2026-12-03T10:00:00.000000',
			payload: { body }
		}
	});

	it('listLog pages newest first with the total, and drops unknown actions', async () => {
		h.query.mockResolvedValue({
			records: [
				rec('a', { action: 'move', member: 'bob', detail: { from: 'x', to: 'y' } }),
				rec('b', { action: 'bogus' })
			],
			total: 30
		});
		const page = await listLog({ action: 'move' }, 25);
		expect(h.query).toHaveBeenCalledWith(
			expect.objectContaining({
				subpath: '/modlog',
				exact_subpath: true,
				filter_schema_names: ['mod_log'],
				search: '@payload.body.action:move',
				sort_by: 'created_at',
				sort_type: 'descending',
				offset: 25,
				limit: 25,
				retrieve_total: true
			})
		);
		expect(page.total).toBe(30);
		expect(page.items).toHaveLength(1);
		expect(page.items[0]).toMatchObject({
			shortname: 'a',
			action: 'move',
			actor: 'mod1',
			member: 'bob',
			detail: { from: 'x', to: 'y' },
			private: false
		});
	});

	it('memberLog asks for the history actions about one member', async () => {
		await memberLog('alice');
		expect(h.query.mock.calls[0][0].search).toBe(
			`@payload.body.member:alice @payload.body.action:${HISTORY_ACTIONS.join('|')}`
		);
		h.query.mockClear();
		expect(await memberLog('not a name')).toEqual([]);
		expect(h.query).not.toHaveBeenCalled();
	});

	it('countFor reads the total of one action about one member', async () => {
		h.query.mockResolvedValue({ records: [], total: 3 });
		expect(await countFor('alice', 'approve')).toBe(3);
		expect(h.query.mock.calls[0][0].search).toBe(
			'@payload.body.member:alice @payload.body.action:approve'
		);
	});
});

describe('notes', () => {
	it('adds a trimmed note under /modnotes/<member>', async () => {
		h.create.mockResolvedValue({});
		await addNote('alice', '  watch this  ');
		expect(h.create).toHaveBeenCalledWith('content', '/modnotes/alice', 'auto', {
			is_active: true,
			payload: { content_type: 'json', schema_shortname: 'mod_note', body: { body: 'watch this' } }
		});
		await expect(addNote('alice', '   ')).rejects.toThrow('modlog.note_empty');
	});

	it('lists a member’s notes with their authors', async () => {
		h.query.mockResolvedValue({
			records: [
				{
					shortname: 'n1',
					attributes: {
						owner_shortname: 'mod2',
						created_at: '2026-12-03T10:00:00.000000',
						payload: { body: { body: 'hello' } }
					}
				}
			],
			total: 1
		});
		const notes = await listNotes('alice');
		expect(notes).toEqual([
			expect.objectContaining({ shortname: 'n1', author: 'mod2', body: 'hello' })
		]);
		expect(h.query.mock.calls[0][0]).toMatchObject({
			subpath: '/modnotes/alice',
			exact_subpath: true
		});
	});
});

describe('probeModLog', () => {
	it('is ready once the marker exists, and needs the update before', async () => {
		h.getEntry.mockResolvedValue({ shortname: 'modlog_ready' });
		expect(await probeModLog()).toBe('ready');
		expect(h.getEntry).toHaveBeenCalledWith('content', '/settings', 'modlog_ready');
		h.getEntry.mockResolvedValue(null);
		expect(await probeModLog()).toBe('needs_update');
		h.getEntry.mockRejectedValue(new Error('offline'));
		expect(await probeModLog()).toBe('unknown');
	});
});
