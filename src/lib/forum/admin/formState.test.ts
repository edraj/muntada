import { describe, expect, it } from 'vitest';
import { formText, leaveReason } from './formState';

describe('formText', () => {
	it('ignores the order of object keys', () => {
		expect(formText({ a: 1, b: { x: 1, y: 2 } })).toBe(formText({ b: { y: 2, x: 1 }, a: 1 }));
	});

	it('reads an emptied text the same as a missing one', () => {
		expect(formText({ name: { en: '' } })).toBe(formText({ name: {} }));
		expect(formText({ name: { en: 'x' } })).not.toBe(formText({ name: {} }));
		expect(formText({ a: undefined })).toBe(formText({}));
	});

	it('keeps the order of arrays and their values', () => {
		expect(formText({ t: ['a', 'b'] })).not.toBe(formText({ t: ['b', 'a'] }));
		expect(formText({ t: [] })).not.toBe(formText({}));
	});

	it('tells null, false and 0 apart from a missing value', () => {
		expect(formText({ parent: null })).not.toBe(formText({}));
		expect(formText({ qa: false })).not.toBe(formText({}));
		expect(formText({ order: 0 })).not.toBe(formText({}));
	});
});

describe('leaveReason', () => {
	it('lets an untouched form go', () => {
		expect(leaveReason({ dirty: false, moving: false, done: false })).toBeNull();
	});

	it('asks about unsaved edits', () => {
		expect(leaveReason({ dirty: true, moving: false, done: false })).toBe('unsaved');
	});

	it('does not ask right after a save', () => {
		expect(leaveReason({ dirty: true, moving: false, done: true })).toBeNull();
	});

	it('always asks while threads are being moved', () => {
		expect(leaveReason({ dirty: false, moving: true, done: false })).toBe('moving');
		expect(leaveReason({ dirty: true, moving: true, done: true })).toBe('moving');
	});
});
