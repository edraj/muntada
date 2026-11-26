import { beforeEach, describe, expect, it } from 'vitest';
import { forgetLists, neighbors, recallList, rememberList } from './listMemory.svelte';

beforeEach(() => forgetLists());

describe('rememberList / recallList', () => {
	it('recalls the focused row and the scroll position of a list', () => {
		rememberList('/', ['/t/a/1', '/t/a/2', '/t/b/3'], 1, 420);
		expect(recallList('/')).toEqual({ focus: 1, scrollY: 420 });
	});

	it('knows nothing of a list it was never told about', () => {
		rememberList('/', ['/t/a/1'], 0, 0);
		expect(recallList('/top')).toBeNull();
	});

	it('keeps lists apart, and the latest visit of a list replaces the earlier one', () => {
		rememberList('/', ['/t/a/1', '/t/a/2'], 0, 10);
		rememberList('/top', ['/t/a/2'], null, 0);
		rememberList('/', ['/t/a/1', '/t/a/2'], 1, 900);
		expect(recallList('/')).toEqual({ focus: 1, scrollY: 900 });
		expect(recallList('/top')).toEqual({ focus: null, scrollY: 0 });
	});

	it('drops a focus that points at no row, and a negative scroll', () => {
		rememberList('/', ['/t/a/1', '/t/a/2'], 5, -40);
		expect(recallList('/')).toEqual({ focus: null, scrollY: 0 });
	});

	it('is not changed by later edits of the array it was given', () => {
		const urls = ['/t/a/1', '/t/a/2'];
		rememberList('/', urls, 0, 0);
		urls.splice(0, 1);
		expect(neighbors('/t/a/1')).toEqual({ prev: null, next: '/t/a/2', listUrl: '/' });
	});
});

describe('neighbors', () => {
	it('gives the threads before and after one in the list it was opened from', () => {
		rememberList('/', ['/t/a/1', '/t/a/2', '/t/b/3'], 1, 420);
		expect(neighbors('/t/a/2')).toEqual({ prev: '/t/a/1', next: '/t/b/3', listUrl: '/' });
	});

	it('gives null past either end of the list', () => {
		rememberList('/', ['/t/a/1', '/t/a/2', '/t/b/3'], 0, 0);
		expect(neighbors('/t/a/1')).toEqual({ prev: null, next: '/t/a/2', listUrl: '/' });
		expect(neighbors('/t/b/3')).toEqual({ prev: '/t/a/2', next: null, listUrl: '/' });
	});

	it('gives all nulls for a thread in no remembered list', () => {
		rememberList('/', ['/t/a/1', '/t/a/2', '/t/b/3'], 1, 420);
		expect(neighbors('/t/z/9')).toEqual({ prev: null, next: null, listUrl: null });
	});

	it('gives all nulls before any list was remembered', () => {
		expect(neighbors('/t/a/1')).toEqual({ prev: null, next: null, listUrl: null });
	});

	it('uses the list remembered last when a thread is in several', () => {
		rememberList('/', ['/t/a/1', '/t/a/2', '/t/b/3'], 1, 0);
		rememberList('/top', ['/t/c/7', '/t/a/2'], 1, 0);
		expect(neighbors('/t/a/2')).toEqual({ prev: '/t/c/7', next: null, listUrl: '/top' });
		rememberList('/', ['/t/a/1', '/t/a/2', '/t/b/3'], 1, 0);
		expect(neighbors('/t/a/2')).toEqual({ prev: '/t/a/1', next: '/t/b/3', listUrl: '/' });
	});
});
