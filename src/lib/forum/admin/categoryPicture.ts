import { getEntry, query, remove, upload } from '$lib/dmart/client';
import type { ResponseEntry } from '$lib/dmart/client';
import { mediaFile, mediaFileUrl } from '$lib/forum/attachments';
import { SUB } from '$lib/model/paths';

/** What the category editor does with a category's picture on save. */
export type PictureChange = { kind: 'keep' } | { kind: 'set'; file: File } | { kind: 'remove' };

/** The file picker's filter. SVG is refused: opened directly from dmart's origin it could run script. */
export const CATEGORY_PICTURE_ACCEPT = '.png,.jpg,.jpeg,.webp,.gif,.avif';

const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'];
const PICTURE_MAX_BYTES = 2 * 1024 * 1024;
/** The shortname of the media attachment that holds a category's picture. */
const PICTURE = 'picture';

/** The message key for why a file can't be a category picture, or null when it can. */
export function checkCategoryPicture(file: File): string | null {
	if (!PICTURE_TYPES.includes(file.type)) return 'customize.err_picture_type';
	if (file.size > PICTURE_MAX_BYTES) return 'customize.err_image_size';
	return null;
}

/** The address of every category's picture, by category key; categories without one are absent. */
export async function categoryPictures(): Promise<Map<string, string>> {
	const { records } = await query({
		subpath: SUB.categories,
		exact_subpath: true,
		filter_types: ['content'],
		filter_schema_names: ['category'],
		retrieve_attachments: true,
		limit: 1000
	});
	const pictures = new Map<string, string>();
	for (const record of records) {
		const file = mediaFile(record as unknown as ResponseEntry, PICTURE);
		const url = file ? mediaFileUrl(SUB.categories, record.shortname, file) : null;
		if (url) pictures.set(record.shortname, url);
	}
	return pictures;
}

/** The address of one category's picture (one entry read), or null when it has none. */
export async function categoryPicture(key: string): Promise<string | null> {
	const entry = await getEntry('content', SUB.categories, key, { attachments: true });
	const file = entry ? mediaFile(entry, PICTURE) : null;
	return file ? mediaFileUrl(SUB.categories, key, file) : null;
}

/** Saves or deletes the picture attachment of the category `key`. */
export async function applyCategoryPicture(key: string, change: PictureChange): Promise<void> {
	if (change.kind === 'keep') return;
	const subpath = `${SUB.categories}/${key}`;
	if (change.kind === 'remove') {
		await remove('media', subpath, PICTURE);
		return;
	}
	const refused = checkCategoryPicture(change.file);
	if (refused) throw new Error(refused);
	await upload('media', subpath, PICTURE, change.file, { is_active: true });
}
