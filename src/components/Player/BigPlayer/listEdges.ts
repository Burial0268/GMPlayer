/** The end of a list over which it dissolves (`$foot` in ListFootFade), and the empty room below its
 * last row to clear it. */
export const FOOT = 72;
/** The same at its top, where no title covers what leaves (`list-head` in CommentRows). */
export const HEAD = 12;

/** Without `viewTimelines`: a box's mask, by where the list's top is in it (px) and its height. */
export const edgeMask = (top: number, height: number) =>
  `linear-gradient(transparent ${top}px, #000 ${top + HEAD}px, #000 ${top + height - FOOT}px, transparent ${top + height}px)`;
