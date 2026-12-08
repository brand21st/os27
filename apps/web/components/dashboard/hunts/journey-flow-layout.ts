/** Pure layout and connector helpers for the journey flow view. */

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

/** Node id of the checkpoint at `index`. */
export const cpId = (index: number) => `cp-${index}`;

/** Checkpoint index from a node id, or null for start/finish/unknown ids. */
export function cpIndex(id: string): number | null {
  const m = /^cp-(\d+)$/.exec(id);
  return m ? Number(m[1]) : null;
}

/**
 * New order after the organiser draws a connector `source → target` on a route with
 * `count` checkpoints. Returns the old index for each new position, or null when the
 * connector is not allowed or changes nothing.
 *
 * - start → checkpoint: that checkpoint becomes the first stop
 * - checkpoint → finish: that checkpoint becomes the last stop
 * - checkpoint A → checkpoint B: B moves to straight after A
 */
export function orderAfterConnect(count: number, source: string, target: string): number[] | null {
  if (source === target || target === "start" || source === "finish") return null;
  const from = source === "start" ? -1 : cpIndex(source);
  const to = target === "finish" ? count : cpIndex(target);
  if (from === null || to === null || from >= count || to > count) return null;
  if (target !== "finish" && to >= count) return null;
  if (source === "start" && target === "finish") return null;

  const order = Array.from({ length: count }, (_, i) => i);
  let next: number[];
  if (target === "finish") {
    next = [...order.filter((i) => i !== from), from];
  } else {
    const rest = order.filter((i) => i !== to);
    const at = from === -1 ? 0 : rest.indexOf(from) + 1;
    next = [...rest.slice(0, at), to, ...rest.slice(at)];
  }
  return next.some((old, i) => old !== i) ? next : null;
}

/**
 * Carry hand-placed positions over to new indexes. `oldIndexFor[i]` is where checkpoint
 * `i` used to be, or undefined for a new checkpoint.
 */
export function remapPositions(
  positions: Record<number, XY>,
  oldIndexFor: (number | undefined)[],
): Record<number, XY> {
  const out: Record<number, XY> = {};
  oldIndexFor.forEach((old, i) => {
    const p = old === undefined ? undefined : positions[old];
    if (p) out[i] = p;
  });
  return out;
}

/** Old index for each new position after inserting one item at `at`. */
export const indexesAfterInsert = (count: number, at: number): (number | undefined)[] =>
  Array.from({ length: count + 1 }, (_, i) => (i < at ? i : i === at ? undefined : i - 1));

/** Old index for each remaining position after removing `removed`. */
export const indexesAfterRemove = (count: number, removed: Set<number>): number[] =>
  Array.from({ length: count }, (_, i) => i).filter((i) => !removed.has(i));
