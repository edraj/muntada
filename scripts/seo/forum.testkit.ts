// Raw dmart records as /public answers them, for the generator's tests.

export const settingsEntry = (body: Record<string, unknown> = {}, media: string[] = []) => ({
	shortname: 'forum',
	payload: {
		content_type: 'json',
		body: {
			name: { en: 'Montada', ar: 'منتدى' },
			tagline: { en: 'A forum', ar: 'منتدى للنقاش' },
			default_locale: 'en',
			access: { require_login_to_read: false, signup: 'open' },
			...body
		}
	},
	attachments: {
		media: media.map((m) => ({
			shortname: m,
			attributes: { payload: { body: `${m}.png`, checksum: 'abcdef0123456789xyz' } }
		}))
	}
});

export const categoryRecord = (
	key: string,
	tier: string,
	o: { parent?: string | null; order?: number; name?: Record<string, string> } = {}
) => ({
	resource_type: 'content',
	shortname: key,
	subpath: 'categories',
	attributes: {
		payload: {
			schema_shortname: 'category',
			body: {
				key,
				name: o.name ?? { en: key[0].toUpperCase() + key.slice(1) },
				description: { en: `About ${key}` },
				parent: o.parent ?? null,
				order: o.order ?? 1,
				tier,
				post_types: ['discussion']
			}
		}
	}
});

export const threadRecord = (
	subpath: string,
	shortname: string,
	body: Record<string, unknown> = {},
	o: { owner?: string; created?: string; schema?: string } = {}
) => ({
	resource_type: 'content',
	shortname,
	subpath,
	uuid: `uuid-${shortname}`,
	attributes: {
		owner_shortname: o.owner ?? 'alice',
		created_at: o.created ?? '2026-12-01T10:00:00.123456',
		updated_at: o.created ?? '2026-12-01T10:00:00.123456',
		payload: {
			content_type: 'json',
			schema_shortname: o.schema ?? 'thread_discussion',
			body: {
				title: `Title of ${shortname}`,
				body: `Body of **${shortname}**.`,
				tags: [],
				deleted: false,
				...body
			}
		}
	}
});

export const replyRecord = (
	subpath: string,
	shortname: string,
	body: Record<string, unknown> = {},
	o: { owner?: string; created?: string } = {}
) => ({
	resource_type: 'content',
	shortname,
	subpath,
	attributes: {
		owner_shortname: o.owner ?? 'bob',
		created_at: o.created ?? '2026-12-01T11:00:00.5',
		payload: {
			content_type: 'json',
			schema_shortname: 'reply',
			body: { body: `Reply ${shortname}`, deleted: false, ...body }
		}
	}
});

export const profileRecord = (user: string, displayname: string) => ({
	resource_type: 'content',
	shortname: 'profile',
	subpath: `profiles/${user}`,
	attributes: { payload: { schema_shortname: 'profile', body: { displayname } } }
});
