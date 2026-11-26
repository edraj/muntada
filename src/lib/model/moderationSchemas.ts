// The schemas of the moderation features (2026-12-03 round): the moderation log and the notes
// staff keep about members. Fixed schemas: the installer converges them (installer.ts
// fixedSchemas), so "Update forum" brings them to an installed forum.
const DRAFT = 'http://json-schema.org/draft-07/schema#';

/** Every action the log records (forum/modlog.ts MOD_ACTIONS mirrors it). */
export const MOD_LOG_ACTIONS = [
	'pin',
	'unpin',
	'lock',
	'unlock',
	'move',
	'delete',
	'ban',
	'unban',
	'role',
	'warn',
	'suspend',
	'unsuspend',
	'approve',
	'reject',
	'trust',
	'trust_due',
	'report_resolved',
	// a thread marked a duplicate, and the mark taken off (round 3, model/duplicates.ts)
	'duplicate',
	'not_duplicate'
] as const;

/**
 * One moderation log entry (/modlog/<auto>): what was done (`action`), to whom (`member`, the
 * account or the post's author), on what (`target`, a post; `category`, its category key), why
 * (`reason`) and the action's own details (`detail`: a move's categories, a role change's roles,
 * a suspension's end). Who did it is the entry's dmart owner, never a body field. `private` marks
 * an entry about a private (`c/priv`) category: built-in moderators' grant filters on
 * `private:false`, so a create must always send it (a missing one fails closed).
 */
export const modLogSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		action: { type: 'string', enum: [...MOD_LOG_ACTIONS] },
		member: { type: ['string', 'null'] },
		target: {
			type: ['object', 'null'],
			properties: { subpath: { type: 'string' }, shortname: { type: 'string' } },
			required: ['subpath', 'shortname']
		},
		title: { type: 'string', maxLength: 300 },
		category: { type: ['string', 'null'] },
		reason: { type: 'string', maxLength: 1000 },
		detail: { type: 'object' },
		private: { type: 'boolean' }
	},
	required: ['action', 'private']
};

/**
 * A member's suspension (/standing/<member>/suspension): when it ends (`until`, epoch ms) and
 * started (`since`), why (`reason`), and the roles it took off the account (`roles`), which
 * lifting it gives back. Written by forum admins only; the member reads its own.
 */
export const suspensionSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		until: { type: 'number' },
		since: { type: 'number' },
		reason: { type: 'string', maxLength: 1000 },
		roles: { type: 'array', items: { type: 'string' } }
	},
	required: ['until', 'reason', 'roles']
};

/** A note staff keep about a member (/modnotes/<member>/<auto>); its author is its dmart owner. */
export const modNoteSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: { body: { type: 'string', minLength: 1, maxLength: 2000 } },
	required: ['body']
};
