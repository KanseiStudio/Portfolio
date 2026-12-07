/** Colori di categoria della dashboard costi (prototipo approvato): rosso Kansei, nero, due grigi. */
export const COST_RED = "#e30613"
export function catColor(i: number) {
  return ["#e30613", "#0b0b0b", "#8a8782", "#c9c5bf"][Math.min(Math.max(i, 0), 3)]
}
