/**
 * The languages fenced code is coloured in: highlight.js's name for each, with the other names
 * authors write after the fence (```js). Kept here, outside the lazy highlighter, so a post decides
 * whether it needs the highlighter without loading it.
 */
const NAMES: Readonly<Record<string, readonly string[]>> = {
	javascript: ['js', 'jsx', 'mjs', 'cjs'],
	typescript: ['ts', 'tsx', 'mts', 'cts'],
	python: ['py'],
	// a `shell` fence is usually a script, not a session with prompts (highlight.js's `shell`)
	bash: ['sh', 'zsh', 'shell'],
	shell: ['console', 'shellsession'],
	json: ['jsonc', 'json5'],
	xml: ['html', 'xhtml', 'svg', 'xsd', 'xsl', 'plist', 'rss', 'atom'],
	css: [],
	sql: [],
	java: [],
	c: ['h'],
	cpp: ['c++', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'h++'],
	csharp: ['cs', 'c#'],
	go: ['golang'],
	rust: ['rs'],
	php: [],
	yaml: ['yml'],
	markdown: ['md'],
	diff: ['patch'],
	kotlin: ['kt', 'kts'],
	dart: []
};

/** highlight.js's language names, as the highlighter registers them. */
export const CODE_LANGUAGES = Object.keys(NAMES);

/** Each name an author writes → highlight.js's name; the first entry naming it wins (`shell`). */
const BY_NAME = new Map<string, string>();
for (const [name, aliases] of Object.entries(NAMES))
	for (const a of [name, ...aliases]) if (!BY_NAME.has(a)) BY_NAME.set(a, name);

/** highlight.js's name for a fence's language (any case), or null when it is not coloured. */
export function codeLanguage(lang: string | null | undefined): string | null {
	return (lang && BY_NAME.get(lang.toLowerCase())) || null;
}
