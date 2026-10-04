export type Theme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'rewatch-theme';

/**
 * Inline script run before first paint: applies the stored theme, falling back to
 * the OS preference, so there is no flash of the wrong theme.
 */
export const themeInitScript = `(function(){try{var t=localStorage.getItem('${THEME_STORAGE_KEY}');if(t!=='light'&&t!=='dark'){t=matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'}document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme='dark'}})();`;
