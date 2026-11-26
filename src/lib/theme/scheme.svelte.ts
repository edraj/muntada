export type ColorScheme = 'light' | 'dark' | 'system';

/** Reactive view of the color scheme: `mode` is the choice, `dark` what is applied. */
export const scheme = $state<{ mode: ColorScheme; dark: boolean }>({ mode: 'system', dark: false });
