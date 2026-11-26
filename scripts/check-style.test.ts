import { describe, expect, it } from 'vitest';
import { findViolations } from './check-style.mjs';

describe('findViolations', () => {
	it('flags physical utilities and raw palette colors in class attributes', () => {
		const found = findViolations('<div class="ml-2 text-left bg-blue-500">');
		expect(found.map((v) => v.cls)).toEqual(['ml-2', 'text-left', 'bg-blue-500']);
	});

	it('accepts logical utilities and theme tokens', () => {
		expect(findViolations('<div class="ms-2 text-start bg-primary">')).toEqual([]);
	});

	it('flags violations in class: directives and cn(...) calls', () => {
		expect(findViolations('<div class:pl-4={x}></div>').map((v) => v.cls)).toEqual(['pl-4']);
		expect(
			findViolations("const c = cn('rounded-l-md', cond && 'border-r')").map((v) => v.cls)
		).toEqual(['rounded-l-md', 'border-r']);
	});

	it('flags variant-prefixed violations', () => {
		expect(findViolations('<div class="md:-ml-2 dark:bg-slate-900">').map((v) => v.cls)).toEqual([
			'md:-ml-2',
			'dark:bg-slate-900'
		]);
	});

	it('ignores strings outside class=/class:/cn(...)', () => {
		expect(findViolations('const x = "ml-2 text-left bg-blue-500";')).toEqual([]);
		expect(findViolations('<p>ml-2 text-left</p>')).toEqual([]);
	});
});
