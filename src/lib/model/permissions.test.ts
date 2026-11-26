import { MEMBER_PAYLOAD_TYPES } from './payloadTypes';
import { describe, expect, it } from 'vitest';
import {
	ADMIN_SUBPATHS,
	buildPermissions,
	buildRoles,
	permissionAttrs,
	permissionDrift,
	rolesForForumRole,
	type PermissionDef
} from './permissions';

const by = (n: string) => buildPermissions('montada').find((p) => p.shortname === 'montada_' + n)!;

describe('permissions', () => {
	it('has the expected permission names', () => {
		expect(
			buildPermissions('montada')
				.map((p) => p.shortname)
				.sort()
		).toEqual(
			[
				'branding_read',
				'invite_view',
				'public_read',
				'member_read',
				'member_post',
				'member_reply',
				'member_interact',
				'member_own',
				'member_detach',
				'member_profile',
				'member_notify',
				'member_inbox',
				'member_report',
				'member_redeem',
				'member_reads',
				'member_follows',
				'member_saved',
				'member_prefs',
				'member_wiki',
				'member_wiki_log',
				'mod_all',
				'mod_reports',
				'mod_folders',
				'mod_log',
				'mod_notes',
				'mod_notes_own',
				'mod_replies',
				'mod_standing',
				'mod_pending',
				'member_pending',
				'member_scheduled',
				'suspended_presence',
				'suspended_standing',
				'admin_space',
				'admin_users',
				'admin_invite',
				'admin_public_toggle',
				'admin_log',
				'member_series',
				'member_series_edit',
				'admin_series',
				'notifier_follows',
				'notifier_notify',
				'notifier_read',
				'notifier_invites',
				'jobs_scheduled',
				'jobs_pending',
				'jobs_notify',
				'jobs_history',
				'mod_automod'
			]
				.map((n) => 'montada_' + n)
				.sort()
		);
	});
	it('member_own restricts pinned/locked and a duplicate mark, and is own-only', () => {
		const p = by('member_own');
		expect(p.restricted_fields).toEqual([
			'payload.body.pinned',
			'payload.body.locked',
			'payload.body.duplicate_of',
			'payload.body.duplicate_locked',
			'payload.body.slow_mode_seconds',
			'payload.body.closed_reason',
			'payload.body.closed_days',
			'acl'
		]);
		expect(p.conditions).toEqual(['own']);
		expect(p.actions).toEqual(['update']);
	});
	it('member_post may not set pinned/locked or a duplicate mark at create time', () => {
		const p = by('member_post');
		expect(p.actions).toEqual(['create']);
		expect(p.restricted_fields).toEqual([
			'payload.body.pinned',
			'payload.body.locked',
			'payload.body.duplicate_of',
			'payload.body.duplicate_locked',
			'payload.body.slow_mode_seconds',
			'payload.body.closed_reason',
			'payload.body.closed_days',
			'tags',
			'acl'
		]);
	});
	it('no member grant that creates or updates may write an acl (update_acl, or acl on create)', () => {
		const member = buildRoles('montada').find((r) => r.shortname === 'montada_member')!;
		const writers = buildPermissions('montada').filter(
			(p) =>
				member.permissions.includes(p.shortname) &&
				p.actions.some((a) => a === 'create' || a === 'update')
		);
		expect(writers.map((p) => p.shortname).sort()).toEqual(
			[
				'member_post',
				'member_reply',
				'member_interact',
				'member_own',
				'member_profile',
				'member_notify',
				'member_inbox',
				'member_report',
				'member_redeem',
				'member_reads',
				'member_follows',
				'member_saved',
				'member_prefs',
				'member_pending',
				'member_wiki',
				'member_wiki_log',
				'member_scheduled',
				'member_series',
				'member_series_edit'
			]
				.map((n) => 'montada_' + n)
				.sort()
		);
		for (const p of writers) expect(p.restricted_fields, p.shortname).toContain('acl');
	});
	it('every member grant that can create refuses a top-level tags key and an acl (no member moves)', () => {
		// dmart judges a move's destination as a create of the stored record, whose attributes
		// always carry a top-level `tags` (csdmart EntryService.EntryToAttributesDict) and no
		// `acl`; member creates never send `tags`. So a create grant without `tags` is a door a
		// member's own posts and inbox notifications can be moved through (e.g. into
		// profiles/<me>/… or reports/…).
		const member = buildRoles('montada').find((r) => r.shortname === 'montada_member')!;
		const creators = buildPermissions('montada').filter(
			(p) => member.permissions.includes(p.shortname) && p.actions.includes('create')
		);
		expect(creators.map((p) => p.shortname).sort()).toEqual(
			[
				'member_post',
				'member_reply',
				'member_interact',
				'member_profile',
				'member_notify',
				'member_report',
				'member_redeem',
				'member_reads',
				'member_follows',
				'member_saved',
				'member_prefs',
				'member_pending',
				'member_wiki_log',
				'member_scheduled',
				'member_series'
			]
				.map((n) => 'montada_' + n)
				.sort()
		);
		for (const p of creators) {
			expect(p.restricted_fields, p.shortname).toContain('tags');
			expect(p.restricted_fields, p.shortname).toContain('acl');
		}
	});
	it('no member grant holds unlock (a member cannot break a staff lock)', () => {
		const member = buildRoles('montada').find((r) => r.shortname === 'montada_member')!;
		for (const p of buildPermissions('montada'))
			if (member.permissions.includes(p.shortname)) expect(p.actions).not.toContain('unlock');
	});
	it('mod_reports: the moderator actions on reports for rows with private:false; mod_all no longer reaches reports', () => {
		const r = by('mod_reports');
		expect(r.subpaths).toEqual({ montada: ['reports'] });
		expect(r.resource_types).toEqual(['content', 'reaction', 'media', 'json']);
		expect(r.actions).toEqual(['view', 'query', 'create', 'update', 'delete', 'unlock']);
		expect(r.filter_fields_values).toBe('@payload.body.private:false');
		expect(Object.values(by('mod_all').subpaths).flat()).not.toContain('reports');
	});
	it('moderators act in the seven shared tiers, never on c or c/priv', () => {
		const shared = [
			'c/pub',
			'c/pubreply',
			'c/pubstaff',
			'c/mem',
			'c/memreply',
			'c/memstaff',
			'c/staff'
		];
		const m = by('mod_all');
		expect(m.subpaths).toEqual({ montada: shared });
		// `comment`: wiki edits' records (staff record their own and may delete one)
		expect(m.resource_types).toEqual(['content', 'reaction', 'media', 'json', 'comment']);
		expect(m.actions).toEqual(['view', 'query', 'create', 'update', 'delete', 'unlock']);
		const f = by('mod_folders');
		expect(f.subpaths).toEqual({ montada: shared });
		expect(f.resource_types).toEqual(['folder']);
		expect(f.actions).toEqual(['view', 'query']);
		for (const n of ['member_detach', 'notifier_read'])
			expect(by(n).subpaths).toEqual({ montada: ['c'] });
		expect(
			buildRoles('montada').find((r) => r.shortname === 'montada_moderator')!.permissions
		).toEqual([
			'montada_mod_all',
			'montada_mod_folders',
			'montada_mod_reports',
			'montada_mod_log',
			'montada_mod_notes',
			'montada_mod_notes_own',
			'montada_mod_standing',
			'montada_mod_pending',
			'montada_mod_replies',
			'montada_mod_automod'
		]);
	});
	it('no grant but admin_space and the notifier reaches c/priv or c as a whole for reading', () => {
		const readers = buildPermissions('montada')
			.filter(
				(p) =>
					p.actions.some((a) => a === 'view' || a === 'query') &&
					Object.values(p.subpaths)
						.flat()
						.some((s) => s === 'c' || s === 'c/priv')
			)
			.map((p) => p.shortname)
			.sort();
		// jobs_history reads posts' histories only (auto-moderation undoes an edit from it)
		expect(readers).toEqual([
			'montada_admin_space',
			'montada_jobs_history',
			'montada_notifier_read'
		]);
		expect(by('jobs_history').resource_types).toEqual(['history']);
		expect(by('jobs_history').actions).toEqual(['view', 'query']);
	});
	it('auto-moderation rules: moderators read them, forum admins write them, members neither', () => {
		expect(by('mod_automod').subpaths).toEqual({ montada: ['automod'] });
		expect(by('mod_automod').actions).toEqual(['view', 'query']);
		expect(ADMIN_SUBPATHS).toContain('automod');
		for (const p of buildPermissions('montada'))
			if (!['montada_admin_space', 'montada_mod_automod'].includes(p.shortname))
				expect(Object.values(p.subpaths).flat(), p.shortname).not.toContain('automod');
	});
	it('admin_space: only the types the back office writes (never the space record), with unlock', () => {
		const a = by('admin_space');
		expect(a.resource_types).toEqual(['content', 'folder', 'schema', 'media', 'reaction', 'json']);
		expect(a.resource_types).not.toContain('space');
		expect(a.actions).toContain('unlock');
	});
	it('members can never delete posts', () => {
		const d = by('member_detach');
		expect(d.resource_types).not.toContain('content');
		expect(d.conditions).toEqual(['own']);
		for (const n of ['member_post', 'member_own']) expect(by(n).actions).not.toContain('delete');
	});
	it('no grant uses __all_subpaths__ or the space root (either would reach /reads and /follows)', () => {
		for (const p of buildPermissions('montada'))
			for (const s of Object.values(p.subpaths).flat())
				expect(['__all_subpaths__', '/', ''], `${p.shortname}: ${s}`).not.toContain(s);
	});
	it('admin_space lists the folders the back office manages, never reads, follows or inboxes', () => {
		expect(ADMIN_SUBPATHS).toEqual([
			'settings',
			'categories',
			'c',
			'profiles',
			'reports',
			'schema',
			'badges',
			'groups',
			'people',
			'standing',
			'invites',
			'automod'
		]);
		expect(by('admin_space').subpaths).toEqual({ montada: ADMIN_SUBPATHS });
		for (const f of ['reads', 'follows', 'saved', 'prefs', 'notifications'])
			expect(ADMIN_SUBPATHS).not.toContain(f);
	});
	it('/reads, /saved and /prefs are reached only by the member’s own grant, /follows also by the notifier’s', () => {
		const reach = (top: string) =>
			buildPermissions('montada')
				.filter((p) =>
					Object.values(p.subpaths)
						.flat()
						.some((s) => s.replace(/^\/+/, '').split('/')[0] === top)
				)
				.map((p) => p.shortname)
				.sort();
		expect(reach('reads')).toEqual(['montada_member_reads']);
		expect(reach('saved')).toEqual(['montada_member_saved']);
		expect(reach('prefs')).toEqual(['montada_member_prefs']);
		expect(reach('follows')).toEqual(['montada_member_follows', 'montada_notifier_follows']);
	});
	it('only a member reads its own inbox: every other grant on /notifications only creates', () => {
		// a reply alert names the thread, so reading inboxes would reveal who follows what
		for (const p of buildPermissions('montada')) {
			const inbox = Object.values(p.subpaths)
				.flat()
				.filter((s) => s.replace(/^\/+/, '').split('/')[0] === 'notifications');
			if (!inbox.length) continue;
			if (p.shortname === 'montada_member_inbox')
				expect(inbox).toEqual(['notifications/__current_user__']);
			else expect(p.actions, p.shortname).toEqual(['create']);
		}
	});
	it('member_reads, member_follows, member_saved and member_prefs: the member’s own folder, content only, no moves in, no acl', () => {
		for (const [n, folder] of [
			['member_reads', 'reads'],
			['member_follows', 'follows'],
			['member_saved', 'saved'],
			['member_prefs', 'prefs']
		]) {
			const p = by(n);
			expect(p.subpaths, n).toEqual({ montada: [`${folder}/__current_user__`] });
			expect(p.resource_types, n).toEqual(['content']);
			expect(p.actions, n).toEqual(['view', 'query', 'create', 'update', 'delete']);
			expect(p.conditions, n).toEqual([]);
			expect(p.restricted_fields, n).toEqual(['tags', 'acl']);
			expect(p.filter_fields_values, n).toBeUndefined();
		}
	});
	it('the notifier queries and creates follows, creates notifications and reads c (nothing else)', () => {
		const f = by('notifier_follows');
		expect(f.subpaths).toEqual({ montada: ['follows'] });
		expect(f.resource_types).toEqual(['content']);
		expect(f.actions).toEqual(['view', 'query', 'create']);
		const n = by('notifier_notify');
		expect(n.subpaths).toEqual({ montada: ['notifications'] });
		expect(n.resource_types).toEqual(['content']);
		expect(n.actions).toEqual(['create']);
		const r = by('notifier_read');
		expect(r.subpaths).toEqual({ montada: ['c'] });
		expect(r.resource_types).toEqual(['content', 'folder']);
		expect(r.actions).toEqual(['view', 'query']);
		for (const p of [f, n, r]) {
			expect(p.actions, p.shortname).not.toContain('update');
			expect(p.actions, p.shortname).not.toContain('delete');
			expect(p.conditions, p.shortname).toEqual([]);
		}
	});
	it('admin_public_toggle is row-filtered to the public role', () => {
		const p = by('admin_public_toggle');
		expect(p.subpaths).toEqual({ management: ['roles'] });
		expect(p.resource_types).toEqual(['role']);
		expect(p.actions).toEqual(['view', 'query', 'update']);
		expect(p.filter_fields_values).toBe('@shortname:montada_public');
		expect(p.restricted_fields).toEqual(['permissions', 'grantable_by', 'roles']);
		const u = by('admin_users');
		expect(u.subpaths).toEqual({ management: ['users'] });
		expect(u.resource_types).toEqual(['user']);
		expect(u.actions).toEqual(['view', 'query', 'update']);
		expect(u.conditions).toEqual([]);
		const signIn = [
			'mailbox',
			'mail_aliases',
			'services',
			'device_id',
			'locked_to_device',
			'force_password_change'
		];
		expect(u.restricted_fields).toEqual([
			'email',
			'msisdn',
			'password',
			'type',
			'groups',
			...signIn
		]);
		// a suspended account stays in reach (moderation probe §4)
		expect(u.filter_fields_values).toBe('@roles:montada_member|montada_suspended');
		const inv = by('admin_invite');
		expect(inv.subpaths).toEqual({ management: ['users'] });
		expect(inv.resource_types).toEqual(['user']);
		expect(inv.actions).toEqual(['create']);
		expect(inv.restricted_fields).toEqual(['type', 'groups', ...signIn]);
		expect(inv.filter_fields_values).toBe('@roles:montada_member');
	});
	it('tier subpaths', () => {
		expect(by('public_read').subpaths).toEqual({
			montada: ['profiles', 'badges', 'series', 'c/pub', 'c/pubreply', 'c/pubstaff']
		});
		expect(by('member_read').subpaths).toEqual({
			montada: ['c/mem', 'c/memreply', 'c/memstaff']
		});
		expect(by('member_post').subpaths).toEqual({ montada: ['c/pub', 'c/mem'] });
		expect(by('member_interact').subpaths.montada).toEqual([
			'c/pub',
			'c/pubreply',
			'c/pubstaff',
			'c/mem',
			'c/memreply',
			'c/memstaff'
		]);
		expect(by('member_profile').subpaths).toEqual({ montada: ['profiles/__current_user__'] });
	});
	it('member_own: own updates anywhere under c, setting no schema but reply', () => {
		const own = by('member_own');
		expect(own.subpaths).toEqual({ montada: ['c'] });
		expect(own.resource_types).toEqual(['content', 'reaction', 'media', 'json']);
		expect(own.actions).toEqual(['update']);
		expect(own.conditions).toEqual(['own']);
		expect(own.allowed_fields_values).toEqual({
			'payload.schema_shortname': ['reply'],
			'payload.content_type': [...MEMBER_PAYLOAD_TYPES]
		});
		expect(own.restricted_fields).toEqual([
			'payload.body.pinned',
			'payload.body.locked',
			'payload.body.duplicate_of',
			'payload.body.duplicate_locked',
			'payload.body.slow_mode_seconds',
			'payload.body.closed_reason',
			'payload.body.closed_days',
			'acl'
		]);
		expect(by('member_detach').subpaths).toEqual({ montada: ['c'] });
	});
	it('member_reply: members create replies, and only replies, where staff start threads', () => {
		const p = by('member_reply');
		expect(p.subpaths).toEqual({ montada: ['c/pubreply', 'c/memreply'] });
		expect(p.resource_types).toEqual(['content']);
		expect(p.actions).toEqual(['create']);
		expect(p.allowed_fields_values).toEqual({
			'payload.schema_shortname': ['reply'],
			'payload.content_type': ['json']
		});
		expect(p.restricted_fields).toEqual(by('member_post').restricted_fields);
		const member = buildRoles('montada').find((r) => r.shortname === 'montada_member')!;
		expect(member.permissions.indexOf('montada_member_reply')).toBe(
			member.permissions.indexOf('montada_member_post') + 1
		);
		expect(Object.values(by('public_read').subpaths).flat()).not.toContain('c/memreply');
	});
	// Guard: a member update grant reaching posts without the schema limit would let a member
	// turn a record of theirs into a thread where they may only reply (the two-step: a
	// schema-less create through member_reply or a custom role's Reply power, then an update
	// giving it a thread schema). Every member update grant under `c` carries the limit.
	it('every member update grant under c may set no schema but reply (the wiki grant none)', () => {
		const member = buildRoles('montada').find((r) => r.shortname === 'montada_member')!;
		const all = buildPermissions('montada');
		// the root and the wildcard reach `c` too
		const underC = (s: string) => {
			const p = s.replace(/^\/+/, '');
			return p === '' || p === '__all_subpaths__' || p === 'c' || p.startsWith('c/');
		};
		const updaters = member.permissions
			.map((n) => all.find((p) => p.shortname === n)!)
			.filter((p) => p.actions.includes('update'))
			.filter((p) => Object.values(p.subpaths).flat().some(underC));
		expect(updaters.map((p) => p.shortname)).toEqual(['montada_member_wiki', 'montada_member_own']);
		expect(by('member_own').allowed_fields_values).toEqual({
			'payload.schema_shortname': ['reply'],
			'payload.content_type': [...MEMBER_PAYLOAD_TYPES]
		});
		// a wiki edit sends no schema at all, whatever its value
		expect(by('member_wiki').restricted_fields).toContain('payload.schema_shortname');
	});
	it('permissionDrift: a stored member_reply without allowed_fields_values is updated', () => {
		const p = by('member_reply');
		const stored: Record<string, unknown> = { ...permissionAttrs(p) };
		delete stored.allowed_fields_values;
		expect(permissionDrift(p, stored)).toMatchObject({
			allowed_fields_values: { 'payload.schema_shortname': ['reply'] }
		});
	});
	it('permissionDrift: the published member_own (on c, no schema limit) is updated', () => {
		const p = by('member_own');
		const stored: Record<string, unknown> = { ...permissionAttrs(p) };
		delete stored.allowed_fields_values;
		expect(stored.subpaths).toEqual({ montada: ['c'] });
		expect(permissionDrift(p, stored)).toMatchObject({
			allowed_fields_values: { 'payload.schema_shortname': ['reply'] }
		});
	});
	it('roles', () => {
		const roles = buildRoles('montada');
		expect(roles.map((r) => r.shortname)).toEqual([
			'montada_branding',
			'montada_public',
			'montada_member',
			'montada_trusted',
			'montada_moderator',
			'montada_admin',
			'montada_suspended',
			'montada_notifier',
			'montada_jobs'
		]);
		// the service accounts' roles: only a dmart global admin (the installer) gives them out
		for (const r of roles)
			expect(r.grantable_by).toEqual(
				['montada_notifier', 'montada_jobs'].includes(r.shortname) ? [] : ['montada_admin']
			);
		const names = new Set(buildPermissions('montada').map((p) => p.shortname));
		for (const r of roles) for (const p of r.permissions) expect(names.has(p)).toBe(true);
		expect(roles.find((r) => r.shortname === 'montada_admin')!.permissions).toEqual([
			'montada_admin_space',
			'montada_admin_users',
			'montada_admin_invite',
			'montada_admin_public_toggle',
			'montada_admin_log',
			'montada_admin_series'
		]);
		expect(roles.find((r) => r.shortname === 'montada_member')!.permissions).toHaveLength(23);
		expect(roles.find((r) => r.shortname === 'montada_jobs')!.permissions).toEqual([
			'montada_jobs_scheduled',
			'montada_jobs_pending',
			'montada_jobs_notify',
			'montada_jobs_history'
		]);
	});
	it('scheduled posts: members reach only their own folder, the jobs account all of it', () => {
		const m = by('member_scheduled');
		expect(m.subpaths).toEqual({ montada: ['scheduled/__current_user__'] });
		expect(m.resource_types).toEqual(['content', 'media', 'json']);
		expect(m.actions).toEqual(['view', 'query', 'create', 'update', 'delete']);
		// no pin, lock, duplicate mark, tags (nothing moved in or out by a member) or acl; thread
		// schemas only
		expect(m.restricted_fields).toEqual([
			'payload.body.pinned',
			'payload.body.locked',
			'payload.body.duplicate_of',
			'payload.body.duplicate_locked',
			'payload.body.slow_mode_seconds',
			'payload.body.closed_reason',
			'payload.body.closed_days',
			'tags',
			'acl'
		]);
		expect(m.allowed_fields_values).toEqual({
			'payload.schema_shortname': ['thread_discussion', 'thread_question', 'thread_announcement'],
			'payload.content_type': [...MEMBER_PAYLOAD_TYPES]
		});
		const j = by('jobs_scheduled');
		expect(j.subpaths).toEqual({ montada: ['scheduled'] });
		expect(j.actions).toContain('assign');
		expect(by('jobs_pending').actions).toEqual(['create']);
		expect(by('jobs_notify').actions).toEqual(['create']);
		// no other grant reaches /scheduled: staff never read the members' scheduled threads
		const reach = buildPermissions('montada')
			.filter((p) =>
				Object.values(p.subpaths)
					.flat()
					.some((s) => s === 'scheduled' || s.startsWith('scheduled/'))
			)
			.map((p) => p.shortname)
			.sort();
		expect(reach).toEqual(['montada_jobs_scheduled', 'montada_member_scheduled']);
		// the suspended role schedules nothing
		const suspended = buildRoles('montada').find((r) => r.shortname === 'montada_suspended')!;
		expect(suspended.permissions).not.toContain('montada_member_scheduled');
	});
	it('the moderation log is append-only staff data, private entries for admins only', () => {
		for (const n of ['mod_log', 'admin_log']) {
			const p = by(n);
			expect(p.subpaths).toEqual({ montada: ['modlog'] });
			expect(p.resource_types).toEqual(['content']);
			// no update, delete or move: nobody but a dmart global admin changes an entry
			expect(p.actions).toEqual(['view', 'query', 'create']);
			expect(p.restricted_fields).toEqual(['tags', 'acl']);
		}
		expect(by('mod_log').filter_fields_values).toBe('@payload.body.private:false');
		expect(by('admin_log').filter_fields_values).toBeUndefined();
		// no other grant reaches the log or the notes
		const reach = buildPermissions('montada')
			.filter((p) =>
				Object.values(p.subpaths)
					.flat()
					.some((s) => s === 'modlog' || s === 'modnotes' || s === '__all_subpaths__')
			)
			.map((p) => p.shortname)
			.sort();
		expect(reach).toEqual(
			['admin_log', 'mod_log', 'mod_notes', 'mod_notes_own'].map((n) => 'montada_' + n)
		);
		expect(ADMIN_SUBPATHS).not.toContain('modlog');
		expect(ADMIN_SUBPATHS).not.toContain('modnotes');
		expect(by('mod_notes').actions).toEqual(['view', 'query', 'create']);
		expect(by('mod_notes_own')).toMatchObject({ actions: ['delete'], conditions: ['own'] });
	});
	it('saved replies: staff read, add, edit and delete every entry; no other grant reaches them', () => {
		expect(by('mod_replies')).toMatchObject({
			subpaths: { montada: ['staff_replies'] },
			resource_types: ['content'],
			actions: ['view', 'query', 'create', 'update', 'delete'],
			// every staff member edits every entry: no `own`
			conditions: [],
			restricted_fields: ['tags', 'acl']
		});
		const reach = buildPermissions('montada')
			.filter((p) =>
				Object.values(p.subpaths)
					.flat()
					.some((s) => s === 'staff_replies' || s === '__all_subpaths__' || s === '/')
			)
			.map((p) => p.shortname);
		expect(reach).toEqual(['montada_mod_replies']);
		expect(ADMIN_SUBPATHS).not.toContain('staff_replies');
		const holders = buildRoles('montada')
			.filter((r) => r.permissions.includes('montada_mod_replies'))
			.map((r) => r.shortname);
		// forum admins hold it through the moderator role (rolesForForumRole's ladder)
		expect(holders).toEqual(['montada_moderator']);
		expect(rolesForForumRole('montada', 'admin')).toContain('montada_moderator');
	});
	it('a suspended account reads and keeps its own folders, and writes nothing else', () => {
		const role = buildRoles('montada').find((r) => r.shortname === 'montada_suspended')!;
		expect(role.grantable_by).toEqual(['montada_admin']);
		expect(role.permissions).toEqual(
			[
				'branding_read',
				'public_read',
				'member_read',
				'member_inbox',
				'member_reads',
				'member_follows',
				'member_saved',
				'member_prefs',
				'suspended_presence',
				'suspended_standing'
			].map((n) => 'montada_' + n)
		);
		// none of the member's write grants
		for (const p of [
			'member_post',
			'member_reply',
			'member_interact',
			'member_own',
			'member_detach',
			'member_profile',
			'member_notify',
			'member_report'
		])
			expect(role.permissions).not.toContain('montada_' + p);
		// presence without a payload: no profile, bio, signature or avatar change
		expect(by('suspended_presence').restricted_fields).toContain('payload');
		expect(by('suspended_presence').subpaths).toEqual({ montada: ['profiles/__current_user__'] });
		expect(by('suspended_standing')).toMatchObject({
			subpaths: { montada: ['standing/__current_user__'] },
			actions: ['view', 'query']
		});
		expect(by('mod_standing')).toMatchObject({
			subpaths: { montada: ['standing'] },
			actions: ['view', 'query']
		});
	});
	it('the approval queue: with it on, only the trusted role creates threads and replies', () => {
		const role = (o: { queue?: boolean }, n: string) =>
			buildRoles('montada', o).find((r) => r.shortname === `montada_${n}`)!;
		// off (the default): the member role as before, plus its own waiting folder
		expect(role({}, 'member').permissions).toEqual(
			expect.arrayContaining([
				'montada_member_post',
				'montada_member_reply',
				'montada_member_pending'
			])
		);
		expect(buildRoles('montada', { queue: false })).toEqual(buildRoles('montada'));
		// on: no create in the categories, everything else kept
		const on = role({ queue: true }, 'member').permissions;
		expect(on).not.toContain('montada_member_post');
		expect(on).not.toContain('montada_member_reply');
		// wiki editing goes with replying: a member the queue holds edits no wiki
		expect(on).not.toContain('montada_member_wiki');
		expect(on).toEqual(
			role({}, 'member').permissions.filter((p) => !/_member_(post|reply|wiki|wiki_log)$/.test(p))
		);
		expect(role({ queue: true }, 'trusted')).toEqual({
			shortname: 'montada_trusted',
			permissions: [
				'montada_member_post',
				'montada_member_reply',
				'montada_member_wiki',
				'montada_member_wiki_log'
			],
			grantable_by: ['montada_admin']
		});
		expect(by('member_pending')).toMatchObject({
			subpaths: { montada: ['pending/__current_user__'] },
			restricted_fields: [
				'payload.body.pinned',
				'payload.body.locked',
				'payload.body.duplicate_of',
				'payload.body.duplicate_locked',
				'payload.body.slow_mode_seconds',
				'payload.body.closed_reason',
				'payload.body.closed_days',
				'tags',
				'acl'
			],
			// only what the queue can publish: the post types' thread schemas and replies
			allowed_fields_values: {
				'payload.schema_shortname': [
					'thread_discussion',
					'thread_question',
					'thread_announcement',
					'reply'
				],
				'payload.content_type': [...MEMBER_PAYLOAD_TYPES]
			}
		});
		const custom = buildPermissions('montada', { threadSchemas: ['thread_recipe'] }).find(
			(p) => p.shortname === 'montada_member_pending'
		)!;
		expect(custom.allowed_fields_values).toEqual({
			'payload.schema_shortname': ['thread_recipe', 'reply'],
			'payload.content_type': [...MEMBER_PAYLOAD_TYPES]
		});
		expect(by('mod_pending')).toMatchObject({
			subpaths: { montada: ['pending'] },
			actions: ['view', 'query', 'update', 'delete', 'unlock']
		});
	});
	it('the member role keeps its own reads, follows, saved posts and mutes', () => {
		const member = buildRoles('montada').find((r) => r.shortname === 'montada_member')!;
		expect(member.permissions).toContain('montada_member_reads');
		expect(member.permissions).toContain('montada_member_follows');
		expect(member.permissions).toContain('montada_member_saved');
		expect(member.permissions).toContain('montada_member_prefs');
	});
	it('invites: visitors view one by name (never list), members record their own use, the notifier reads and records', () => {
		// `view` without `query`: dmart lists rows only through a grant with `query`
		expect(by('invite_view')).toMatchObject({
			subpaths: { montada: ['invites'] },
			resource_types: ['content', 'json'],
			actions: ['view']
		});
		// on the branding role, which visitors keep when the forum requires sign-in
		const roles = buildRoles('montada');
		const role = (n: string) => roles.find((r) => r.shortname === `montada_${n}`)!;
		expect(role('branding').permissions).toEqual(['montada_branding_read', 'montada_invite_view']);
		expect(role('public').permissions).not.toContain('montada_invite_view');
		expect(role('member').permissions).not.toContain('montada_invite_view');
		// a use is a json attachment: never an invite (content), never changed or taken back
		expect(by('member_redeem')).toMatchObject({
			subpaths: { montada: ['invites'] },
			resource_types: ['json'],
			actions: ['create'],
			restricted_fields: ['tags', 'acl']
		});
		expect(role('member').permissions).toContain('montada_member_redeem');
		expect(role('suspended').permissions).not.toContain('montada_member_redeem');
		expect(by('notifier_invites')).toMatchObject({
			subpaths: { montada: ['invites'] },
			resource_types: ['content', 'json'],
			actions: ['view', 'create']
		});
		// no grant but the admins' (admin_space) lists /invites
		const listers = buildPermissions('montada')
			.filter(
				(p) =>
					p.actions.includes('query') &&
					Object.values(p.subpaths)
						.flat()
						.some((s) => s === 'invites' || s === '__all_subpaths__')
			)
			.map((p) => p.shortname);
		expect(listers).toEqual(['montada_admin_space']);
		expect(ADMIN_SUBPATHS).toContain('invites');
	});
	it('the notifier role holds the notifier grants and only a global admin can grant it', () => {
		const roles = buildRoles('montada');
		const n = roles.find((r) => r.shortname === 'montada_notifier')!;
		expect(n.grantable_by).toEqual([]);
		expect(n.permissions).toEqual([
			'montada_notifier_follows',
			'montada_notifier_notify',
			'montada_notifier_read',
			'montada_notifier_invites'
		]);
		// and no other role carries a notifier grant
		for (const r of roles)
			if (r !== n) for (const p of r.permissions) expect(p).not.toMatch(/_notifier_/);
	});
	it('signed-in members read the branding (settings, categories, schemas)', () => {
		// a signed-in caller holds its own roles plus logged_in, never anonymous's branding role
		const member = buildRoles('montada').find((r) => r.shortname === 'montada_member')!;
		expect(member.permissions).toContain('montada_branding_read');
		expect(by('branding_read').subpaths).toEqual({ montada: ['settings', 'categories', 'schema'] });
		expect(by('branding_read').actions).toEqual(['view', 'query']);
	});
	it('rolesForForumRole', () => {
		expect(rolesForForumRole('montada', 'admin')).toEqual([
			'montada_member',
			'montada_moderator',
			'montada_admin'
		]);
		expect(rolesForForumRole('montada', 'member')).toEqual(['montada_member']);
		expect(rolesForForumRole('montada', 'moderator')).toEqual([
			'montada_member',
			'montada_moderator'
		]);
	});
	it('member tags: admins manage badges, groups and people; only badges are public', () => {
		for (const f of ['badges', 'groups', 'people']) expect(ADMIN_SUBPATHS).toContain(f);
		expect(by('public_read').subpaths.montada).toContain('badges');
		expect(by('public_read').actions).toEqual(['view', 'query']);
		const covers = (n: string, f: string) =>
			Object.values(by(n).subpaths)
				.flat()
				.some((s) => s === f || s.startsWith(f + '/'));
		const staffless = buildPermissions('montada').filter(
			(p) => !p.shortname.endsWith('_admin_space')
		);
		for (const p of staffless) {
			for (const f of ['groups', 'people']) {
				expect(covers(p.shortname.slice('montada_'.length), f), `${p.shortname} ${f}`).toBe(false);
			}
			if (covers(p.shortname.slice('montada_'.length), 'badges'))
				expect(p.actions.sort(), p.shortname).toEqual(['query', 'view']);
		}
	});
});

describe('permissionAttrs and permissionDrift', () => {
	const grant: PermissionDef = {
		shortname: 'montada_crp_rk3j9x2ab_reply',
		subpaths: { montada: ['c/priv/a'] },
		resource_types: ['content'],
		actions: ['create'],
		conditions: [],
		restricted_fields: ['tags', 'acl'],
		allowed_fields_values: { 'payload.schema_shortname': ['reply'] }
	};
	const plain: PermissionDef = { ...grant };
	delete plain.allowed_fields_values;
	/** As dmart answers it: empty lists, objects and strings left out. */
	const stored = (p: PermissionDef, extra: Record<string, unknown> = {}) => {
		const out: Record<string, unknown> = { ...p, is_active: true, ...extra };
		for (const [k, v] of Object.entries(out))
			if (
				(Array.isArray(v) && !v.length) ||
				v === '' ||
				(v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)
			)
				delete out[k];
		return out;
	};

	it('permissionAttrs sends allowed_fields_values and filter_fields_values only when set', () => {
		expect(permissionAttrs(grant)).toEqual({
			subpaths: grant.subpaths,
			resource_types: ['content'],
			actions: ['create'],
			conditions: [],
			restricted_fields: ['tags', 'acl'],
			allowed_fields_values: { 'payload.schema_shortname': ['reply'] }
		});
		expect(permissionAttrs(plain)).not.toHaveProperty('allowed_fields_values');
		expect(permissionAttrs(plain)).not.toHaveProperty('filter_fields_values');
		expect(permissionAttrs({ ...plain, filter_fields_values: '@x:y' }).filter_fields_values).toBe(
			'@x:y'
		);
	});

	it('permissionDrift notices a changed allowed_fields_values and clears a stale one', () => {
		expect(permissionDrift(grant, stored(grant))).toBeNull();
		expect(permissionDrift(plain, stored(plain))).toBeNull();
		// changed values
		const changed = permissionDrift(
			grant,
			stored(grant, { allowed_fields_values: { 'payload.schema_shortname': ['reply', 'x'] } })
		);
		expect(changed).toMatchObject({
			is_active: true,
			allowed_fields_values: { 'payload.schema_shortname': ['reply'] }
		});
		// missing on the server
		expect(permissionDrift(grant, stored(plain))?.allowed_fields_values).toEqual(
			grant.allowed_fields_values
		);
		// stale: no longer wanted, cleared with {}
		const stale = permissionDrift(plain, stored(grant));
		expect(stale).toMatchObject({ is_active: true, ...permissionAttrs(plain) });
		expect(stale?.allowed_fields_values).toEqual({});
		expect(stale?.filter_fields_values).toBe('');
	});

	it('permissionDrift still notices the other fields and an inactive grant', () => {
		expect(permissionDrift(grant, stored(grant, { actions: ['create', 'update'] }))).toMatchObject({
			actions: ['create']
		});
		expect(permissionDrift(grant, stored(grant, { is_active: false }))).toMatchObject({
			is_active: true
		});
		expect(permissionDrift(grant, stored(grant, { filter_fields_values: '@a:b' }))).toMatchObject({
			filter_fields_values: ''
		});
	});
});

describe('wiki grants (model/wiki.ts)', () => {
	it('member_wiki: update of wiki threads in the tiers where members reply, nothing else of them', () => {
		const p = by('member_wiki');
		expect(p.subpaths).toEqual({
			montada: ['c/pub', 'c/pubreply', 'c/mem', 'c/memreply']
		});
		expect(p.resource_types).toEqual(['content']);
		expect(p.actions).toEqual(['update']);
		expect(p.conditions).toEqual([]);
		expect(p.filter_fields_values).toBe(
			'@payload.body.wiki:true -@payload.body.locked:true -@payload.body.deleted:true ' +
				'@payload.schema_shortname:thread_*'
		);
		expect(p.allowed_fields_values).toEqual({ 'payload.content_type': ['json'] });
		for (const f of [
			'payload.body.title',
			'payload.body.wiki',
			'payload.body.tags',
			'payload.body.revisions',
			'payload.body.locked',
			'payload.schema_shortname',
			'tags',
			'acl',
			'displayname',
			'is_active',
			'relationships',
			'slug'
		])
			expect(p.restricted_fields).toContain(f);
		expect(p.restricted_fields).not.toContain('payload.body.body');
		expect(p.restricted_fields).not.toContain('payload.body.edited_at');
	});
	it('member_wiki_log: a comment record created in the same tiers, never updated or deleted by a member', () => {
		const p = by('member_wiki_log');
		expect(p.subpaths).toEqual(by('member_wiki').subpaths);
		expect(p.resource_types).toEqual(['comment']);
		expect(p.actions).toEqual(['create']);
		expect(p.restricted_fields).toEqual(['tags', 'acl']);
		const member = buildRoles('montada').find((r) => r.shortname === 'montada_member')!;
		const all = buildPermissions('montada');
		for (const n of member.permissions) {
			const g = all.find((x) => x.shortname === n)!;
			if (g.resource_types.includes('comment'))
				expect(
					g.actions.filter((a) => a !== 'view' && a !== 'query' && a !== 'create'),
					n
				).toEqual([]);
		}
	});
	it('the records are read like the threads they hang off', () => {
		for (const n of ['public_read', 'member_read'])
			expect(by(n).resource_types).toContain('comment');
	});
});

describe('thread series (round 3)', () => {
	const role = (n: string) => buildRoles('montada').find((r) => r.shortname === 'montada_' + n)!;
	const SERIES_ONLY = {
		'payload.content_type': ['json'],
		'payload.schema_shortname': ['series']
	};

	it('a member creates and deletes in its own folder, never with tags or an acl', () => {
		expect(by('member_series')).toMatchObject({
			subpaths: { montada: ['series/__current_user__'] },
			resource_types: ['content'],
			actions: ['create', 'delete'],
			conditions: [],
			restricted_fields: ['tags', 'acl'],
			allowed_fields_values: SERIES_ONLY
		});
	});
	it('its own updates write the tags (an update moves nothing in), never an acl', () => {
		expect(by('member_series_edit')).toMatchObject({
			subpaths: { montada: ['series/__current_user__'] },
			resource_types: ['content'],
			actions: ['update'],
			restricted_fields: ['acl'],
			allowed_fields_values: SERIES_ONLY
		});
	});
	it('everyone who reads the forum reads /series; admins delete any, never edit', () => {
		expect(by('public_read').subpaths.montada).toContain('series');
		expect(by('branding_read').subpaths.montada).not.toContain('series');
		expect(by('admin_series')).toMatchObject({
			subpaths: { montada: ['series'] },
			resource_types: ['content'],
			actions: ['view', 'query', 'delete']
		});
		expect(ADMIN_SUBPATHS).not.toContain('series');
	});
	it('the member role holds both, with the queue on too; the suspended role neither', () => {
		for (const queue of [false, true]) {
			const member = buildRoles('montada', { queue }).find(
				(r) => r.shortname === 'montada_member'
			)!;
			expect(member.permissions).toContain('montada_member_series');
			expect(member.permissions).toContain('montada_member_series_edit');
		}
		expect(role('suspended').permissions).not.toContain('montada_member_series');
		expect(role('suspended').permissions).not.toContain('montada_member_series_edit');
		expect(role('admin').permissions).toContain('montada_admin_series');
		expect(role('moderator').permissions).not.toContain('montada_admin_series');
	});
});
