// Phone notifications (round 2, feature 12): the devices a member turned them on for, kept in one
// member-private entry, `/prefs/<member>/push` (schema `push_devices`). Each is a browser's push
// subscription (its push service endpoint and keys), named for the member and dated. The
// montada_push plugin sends to each, and drops the ones their push service says are gone. Pure.

/** The most devices one member keeps; turning on an eleventh drops the oldest. */
export const PUSH_DEVICES_MAX = 10;
/** The longest endpoint kept (push services' are a few hundred characters). */
export const PUSH_ENDPOINT_MAX = 1024;
/** The longest key (`p256dh`: 87 base64url characters; `auth`: 22). */
export const PUSH_KEY_MAX = 128;
/** The longest device name. */
export const PUSH_LABEL_MAX = 80;

export interface PushDevice {
	endpoint: string;
	keys: { p256dh: string; auth: string };
	/** What the member sees it as ("Chrome on Android"). */
	label: string;
	/** When it was turned on (ISO). */
	created: string;
}

const str = (v: unknown): v is string => typeof v === 'string' && v !== '';

/** A stored body's devices: well-formed ones only, each endpoint once, PUSH_DEVICES_MAX at most. */
export function toPushDevices(body: unknown): PushDevice[] {
	const list = (body as { devices?: unknown } | null | undefined)?.devices;
	if (!Array.isArray(list)) return [];
	const seen = new Set<string>();
	const out: PushDevice[] = [];
	for (const d of list as Record<string, unknown>[]) {
		const keys = d?.keys as Record<string, unknown> | undefined;
		if (!str(d?.endpoint) || seen.has(d.endpoint) || !str(keys?.p256dh) || !str(keys?.auth))
			continue;
		seen.add(d.endpoint);
		out.push({
			endpoint: d.endpoint,
			keys: { p256dh: keys.p256dh, auth: keys.auth },
			label: typeof d.label === 'string' ? d.label : '',
			created: typeof d.created === 'string' ? d.created : ''
		});
		if (out.length >= PUSH_DEVICES_MAX) break;
	}
	return out;
}

/**
 * `list` with `device` in it: in place of one with the same endpoint, else added last; the
 * oldest go when there would be more than PUSH_DEVICES_MAX.
 */
export function withDevice(list: readonly PushDevice[], device: PushDevice): PushDevice[] {
	const rest = list.filter((d) => d.endpoint !== device.endpoint);
	return [...rest, device].slice(-PUSH_DEVICES_MAX);
}

/** `list` without the device of `endpoint`. */
export function withoutDevice(list: readonly PushDevice[], endpoint: string): PushDevice[] {
	return list.filter((d) => d.endpoint !== endpoint);
}

/** A browser subscription's JSON (PushSubscription.toJSON()) as a device; null when it lacks keys. */
export function deviceOf(
	sub: { endpoint?: unknown; keys?: Record<string, unknown> | null } | null | undefined,
	label: string,
	now: Date
): PushDevice | null {
	const endpoint = sub?.endpoint;
	const p256dh = sub?.keys?.p256dh;
	const auth = sub?.keys?.auth;
	if (!str(endpoint) || !str(p256dh) || !str(auth)) return null;
	if (endpoint.length > PUSH_ENDPOINT_MAX || p256dh.length > PUSH_KEY_MAX) return null;
	if (auth.length > PUSH_KEY_MAX) return null;
	return {
		endpoint,
		keys: { p256dh, auth },
		label: label.slice(0, PUSH_LABEL_MAX),
		created: now.toISOString()
	};
}

const BROWSERS: [RegExp, string][] = [
	[/\bEdg(?:e|A|iOS)?\//, 'Edge'],
	[/\b(?:OPR|Opera)\//, 'Opera'],
	[/\bSamsungBrowser\//, 'Samsung Internet'],
	[/\b(?:Firefox|FxiOS)\//, 'Firefox'],
	[/\b(?:Chrome|CriOS|Chromium)\//, 'Chrome'],
	[/\bSafari\//, 'Safari']
];
const SYSTEMS: [RegExp, string][] = [
	[/\bAndroid\b/, 'Android'],
	[/\b(?:iPhone|iPod)\b/, 'iPhone'],
	[/\biPad\b/, 'iPad'],
	[/\bCrOS\b/, 'ChromeOS'],
	[/\bWindows\b/, 'Windows'],
	[/\bMac OS X\b|\bMacintosh\b/, 'macOS'],
	[/\bLinux\b/, 'Linux']
];

/** A device's name from its browser's user agent ("Chrome on Android"); '' when nothing is known. */
export function deviceLabel(userAgent: string): string {
	const browser = BROWSERS.find(([re]) => re.test(userAgent))?.[1] ?? '';
	const system = SYSTEMS.find(([re]) => re.test(userAgent))?.[1] ?? '';
	if (browser && system) return `${browser} · ${system}`;
	return browser || system;
}

/** Whether the browser is on an iPhone or iPad (an iPad says Macintosh, with touch). */
export function isAppleMobile(userAgent: string, maxTouchPoints: number): boolean {
	return (
		/\b(?:iPhone|iPad|iPod)\b/.test(userAgent) ||
		(/\bMacintosh\b/.test(userAgent) && maxTouchPoints > 1)
	);
}

/** A base64url string (the VAPID public key) as the bytes `PushManager.subscribe` takes. */
export function base64UrlBytes(s: string): Uint8Array<ArrayBuffer> {
	const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
	const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
	const out = new Uint8Array(new ArrayBuffer(bin.length));
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

/** Whether a subscription was made with `key` (its options' applicationServerKey). */
export function sameServerKey(
	applicationServerKey: ArrayBuffer | null | undefined,
	key: string
): boolean {
	if (!applicationServerKey) return false;
	const a = new Uint8Array(applicationServerKey);
	const b = base64UrlBytes(key);
	return a.length === b.length && a.every((x, i) => x === b[i]);
}
