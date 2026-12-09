/**
 * Where the hat sits on each mascot picture, as fractions of the picture's own box (measured on the drawings): the brim
 * rests on the head, between the ears. The full-body fortune cat (moni-gato-fortuna*, MoniCatLive) has a small head high in
 * the box, so its hat pokes out above the top edge.
 */
export const HAT_PLACEMENT = {
  /** Full-body fortune cat (moni-gato-fortuna-animado.svg and MoniCatLive). */
  fortuneCat: 'left-[27%] top-[-17%] w-[48%]',
  /** A head-only expression (expresion_*.svg) inside a round avatar with a thin border and padding (assistant header). */
  framedHead: 'left-[32%] top-[13%] w-[35%]',
  /** A character picture (personaje_*.svg) inside a round avatar with a thick border and padding (welcome screen). */
  framedCharacter: 'left-[32%] top-[11%] w-[34%]',
  /** A head-only expression (expresion_*.svg) shown bare (no frame) in a square box with `object-contain` (guided tour card). */
  squareHead: 'left-[31%] top-[6%] w-[36%]',
  /** The splash cat (features/splash gato-cuerpo.svg, 930x960): the hat pokes out above the box, brim between the ears. */
  splashCat: 'left-[26%] top-[-8%] w-[36%]',
} as const
