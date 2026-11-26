import { CATEGORY_KEY } from '$lib/forum/admin/keys';
import { ANNOUNCEMENT_AUDIENCES, ANNOUNCEMENT_MAX, ANNOUNCEMENT_TONES } from './announcement';
import { autoCloseCategoryProp, autoCloseThreadProps } from './autoClose';
import { CUSTOM_ROLE_KEY, POWERS } from './customRoles';
import { RANK_MIN_MAX, RANK_NAME_MAX, RANKS_MAX } from './ranks';
import { LINK_MAX, LOCATION_MAX } from './event';
import { duplicateSchemaProps } from './duplicates';
import { TEMPLATE_MAX } from './template';
import { FORUM_PAGE_MAX } from './forumPages';
import { PUSH_DEVICES_MAX, PUSH_ENDPOINT_MAX, PUSH_KEY_MAX, PUSH_LABEL_MAX } from './push';
import {
	PREVIEW_DESCRIPTION_MAX,
	PREVIEW_IMAGE_FILE,
	PREVIEW_SITE_MAX,
	PREVIEW_TITLE_MAX,
	PREVIEW_URL_MAX,
	PREVIEWS_MAX
} from './previews';
import { INVITE_USES_MAX } from './invites';
import { GROUP_NAME, HHMM, NOTIFY_OFF_MAX, TIME_ZONE, TIME_ZONE_MAX } from './notifyPrefs';
import { FILE_KINDS, FILE_WHO, FILES_MAX_MB_CEILING } from './files';
import { SERIES_PARTS_MAX, SERIES_TITLE_MAX } from './series';
import { SLOW_MODE_OPTIONS } from './slowMode';
import {
	AUTOMOD_MAX_WORD_LENGTH,
	AUTOMOD_MAX_WORDS,
	LINKS_MAX_POSTS,
	LINKS_MIN_POSTS
} from './automod';
import { SEARCH_QUERY_MAX } from './searchAlerts';
import {
	CUSTOM_ROBOTS_MAX,
	INDEXNOW_KEY_RE,
	REPLY_PAGE_SIZES,
	TAG_MIN_THREADS_MAX,
	VERIFICATION_MAX
} from './seo';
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
				// file attachments and voice notes (model/files.ts)
				files: {
					type: 'object',
					properties: {
						on: { type: 'boolean' },
						kinds: { type: 'array', items: { type: 'string', enum: [...FILE_KINDS] } },
						max_mb: { type: 'integer', minimum: 1, maximum: FILES_MAX_MB_CEILING },
						who: { type: 'string', enum: [...FILE_WHO] }
					},
					required: ['on', 'kinds', 'max_mb', 'who'],
					additionalProperties: false
				},
				notifications: { type: 'boolean' },
				follow_alerts: { type: 'boolean' },
				online: { type: 'boolean' },
				top_contributors: { type: 'boolean' },
				signatures: { type: 'boolean' },
				events: { type: 'boolean' },
				// link previews (model/previews.ts): absent is on, once montada_api runs
				link_previews: { type: 'boolean' },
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
		// which of the Rules and About pages are written (model/forumPages.ts): links and the
		// sign-up agreement read it here, not from /settings/pages. Top level, so forums whose
		// schema predates it accept it as well.
		pages: {
			type: 'object',
			properties: { rules: { type: 'boolean' }, about: { type: 'boolean' } },
			additionalProperties: false
		},
		// earned ranks (model/ranks.ts); "Update forum" adds it to an older forum's schema (its
		// `ranks` step then writes /settings/ranks_ready)
		ranks: {
			type: ['object', 'null'],
			properties: {
				on: { type: 'boolean' },
				ladder: {
					type: 'array',
					maxItems: RANKS_MAX,
					items: {
						type: 'object',
						properties: {
							name: {
								type: 'object',
								properties: {
									en: { type: 'string', maxLength: RANK_NAME_MAX },
									ar: { type: 'string', maxLength: RANK_NAME_MAX }
								},
								additionalProperties: false
							},
							min: { type: 'integer', minimum: 0, maximum: RANK_MIN_MAX }
						},
						required: ['name', 'min'],
						additionalProperties: false
					}
				}
			},
			required: ['on'],
			additionalProperties: false
		},
		// the custom roles applied with no categories (`applied` is {}): dmart 1.7.14 and later
		// leave a stored {} out of what they return, and a role without `applied` reads as never
		// applied. Top level, so forums whose schema predates it accept it as well.
		applied_none: { type: 'array', items: { type: 'string', pattern: CUSTOM_ROLE_KEY.source } },
		// search engine & crawler settings (model/seo.ts); "Update forum" adds it in its `seo` step
		seo: {
			type: 'object',
			properties: {
				public_url: { type: ['string', 'null'], maxLength: 256 },
				allow_indexing: { type: 'boolean' },
				verification: {
					type: 'object',
					properties: {
						google: { type: 'string', maxLength: VERIFICATION_MAX },
						bing: { type: 'string', maxLength: VERIFICATION_MAX },
						yandex: { type: 'string', maxLength: VERIFICATION_MAX }
					},
					additionalProperties: false
				},
				indexnow: {
					type: 'object',
					properties: {
						enabled: { type: 'boolean' },
						key: { type: ['string', 'null'], pattern: INDEXNOW_KEY_RE.source }
					},
					additionalProperties: false
				},
				index_tags: { type: 'boolean' },
				tag_min_threads: { type: 'integer', minimum: 1, maximum: TAG_MIN_THREADS_MAX },
				ai_crawlers: { type: 'string', enum: ['allow', 'disallow'] },
				custom_robots: { type: 'string', maxLength: CUSTOM_ROBOTS_MAX }
			},
			additionalProperties: false
		},
		// thread display & pagination settings (model/seo.ts); lands in the same `seo` step
		threads: {
			type: 'object',
			properties: {
				replies_per_page: { type: 'integer', enum: [...REPLY_PAGE_SIZES] }
			},
			additionalProperties: false
		}
	},
	required: ['name', 'default_locale', 'theme', 'access', 'post_types']
};

/**
 * The forum's Rules and About pages (/settings/pages, model/forumPages.ts): Markdown, each at most
 * FORUM_PAGE_MAX characters, nothing else.
 */
export const forumPagesSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		rules: { type: 'string', maxLength: FORUM_PAGE_MAX },
		about: { type: 'string', maxLength: FORUM_PAGE_MAX }
	},
	additionalProperties: false
};

/**
 * An invite link (/invites/<code>, model/invites.ts): how many sign-ups it takes, when it ends
 * (epoch ms; missing: never), and whether an admin revoked it (and when).
 */
export const inviteSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		max_uses: { type: 'integer', minimum: 1, maximum: INVITE_USES_MAX },
		expires_at: { type: 'integer', minimum: 0 },
		revoked: { type: 'boolean' },
		revoked_at: { type: 'integer', minimum: 0 }
	},
	required: ['max_uses'],
	additionalProperties: false
};

/**
 * Auto-moderation's rules (/automod/rules, model/automod.ts): the blocked and held word lists, one
 * word or phrase per entry (a trailing `*` for prefixes), and the posts a member needs before its
 * links aren't held (null: off).
 */
export const automodSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		blocked: {
			type: 'array',
			items: { type: 'string', maxLength: AUTOMOD_MAX_WORD_LENGTH },
			maxItems: AUTOMOD_MAX_WORDS
		},
		held: {
			type: 'array',
			items: { type: 'string', maxLength: AUTOMOD_MAX_WORD_LENGTH },
			maxItems: AUTOMOD_MAX_WORDS
		},
		links_min_posts: {
			type: ['integer', 'null'],
			minimum: LINKS_MIN_POSTS,
			maximum: LINKS_MAX_POSTS
		}
	},
	required: ['blocked', 'held'],
	additionalProperties: false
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

/** Slow mode's interval (model/slowMode.ts SLOW_MODE_OPTIONS without 0); null: off. */
const slowModeSchema = {
	type: ['integer', 'null'],
	enum: [...SLOW_MODE_OPTIONS.filter((s) => s > 0), null]
};
/** A thread's own slow mode, which staff set (members never: their grants refuse the key). */
export const slowModeSchemaProps = { slow_mode_seconds: slowModeSchema };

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
		layout: { type: ['string', 'null'] },
		// starting text for new threads (model/template.ts); "Update forum" adds it to an older
		// forum's schema (its `templates` step then writes /settings/templates_ready)
		template: { type: ['string', 'null'], maxLength: TEMPLATE_MAX },
		// slow mode (model/slowMode.ts): seconds between a member's posts here; null: off
		slow_mode_seconds: slowModeSchema,
		// close threads after N days without new posts (model/autoClose.ts); "Update forum" adds it
		// to an older forum's schema (its `auto_close` step then writes /settings/auto_close_ready)
		auto_close_days: autoCloseCategoryProp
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

/**
 * A post's link previews (model/previews.ts): the cards of the links alone on their lines, as text,
 * with the picture as the name of one of the post's own attachments. Lengths are twice what the
 * app keeps (it counts characters; a schema may count UTF-16 units). "Update forum" adds it to an
 * older forum's thread schemas (its `previews` step); the reply schema follows the code.
 */
export const previewsSchema = {
	type: ['array', 'null'],
	maxItems: PREVIEWS_MAX,
	items: {
		type: 'object',
		properties: {
			url: { type: 'string', pattern: '^https?://', maxLength: PREVIEW_URL_MAX },
			site: { type: 'string', maxLength: PREVIEW_SITE_MAX * 2 },
			title: { type: 'string', maxLength: PREVIEW_TITLE_MAX * 2 },
			description: { type: 'string', maxLength: PREVIEW_DESCRIPTION_MAX * 2 },
			image: { type: ['string', 'null'], pattern: PREVIEW_IMAGE_FILE.source }
		},
		required: ['url'],
		additionalProperties: false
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
		revisions: revisionsSchema,
		previews: previewsSchema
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
			enum: [
				'reply',
				'mention',
				'accepted',
				'moderation',
				'follow_reply',
				'side_reply',
				'quote',
				'follow_thread',
				// staff marked the recipient's thread a duplicate (round 3, model/duplicates.ts)
				'duplicate',
				'follow_search'
			]
		},
		actor: { type: 'string' },
		target: ref,
		excerpt: { type: 'string' },
		read: { type: 'boolean' },
		// a follow_thread alert: what the member follows that the new thread is in
		via: { type: 'string', enum: ['category', 'tag'] },
		// a follow_search alert: the words of the member's saved search it matches
		query: { type: 'string', maxLength: SEARCH_QUERY_MAX }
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

/**
 * A member's follow (/follows/<member>/<key>): a thread (no `kind`, or `thread`: keyed by the
 * thread's uuid, `thread_subpath` its address), or a category or a tag (round 2: `target` is the
 * category's key or the tag, keyed by followTopicKey), or a saved search (round 3: `query` its
 * words as typed, `category` and `tag` its filters, in one of the member's slots fs_0 … fs_9:
 * searchAlertKey). Only threads are ever `muted`.
 */
export const followRecordSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		kind: { type: 'string', enum: ['thread', 'category', 'tag', 'search'] },
		target: { type: 'string', minLength: 1, maxLength: 64 },
		thread_subpath: { type: 'string' },
		query: { type: 'string', minLength: 1, maxLength: SEARCH_QUERY_MAX },
		category: { type: 'string', pattern: CATEGORY_KEY.source },
		tag: { type: 'string', minLength: 1, maxLength: 64 },
		state: { type: 'string', enum: ['following', 'muted'] },
		since: { type: 'string', format: 'date-time' }
	},
	required: ['state', 'since']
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

/**
 * A member's phone notification devices (/prefs/<member>/push, model/push.ts): each browser push
 * subscription they turned on, 10 at most.
 */
export const pushDevicesSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		devices: {
			type: 'array',
			maxItems: PUSH_DEVICES_MAX,
			items: {
				type: 'object',
				properties: {
					endpoint: { type: 'string', pattern: '^https?://', maxLength: PUSH_ENDPOINT_MAX },
					keys: {
						type: 'object',
						properties: {
							p256dh: { type: 'string', minLength: 1, maxLength: PUSH_KEY_MAX },
							auth: { type: 'string', minLength: 1, maxLength: PUSH_KEY_MAX }
						},
						required: ['p256dh', 'auth']
					},
					label: { type: 'string', maxLength: PUSH_LABEL_MAX },
					created: { type: 'string', format: 'date-time' }
				},
				required: ['endpoint', 'keys', 'created']
			}
		}
	},
	required: ['devices']
};

/**
 * A member's notification settings (/prefs/<member>/notify, model/notifyPrefs.ts): the alert
 * groups they switched off, and quiet hours for phone notifications (`HH:MM` from and to in their
 * IANA time zone). dmart (1.8.2) stores no key whose value is an empty list or text, on a create
 * as on an update: nothing switched off is no `off`, no zone no `tz`.
 */
export const notifyPrefsSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		off: {
			type: 'array',
			maxItems: NOTIFY_OFF_MAX,
			items: { type: 'string', pattern: GROUP_NAME.source }
		},
		quiet: {
			type: 'object',
			properties: {
				on: { type: 'boolean' },
				from: { type: 'string', pattern: HHMM.source },
				to: { type: 'string', pattern: HHMM.source },
				tz: { type: 'string', maxLength: TIME_ZONE_MAX, pattern: `^$|${TIME_ZONE.source}` }
			},
			required: ['on', 'from', 'to']
		}
	},
	required: ['quiet']
};

/**
 * A thread series (/series/<author>/<series>, model/series.ts): its title and its parts, in order,
 * each a thread's category, shortname and uuid (the uuid identifies it; the entry's tags repeat it).
 */
export const seriesSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		title: { type: 'string', minLength: 1, maxLength: SERIES_TITLE_MAX },
		parts: {
			type: 'array',
			maxItems: SERIES_PARTS_MAX,
			items: {
				type: 'object',
				properties: {
					category: { type: 'string', minLength: 1, maxLength: 64 },
					shortname: { type: 'string', minLength: 1, maxLength: 64 },
					uuid: { type: 'string', pattern: '^[0-9A-Fa-f-]{32,36}$' }
				},
				required: ['category', 'shortname', 'uuid'],
				additionalProperties: false
			}
		}
	},
	required: ['title', 'parts'],
	additionalProperties: false
};

export const followStatusSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: { last_sent_at: { type: ['string', 'null'] } },
	required: ['last_sent_at']
};

export const seoStatusSchema = {
	$schema: DRAFT,
	type: 'object',
	properties: {
		last_ping_at: { type: ['string', 'null'] },
		last_ok: { type: ['boolean', 'null'] },
		last_count: { type: 'integer', minimum: 0 },
		last_error: { type: ['string', 'null'], maxLength: 300 }
	},
	additionalProperties: false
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

/**
 * What a scheduled thread carries while it waits in /scheduled/<author>/<category> (round 2,
 * feature 13): its publish time (epoch ms), and, once the montada_jobs plugin could not publish
 * it, `publish_failed` with the reason. A published thread carries none of them (the plugin
 * leaves them out of the copy it publishes). "Update forum" adds them to an older forum's thread
 * schemas (its `scheduled` step).
 */
export const scheduleSchemaProps = {
	publish_at: { type: ['integer', 'null'], minimum: 0 },
	publish_failed: { type: ['boolean', 'null'] },
	publish_error: { type: ['string', 'null'], maxLength: 64 }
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
			// a wiki: members who may reply in the category edit its text (model/wiki.ts)
			wiki: { type: 'boolean' },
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
			...scheduleSchemaProps,
			// a duplicate's original and whether the mark locked it (model/duplicates.ts)
			...duplicateSchemaProps,
			...slowModeSchemaProps,
			// closed by auto-close, and after how many days (model/autoClose.ts)
			...autoCloseThreadProps,
			previews: previewsSchema,
			fields
		},
		required: ['title', 'body', 'fields']
	};
}
