import { CATEGORY_KEY } from '$lib/forum/admin/keys';
import { ANNOUNCEMENT_AUDIENCES, ANNOUNCEMENT_MAX, ANNOUNCEMENT_TONES } from './announcement';
import { CUSTOM_ROLE_KEY, POWERS } from './customRoles';
import { LINK_MAX, LOCATION_MAX } from './event';
import { TIER_KEYS } from './tiers';
import type { FieldType, PostType, PostTypeField } from './types';

const DRAFT = 'http://json-schema.org/draft-07/schema#';
const i18n = {
	type: 'object',
	properties: { en: { type: 'string' }, ar: { type: 'string' } },
	additionalProperties: false
};
const ref = {
	type: 'object',
	properties: { subpath: { type: 'string' }, shortname: { type: 'string' } },
	required: ['subpath', 'shortname']
};
const tierEnum = [...TIER_KEYS];
const themeTokens = { type: 'object', additionalProperties: { type: 'string' } };
/** Custom role keys (a group's or a person's custom roles). */
const roleKeys = { type: 'array', items: { type: 'string', pattern: CUSTOM_ROLE_KEY.source } };
/** Category key → power (a custom role's `powers`, `applied` and `ceiling`). */
const powerMap = {
	type: 'object',
	propertyNames: { pattern: CATEGORY_KEY.source },
	additionalProperties: { type: 'string', enum: [...POWERS] }
};

export const forumSettingsSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		name: i18n,
		tagline: i18n,
		default_locale: { type: 'string', enum: ['en', 'ar'] },
		theme: {
			type: 'object',
			properties: {
				preset: { type: 'string' },
				light: themeTokens,
				dark: themeTokens,
				radius: { type: 'number' },
				font: { type: 'string' },
				readingFont: { type: 'string' }
			},
			required: ['preset', 'light', 'dark', 'radius', 'font']
		},
		features: {
			type: 'object',
			properties: {
				reactions: { type: 'boolean' },
				reaction_kinds: { type: 'array', items: { type: 'string' } },
				reaction_icons: { type: 'object', additionalProperties: { type: 'string' } },
				reaction_colors: { type: 'object', additionalProperties: { type: 'string' } },
				helpful_kind: { type: ['string', 'null'] },
				polls: { type: 'boolean' },
				attachments: { type: 'boolean' },
				max_attachment_mb: { type: 'number' },
				notifications: { type: 'boolean' },
				follow_alerts: { type: 'boolean' },
				online: { type: 'boolean' },
				top_contributors: { type: 'boolean' },
				signatures: { type: 'boolean' },
				events: { type: 'boolean' },
				review_new: { type: 'boolean' },
				review_posts: { type: 'integer', minimum: 1, maximum: 20 },
				review_applying: { type: ['string', 'null'], enum: ['on', 'off', null] }
			}
		},
		access: {
			type: 'object',
			properties: {
				require_login_to_read: { type: 'boolean' },
				signup: { type: 'string', enum: ['open', 'invite', 'closed'] }
			},
			required: ['require_login_to_read', 'signup']
		},
		auth: {
			type: 'object',
			properties: { password: { type: 'boolean' }, otp: { type: 'boolean' } }
		},
		post_types: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					key: { type: 'string' },
					label: i18n,
					icon: { type: 'string' },
					qa: { type: 'boolean' },
					fields: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								key: { type: 'string' },
								label: i18n,
								type: {
									type: 'string',
									enum: ['text', 'textarea', 'number', 'select', 'date', 'url', 'boolean']
								},
								required: { type: 'boolean' },
								options: {
									type: 'array',
									items: {
										type: 'object',
										properties: { value: { type: 'string' }, label: i18n },
										required: ['value']
									}
								}
							},
							required: ['key', 'type']
						}
					}
				},
				required: ['key', 'label', 'qa']
			}
		},
		home: {
			type: 'object',
			properties: { default_view: { type: 'string', enum: ['latest', 'top', 'categories'] } }
		},
		auth_page: {
			type: 'object',
			properties: { title: i18n, description: i18n }
		},
		member_tags: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					key: { type: 'string' },
					builtin: { type: 'boolean' },
					name: i18n,
					color: { type: 'string' }
				},
				required: ['key', 'builtin', 'name', 'color'],
				additionalProperties: false
			}
		},
		layout: { type: 'string' },
		sections: {
			type: 'array',
			items: {
				type: 'object',
				properties: { key: { type: 'string' }, name: i18n },
				required: ['key', 'name'],
				additionalProperties: false
			}
		},
		// an array (dmart's update replaces it whole), never a map: a removed key would survive
		custom_roles: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					key: { type: 'string', pattern: CUSTOM_ROLE_KEY.source },
					name: i18n,
					description: i18n,
					powers: powerMap,
					// null: not created on the server (dmart may leave a stored null out)
					applied: { ...powerMap, type: ['object', 'null'] },
					// only while an apply is unfinished: the most the server may grant meanwhile
					ceiling: powerMap,
					retired: { type: 'boolean', enum: [true] }
				},
				required: ['key', 'name', 'powers'],
				additionalProperties: false
			}
		},
		// the announcement bar (model/announcement.ts); "Update forum" adds it to an older forum's
		// schema (its `announcement` step then writes /settings/announcement_ready)
		announcement: {
			type: ['object', 'null'],
			properties: {
				on: { type: 'boolean' },
				text: { type: 'string', maxLength: ANNOUNCEMENT_MAX },
				tone: { type: 'string', enum: [...ANNOUNCEMENT_TONES] },
				audience: { type: 'string', enum: [...ANNOUNCEMENT_AUDIENCES] },
				ends_at: { type: ['integer', 'null'], minimum: 0 }
			},
			required: ['on', 'tone', 'audience'],
			additionalProperties: false
		},
		// the custom roles applied with no categories (`applied` is {}): dmart 1.7.14 and later
		// leave a stored {} out of what they return, and a role without `applied` reads as never
		// applied. Top level, so forums whose schema predates it accept it as well.
		applied_none: { type: 'array', items: { type: 'string', pattern: CUSTOM_ROLE_KEY.source } }
	},
	required: ['name', 'default_locale', 'theme', 'access', 'post_types']
};

export const badgeSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: { tags: { type: 'array', items: { type: 'string' } } },
	required: ['tags']
};

export const memberGroupSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		name: i18n,
		description: i18n,
		members: { type: 'array', items: { type: 'string' } },
		tags: { type: 'array', items: { type: 'string' } },
		role: { type: ['string', 'null'], enum: ['moderator', null] },
		// optional: groups stored before custom roles stay valid (read as none)
		custom_roles: roleKeys
	},
	required: ['name', 'members', 'tags']
};

export const personSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		own_role: { type: 'string', enum: ['member', 'moderator', 'admin'] },
		tags: { type: 'array', items: { type: 'string' } },
		// optional: records written before it was kept stay valid (read as null)
		applied_role: { type: ['string', 'null'], enum: ['member', 'moderator', 'admin', null] },
		pending_role: { type: ['string', 'null'], enum: ['member', 'moderator', 'admin', null] },
		// optional the same way: custom roles given directly, last applied, on their way
		custom_roles: roleKeys,
		applied_custom: { ...roleKeys, type: ['array', 'null'] },
		pending_custom: { ...roleKeys, type: ['array', 'null'] }
	},
	required: ['own_role', 'tags']
};

export const badgesStatusSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: { stale: { type: 'boolean' }, since: { type: ['string', 'null'] } },
	required: ['stale']
};

export const categorySchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		name: i18n,
		description: i18n,
		icon: { type: 'string' },
		color: { type: 'string' },
		order: { type: 'number' },
		parent: { type: ['string', 'null'] },
		post_types: { type: 'array', items: { type: 'string' } },
		tier: { type: 'string', enum: tierEnum },
		section: { type: ['string', 'null'] },
		layout: { type: ['string', 'null'] }
	},
	required: ['name', 'tier']
};

/**
 * A post's kept earlier versions, oldest first ({ at, title?, body }, model/revisions.ts). Loose on
 * purpose: the app reads them defensively, and a stricter rule could only refuse an author's edit.
 */
const revisionsSchema = {
	type: 'array',
	items: {
		type: 'object',
		properties: { at: { type: 'string' }, title: { type: 'string' }, body: { type: 'string' } }
	}
};

export const replySchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		body: { type: 'string' },
		quote_of: { type: ['string', 'null'] },
		parent: { type: ['string', 'null'] }, // the host of a side reply; absent or null: top level
		deleted: { type: 'boolean' },
		edited_at: { type: 'string' }, // ISO instant of the last content edit (R21)
		revisions: revisionsSchema
	},
	required: ['body']
};

export const profileSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		displayname: { type: 'string' },
		bio: { type: 'string' },
		locale: { type: ['string', 'null'], enum: ['en', 'ar', null] },
		show_online: { type: 'boolean' },
		signature: { type: 'string', maxLength: 300 }
	}
};

export const notificationSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		kind: {
			type: 'string',
			enum: ['reply', 'mention', 'accepted', 'moderation', 'follow_reply', 'side_reply', 'quote']
		},
		actor: { type: 'string' },
		target: ref,
		excerpt: { type: 'string' },
		read: { type: 'boolean' }
	},
	required: ['kind', 'actor', 'target']
};

export const readRecordSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		thread_subpath: { type: 'string' },
		seen: { type: 'integer', minimum: 0 },
		read_at: { type: 'string', format: 'date-time' }
	},
	required: ['thread_subpath', 'seen', 'read_at']
};

export const followRecordSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		thread_subpath: { type: 'string' },
		state: { type: 'string', enum: ['following', 'muted'] },
		since: { type: 'string', format: 'date-time' }
	},
	required: ['thread_subpath', 'state', 'since']
};

/** A member's saved post (/saved/<member>/<post key>): where the post was when it was saved. */
export const savedRecordSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		post_subpath: { type: 'string' },
		post_shortname: { type: 'string' },
		kind: { type: 'string', enum: ['thread', 'reply'] },
		saved_at: { type: 'string', format: 'date-time' }
	},
	required: ['post_subpath', 'post_shortname', 'kind', 'saved_at']
};

/**
 * A member's mute list (/prefs/<member>/mutes): the members they ignore and the categories they
 * mute, by shortname and category key.
 */
export const muteListSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		members: { type: 'array', items: { type: 'string' } },
		categories: { type: 'array', items: { type: 'string' } }
	},
	required: ['members', 'categories']
};

export const followStatusSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: { last_sent_at: { type: ['string', 'null'] } },
	required: ['last_sent_at']
};

export const reportSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		target: ref,
		reason: { type: 'string' },
		note: { type: 'string' },
		category: { type: 'string' },
		private: { type: 'boolean' },
		status: { type: 'string', enum: ['open', 'resolved'] },
		resolution: { type: ['string', 'null'] }
	},
	required: ['target', 'reason', 'category', 'private']
};

/**
 * A thread's event (model/event.ts): epoch-ms times, the author's zone, a place, an online link,
 * and `until` (what the /events lists query). "Update forum" adds it to an older forum's thread
 * schemas (its `events` step).
 */
export const eventSchema = {
	type: ['object', 'null'],
	properties: {
		start: { type: 'integer', minimum: 0 },
		end: { type: ['integer', 'null'], minimum: 0 },
		tz: { type: 'string', maxLength: 64 },
		location: { type: 'string', maxLength: LOCATION_MAX },
		link: { type: ['string', 'null'], maxLength: LINK_MAX },
		until: { type: 'integer', minimum: 0 }
	},
	required: ['start', 'tz', 'until'],
	additionalProperties: false
};

function fieldSchema(f: PostTypeField): object {
	const t: FieldType = f.type;
	switch (t) {
		case 'number':
			return { type: 'number' };
		case 'boolean':
			return { type: 'boolean' };
		case 'url':
			return { type: 'string', format: 'uri' };
		case 'date':
			return { type: 'string', format: 'date' };
		case 'select':
			return { type: 'string', enum: (f.options ?? []).map((o) => o.value) };
		default:
			return { type: 'string' };
	}
}

export function buildThreadSchema(pt: PostType): object {
	const props: Record<string, object> = {};
	for (const f of pt.fields) props[f.key] = fieldSchema(f);
	const required = pt.fields.filter((f) => f.required).map((f) => f.key);
	const fields: Record<string, unknown> = { type: 'object', properties: props };
	if (required.length) fields.required = required;
	return {
		$schema: DRAFT,
		type: 'object',
		properties: {
			title: { type: 'string' },
			body: { type: 'string' },
			tags: { type: 'array', items: { type: 'string' }, uniqueItems: true },
			pinned: { type: 'boolean' },
			locked: { type: 'boolean' },
			deleted: { type: 'boolean' },
			edited_at: { type: 'string' }, // ISO instant of the last content edit (R21)
			revisions: revisionsSchema,
			accepted_reply: { type: ['string', 'null'] },
			poll: {
				type: ['object', 'null'],
				properties: {
					question: { type: 'string' },
					options: {
						type: 'array',
						items: {
							type: 'object',
							properties: { key: { type: 'string' }, label: { type: 'string' } },
							required: ['key', 'label']
						}
					},
					multiple: { type: 'boolean' },
					closes_at: { type: ['string', 'null'] }
				},
				required: ['question', 'options']
			},
			event: eventSchema,
			fields
		},
		required: ['title', 'body', 'fields']
	};
}
