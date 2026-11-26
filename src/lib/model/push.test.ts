import { describe, expect, it } from 'vitest';
import {
	PUSH_DEVICES_MAX,
	base64UrlBytes,
	deviceLabel,
	deviceOf,
	isAppleMobile,
	sameServerKey,
	toPushDevices,
	withDevice,
	withoutDevice,
	type PushDevice
} from './push';
import { pushDevicesSchema } from './schemas';

const dev = (i: number, created = `2026-12-0${(i % 9) + 1}T00:00:00.000Z`): PushDevice => ({
	endpoint: `https://fcm.googleapis.com/fcm/send/${i}`,
	keys: { p256dh: `p${i}`, auth: `a${i}` },
	label: `Device ${i}`,
	created
});

describe('a member’s devices', () => {
	it('reads well-formed devices only, each endpoint once', () => {
		expect(
			toPushDevices({
				devices: [dev(1), dev(1), { endpoint: 'x', keys: { p256dh: 'p' } }, null, dev(2)]
			})
		).toEqual([dev(1), dev(2)]);
		expect(
			toPushDevices({ devices: [{ endpoint: 'e', keys: { p256dh: 'p', auth: 'a' } }] })
		).toEqual([{ endpoint: 'e', keys: { p256dh: 'p', auth: 'a' }, label: '', created: '' }]);
		expect(toPushDevices(null)).toEqual([]);
		expect(toPushDevices({ devices: 'x' })).toEqual([]);
	});

	it('adds a device last, replacing the one with its endpoint, and drops the oldest past 10', () => {
		const ten = Array.from({ length: PUSH_DEVICES_MAX }, (_, i) => dev(i));
		const again = { ...dev(3), label: 'Renamed' };
		expect(withDevice(ten, again).map((d) => d.endpoint)).toEqual([
			...ten.filter((d) => d !== ten[3]).map((d) => d.endpoint),
			again.endpoint
		]);
		const eleventh = withDevice(ten, dev(10));
		expect(eleventh).toHaveLength(PUSH_DEVICES_MAX);
		expect(eleventh[0]).toEqual(dev(1));
		expect(eleventh.at(-1)).toEqual(dev(10));
		expect(withoutDevice(ten, dev(4).endpoint)).toHaveLength(9);
	});

	it("takes a browser subscription's JSON, and refuses one without keys or too long", () => {
		const now = new Date('2026-12-09T10:00:00Z');
		const sub = {
			endpoint: 'https://fcm.googleapis.com/fcm/send/z',
			keys: { p256dh: 'P', auth: 'A' }
		};
		expect(deviceOf(sub, 'Chrome · Android', now)).toEqual({
			endpoint: sub.endpoint,
			keys: { p256dh: 'P', auth: 'A' },
			label: 'Chrome · Android',
			created: '2026-12-09T10:00:00.000Z'
		});
		expect(deviceOf({ endpoint: sub.endpoint, keys: { p256dh: 'P' } }, '', now)).toBeNull();
		expect(deviceOf({ ...sub, endpoint: `https://x/${'e'.repeat(1100)}` }, '', now)).toBeNull();
		expect(deviceOf(null, '', now)).toBeNull();
		expect(deviceOf(sub, 'x'.repeat(200), now)?.label).toHaveLength(80);
	});

	it('names a device from its user agent', () => {
		const ua = {
			chromeAndroid:
				'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
			firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
			safariIphone:
				'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
			edgeWindows:
				'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0'
		};
		expect(deviceLabel(ua.chromeAndroid)).toBe('Chrome · Android');
		expect(deviceLabel(ua.firefoxLinux)).toBe('Firefox · Linux');
		expect(deviceLabel(ua.safariIphone)).toBe('Safari · iPhone');
		expect(deviceLabel(ua.edgeWindows)).toBe('Edge · Windows');
		expect(deviceLabel('curl/8')).toBe('');
		expect(isAppleMobile(ua.safariIphone, 5)).toBe(true);
		// an iPad asks for the desktop site: a Mac with touch
		expect(isAppleMobile('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605', 5)).toBe(
			true
		);
		expect(isAppleMobile('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605', 0)).toBe(
			false
		);
		expect(isAppleMobile(ua.chromeAndroid, 5)).toBe(false);
	});

	it('turns the VAPID key into bytes and tells a subscription made with it', () => {
		const key = 'BAEC_-8';
		expect([...base64UrlBytes(key)]).toEqual([4, 1, 2, 255, 239]);
		expect(sameServerKey(new Uint8Array([4, 1, 2, 255, 239]).buffer, key)).toBe(true);
		expect(sameServerKey(new Uint8Array([4, 1, 2, 255, 238]).buffer, key)).toBe(false);
		expect(sameServerKey(null, key)).toBe(false);
	});

	it('the schema takes 10 devices with an http(s) endpoint and both keys', () => {
		const items = pushDevicesSchema.properties.devices.items;
		expect(pushDevicesSchema.properties.devices.maxItems).toBe(10);
		expect(new RegExp(items.properties.endpoint.pattern).test(dev(1).endpoint)).toBe(true);
		expect(new RegExp(items.properties.endpoint.pattern).test('javascript:x')).toBe(false);
		expect(items.properties.keys.required).toEqual(['p256dh', 'auth']);
		expect(pushDevicesSchema.required).toEqual(['devices']);
	});
});
