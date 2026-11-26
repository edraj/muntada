import { describe, expect, it, vi } from 'vitest';

vi.mock('svelte-i18n', async () => {
	const { readable } = await import('svelte/store');
	return {
		_: readable((k: string, o?: { values?: Record<string, unknown> }) =>
			o?.values ? `${k} ${JSON.stringify(o.values)}` : k
		)
	};
});

import { DmartError } from '$lib/dmart/client';
import { RoleStepError } from '$lib/forum/admin/customRoles';
import { PeopleLeft, roleErrorText } from './roleErrors';

describe('roleErrorText', () => {
	it("names the step that failed, with dmart's reason", () => {
		const e = new RoleStepError('server', new DmartError('Permission denied', 401, 'request', 401));
		expect(roleErrorText(e)).toEqual({
			text: 'roles.step_server',
			detail: 'customize.error_detail {"detail":"Permission denied"}'
		});
	});

	it('translates a cause that is one of our own keys', () => {
		const e = new RoleStepError('definition', new Error('customize.err_not_installed'));
		expect(roleErrorText(e)).toEqual({
			text: 'roles.step_definition',
			detail: 'customize.err_not_installed'
		});
	});

	it('says how many people a delete left holding the role', () => {
		expect(roleErrorText(new PeopleLeft(3))).toEqual({
			text: 'roles.delete_people_failed {"count":3}'
		});
	});

	it("leaves any other failure to the prompt's own text", () => {
		expect(roleErrorText(new Error('roles.err_role_gone'))).toBeNull();
		expect(roleErrorText(new DmartError('boom', 500, 'request', 500))).toBeNull();
	});
});
