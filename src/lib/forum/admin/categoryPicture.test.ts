import { beforeEach, describe, expect, it, vi } from 'vitest';

const c = vi.hoisted(() => ({
	query: vi.fn(),
	getEntry: vi.fn(),
	upload: vi.fn(),
	remove: vi.fn()
}));

vi.mock('$lib/dmart/client', () => ({
	...c,
	payloadUrl: (rt: string, subpath: string, shortname: string, ext: string) =>
		`http://dmart/managed/payload/${rt}/space/${subpath.replace(/^\/+|\/+$/g, '')}/${shortname}.${ext}`
}));

import {
	applyCategoryPicture,
	categoryPicture,
	categoryPictures,
	checkCategoryPicture
} from './categoryPicture';

const file = (type: string, bytes = 10, name = 'p') =>
	new File([new Uint8Array(bytes)], name, { type });
const MB = 1024 * 1024;

beforeEach(() => {
	vi.resetAllMocks();
	c.query.mockResolvedValue({
		total: 3,
		records: [
			{
				shortname: 'cooking',
				attachments: {
					media: [
						{
							shortname: 'picture',
							attributes: { payload: { body: 'picture.png', checksum: 'abc123' } }
						}
					]
				}
			},
			{ shortname: 'news', attachments: {} },
			{
				shortname: 'misc',
				attachments: {
					media: [{ shortname: 'other', attributes: { payload: { body: 'other.png' } } }]
				}
			}
		]
	});
});

describe('checkCategoryPicture', () => {
	it.each(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'])('accepts %s', (t) =>
		expect(checkCategoryPicture(file(t))).toBeNull()
	);
	it('accepts exactly 2 MB', () =>
		expect(checkCategoryPicture(file('image/png', 2 * MB))).toBeNull());
	it('refuses over 2 MB', () =>
		expect(checkCategoryPicture(file('image/png', 2 * MB + 1))).toBe('customize.err_image_size'));
	it.each(['image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon', 'text/plain', ''])(
		'refuses %s',
		(t) => expect(checkCategoryPicture(file(t))).toBe('customize.err_picture_type')
	);
});

describe('categoryPictures', () => {
	it('maps each category with a picture attachment to its address, and skips the others', async () => {
		const map = await categoryPictures();
		expect([...map.keys()]).toEqual(['cooking']);
		expect(map.get('cooking')).toContain('/payload/media/');
		expect(map.get('cooking')).toContain('categories/cooking/picture.png?v=abc123');
	});
	it('asks dmart for the category entries with their attachments', async () => {
		await categoryPictures();
		expect(c.query).toHaveBeenCalledWith(
			expect.objectContaining({
				subpath: '/categories',
				exact_subpath: true,
				filter_schema_names: ['category'],
				retrieve_attachments: true
			})
		);
	});
});

describe('categoryPicture', () => {
	it('reads only that category, with its attachments, and gives its picture address', async () => {
		c.getEntry.mockResolvedValue({
			shortname: 'cooking',
			attachments: {
				media: [
					{
						shortname: 'picture',
						attributes: { payload: { body: 'picture.png', checksum: 'abc123' } }
					}
				]
			}
		});
		const url = await categoryPicture('cooking');
		expect(url).toContain('categories/cooking/picture.png?v=abc123');
		expect(c.getEntry).toHaveBeenCalledWith('content', '/categories', 'cooking', {
			attachments: true
		});
		expect(c.query).not.toHaveBeenCalled();
	});
	it('is null for a category without a picture, or one that is gone', async () => {
		c.getEntry.mockResolvedValueOnce({ shortname: 'news', attachments: {} });
		expect(await categoryPicture('news')).toBeNull();
		c.getEntry.mockResolvedValueOnce(null);
		expect(await categoryPicture('gone')).toBeNull();
	});
});

describe('applyCategoryPicture', () => {
	it('uploads a set picture as the picture attachment', async () => {
		const f = file('image/png');
		await applyCategoryPicture('cooking', { kind: 'set', file: f });
		expect(c.upload).toHaveBeenCalledWith('media', '/categories/cooking', 'picture', f, {
			is_active: true
		});
	});
	it('deletes a removed picture', async () => {
		await applyCategoryPicture('cooking', { kind: 'remove' });
		expect(c.remove).toHaveBeenCalledWith('media', '/categories/cooking', 'picture');
	});
	it('does nothing to keep', async () => {
		await applyCategoryPicture('cooking', { kind: 'keep' });
		expect(c.upload).not.toHaveBeenCalled();
		expect(c.remove).not.toHaveBeenCalled();
	});
	it('refuses a bad file without uploading', async () => {
		await expect(
			applyCategoryPicture('cooking', { kind: 'set', file: file('image/svg+xml') })
		).rejects.toThrow('customize.err_picture_type');
		expect(c.upload).not.toHaveBeenCalled();
	});
});
