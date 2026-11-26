import { beforeEach, describe, expect, it, vi } from 'vitest';

const c = vi.hoisted(() => ({
	getEntry: vi.fn(),
	create: vi.fn(),
	update: vi.fn(),
	patch: vi.fn(),
	query: vi.fn(),
	remove: vi.fn()
}));
const s = vi.hoisted(() => ({ fetchSettings: vi.fn(), fetchCategories: vi.fn() }));

vi.mock('$lib/dmart/client', () => ({
	...c,
	DmartError: class DmartError extends Error {}
}));
vi.mock('$lib/forum/settings', () => ({ ...s, SETTINGS_SHORTNAME: 'forum' }));

import {
	countThreadsOfType,
	deletePostType,
	permissiveThreadSchema,
	savePostType,
	tighteningChanges,
	validatePostType
} from './postTypesAdmin';
import { defaultSettings, starterCategories } from '$lib/model/defaults';
import { buildThreadSchema } from '$lib/model/schemas';
import type { PostType, PostTypeField } from '$lib/model/types';

const field = (key: string, over: Partial<PostTypeField> = {}): PostTypeField => ({
	key,
	label: { en: key, ar: key },
	type: 'text',
	required: false,
	...over
});

const job = (over: Partial<PostType> = {}): PostType => ({
	key: 'job',
	label: { en: 'Job', ar: 'وظيفة' },
	icon: 'briefcase',
	qa: false,
	fields: [
		field('company', { required: true }),
		field('kind', {
			type: 'select',
			options: [
				{ value: 'full_time', label: { en: 'Full time', ar: 'دوام كامل' } },
				{ value: 'part_time', label: { en: 'Part time', ar: 'دوام جزئي' } }
			]
		})
	],
	...over
});

const settings = () => defaultSettings({ name: { en: 'F' }, locale: 'en', preset: 'ocean' });
const settingsWrites = () =>
	c.update.mock.calls.filter(
		([rt, sp, sn]) => rt === 'content' && sp === '/settings' && sn === 'forum'
	);

beforeEach(() => {
	Object.values(c).forEach((f) => f.mockReset());
	Object.values(s).forEach((f) => f.mockReset());
	c.getEntry.mockResolvedValue(null);
	c.create.mockResolvedValue({});
	c.update.mockResolvedValue(undefined);
	c.remove.mockResolvedValue(undefined);
	c.query.mockResolvedValue({ records: [], total: 0 });
	s.fetchSettings.mockResolvedValue(settings());
	s.fetchCategories.mockResolvedValue(starterCategories());
});

describe('validatePostType', () => {
	const others = settings().post_types;

	it('accepts a well-formed new type', () => {
		expect(validatePostType(job(), others)).toEqual([]);
	});

	it('flags duplicate field keys', () => {
		const pt = job({ fields: [field('company'), field('company')] });
		expect(validatePostType(pt, others)).toContain('customize.err_field_key_taken');
	});

	it('flags a select with no options', () => {
		const pt = job({ fields: [field('kind', { type: 'select', options: [] })] });
		expect(validatePostType(pt, others)).toContain('customize.err_select_options');
		const noOpts = job({ fields: [field('kind', { type: 'select' })] });
		expect(validatePostType(noOpts, others)).toContain('customize.err_select_options');
	});

	it('flags a taken or malformed key, missing labels, and bad field keys', () => {
		expect(validatePostType(job({ key: 'question' }), others)).toContain('customize.err_key_taken');
		expect(validatePostType(job({ key: 'Job Offer' }), others)).toContain(
			'customize.err_key_format'
		);
		for (const key of ['auto', 'new'])
			expect(validatePostType(job({ key }), others), key).toContain('customize.err_key_format');
		expect(validatePostType(job({ label: { en: '', ar: ' ' } }), others)).toContain(
			'customize.err_label_required'
		);
		expect(validatePostType(job({ fields: [field('a b')] }), others)).toContain(
			'customize.err_field_key_format'
		);
		expect(validatePostType(job({ fields: [field('x', { label: {} })] }), others)).toContain(
			'customize.err_field_label'
		);
	});

	it('flags duplicate select option values', () => {
		const opt = { value: 'a', label: { en: 'A' } };
		const pt = job({ fields: [field('k', { type: 'select', options: [opt, opt] })] });
		expect(validatePostType(pt, others)).toContain('customize.err_option_values');
	});
});

describe('savePostType', () => {
	it('writes the schema thread_<key> with body buildThreadSchema(pt)', async () => {
		const pt = job();
		await savePostType(pt);
		const schema = c.create.mock.calls.find(([rt]) => rt === 'schema');
		expect(schema?.slice(0, 3)).toEqual(['schema', '/schema', 'thread_job']);
		expect(schema?.[3].payload).toEqual({
			content_type: 'json',
			schema_shortname: 'meta_schema',
			body: buildThreadSchema(pt)
		});
	});

	it('updates an existing schema in place and upserts settings.post_types', async () => {
		c.getEntry.mockImplementation(async (rt: string) =>
			rt === 'schema' ? { shortname: 'x' } : null
		);
		const q = { ...settings().post_types[1], fields: [field('lang')] };
		await savePostType(q);
		expect(c.create).not.toHaveBeenCalled();
		const schema = c.update.mock.calls.find(([rt]) => rt === 'schema');
		expect(schema?.[2]).toBe('thread_question');
		expect(schema?.[3].payload.body).toEqual(buildThreadSchema(q));

		const [write] = settingsWrites();
		const types = write[3].payload.body.post_types as PostType[];
		expect(types.map((p) => p.key)).toEqual(['discussion', 'question', 'announcement']);
		expect(types[1]).toEqual(q);
	});

	it('appends a new type and repairs only a drifted folder policy of the categories listing it', async () => {
		const careers = {
			...starterCategories()[0],
			key: 'careers',
			tier: 'mem' as const,
			post_types: ['discussion', 'job']
		};
		const jobs = { ...careers, key: 'jobs', tier: 'pub' as const };
		const moving = { ...careers, key: 'moving', tier: 'memstaff' as const };
		s.fetchCategories.mockResolvedValue([...starterCategories(), careers, jobs, moving]);
		const policy = (types: string[]) => ({
			content_resource_types: ['content'],
			content_schema_shortnames: types.map((k) => `thread_${k}`)
		});
		c.getEntry.mockImplementation(async (rt: string, sp: string, sn: string) => {
			if (rt !== 'folder') return null;
			if (sp === '/c/mem' && sn === 'careers') return { payload: { body: policy(['discussion']) } };
			if (sp === '/c/pub' && sn === 'jobs')
				return { payload: { body: policy(['job', 'discussion']) } };
			return null; // `moving`: mid tier-move, no folder at its entry tier
		});
		await savePostType(job());
		const types = settingsWrites()[0][3].payload.body.post_types as PostType[];
		expect(types.map((p) => p.key)).toEqual(['discussion', 'question', 'announcement', 'job']);
		const folders = c.update.mock.calls.filter(([rt]) => rt === 'folder');
		expect(folders.map(([, sp, sn, a]) => [sp, sn, a.payload.body])).toEqual([
			['/c/mem', 'careers', policy(['discussion', 'job'])]
		]);
		expect(c.create.mock.calls.filter(([rt]) => rt === 'folder')).toEqual([]);
	});

	it('creating refuses a key another admin has just taken', async () => {
		s.fetchSettings.mockResolvedValue({
			...settings(),
			post_types: [...settings().post_types, job()]
		});
		await expect(savePostType(job({ label: { en: 'Mine' } }), { create: true })).rejects.toThrow(
			'customize.err_key_taken'
		);
		expect(c.create).not.toHaveBeenCalled();
		expect(c.update).not.toHaveBeenCalled();
	});

	it('refuses an invalid type without writing anything', async () => {
		await expect(
			savePostType(job({ fields: [field('k', { type: 'select', options: [] })] }))
		).rejects.toThrow('customize.err_select_options');
		expect(c.create).not.toHaveBeenCalled();
		expect(c.update).not.toHaveBeenCalled();
	});
});

describe('savePostType rewrites an existing schema (dmart deep-merges updates)', () => {
	/** What dmart stores for an update: its JsonMerge (null removes a key, arrays are replaced). */
	function merge(stored: unknown, patch: unknown): unknown {
		const obj = (v: unknown): v is Record<string, unknown> =>
			!!v && typeof v === 'object' && !Array.isArray(v);
		if (!obj(patch)) return patch;
		const out: Record<string, unknown> = obj(stored) ? { ...stored } : {};
		for (const [k, v] of Object.entries(patch)) {
			if (v === null) delete out[k];
			else out[k] = obj(v) && obj(out[k]) ? merge(out[k], v) : v;
		}
		return out;
	}

	const storedSchema = (pt: PostType) =>
		c.getEntry.mockImplementation(async (rt: string) =>
			rt === 'schema' ? { shortname: 'thread_job', payload: { body: buildThreadSchema(pt) } } : null
		);
	const sentBody = () => c.update.mock.calls.find(([rt]) => rt === 'schema')?.[3].payload.body;

	it('un-requiring every field and turning a select into text leaves no stale required/enum', async () => {
		storedSchema(job());
		const next = job({
			fields: [field('company', { required: false }), field('kind', { type: 'text' })]
		});
		await savePostType(next);
		const body = sentBody();
		expect(body.properties.fields.required).toBeNull();
		expect(body.properties.fields.properties.kind.enum).toBeNull();
		expect(merge(buildThreadSchema(job()), body)).toEqual(buildThreadSchema(next));
	});

	it('removing a field removes it from the stored schema', async () => {
		storedSchema(job());
		const next = job({ fields: [field('kind', { type: 'url' })] });
		await savePostType(next);
		const body = sentBody();
		expect(body.properties.fields.properties.company).toBeNull();
		expect(merge(buildThreadSchema(job()), body)).toEqual(buildThreadSchema(next));
	});

	it('a stored schema with extra top-level keys converges too', async () => {
		c.getEntry.mockImplementation(async (rt: string) =>
			rt === 'schema'
				? { payload: { body: { ...buildThreadSchema(job()), additionalProperties: false } } }
				: null
		);
		await savePostType(job());
		expect(merge({ ...buildThreadSchema(job()), additionalProperties: false }, sentBody())).toEqual(
			buildThreadSchema(job())
		);
	});
});

describe('deletePostType', () => {
	it("deletePostType('question') throws while a category lists it", async () => {
		await expect(deletePostType('question')).rejects.toThrow('customize.err_type_in_use');
		expect(c.update).not.toHaveBeenCalled();
		expect(c.remove).not.toHaveBeenCalled();
	});

	it('removes an unused type from settings and drops its schema when no thread uses it', async () => {
		s.fetchSettings.mockResolvedValue({
			...settings(),
			post_types: [...settings().post_types, job()]
		});
		c.getEntry.mockResolvedValue({ shortname: 'thread_job' });
		await deletePostType('job');
		const types = settingsWrites()[0][3].payload.body.post_types as PostType[];
		expect(types.map((p) => p.key)).toEqual(['discussion', 'question', 'announcement']);
		expect(c.remove).toHaveBeenCalledWith('schema', '/schema', 'thread_job');
	});

	it('keeps the schema while old threads of that type still exist', async () => {
		s.fetchSettings.mockResolvedValue({
			...settings(),
			post_types: [...settings().post_types, job()]
		});
		c.query.mockResolvedValue({ records: [{ shortname: 't1' }], total: 1 });
		await deletePostType('job');
		expect(settingsWrites()).toHaveLength(1);
		expect(c.remove).not.toHaveBeenCalled();
	});
});

/* -------------------------------------------------- tightening a type (review C-I2) */

describe('tighteningChanges', () => {
	it('lists new required fields, changed field types and removed select options', () => {
		const next = job({
			fields: [
				field('company', { required: true, type: 'number' }),
				field('kind', { type: 'select', options: [job().fields[1].options![0]] }),
				field('salary', { required: true, type: 'number' }),
				field('note')
			]
		});
		expect(tighteningChanges(job(), next)).toEqual([
			{ kind: 'type', field: 'company' },
			{ kind: 'options', field: 'kind' },
			{ kind: 'required', field: 'salary' }
		]);
	});

	it('a field made required is a change; loosening is not', () => {
		const prev = job({
			fields: [field('company'), field('kind', { type: 'select', options: [] })]
		});
		expect(tighteningChanges(prev, job())).toEqual([{ kind: 'required', field: 'company' }]);
		const looser = job({
			fields: [field('company'), field('kind', { type: 'text' }), field('extra')]
		});
		expect(tighteningChanges(job(), looser)).toEqual([]);
	});

	it('a renamed required field is a new required field', () => {
		const next = job({ fields: [field('firm', { required: true }), job().fields[1]] });
		expect(tighteningChanges(job(), next)).toEqual([{ kind: 'required', field: 'firm' }]);
	});
});

describe('permissiveThreadSchema: existing threads stay valid (review C-I2)', () => {
	const fieldsOf = (schema: unknown) =>
		(schema as { properties: { fields: Record<string, unknown> } }).properties.fields;

	it('a new required field is not required by the stored schema; old required ones stay', () => {
		const next = job({ fields: [...job().fields, field('salary', { required: true })] });
		const out = fieldsOf(permissiveThreadSchema(buildThreadSchema(job()), buildThreadSchema(next)));
		expect(out.required).toEqual(['company']);
		expect((out.properties as Record<string, unknown>).salary).toEqual({ type: 'string' });
	});

	it('a removed select option stays accepted', () => {
		const next = job({
			fields: [
				job().fields[0],
				field('kind', { type: 'select', options: [job().fields[1].options![1]] })
			]
		});
		const out = fieldsOf(permissiveThreadSchema(buildThreadSchema(job()), buildThreadSchema(next)));
		expect((out.properties as Record<string, unknown>).kind).toEqual({
			type: 'string',
			enum: ['part_time', 'full_time']
		});
	});

	it('a changed field type accepts both the old and the new type', () => {
		const next = job({
			fields: [field('company', { type: 'number', required: true }), job().fields[1]]
		});
		const out = fieldsOf(permissiveThreadSchema(buildThreadSchema(job()), buildThreadSchema(next)));
		expect((out.properties as Record<string, unknown>).company).toEqual({
			anyOf: [{ type: 'number' }, { type: 'string' }]
		});
		expect(out.required).toEqual(['company']);
	});

	it('a removed field keeps its stored rule, so re-adding it with another type stays safe', () => {
		const without = job({ fields: [job().fields[1]] });
		const out = permissiveThreadSchema(buildThreadSchema(job()), buildThreadSchema(without));
		expect((fieldsOf(out).properties as Record<string, unknown>).company).toEqual({
			type: 'string'
		});
		expect(fieldsOf(out).required).toBeUndefined();
	});

	it('loosening is exact: a select turned into text, a field no longer required', () => {
		const looser = job({ fields: [field('company'), field('kind', { type: 'text' })] });
		expect(permissiveThreadSchema(buildThreadSchema(job()), buildThreadSchema(looser))).toEqual(
			buildThreadSchema(looser)
		);
	});

	it('widening is stable: the same save twice changes nothing more', () => {
		const next = job({
			fields: [field('company', { type: 'number', required: true }), job().fields[1]]
		});
		const once = permissiveThreadSchema(buildThreadSchema(job()), buildThreadSchema(next));
		expect(permissiveThreadSchema(once, buildThreadSchema(next))).toEqual(once);
	});
});

describe('savePostType with existing threads of the type (review C-I2)', () => {
	function merge(stored: unknown, patch: unknown): unknown {
		const obj = (v: unknown): v is Record<string, unknown> =>
			!!v && typeof v === 'object' && !Array.isArray(v);
		if (!obj(patch)) return patch;
		const out: Record<string, unknown> = obj(stored) ? { ...stored } : {};
		for (const [k, v] of Object.entries(patch)) {
			if (v === null) delete out[k];
			else out[k] = obj(v) && obj(out[k]) ? merge(out[k], v) : v;
		}
		return out;
	}
	const sentBody = () => c.update.mock.calls.find(([rt]) => rt === 'schema')?.[3].payload.body;

	beforeEach(() => {
		c.getEntry.mockImplementation(async (rt: string) =>
			rt === 'schema'
				? { shortname: 'thread_job', payload: { body: buildThreadSchema(job()) } }
				: null
		);
		s.fetchSettings.mockResolvedValue({
			...settings(),
			post_types: [...settings().post_types, job()]
		});
	});

	it('stores the permissive schema, so staff can still pin and lock the old threads', async () => {
		c.query.mockResolvedValue({ records: [], total: 4 });
		const next = job({
			fields: [...job().fields, field('salary', { required: true, type: 'number' })]
		});
		await savePostType(next);
		const stored = merge(buildThreadSchema(job()), sentBody());
		expect(stored).toEqual(
			permissiveThreadSchema(buildThreadSchema(job()), buildThreadSchema(next))
		);
		expect(
			(stored as { properties: { fields: { required: string[] } } }).properties.fields.required
		).toEqual(['company']);
		// the definition itself (what the composer enforces) is saved as the admin wrote it
		const types = settingsWrites()[0][3].payload.body.post_types as PostType[];
		expect(types.find((p) => p.key === 'job')?.fields.at(-1)).toMatchObject({
			key: 'salary',
			required: true
		});
	});

	it('with no thread of the type left, the schema is rewritten exactly', async () => {
		c.query.mockResolvedValue({ records: [], total: 0 });
		const next = job({ fields: [...job().fields, field('salary', { required: true })] });
		await savePostType(next);
		expect(merge(buildThreadSchema(job()), sentBody())).toEqual(buildThreadSchema(next));
	});

	it('countThreadsOfType counts threads of thread_<key> anywhere under /c', async () => {
		c.query.mockResolvedValue({ records: [], total: 7 });
		expect(await countThreadsOfType('job')).toBe(7);
		expect(c.query).toHaveBeenCalledWith(
			expect.objectContaining({ subpath: '/c', filter_schema_names: ['thread_job'] })
		);
	});
});
