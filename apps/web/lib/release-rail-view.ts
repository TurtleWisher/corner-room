/**
 * The home page's New releases rail (owner, 2026-12-06): a row of the newest releases that moves
 * by itself one release at a time, can be swiped, and has an arrow on each edge. Pure maths only;
 * the browser's own scrolling (with snap points) does the moving.
 */

/** How many of the newest releases the rail holds. */
export const RAIL_RELEASES = 12;
/** How long the rail rests on one place before it moves on by itself. */
export const RAIL_AUTO_MS = 4500;
/** Within this many pixels of an end counts as being at that end (sub-pixel scroll positions). */
const END_SLACK = 2;

/**
 * Where the rail scrolls to for one step in `dir` (1 forward, -1 back), from `pos`, with `max` the
 * furthest it can scroll and `step` one release's width plus the gap. It wraps round both ends:
 * forward from the end goes back to the start, back from the start goes to the end.
 */
export function railTarget(pos: number, max: number, step: number, dir: 1 | -1): number {
  if (max <= END_SLACK || step <= 0) return 0;
  if (dir === 1) {
    if (pos >= max - END_SLACK) return 0;
    return Math.min(max, Math.round(pos / step) * step + step);
  }
  if (pos <= END_SLACK) return max;
  return Math.max(0, Math.round(pos / step) * step - step);
}

export type RailHold = {
  /** The pointer is over the rail or a finger is on it. */
  pointer: boolean;
  /** Keyboard focus is inside the rail. */
  focus: boolean;
  /** The rail is out of the window, or the tab is in the background. */
  away: boolean;
  /** The person asked for less motion. */
  reduced: boolean;
  /** Everything already fits, so there is nowhere to move. */
  fits: boolean;
};

/** Whether the rail moves on by itself now: only when nothing holds it and it has rested long enough. */
export function shouldAdvance(now: number, lastMove: number, hold: RailHold, restMs: number = RAIL_AUTO_MS): boolean {
  if (hold.pointer || hold.focus || hold.away || hold.reduced || hold.fits) return false;
  return now - lastMove >= restMs;
}
