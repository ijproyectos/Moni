/**
 * Where the hat sits on each mascot picture, as fractions of the picture's own box (measured on the drawings): the brim
 * rests on the head, between the ears. The full-body fortune cat (moni-gato-fortuna*, MoniCatLive) has a small head high in
 * the box, so its hat pokes out above the top edge.
 */
export const HAT_PLACEMENT = {
  /** Full-body fortune cat (moni-gato-fortuna-animado.svg and MoniCatLive). */
  fortuneCat: 'left-[33.5%] top-[-8.5%] w-[35%]',
  /** A head-only expression (expresion_*.svg) inside a round avatar with a thin border and padding (assistant header). */
  framedHead: 'left-[37%] top-[21%] w-[25%]',
  /** A character picture (personaje_*.svg) inside a round avatar with a thick border and padding (welcome screen). */
  framedCharacter: 'left-[37%] top-[16%] w-[24%]',
  /** A head-only expression (expresion_*.svg) shown bare (no frame) in a square box with `object-contain` (guided tour card). */
  squareHead: 'left-[36%] top-[14%] w-[26%]',
  /** The splash cat (features/splash gato-cuerpo.svg, 930x960): the hat pokes out above the box, brim between the ears. */
  splashCat: 'left-[31%] top-[-6%] w-[26%]',
} as const
