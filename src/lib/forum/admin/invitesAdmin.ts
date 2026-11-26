// Admin › Users › Invite links: the forum's invites (/invites/<code>, model/invites.ts), newest
// first with the sign-ups that used each; making one; revoking one. Forum admins hold every grant
// on /invites (admin_space). The page waits for the marker "Update forum" writes (probeInvites).
import { create, getEntry, query, update, type ResponseRecord } from '$lib/dmart/client';
import { usesFromAttachments } from '$lib/forum/invites';
import { memberTagsState, type MemberTagsState } from '$lib/forum/upgrade';
import {
	newInviteBody,
	newInviteCode,
	readInviteBody,
	type Invite,
	type InviteBody,
	type InviteExpiry
} from '$lib/model/invites';
import { parseDmartDate } from '$lib/model/mappers';
import { INVITES_READY, SUB } from '$lib/model/paths';
import { cached, type Cached } from '$lib/state/cache.svelte';

const SCHEMA = 'invite';
export const INVITES_PAGE = 25;

type Attrs = {
	owner_shortname?: unknown;
	created_at?: unknown;
	payload?: { schema_shortname?: unknown; body?: unknown };
};

/** One listed record as an Invite; null when it is not one (wrong schema or body). */
export function toInvite(rec: ResponseRecord): Invite | null {
	const a = (rec.attributes ?? {}) as Attrs;
	if (a.payload?.schema_shortname !== SCHEMA) return null;
	const body = readInviteBody(a.payload?.body);
	if (!body) return null;
	return {
		code: rec.shortname,
		maxUses: body.max_uses,
		expiresAt: body.expires_at ?? null,
		revoked: body.revoked === true,
		creator: typeof a.owner_shortname === 'string' ? a.owner_shortname : '',
		createdAt:
			typeof a.created_at === 'string' && a.created_at ? parseDmartDate(a.created_at) : new Date(0),
		uses: usesFromAttachments(
			(rec as unknown as { attachments?: Record<string, ResponseRecord[]> }).attachments
		)
	};
}

/** A page of invites, newest first, each with its uses. */
export async function listInvites(o: {
	offset?: number;
	limit?: number;
}): Promise<{ items: Invite[]; total: number }> {
	const { records, total } = await query({
		type: 'search',
		subpath: SUB.invites,
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: [SCHEMA],
		retrieve_json_payload: true,
		retrieve_attachments: true,
		sort_by: 'created_at',
		sort_type: 'descending',
		offset: o.offset ?? 0,
		limit: o.limit ?? INVITES_PAGE,
		retrieve_total: true
	});
	const items = records.map(toInvite).filter((i): i is Invite => i !== null);
	return { items, total: Math.max(total, records.length) };
}

/** Makes an invite; resolves with its code. */
export async function createInvite(
	maxUses: number,
	expiry: InviteExpiry,
	now: number = Date.now()
): Promise<string> {
	const body = newInviteBody(maxUses, expiry, now);
	const code = newInviteCode();
	await create('content', SUB.invites, code, {
		is_active: true,
		payload: { content_type: 'json', schema_shortname: SCHEMA, body }
	});
	return code;
}

/** Revokes an invite: its link stops working (its uses stay listed). */
export async function revokeInvite(i: Invite, now: number = Date.now()): Promise<void> {
	const body: InviteBody = {
		max_uses: i.maxUses,
		...(i.expiresAt === null ? {} : { expires_at: i.expiresAt }),
		revoked: true,
		revoked_at: now
	};
	await update('content', SUB.invites, i.code, {
		payload: { content_type: 'json', schema_shortname: SCHEMA, body }
	});
}

/** Whether the forum has invites yet: its marker is there ("Update forum"). */
export async function probeInvites(): Promise<MemberTagsState> {
	try {
		return memberTagsState({
			found: (await getEntry('content', SUB.settings, INVITES_READY)) !== null
		});
	} catch (e) {
		return memberTagsState({ error: e });
	}
}

/** probeInvites through the shared cache (the settings folder holds the marker). */
export function cachedInvitesState(): Cached<MemberTagsState> {
	return cached('admin:invites-state', [SUB.settings], probeInvites);
}
