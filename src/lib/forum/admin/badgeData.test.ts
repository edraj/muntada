import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/dmart/client', () => ({
	DmartError: class extends Error {},
	create: vi.fn(),
	getEntry: vi.fn(),
	query: vi.fn(),
	remove: vi.fn(),
	update: vi.fn()
}));

import { parsePerson } from './badgeData';

const person = {
	own_role: 'member',
	tags: ['t0a1b2c3d'],
	applied_role: 'member',
	custom_roles: ['rk3j9x2ab'],
	applied_custom: ['rk3j9x2ab']
};

describe('parsePerson', () => {
	it('reads a full record', () => {
		expect(parsePerson({ ...person, pending_role: 'moderator', pending_custom: [] })).toEqual({
			...person,
			pending_role: 'moderator',
			pending_custom: []
		});
	});

	// dmart 1.7.14 and later leave "", null, [] and {} out of the payloads they return
	it('reads a missing applied_custom as none applied, as a stored [] comes back from dmart 1.7.14+', () => {
		const { applied_custom: _a, ...stored } = person;
		void _a;
		expect(parsePerson(stored)?.applied_custom).toEqual([]);
		expect(parsePerson({ ...stored, applied_custom: [] })?.applied_custom).toEqual([]);
		expect(parsePerson({ ...stored, applied_custom: null })?.applied_custom).toEqual([]);
	});

	it('keeps a missing pending_custom and pending_role null (no write under way)', () => {
		const p = parsePerson(person);
		expect(p?.pending_custom).toBeNull();
		expect(p?.pending_role).toBeNull();
	});

	it('reads missing tags and custom roles as none, and a record without a valid own role as none', () => {
		expect(parsePerson({ own_role: 'admin' })).toEqual({
			own_role: 'admin',
			tags: [],
			applied_role: null,
			pending_role: null,
			custom_roles: [],
			applied_custom: [],
			pending_custom: null
		});
		expect(parsePerson({ ...person, own_role: 'owner' })).toBeNull();
	});
});
