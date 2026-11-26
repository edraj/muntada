/** Pure Markdown text edits for the editor: no DOM, no Svelte. */

export interface Sel {
	text: string;
	start: number;
	end: number;
}

/** Replace `text[from..to)` with `insert`, then select `[selStart, selEnd]` in the new text. */
export interface TextEdit {
	from: number;
	to: number;
	insert: string;
	selStart: number;
	selEnd: number;
}

export function applyEdit(text: string, e: TextEdit): string {
	return text.slice(0, e.from) + e.insert + text.slice(e.to);
}

const URL_RE = /^https?:\/\/\S+$/i;

// --- inline marks ---------------------------------------------------------

export type WrapMark = '**' | '_' | '~~' | '`' | '||';

export function toggleWrap(s: Sel, mark: WrapMark): TextEdit {
	const { text, start, end } = s;
	const m = mark.length;
	const selected = text.slice(start, end);
	if (text.slice(start - m, start) === mark && text.slice(end, end + m) === mark && start >= m) {
		return {
			from: start - m,
			to: end + m,
			insert: selected,
			selStart: start - m,
			selEnd: start - m + selected.length
		};
	}
	if (selected.length >= 2 * m && selected.startsWith(mark) && selected.endsWith(mark)) {
		const inner = selected.slice(m, selected.length - m);
		return { from: start, to: end, insert: inner, selStart: start, selEnd: start + inner.length };
	}
	return {
		from: start,
		to: end,
		insert: mark + selected + mark,
		selStart: start + m,
		selEnd: start + m + selected.length
	};
}

export function codeEdit(s: Sel): TextEdit {
	const selected = s.text.slice(s.start, s.end);
	if (!selected.includes('\n')) return toggleWrap(s, '`');
	return {
		from: s.start,
		to: s.end,
		insert: '```\n' + selected + '\n```',
		selStart: s.start + 4,
		selEnd: s.start + 4 + selected.length
	};
}

export function linkEdit(s: Sel): TextEdit {
	const { start, end } = s;
	const selected = s.text.slice(start, end);
	if (URL_RE.test(selected)) {
		return {
			from: start,
			to: end,
			insert: `[${selected}](${selected})`,
			selStart: start + 1,
			selEnd: start + 1 + selected.length
		};
	}
	const insert = `[${selected}](https://)`;
	if (!selected) return { from: start, to: end, insert, selStart: start + 1, selEnd: start + 1 };
	const urlAt = start + selected.length + 3;
	return { from: start, to: end, insert, selStart: urlAt, selEnd: urlAt + 'https://'.length };
}

// --- line edits -----------------------------------------------------------

/** Offset where the line containing `offset` begins. */
function lineStartOf(text: string, offset: number): number {
	return offset === 0 ? 0 : text.lastIndexOf('\n', offset - 1) + 1;
}

/** Rewrites every line the selection touches (the caret's line when collapsed). */
function mapLines(s: Sel, transform: (lines: string[]) => string[]): TextEdit {
	const { text, start, end } = s;
	const lineStart = lineStartOf(text, start);
	// A selection ending right after a newline does not touch the next line.
	const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
	const nl = text.indexOf('\n', last);
	const lineEnd = nl === -1 ? text.length : nl;
	const lines = text.slice(lineStart, lineEnd).split('\n');
	const next = transform(lines);
	const insert = next.join('\n');
	if (start === end) {
		const caret = Math.max(lineStart, start + next[0].length - lines[0].length);
		return { from: lineStart, to: lineEnd, insert, selStart: caret, selEnd: caret };
	}
	return {
		from: lineStart,
		to: lineEnd,
		insert,
		selStart: lineStart,
		selEnd: lineStart + insert.length
	};
}

export type LineKind = 'quote' | 'bullet' | 'numbered';

const LINE_MARKER: Record<LineKind, RegExp> = {
	quote: /^(\s*)> ?/,
	bullet: /^(\s*)[-*+] /,
	numbered: /^(\s*)\d+[.)] /
};

const isBlank = (line: string): boolean => line.trim() === '';

export function toggleLines(s: Sel, kind: LineKind): TextEdit {
	const own = LINE_MARKER[kind];
	const isList = kind !== 'quote';
	return mapLines(s, (lines) => {
		const targets = lines.filter((l) => !isList || !isBlank(l));
		const checked = targets.length ? targets : lines;
		if (checked.every((l) => own.test(l))) return lines.map((l) => l.replace(own, '$1'));

		let n = 0;
		return lines.map((line) => {
			if (isList && isBlank(line)) return line;
			if (kind === 'quote') {
				if (own.test(line)) return line;
				return isBlank(line) ? line.replace(/^\s*/, '') + '>' : '> ' + line;
			}
			const other = LINE_MARKER[kind === 'bullet' ? 'numbered' : 'bullet'];
			const bare = line.replace(own, '$1').replace(other, '$1');
			const indent = /^\s*/.exec(bare)![0];
			const marker = kind === 'bullet' ? '- ' : `${++n}. `;
			return indent + marker + bare.slice(indent.length);
		});
	});
}

export function toggleHeading(s: Sel, level: 2 | 3 | 4): TextEdit {
	const marker = '#'.repeat(level) + ' ';
	return mapLines(s, (lines) => {
		const nonBlank = lines.filter((l) => !isBlank(l));
		if (
			nonBlank.length &&
			nonBlank.every((l) => l.startsWith(marker) && !l.startsWith(marker + '#'))
		)
			return lines.map((l) => l.slice(isBlank(l) ? 0 : marker.length));
		return lines.map((l) => (isBlank(l) ? l : marker + l.replace(/^#{1,6} +/, '')));
	});
}

// --- blocks ---------------------------------------------------------------

export const DIVIDER = '---';

/** Puts `block` in its own paragraph; `select` holds offsets inside `block`. */
export function insertBlock(s: Sel, block: string, select?: [number, number]): TextEdit {
	const before = s.text.slice(0, s.start);
	const after = s.text.slice(s.end);
	const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
	const trail = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
	const insert = lead + block + trail;
	const caret = s.start + insert.length;
	const base = s.start + lead.length;
	return {
		from: s.start,
		to: s.end,
		insert,
		selStart: select ? base + select[0] : caret,
		selEnd: select ? base + select[1] : caret
	};
}

export function tableBlock(
	col1: string,
	col2: string
): { block: string; select: [number, number] } {
	return {
		block: `| ${col1} | ${col2} |\n| :--- | :--- |\n|  |  |`,
		select: [2, 2 + col1.length]
	};
}

export function detailsBlock(
	summary: string,
	body: string
): { block: string; select: [number, number] } {
	const head = '<details>\n<summary>';
	return {
		block: `${head}${summary}</summary>\n\n${body}\n\n</details>`,
		select: [head.length, head.length + summary.length]
	};
}

/**
 * A formula. A selection on one line becomes inline math, `$selection$` (without the spaces at its
 * ends: a `$` next to a space opens or closes nothing); otherwise a `$$` block on its own lines,
 * holding the selection, or `sample` selected to type over.
 */
export function formulaEdit(s: Sel, sample: string): TextEdit {
	const selected = s.text.slice(s.start, s.end);
	const tex = selected.trim();
	if (tex && !selected.includes('\n')) {
		const from = s.start + (selected.length - selected.trimStart().length);
		const to = from + tex.length;
		return { from, to, insert: `$${tex}$`, selStart: from + 1, selEnd: to + 1 };
	}
	const body = tex || sample;
	return insertBlock(s, `$$\n${body}\n$$`, [3, 3 + body.length]);
}

const FENCE = '```';

/** A ```mermaid fence holding a two-step flowchart, its lines selected to type over. */
export function diagramBlock(
	start: string,
	end: string
): { block: string; select: [number, number] } {
	const head = `${FENCE}mermaid\n`;
	const body = `flowchart LR\n  A[${start}] --> B[${end}]`;
	return { block: `${head}${body}\n${FENCE}`, select: [head.length, head.length + body.length] };
}

// --- Enter in lists -------------------------------------------------------

const LIST_ITEM_RE = /^(\s*)(>[ ]?|[-*+] \[[ xX]\] |[-*+] |(\d+)([.)]) )/;

/** Continues the list or quote on the caret's line; null leaves Enter to the browser. */
export function continueList(s: Sel): TextEdit | null {
	if (s.start !== s.end) return null;
	const { text, start } = s;
	const lineStart = lineStartOf(text, start);
	const nl = text.indexOf('\n', start);
	const lineEnd = nl === -1 ? text.length : nl;
	const line = text.slice(lineStart, lineEnd);
	const m = LIST_ITEM_RE.exec(line);
	if (!m) return null;
	const [head, indent, marker, num, delim] = m;
	if (start < lineStart + head.length) return null;

	if (isBlank(line.slice(head.length))) {
		// a blank line after the text keeps a paragraph break, or the next paragraph would be
		// pulled into the item (lazy continuation)
		const prevStart = lineStart > 0 ? lineStartOf(text, lineStart - 1) : -1;
		const afterText = prevStart >= 0 && !isBlank(text.slice(prevStart, lineStart - 1));
		const insert = afterText ? '\n' : '';
		const caret = lineStart + insert.length;
		return { from: lineStart, to: lineEnd, insert, selStart: caret, selEnd: caret };
	}

	const next =
		num !== undefined
			? `${Number(num) + 1}${delim} `
			: marker.startsWith('>')
				? '> '
				: marker.replace(/\[[ xX]\]/, '[ ]');
	const insert = '\n' + indent + next;
	const caret = start + insert.length;
	return { from: start, to: start, insert, selStart: caret, selEnd: caret };
}

// --- paste ----------------------------------------------------------------

/** Turns selected words into a link when a lone URL is pasted over them. */
export function pasteLink(s: Sel, pasted: string): TextEdit | null {
	const url = pasted.trim();
	if (!URL_RE.test(url) || s.start === s.end) return null;
	const selected = s.text.slice(s.start, s.end);
	if (selected.includes('\n') || isBlank(selected) || URL_RE.test(selected.trim())) return null;
	const insert = `[${selected}](${url})`;
	const caret = s.start + insert.length;
	return { from: s.start, to: s.end, insert, selStart: caret, selEnd: caret };
}

// --- shortcuts ------------------------------------------------------------

export type ShortcutAction =
	'bold' | 'italic' | 'link' | 'code' | 'strike' | 'numbered' | 'bullet' | 'quote';

export type ToolAction =
	| ShortcutAction
	| 'spoiler'
	| 'heading2'
	| 'heading3'
	| 'heading4'
	| 'table'
	| 'divider'
	| 'details'
	| 'formula'
	| 'diagram';

const SHORTCUTS: Record<ShortcutAction, { code: string; key: string; shift: boolean }> = {
	bold: { code: 'KeyB', key: 'B', shift: false },
	italic: { code: 'KeyI', key: 'I', shift: false },
	link: { code: 'KeyK', key: 'K', shift: false },
	code: { code: 'KeyE', key: 'E', shift: false },
	strike: { code: 'KeyX', key: 'X', shift: true },
	numbered: { code: 'Digit7', key: '7', shift: true },
	bullet: { code: 'Digit8', key: '8', shift: true },
	quote: { code: 'Period', key: '.', shift: true }
};

/** Whether a toolbar action has a keyboard shortcut (its button names the keys). */
export function hasShortcut(action: ToolAction): action is ShortcutAction {
	return Object.hasOwn(SHORTCUTS, action);
}

export function shortcutFor(
	e: {
		code: string;
		key: string;
		ctrlKey: boolean;
		metaKey: boolean;
		shiftKey: boolean;
		altKey: boolean;
	},
	mac: boolean
): ShortcutAction | null {
	const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
	if (e.altKey || !mod) return null;
	const latin = /^[a-zA-Z]$/.test(e.key);
	const hit = (Object.keys(SHORTCUTS) as ShortcutAction[]).find((a) => {
		const sc = SHORTCUTS[a];
		if (sc.shift !== e.shiftKey || sc.code !== e.code) return false;
		if (!sc.code.startsWith('Key')) return !(sc.code === 'Period' && latin);
		// a typed ASCII letter decides (Dvorak, Colemak); other layouts fall back to the code
		return latin ? e.key.toLowerCase() === sc.key.toLowerCase() : true;
	});
	return hit ?? null;
}

export function keysLabel(action: ShortcutAction, mac: boolean): string {
	const { key, shift } = SHORTCUTS[action];
	return mac ? `⌘${shift ? '⇧' : ''}${key}` : `Ctrl+${shift ? 'Shift+' : ''}${key}`;
}

export function ariaKeys(action: ShortcutAction, mac: boolean): string {
	const { key, shift } = SHORTCUTS[action];
	return `${mac ? 'Meta' : 'Control'}+${shift ? 'Shift+' : ''}${key}`;
}
