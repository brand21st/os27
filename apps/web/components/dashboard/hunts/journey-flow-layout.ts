/** Pure layout helpers for the journey flow view. */

export const ROW_GAP = 120;
const ZIG = 140;

type XY = { x: number; y: number };

/** Start on top, checkpoints in a gentle zig-zag, finish at the bottom. */
export function journeyLayout(count: number): { start: XY; checkpoints: XY[]; finish: XY } {
  const checkpoints = Array.from({ length: count }, (_, i) => ({
    x: i % 2 === 0 ? 0 : ZIG,
    y: (i + 1) * ROW_GAP,
  }));
  return {
    start: { x: ZIG / 2, y: 0 },
    checkpoints,
    finish: { x: ZIG / 2, y: (count + 1) * ROW_GAP },
  };
}

/**
 * New order after a drag: original indexes sorted by their vertical position.
 * Ties keep the original order.
 */
export function flowOrderFromPositions(ys: number[]): number[] {
  return ys
    .map((y, i) => ({ y, i }))
    .sort((a, b) => a.y - b.y || a.i - b.i)
    .map((p) => p.i);
}
