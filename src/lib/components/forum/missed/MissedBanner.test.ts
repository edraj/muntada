// The home banner (round 3): "Since your last visit: N new threads in what you follow" with its
// link to /missed, only six hours after the last visit and with N > 0, nothing read otherwise,
// and Hide puts it away for the visit.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

const HOUR = 3_600_000;
const h = vi.hoisted(() => ({
	visits: {
		current: null as null | Record<string, unknown>,
		dismiss: vi.fn()
	},
	input: null as null | { topics: unknown[] | null },
	followed: vi.fn()
}));
vi.mock('$lib/state/visits.svelte', () => ({ visits: h.visits }));
vi.mock('./source.svelte', () => ({
	MissedSource: class {
		get input() {
			return h.input;
		}
	}
}));
vi.mock('$lib/forum/missed', () => ({ cachedFollowedCount: h.followed }));

import { setupI18n } from '$lib/i18n';
import MissedBanner from './MissedBanner.svelte';

beforeAll(async () => {
	await setupI18n('en');
});

let comp: ReturnType<typeof mount> | null = null;
function render(): HTMLElement {
	const target = document.createElement('div');
	document.body.append(target);
	comp = mount(MissedBanner, { target });
	flushSync();
	return target;
}

beforeEach(() => {
	const now = Date.now();
	h.visits.current = { seenAt: now, visitStart: now, lastVisit: now - 8 * HOUR, dismissed: false };
	h.visits.dismiss.mockReset();
	h.input = { topics: [{ kind: 'category', target: 'general' }] };
	h.followed.mockReset().mockReturnValue({ data: 3 });
});

afterEach(() => {
	if (comp) unmount(comp);
	comp = null;
	document.body.innerHTML = '';
});

describe('MissedBanner', () => {
	it('says how many threads are new in what the member follows, and links to the page', () => {
		const el = render();
		const banner = el.querySelector('[data-testid="missed-banner"]');
		expect(banner?.textContent).toContain(
			'Since your last visit: 3 new threads in what you follow'
		);
		const link = el.querySelector<HTMLAnchorElement>('[data-testid="missed-banner-link"]');
		expect(link?.getAttribute('href')).toBe('/missed');
		expect(link?.textContent?.trim()).toBe('See what you missed');
		expect(el.querySelector('[data-testid="missed-row"]')).toBeNull();
	});

	it('hides until the next visit', () => {
		const el = render();
		el.querySelector<HTMLButtonElement>('button[aria-label="Hide until your next visit"]')?.click();
		expect(h.visits.dismiss).toHaveBeenCalledTimes(1);
	});

	it('shows nothing with no new thread', () => {
		h.followed.mockReturnValue({ data: 0 });
		expect(render().querySelector('[data-testid="missed-banner"]')).toBeNull();
	});

	it('reads nothing, and shows nothing, less than six hours after the last visit', () => {
		const now = Date.now();
		h.visits.current = {
			seenAt: now,
			visitStart: now,
			lastVisit: now - 5 * HOUR,
			dismissed: false
		};
		expect(render().querySelector('[data-testid="missed-banner"]')).toBeNull();
		expect(h.followed).not.toHaveBeenCalled();
	});

	it('reads nothing on a first visit, once hidden, or without follows', () => {
		const now = Date.now();
		h.visits.current = { seenAt: now, visitStart: now, lastVisit: null, dismissed: false };
		expect(render().querySelector('[data-testid="missed-banner"]')).toBeNull();
		unmount(comp!);
		h.visits.current = { seenAt: now, visitStart: now, lastVisit: now - 9 * HOUR, dismissed: true };
		expect(render().querySelector('[data-testid="missed-banner"]')).toBeNull();
		unmount(comp!);
		h.visits.current = {
			seenAt: now,
			visitStart: now,
			lastVisit: now - 9 * HOUR,
			dismissed: false
		};
		h.input = { topics: [] };
		expect(render().querySelector('[data-testid="missed-banner"]')).toBeNull();
		expect(h.followed).not.toHaveBeenCalled();
	});
});
