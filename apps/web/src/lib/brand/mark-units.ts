/**
 * The mark as outlines in its own units, in a 100 by 100 box (the drawing the app has had since
 * the "Second viewing" logo: two 40 by 60 posters, the second one just in front). The back poster
 * is a ring (its line, outlined), the front one has the cue dot cut right through, and `mono` is
 * the one-colour mark: one compound path with a 3.5 gap around the front poster.
 *
 * Generated from the favicon's drawing (`app/icon.svg`) with the kit's build; the files in
 * `public/brand` are the same shapes.
 */
export const MARK_UNITS = {
  back: 'M47,77.5c-6.904,0 -12.5,-5.596 -12.5,-12.5v-42c0,-6.904 5.596,-12.5 12.5,-12.5h22c6.904,0 12.5,5.596 12.5,12.5v42c0,6.904 -5.596,12.5 -12.5,12.5zM69,70.5c3.038,0 5.5,-2.462 5.5,-5.5v-42c0,-3.038 -2.462,-5.5 -5.5,-5.5h-22c-3.038,0 -5.5,2.462 -5.5,5.5v42c0,3.038 2.462,5.5 5.5,5.5z',
  front:
    'M31,86c-4.971,0 -9,-4.029 -9,-9v-42c0,-4.971 4.029,-9 9,-9h22c4.971,0 9,4.029 9,9v42c0,4.971 -4.029,9 -9,9zM52,41.2c2.32,0 4.2,-1.88 4.2,-4.2c0,-2.32 -1.88,-4.2 -4.2,-4.2c-2.32,0 -4.2,1.88 -4.2,4.2c0,2.32 1.88,4.2 4.2,4.2z',
  mono: 'M47,10.5h22c6.904,0 12.5,5.596 12.5,12.5v42c0,6.904 -5.596,12.5 -12.5,12.5h-3.51c0.007,-0.166 0.01,-0.333 0.01,-0.5v-6.5h3.5c3.038,0 5.5,-2.462 5.5,-5.5v-42c0,-3.038 -2.462,-5.5 -5.5,-5.5h-22c-2.869,0 -5.225,2.197 -5.478,5l-7.013,0c0.262,-6.672 5.754,-12 12.49,-12zM31,86c-4.971,0 -9,-4.029 -9,-9v-42c0,-4.971 4.029,-9 9,-9h22c4.971,0 9,4.029 9,9v42c0,4.971 -4.029,9 -9,9zM52,41.2c2.32,0 4.2,-1.88 4.2,-4.2c0,-2.32 -1.88,-4.2 -4.2,-4.2c-2.32,0 -4.2,1.88 -4.2,4.2c0,2.32 1.88,4.2 4.2,4.2z',
  /** Where the artwork lies in that box. */
  bounds: { x: 22, y: 10.5, width: 59.5, height: 75.5 },
} as const;
