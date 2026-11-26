/**
 * The payload types a member's grants let it store: JSON records, pictures, and the files the
 * attachments feature takes (PDF, plain text, audio, `video` for WebM voice notes, `binary` for
 * Office, OpenDocument, ZIP and m4a). Never `html`, `markdown`, `image_svg`, `python` or a data
 * format: the app never uploads them, and dmart would keep them under the forum's own origin.
 * dmart judges the value only when a request carries a payload (verified on 1.8.2: an HTML or SVG
 * upload, and an update turning a member's picture into HTML, are refused; pictures, PDF, DOCX,
 * text, WebM, reactions, poll votes and own edits pass). Defence in depth: dmart 1.8.2 already
 * serves HTML and SVG as downloads with `nosniff` and a sandboxing CSP.
 */
export const MEMBER_PAYLOAD_TYPES = [
	'json',
	'image',
	'image_jpeg',
	'image_png',
	'image_gif',
	'image_webp',
	'pdf',
	'audio',
	'video',
	'text',
	'binary'
] as const;
