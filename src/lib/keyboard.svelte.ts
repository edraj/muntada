export type ShortcutAction =
	'next' | 'prev' | 'open' | 'back' | 'reply' | 'quote' | 'new' | 'follow' | 'search' | 'help';

/**
 * Keys are logical (`e.key`), so the map is identical in LTR and RTL. On a non-Latin layout the
 * physical key decides (CODEMAP).
 */
export const KEYMAP: Readonly<Record<string, ShortcutAction>> = {
	j: 'next',
	k: 'prev',
	o: 'open',
	Enter: 'open',
	Escape: 'back',
	r: 'reply',
	q: 'quote',
	n: 'new',
	f: 'follow',
	'/': 'search',
	'?': 'help'
};

/**
 * The physical keys of the mapped characters (`e.code`, layout-independent). A non-Latin layout
 * (Arabic: j types ت, / types ظ, ? types ؟) still reaches the shortcuts through them.
 */
const CODEMAP: Readonly<Record<string, string>> = {
	KeyJ: 'j',
	KeyK: 'k',
	KeyO: 'o',
	KeyR: 'r',
	KeyQ: 'q',
	KeyN: 'n',
	KeyF: 'f',
	Slash: '/',
	Enter: 'Enter',
	NumpadEnter: 'Enter',
	Escape: 'Escape'
};

/** Printable ASCII: what a Latin layout types. Such a key is taken as typed, never by code. */
const ASCII = /^[\x20-\x7e]$/;

/** The keymap key an event stands for: the typed character, else its physical key. */
function keyOf(e: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey'>): string | null {
	if (Object.hasOwn(KEYMAP, e.key)) return e.key;
	if (ASCII.test(e.key)) return null;
	const k = e.code ? CODEMAP[e.code] : undefined;
	if (!k) return null;
	return k === '/' && e.shiftKey ? '?' : k;
}

/** Shared by the overlay: open/closed state of the shortcuts help dialog. */
export const shortcutHelp = $state({ open: false });

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
/** Widgets that use these keys themselves (or a modal): shortcuts stay out of them. */
const OWN_KEYS =
	'[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="combobox"]';
const NATIVE_ACTIVATION = 'button, a[href], summary, [role="button"], [role="link"]';

export function actionFor(
	e: Pick<
		KeyboardEvent,
		'key' | 'code' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey' | 'isComposing' | 'target'
	>
): ShortcutAction | null {
	if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return null;
	const key = keyOf(e);
	if (key === null) return null;
	const t = e.target;
	if (t instanceof Element) {
		if (t.closest(EDITABLE) || t.closest(OWN_KEYS)) return null;
		if (key === 'Enter' && t.closest(NATIVE_ACTIVATION)) return null;
	}
	return KEYMAP[key];
}

type Handlers = Partial<Record<ShortcutAction, () => void>>;

const stack: Handlers[] = [];

function onKeydown(e: KeyboardEvent) {
	if (e.defaultPrevented) return;
	const action = actionFor(e);
	if (!action) return;
	for (let i = stack.length - 1; i >= 0; i--) {
		const handler = stack[i][action];
		if (handler) {
			e.preventDefault();
			handler();
			return;
		}
	}
}

/** Registers handlers; later registrations shadow earlier ones per action. Returns cleanup. */
export function useShortcuts(handlers: Handlers): () => void {
	const entry = { ...handlers };
	if (stack.length === 0) window.addEventListener('keydown', onKeydown);
	stack.push(entry);
	return () => {
		const i = stack.indexOf(entry);
		if (i >= 0) stack.splice(i, 1);
		if (stack.length === 0) window.removeEventListener('keydown', onKeydown);
	};
}
