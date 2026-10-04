/**
 * One look for a place in the side navigation and for its More button. On a phone the
 * navigation is a bar along the bottom (a glyph over a small label); from `md` it is a
 * rail down the left edge with glyphs only, and from `xl` the labels come back beside them.
 */
export const NAV_ITEM =
  'group relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-muted transition-colors hover:text-fg md:h-11 md:w-full md:flex-none md:flex-row md:justify-center md:gap-4 md:rounded-xl md:text-[15px] md:hover:bg-surface-2/70 xl:justify-start xl:px-3.5';

export const NAV_ITEM_ACTIVE = 'text-fg md:bg-surface-2';

export const NAV_GLYPH = 'size-6 shrink-0 transition-colors';

/** The label is read aloud but not drawn on the slim rail, where a tooltip names the place. */
export const NAV_LABEL = 'truncate md:max-xl:sr-only';

export const NAV_TOOLTIP =
  'pointer-events-none absolute left-full top-1/2 z-10 ml-3 hidden -translate-y-1/2 whitespace-nowrap rounded-lg bg-fg px-2.5 py-1.5 text-xs font-medium text-bg opacity-0 shadow-lg transition-opacity md:max-xl:block md:group-hover:opacity-100 md:group-focus-visible:opacity-100';
