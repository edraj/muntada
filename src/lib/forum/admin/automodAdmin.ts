/*
 * Admin › Settings › Auto-moderation: storing the rules (forum admins; model/automod.ts).
 */
import { create, getEntry, update } from '$lib/dmart/client';
import {
	AUTOMOD_SCHEMA,
	AUTOMOD_SHORTNAME,
	hasAutomodRules,
	type AutomodRules
} from '$lib/model/automod';
import { SUB } from '$lib/model/paths';
import { invalidate } from '$lib/state/cache.svelte';
import { updateSettings } from './settingsAdmin';

/**
 * Stores the rules, then the forum's flag (`features.automod`) that tells the app rules are on,
 * so it reads new and edited posts back.
 */
export async function saveAutomodRules(rules: AutomodRules): Promise<void> {
	const attrs = {
		is_active: true,
		payload: { content_type: 'json', schema_shortname: AUTOMOD_SCHEMA, body: rules }
	};
	const there = await getEntry('content', SUB.automod, AUTOMOD_SHORTNAME);
	if (there) await update('content', SUB.automod, AUTOMOD_SHORTNAME, attrs);
	else await create('content', SUB.automod, AUTOMOD_SHORTNAME, attrs);
	invalidate(SUB.automod);
	const on = hasAutomodRules(rules);
	await updateSettings((cur) =>
		cur.features.automod === on ? cur : { ...cur, features: { ...cur.features, automod: on } }
	);
}
