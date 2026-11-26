// Post type builder writes (spec §7, §10). A post type lives in settings.post_types, and its
// generated schema `thread_<key>` in /schema validates every thread of that type.
import { create, getEntry, query, remove, update } from '$lib/dmart/client';
import { fetchCategories } from '$lib/forum/settings';
import { threadSchemaName } from '$lib/model/names';
import { SUB } from '$lib/model/paths';
import { buildThreadSchema } from '$lib/model/schemas';
import type { FieldType, PostType, PostTypeField } from '$lib/model/types';
import { syncFolderPolicy } from './categoriesAdmin';
import { currentSettings, hasText, saveSettings } from './settingsAdmin';

/** Keys follow the category key rule; `thread_<key>` stays well inside dmart's 64 characters. */
export const POST_TYPE_KEY = /^[a-z0-9_]{1,40}$/;
export const FIELD_KEY = /^[a-z0-9_]{1,64}$/;
export const FIELD_TYPES: readonly FieldType[] = [
	'text',
	'textarea',
	'number',
	'select',
	'date',
	'url',
	'boolean'
];
/** dmart's "generate a shortname" marker, and the page that creates one (/admin/post-types/new). */
const RESERVED = ['auto', 'new'];
const ICON = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** i18n error keys (empty when valid). `others` is every OTHER post type. */
export function validatePostType(pt: PostType, others: PostType[]): string[] {
	const errs = new Set<string>();
	if (!POST_TYPE_KEY.test(pt.key) || RESERVED.includes(pt.key))
		errs.add('customize.err_key_format');
	else if (others.some((o) => o.key === pt.key)) errs.add('customize.err_key_taken');
	if (!hasText(pt.label)) errs.add('customize.err_label_required');
	if (pt.icon && (pt.icon.length > 64 || !ICON.test(pt.icon))) errs.add('customize.err_icon');

	const seen = new Set<string>();
	for (const f of pt.fields) {
		if (!FIELD_KEY.test(f.key)) errs.add('customize.err_field_key_format');
		else if (seen.has(f.key)) errs.add('customize.err_field_key_taken');
		seen.add(f.key);
		if (!hasText(f.label)) errs.add('customize.err_field_label');
		if (!FIELD_TYPES.includes(f.type)) errs.add('customize.err_field_type');
		if (f.type === 'select') {
			const opts = f.options ?? [];
			if (opts.length === 0) errs.add('customize.err_select_options');
			const values = opts.map((o) => o.value.trim());
			if (values.some((v) => !v || v.length > 64) || new Set(values).size !== values.length)
				errs.add('customize.err_option_values');
		}
	}
	return [...errs];
}

/** What is stored: trimmed option values, and options only on select fields. */
function clean(pt: PostType): PostType {
	const field = (f: PostTypeField): PostTypeField => {
		const out: PostTypeField = {
			key: f.key,
			label: f.label,
			type: f.type,
			required: !!f.required
		};
		if (f.type === 'select')
			out.options = (f.options ?? []).map((o) => ({ value: o.value.trim(), label: o.label }));
		return out;
	};
	return { key: pt.key, label: pt.label, icon: pt.icon, qa: !!pt.qa, fields: pt.fields.map(field) };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
	!!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The update body that makes dmart STORE exactly `next`. dmart deep-merges an update into the
 * stored body (a key sent as null is removed, arrays and scalars are replaced), so every key
 * the stored body has and `next` lacks is sent as null, at any depth. Pure.
 */
export function replacementBody(stored: unknown, next: unknown): unknown {
	if (!isObject(next)) return next;
	const out: Record<string, unknown> = { ...next };
	if (!isObject(stored)) return out;
	for (const [k, v] of Object.entries(stored)) {
		if (!Object.hasOwn(next, k)) out[k] = null;
		else if (isObject(v) && isObject(next[k])) out[k] = replacementBody(v, next[k]);
	}
	return out;
}

/* ------------------------------------------------ existing threads (review C-I2) */
//
// dmart validates the MERGED body of every update and patch against the schema as stored now
// (EntryService "Validate the MERGED entry"). A stricter `thread_<key>` (a new required field,
// a changed field type, a removed list option) would therefore refuse every later write to an
// older thread that does not meet it: the author's soft delete and accept-answer, and the
// moderators' pin and lock. So, while threads of the type exist, the STORED schema only ever
// widens for them (permissiveThreadSchema): a newly required field is required by the
// composer only (settings.post_types keeps the definition exactly as the admin wrote it),
// a changed type accepts the old and the new type, and a removed option stays accepted.
// Loosening is applied at once. With no thread of the type left, the schema is exact again.

export interface Tightening {
	kind: 'required' | 'type' | 'options';
	field: string;
}

/** Field types whose stored values are plain strings. */
const STRINGISH: readonly FieldType[] = ['text', 'textarea', 'select', 'url', 'date'];
/** Field types that accept any string. */
const ANY_STRING: readonly FieldType[] = ['text', 'textarea'];

/**
 * Pure. The changes from `prev` to `next` that older threads may not meet: a field that is
 * newly required (a renamed required field included), a field whose type changed to one that
 * does not accept every older value, a list that lost options. In `next`'s field order.
 */
export function tighteningChanges(prev: PostType, next: PostType): Tightening[] {
	const out: Tightening[] = [];
	for (const f of next.fields) {
		const old = prev.fields.find((o) => o.key === f.key);
		if (f.required && !old?.required) out.push({ kind: 'required', field: f.key });
		if (!old) continue;
		if (old.type !== f.type) {
			if (!(ANY_STRING.includes(f.type) && STRINGISH.includes(old.type)))
				out.push({ kind: 'type', field: f.key });
		} else if (f.type === 'select') {
			const values = new Set((f.options ?? []).map((o) => o.value.trim()));
			if ((old.options ?? []).some((o) => !values.has(o.value.trim())))
				out.push({ kind: 'options', field: f.key });
		}
	}
	return out;
}

/** Threads of this post type anywhere in the forum (any tier, deleted ones included). */
export async function countThreadsOfType(key: string): Promise<number> {
	const { total } = await query({
		type: 'search',
		subpath: SUB.c,
		filter_types: ['content'],
		filter_schema_names: [threadSchemaName(key)],
		limit: 1,
		retrieve_total: true
	});
	return total;
}

type Json = Record<string, unknown>;

const canon = (v: unknown): string =>
	JSON.stringify(v, (_k, x) =>
		isObject(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x
	);

const branches = (x: Json): Json[] =>
	Array.isArray(x.anyOf) ? (x.anyOf as Json[]).filter(isObject) : [x];

/** Whether every value `y` accepts, `x` accepts too (the shapes buildThreadSchema emits). */
function covers(x: Json, y: Json): boolean {
	if (canon(x) === canon(y)) return true;
	const keys = Object.keys(x);
	if (keys.length === 0) return true; // {} accepts anything
	if (keys.length === 1 && keys[0] === 'type') return x.type === y.type; // plain type
	if (
		x.type === y.type &&
		Array.isArray(x.enum) &&
		Array.isArray(y.enum) &&
		keys.every((k) => k === 'type' || k === 'enum') &&
		Object.keys(y).every((k) => k === 'type' || k === 'enum')
	)
		return (y.enum as unknown[]).every((v) => (x.enum as unknown[]).includes(v));
	return false;
}

/** A field rule accepting everything `next` accepts and everything `stored` accepted. */
function widen(stored: unknown, next: Json): Json {
	if (!isObject(stored) || canon(stored) === canon(next)) return next;
	const all: Json[] = [];
	for (const b of [...branches(next), ...branches(stored)]) {
		// two lists of the same type become one list with both sets of options
		const list = all.findIndex(
			(a) =>
				a.type === b.type &&
				Array.isArray(a.enum) &&
				Array.isArray(b.enum) &&
				Object.keys(a).length === 2 &&
				Object.keys(b).length === 2
		);
		if (list >= 0) {
			const a = all[list];
			all[list] = {
				...a,
				enum: [...new Set([...(a.enum as unknown[]), ...(b.enum as unknown[])])]
			};
		} else if (!all.some((a) => canon(a) === canon(b))) all.push(b);
	}
	// drop a branch another one covers (of two that cover each other, keep the first)
	const kept = all.filter(
		(b, i) => !all.some((a, j) => j !== i && covers(a, b) && (j < i || !covers(b, a)))
	);
	return kept.length === 1 ? kept[0] : { anyOf: kept };
}

/**
 * Pure. `built` (buildThreadSchema of the new definition) made to accept every thread that the
 * `stored` schema accepted: `fields.required` keeps only fields that were already required,
 * each field rule accepts the stored rule's values too, and a field the new definition
 * dropped keeps its stored rule (re-adding it with another type then widens again). Fields
 * only loosened come out exactly as built.
 */
export function permissiveThreadSchema(stored: unknown, built: object): object {
	const b = built as Json;
	const bProps = isObject(b.properties) ? b.properties : {};
	const bFields = isObject(bProps.fields) ? bProps.fields : {};
	const sFields = isObject(stored) && isObject(stored.properties) ? stored.properties.fields : null;
	if (!isObject(sFields)) return built;
	const sRules = isObject(sFields.properties) ? sFields.properties : {};
	const bRules = isObject(bFields.properties) ? bFields.properties : {};

	const rules: Json = {};
	for (const [k, rule] of Object.entries(bRules))
		rules[k] = isObject(rule) ? widen(sRules[k], rule) : rule;
	for (const [k, rule] of Object.entries(sRules)) if (!(k in rules)) rules[k] = rule;

	const was = Array.isArray(sFields.required) ? (sFields.required as unknown[]) : [];
	const required = (Array.isArray(bFields.required) ? (bFields.required as string[]) : []).filter(
		(k) => was.includes(k)
	);
	const fields: Json = { ...bFields, properties: rules };
	if (required.length) fields.required = required;
	else delete fields.required;
	return { ...b, properties: { ...bProps, fields } };
}

/**
 * Schema first (so a type is never listed without one), then settings.post_types, then the
 * folder policy of the categories that list the type, where it drifted. An existing schema is
 * rewritten to exactly what is wanted (see replacementBody), so a field that is no longer
 * required, or no longer a list/link/date, stops being enforced at once. While threads of the
 * type exist, what is wanted is permissiveThreadSchema: older threads stay writable (see
 * above). `create: true` refuses a key that exists already (another admin may have just
 * made it).
 */
export async function savePostType(pt: PostType, opts?: { create?: boolean }): Promise<void> {
	const settings = await currentSettings();
	if (opts?.create && settings.post_types.some((o) => o.key === pt.key))
		throw new Error('customize.err_key_taken');
	const errs = validatePostType(
		pt,
		settings.post_types.filter((o) => o.key !== pt.key)
	);
	if (errs.length) throw new Error(errs[0]);
	const next = clean(pt);

	const name = threadSchemaName(next.key);
	const stored = (await getEntry('schema', SUB.schema, name)) as {
		payload?: { body?: unknown };
	} | null;
	const built = buildThreadSchema(next);
	const schema =
		stored && (await countThreadsOfType(next.key)) > 0
			? permissiveThreadSchema(stored.payload?.body, built)
			: built;
	const payload = (body: unknown) => ({
		payload: { content_type: 'json', schema_shortname: 'meta_schema', body }
	});
	if (stored)
		await update(
			'schema',
			SUB.schema,
			name,
			payload(replacementBody(stored.payload?.body, schema))
		);
	else await create('schema', SUB.schema, name, { is_active: true, ...payload(schema) });

	const at = settings.post_types.findIndex((o) => o.key === next.key);
	const types =
		at >= 0
			? settings.post_types.map((o, i) => (i === at ? next : o))
			: [...settings.post_types, next];
	await saveSettings({ ...settings, post_types: types });

	for (const c of await fetchCategories()) {
		if (c.post_types.includes(next.key)) await syncFolderPolicy(c);
	}
}

/**
 * Removes a type from settings. Refuses (`customize.err_type_in_use`) while a category lists
 * it. Its schema is dropped only when no thread of that type is left, so old threads stay valid.
 */
export async function deletePostType(key: string): Promise<void> {
	if ((await fetchCategories()).some((c) => c.post_types.includes(key)))
		throw new Error('customize.err_type_in_use');
	const settings = await currentSettings();
	if (settings.post_types.some((o) => o.key === key))
		await saveSettings({
			...settings,
			post_types: settings.post_types.filter((o) => o.key !== key)
		});

	const name = threadSchemaName(key);
	const { total } = await query({
		type: 'search',
		subpath: SUB.c,
		filter_types: ['content'],
		filter_schema_names: [name],
		limit: 1,
		retrieve_total: true
	});
	if (total === 0 && (await getEntry('schema', SUB.schema, name)))
		await remove('schema', SUB.schema, name);
}
