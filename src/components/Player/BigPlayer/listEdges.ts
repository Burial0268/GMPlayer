/** The end of a list over which it dissolves (as in ListEdgeFade), and the empty room below its last
 * row to clear it. */
export const FOOT = 72;
/** The same at its top. */
export const HEAD = 12;

/** Without `viewTimelines`: a box's mask, by where the list's top and bottom are in it (px). */
export const edgeMask = (top: number, bottom: number, head = HEAD) =>
  `linear-gradient(transparent ${top}px, #000 ${top + head}px, #000 ${bottom - FOOT}px, transparent ${bottom}px)`;
