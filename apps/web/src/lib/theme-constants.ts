/**
 * Theme constants shared by the server-rendered document and the client store.
 *
 * Deliberately not a client module: `layout.tsx` is a server component and
 * inlines the script below into <head>, so this file must stay free of hooks
 * and client-only imports.
 */

export const THEME_STORAGE_KEY = "fincrew.theme";

/**
 * Runs before React hydrates, so the first painted frame is already in the
 * right theme. Kept tiny and dependency-free.
 */
export const THEME_INIT_SCRIPT = `
(function () {
  try {
    var stored = localStorage.getItem('${THEME_STORAGE_KEY}');
    var dark = stored === 'dark' ||
      ((!stored || stored === 'system') &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    var root = document.documentElement;
    if (dark) root.classList.add('dark');
    root.style.colorScheme = dark ? 'dark' : 'light';
  } catch (error) {
    /* Storage blocked: fall back to the light default. */
  }
})();
`;
