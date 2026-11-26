/*
 * Invite links on the sign-up page (model/invites.ts): what a code from `?invite=` is good for,
 * read as the visitor (one invite by its exact name, with the sign-ups that used it), and the
 * new member's own record of its use, written once it is signed in.
 */
import { DmartError, create, getEntry, type ResponseRecord } from '$lib/dmart/client';
import { getConfig } from '$lib/config';
import {
	inviteState,
	isInviteCode,
	readInviteBody,
	redeemersOf,
	type InviteState
} from '$lib/model/invites';
import { notifierAccount } from '$lib/model/names';
import { SUB } from '$lib/model/paths';

/** What the sign-up page makes of a code: an invite's state, or `invalid` (no such invite). */
export type InviteCheck = InviteState | 'invalid';

type Attachments = Record<string, ResponseRecord[] | undefined> | undefined;

/** The json attachments of a read entry, as redeemersOf takes them. */
export function usesFromAttachments(attachments: Attachments): string[] {
	const json = attachments?.json ?? [];
	return redeemersOf(
		json.map((r) => ({
			resource_type: r.resource_type,
			shortname: r.shortname,
			owner: (r.attributes as { owner_shortname?: unknown } | undefined)?.owner_shortname
		})),
		notifierAccount(getConfig().space)
	);
}

/**
 * Whether dmart's refusal to read an invite says there is no invite for this reader: not found
 * (getEntry already gives null for dmart's usual answer), or no grant to read it (a forum "Update
 * forum" hasn't brought invites to: dmart 1.8 answers that as not found too; a dmart that says so
 * answers 401 "not allowed", code 401). Anything else is no answer about the invite: offline, a
 * dead session (`jwtauth`), the visitors' per-minute limit (429), dmart failing (5xx).
 */
function meansNoInvite(err: unknown): boolean {
	if (!(err instanceof DmartError)) return false;
	if (err.type === 'network' || err.type === 'jwtauth') return false;
	if (err.status === 429 || err.code === 429 || (err.status ?? 0) >= 500) return false;
	if (err.status === 404 || err.code === 220 || err.code === 404) return true;
	return err.code === 401 && (err.status === null || err.status === 401 || err.status === 403);
}

/**
 * What `code` is good for now. A code of the wrong shape, an invite that isn't there, or one the
 * visitor may not read (a forum "Update forum" hasn't brought invites to yet) are `invalid`. A
 * failure to ask (offline, dmart down or busy, a dead session) throws: the page offers a retry.
 */
export async function checkInvite(code: string, now: number = Date.now()): Promise<InviteCheck> {
	if (!isInviteCode(code)) return 'invalid';
	let e: Awaited<ReturnType<typeof getEntry>>;
	try {
		e = await getEntry('content', SUB.invites, code, { attachments: true });
	} catch (err) {
		if (meansNoInvite(err)) return 'invalid';
		throw err;
	}
	if (!e || e.payload?.schema_shortname !== 'invite') return 'invalid';
	const body = readInviteBody(e.payload?.body);
	if (!body) return 'invalid';
	const uses = usesFromAttachments(e.attachments as Attachments);
	return inviteState(
		{ maxUses: body.max_uses, expiresAt: body.expires_at ?? null, revoked: body.revoked === true },
		uses.length,
		now
	);
}

/**
 * Records that the signed-in member signed up with `code`: a `json` attachment on the invite, which
 * counts for its owner whatever its name (dmart picks one, so nobody can take it first). The
 * montada_signup plugin's record of the same sign-up, when it runs, counts for the same member.
 */
export async function redeemInvite(code: string): Promise<void> {
	if (!isInviteCode(code)) return;
	await create('json', `${SUB.invites}/${code}`, 'auto', {
		is_active: true,
		payload: { content_type: 'json', body: { at: Date.now() } }
	});
}
