/**
 * Splits a page's cards between the two laptop columns (wide main + narrower side) so both columns
 * end about level instead of one running far below the other.
 *
 * Heights are rough estimates in px made on the server, so the layout is fixed before the page
 * reaches the browser (nothing jumps after load) and phones keep their own single-column order.
 */

export type Column = "main" | "side";

export type ColumnCard = {
  key: string;
  /** Estimated height in the narrow side column, px. */
  height: number;
  /** Estimated height in the wide main column (text wraps less there). Defaults to `height`. */
  mainHeight?: number;
  /** Always in this column. */
  pin?: Column;
  /** Where the card belongs by meaning; it leaves only when that evens the columns out noticeably. */
  prefer?: Column;
};

/** Gap between cards on laptops (Tailwind gap-5). */
export const COLUMN_GAP = 20;
/** How many px of unevenness a card must save to leave its preferred column. */
export const MOVE_COST = 120;
/** Above this many movable cards, stop searching and keep everyone where they prefer. */
const MAX_FREE = 12;

/** Column heights for a placement, gaps included. */
export function columnHeights(cards: ColumnCard[], place: Record<string, Column>): Record<Column, number> {
  const out = { main: 0, side: 0 };
  const count = { main: 0, side: 0 };
  for (const c of cards) {
    const col = place[c.key];
    out[col] += col === "main" ? (c.mainHeight ?? c.height) : c.height;
    count[col] += 1;
  }
  out.main += Math.max(0, count.main - 1) * COLUMN_GAP;
  out.side += Math.max(0, count.side - 1) * COLUMN_GAP;
  return out;
}

/**
 * Picks a column for every card: pinned ones stay put, the rest go where the two columns come out
 * most even, counting each card moved away from its preferred column as {@link MOVE_COST} px of
 * unevenness (so a near tie keeps cards where they belong and small changes don't reshuffle the page).
 */
export function balanceColumns(cards: ColumnCard[]): Record<string, Column> {
  const free = cards.filter((c) => !c.pin);
  const preferred = (c: ColumnCard): Column => c.pin ?? c.prefer ?? "side";
  const placement = (mask: number): Record<string, Column> => {
    const place: Record<string, Column> = {};
    for (const c of cards) place[c.key] = preferred(c);
    free.forEach((c, i) => {
      // A set bit moves the card to the other column from the one it prefers.
      if (mask & (1 << i)) place[c.key] = preferred(c) === "main" ? "side" : "main";
    });
    return place;
  };
  if (free.length === 0 || free.length > MAX_FREE) return placement(0);

  let best = { mask: 0, cost: Infinity, moved: 0 };
  for (let mask = 0; mask < 1 << free.length; mask++) {
    const h = columnHeights(cards, placement(mask));
    let moved = 0;
    for (let m = mask; m; m &= m - 1) moved += 1;
    const cost = Math.abs(h.main - h.side) + moved * MOVE_COST;
    // On a tie the placement that moves fewer cards wins, then the one found first.
    if (cost < best.cost - 0.5 || (Math.abs(cost - best.cost) <= 0.5 && moved < best.moved)) best = { mask, cost, moved };
  }
  return placement(best.mask);
}
