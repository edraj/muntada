import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => {
	const calls: string[] = [];
	return {
		calls,
		client: {
			login: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => {
				calls.push('login');
				return 'tok-short';
			}),
			loginBy: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => {
				calls.push('loginBy');
				return 'tok-email';
			}),
			otpRequest: vi.fn<(...a: unknown[]) => Promise<void>>(async () => {}),
			createUser: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => {
				calls.push('createUser');
			}),
			checkExisting: vi.fn<
				(...a: unknown[]) => Promise<{ unique: boolean; message: string | null }>
			>(async () => ({ unique: true, message: null })),
			passwordResetConfirm: vi.fn<(...a: unknown[]) => Promise<void>>(async () => {})
		},
		session: {
			user: null as null | { shortname: string },
			signIn: vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => {
				calls.push('signIn');
			})
		},
		profiles: {
			ensureOwnProfile: vi.fn(async (user: string, displayname: string) => {
				calls.push('ensureOwnProfile');
				return { shortname: user, displayname, bio: '', locale: null, avatar: null };
			})
		},
		invites: {
			redeemInvite: vi.fn<(...a: unknown[]) => Promise<void>>(async () => {
				calls.push('redeemInvite');
			})
		}
	};
});

vi.mock('$lib/dmart/client', () => h.client);
vi.mock('$lib/state/session.svelte', () => ({ session: h.session }));
vi.mock('$lib/forum/profiles', () => h.profiles);
vi.mock('$lib/forum/invites', () => h.invites);

import {
	AccountCreatedError,
	AccountLockedError,
	UsernameError,
	authError,
	loginWithCode,
	loginWithPassword,
	looksLikeEmail,
	register,
	requestLoginCode,
	requestRegisterCode,
	requestResetCode,
	resetPassword,
	safeNext,
	usernameAvailable,
	validateUsername
} from './auth';

beforeEach(() => {
	vi.clearAllMocks();
	h.calls.length = 0;
});

describe('validateUsername', () => {
	it('accepts Arabic letters, digits and underscore; rejects spaces', () => {
		expect(validateUsername('سعيد_1')).toBe('ok');
		expect(validateUsername('alice_2')).toBe('ok');
		expect(validateUsername('أحمد٣')).toBe('ok');
		expect(validateUsername('a b')).toBe('invalid_chars');
		expect(validateUsername('a-b')).toBe('invalid_chars');
		expect(validateUsername('a.b@c')).toBe('invalid_chars');
	});

	it("matches dmart's Arabic ranges exactly at their edges", () => {
		// ء U+0621 and ي U+064A, harakat U+064B..U+065F, Arabic-Indic digits U+0660..U+0669
		for (const ok of ['ء', 'ي', 'ً', 'ٟ', '٠', '٩', 'سَعيد']) {
			expect(validateUsername(ok), ok).toBe('ok');
		}
		// ؟ U+061F, ٪ U+066A, پ U+067E (Persian), ۱ U+06F1 (extended digit)
		for (const bad of ['؟', '٪', 'پ', '۱', 'é']) {
			expect(validateUsername(bad), bad).toBe('invalid_chars');
		}
	});

	it('enforces 1..64 characters', () => {
		expect(validateUsername('x'.repeat(65))).toBe('too_long');
		expect(validateUsername('x'.repeat(64))).toBe('ok');
		expect(validateUsername('')).toBe('empty');
	});

	it('refuses the reserved shortname auto in any case (dmart mints a random name for it)', () => {
		for (const u of ['auto', 'AUTO', 'Auto', 'aUtO']) {
			expect(validateUsername(u), u).toBe('reserved');
		}
		// only the whole name is reserved
		for (const u of ['auto_1', 'autos', 'my_auto', 'أوتو']) {
			expect(validateUsername(u), u).toBe('ok');
		}
	});
});

describe('looksLikeEmail', () => {
	it('wants something@domain.tld without spaces', () => {
		expect(looksLikeEmail('a@b.co')).toBe(true);
		expect(looksLikeEmail(' saeed@example.com ')).toBe(true);
		expect(looksLikeEmail('alice')).toBe(false);
		expect(looksLikeEmail('a@b')).toBe(false);
		expect(looksLikeEmail('a b@c.co')).toBe(false);
		expect(looksLikeEmail('')).toBe(false);
	});
});

describe('usernameAvailable', () => {
	it('asks /user/check-existing for the shortname', async () => {
		expect(await usernameAvailable('سعيد_1')).toBe(true);
		expect(h.client.checkExisting).toHaveBeenCalledWith('shortname', 'سعيد_1');
		h.client.checkExisting.mockResolvedValueOnce({ unique: false, message: null });
		expect(await usernameAvailable('alice')).toBe(false);
	});
});

describe('loginWithPassword', () => {
	it('an identifier with @ is an email login', async () => {
		await loginWithPassword('a@b.co', 'p');
		expect(h.client.loginBy).toHaveBeenCalledWith({ email: 'a@b.co' }, 'p');
		expect(h.client.login).not.toHaveBeenCalled();
		expect(h.session.signIn).toHaveBeenCalledWith('tok-email');
	});

	it('anything else is a shortname login', async () => {
		await loginWithPassword('alice', 'p');
		expect(h.client.login).toHaveBeenCalledWith('alice', 'p');
		expect(h.client.loginBy).not.toHaveBeenCalled();
		expect(h.session.signIn).toHaveBeenCalledWith('tok-short');
	});

	it('trims the identifier but never the password', async () => {
		await loginWithPassword('  alice ', ' p ');
		expect(h.client.login).toHaveBeenCalledWith('alice', ' p ');
	});

	it('does not sign in when dmart refuses', async () => {
		h.client.login.mockRejectedValueOnce(Object.assign(new Error('bad'), { code: 10 }));
		await expect(loginWithPassword('alice', 'x')).rejects.toThrow('bad');
		expect(h.session.signIn).not.toHaveBeenCalled();
	});
});

describe('email codes', () => {
	it('login code: request, then sign in with {email, otp}', async () => {
		await requestLoginCode(' a@b.co ');
		expect(h.client.otpRequest.mock.calls[0].slice(0, 2)).toEqual(['login', 'a@b.co']);
		await loginWithCode('a@b.co', ' 123456 ');
		expect(h.client.loginBy).toHaveBeenCalledWith({ email: 'a@b.co', otp: '123456' });
		expect(h.session.signIn).toHaveBeenCalledWith('tok-email');
	});

	it('register and reset codes use their own purpose', async () => {
		await requestRegisterCode('a@b.co');
		await requestResetCode('a@b.co');
		expect(h.client.otpRequest.mock.calls.map((c) => c[0])).toEqual(['register', 'reset']);
	});

	it('resetPassword confirms with the code and the new password', async () => {
		await resetPassword({ email: 'a@b.co', code: '654321', password: 'NewPass1' });
		expect(h.client.passwordResetConfirm).toHaveBeenCalledWith({
			email: 'a@b.co',
			otp: '654321',
			password: 'NewPass1'
		});
	});
});

describe('register', () => {
	const input = {
		username: 'سعيد_1',
		email: 'saeed@example.com',
		displayname: 'سعيد',
		password: 'Secret123',
		code: '123456',
		locale: 'ar' as const
	};

	it('creates the user with the email code and no roles, logs in, then ensures the profile', async () => {
		await register(input);
		expect(h.calls).toEqual(['createUser', 'login', 'signIn', 'ensureOwnProfile']);

		const [shortname, attributes] = h.client.createUser.mock.calls[0] as [
			string,
			Record<string, unknown>
		];
		expect(shortname).toBe('سعيد_1');
		expect(attributes.email_otp).toBe('123456');
		expect(attributes.email).toBe('saeed@example.com');
		expect(attributes.password).toBe('Secret123');
		expect(attributes.displayname).toEqual({ ar: 'سعيد' });
		expect(attributes).not.toHaveProperty('roles');

		expect(h.client.login).toHaveBeenCalledWith('سعيد_1', 'Secret123');
		expect(h.session.signIn).toHaveBeenCalledWith('tok-short');
		expect(h.profiles.ensureOwnProfile).toHaveBeenCalledWith('سعيد_1', 'سعيد');
	});

	it('a refused create signs nobody in', async () => {
		h.client.createUser.mockRejectedValueOnce(Object.assign(new Error('taken'), { code: 415 }));
		await expect(register(input)).rejects.toThrow('taken');
		expect(h.client.login).not.toHaveBeenCalled();
		expect(h.profiles.ensureOwnProfile).not.toHaveBeenCalled();
	});

	it('refuses an invalid or reserved username before asking dmart', async () => {
		for (const username of ['auto', 'AUTO', 'Auto', 'a b', '']) {
			const err = await register({ ...input, username }).catch((e) => e);
			expect(err, username).toBeInstanceOf(UsernameError);
			expect(authError(err).key).toBe(`auth.username_${validateUsername(username)}`);
		}
		expect(authError(await register({ ...input, username: 'auto' }).catch((e) => e)).key).toBe(
			'auth.username_reserved'
		);
		expect(h.client.createUser).not.toHaveBeenCalled();
		expect(h.client.login).not.toHaveBeenCalled();
	});

	it('a failed login after a successful create says the account exists', async () => {
		h.client.login.mockRejectedValueOnce(new Error('offline'));
		const err = await register(input).catch((e) => e);
		expect(err).toBeInstanceOf(AccountCreatedError);
		expect(authError(err).key).toBe('auth.error_created_sign_in');
	});

	it('an account locked as soon as it was made (the sign-up plugin) says to ask an admin', async () => {
		h.client.login.mockRejectedValueOnce(
			Object.assign(new Error('Account has been locked.'), { code: 110 })
		);
		const err = await register(input).catch((e) => e);
		expect(err).toBeInstanceOf(AccountLockedError);
		expect(authError(err).key).toBe('invites.locked_at_signup');
		expect(h.invites.redeemInvite).not.toHaveBeenCalled();
	});

	it('with an invite: sends its code in the payload, then records its use once signed in', async () => {
		const code = 'ab'.repeat(15);
		await register({ ...input, invite: code });
		expect(h.client.createUser).toHaveBeenCalledWith(
			'سعيد_1',
			expect.objectContaining({ payload: { content_type: 'json', body: { invite: code } } })
		);
		expect(h.invites.redeemInvite).toHaveBeenCalledWith(code);
		expect(h.calls.indexOf('redeemInvite')).toBeGreaterThan(h.calls.indexOf('signIn'));
	});

	it('without an invite: no payload, no record; a failed record never fails the sign-up', async () => {
		await register(input);
		expect(h.client.createUser.mock.calls[0][1]).not.toHaveProperty('payload');
		expect(h.invites.redeemInvite).not.toHaveBeenCalled();
		h.invites.redeemInvite.mockRejectedValueOnce(new Error('refused'));
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		await expect(register({ ...input, invite: 'cd'.repeat(15) })).resolves.toBeUndefined();
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});
});

describe('safeNext', () => {
	it('keeps internal paths', () => {
		expect(safeNext('/t/general/ab12?x=1#r3')).toBe('/t/general/ab12?x=1#r3');
		expect(safeNext('/u/' + encodeURIComponent('سعيد_1'))).toBe(
			'/u/' + encodeURIComponent('سعيد_1')
		);
	});

	it('refuses anything that could leave the site', () => {
		for (const bad of [
			null,
			undefined,
			'',
			'//evil.example',
			'/\\evil.example',
			'\\\\evil.example',
			'/\t/evil.example',
			'/\n/evil.example',
			'https://evil.example/x',
			'javascript:alert(1)',
			'evil.example',
			// dot segments collapse during URL parsing into a protocol-relative //host
			'/.//evil.example',
			'/..//evil.example',
			'/%2e//evil.example',
			'/%2E%2E//evil.example',
			'/x/..//evil.example',
			'/x/../..//evil.example?a=1#b'
		]) {
			expect(safeNext(bad), String(bad)).toBe('/');
		}
	});

	it('returns the normalized internal path with its search and hash', () => {
		expect(safeNext('/a/../t/general/x?y=1#z')).toBe('/t/general/x?y=1#z');
		expect(safeNext('/./c/qa?sort=new')).toBe('/c/qa?sort=new');
	});

	it('does not bounce back to an auth page', () => {
		expect(safeNext('/x/../login')).toBe('/');
		expect(safeNext('/login?next=/x')).toBe('/');
		expect(safeNext('/register')).toBe('/');
		expect(safeNext('/reset')).toBe('/');
	});
});

describe('authError', () => {
	const err = (code: number, type = 'auth', message = 'm') =>
		Object.assign(new Error(message), { name: 'DmartError', code, type });

	it('maps dmart codes to translated keys, with the server message as detail', () => {
		expect(authError(err(10)).key).toBe('auth.error_credentials');
		expect(authError(err(307)).key).toBe('auth.error_code');
		expect(authError(err(308)).key).toBe('auth.error_code');
		expect(authError(err(103)).key).toBe('auth.error_wait');
		expect(authError(err(110)).key).toBe('auth.error_locked');
		expect(authError(err(415, 'request', 'unique: @email')).key).toBe('auth.error_taken');
		expect(authError(err(17)).key).toBe('auth.error_password_rules');
		const other = authError(err(999, 'request', 'Something odd'));
		expect(other.key).toBe('auth.error_generic');
		expect(other.detail).toBe('Something odd');
	});

	it('network failures are the offline message', () => {
		expect(authError(err(0, 'network')).key).toBe('common.error_offline');
	});
});
