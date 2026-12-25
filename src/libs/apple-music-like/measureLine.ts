import type { DomLyricPlayer, HasElement } from "@applemusic-like-lyrics/core";
import type { LyricShareOrigin } from "@/composables/useLyricShare";
import type { AMLLLine } from "@/utils/LyricsProcessor";

// The DOM player's lines are LyricLineEl, which AMLL does not export.
export const lineElement = (line: unknown) => (line as HasElement).getElement();

// How AMLL is drawing the line right now. Its focus scaling shows in the rect
// but not in the styles, so the type is scaled by the same factor.
// AMLL stacks lines by their group wrapper (the parent), whose vertical padding
// is the gap between lines; the line's own is cancelled by an equal negative
// margin. So the box handed over is the line's horizontally and the wrapper's
// vertically, or the share list's lines sit closer than AMLL's.
export function measureLine(el: HTMLElement): LyricShareOrigin {
  const line = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  const group = getComputedStyle(el.parentElement ?? el);
  const scale = line.width / el.offsetWidth || 1;
  const px = (from: CSSStyleDeclaration, side: string) =>
    Number.parseFloat(from[`padding${side}` as "paddingTop"]) * scale;
  const top = px(group, "Top");
  const bottom = px(group, "Bottom");
  const textTop = line.top + px(style, "Top");
  const textHeight = line.height - px(style, "Top") - px(style, "Bottom");
  return {
    rect: new DOMRect(line.left, textTop - top, line.width, textHeight + top + bottom),
    fontSize: Number.parseFloat(style.fontSize) * scale,
    padding: `${top}px ${px(style, "Right")}px ${bottom}px ${px(style, "Left")}px`,
  };
}

const isOnScreen = (el: HTMLElement) => {
  if (!el.isConnected || el.offsetWidth <= 0) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
};

/** Where a line of `lines` is in the view, or how one like it is drawn if it is out of sight. */
export function measureLiveLine(
  player: DomLyricPlayer | undefined,
  lines: AMLLLine[],
  rawLineIndex: number,
): LyricShareOrigin | null {
  const groups = player?.currentLyricGroups;
  if (!groups?.length) return null;

  // Map raw AMLLLine index (which includes isBG rows) to AMLL's main-line group index.
  const usableIndex = lines.reduce(
    (count, line, i) => (i <= rawLineIndex && !line.isBG ? count + 1 : count),
    -1,
  );
  const clamped = Math.max(0, Math.min(usableIndex, groups.length - 1));
  const preferred = lineElement(groups[clamped].mainLine);
  if (isOnScreen(preferred)) return measureLine(preferred);

  // If the original line scrolled out of AMLL's rendered viewport, read horizontal bounds,
  // fontSize, and padding from the on-screen line nearest viewport centre.
  const midY = window.innerHeight / 2;
  let nearest: HTMLElement | null = null;
  let nearestDistance = Infinity;
  for (const group of groups) {
    const el = lineElement(group.mainLine);
    if (!isOnScreen(el)) continue;
    const rect = el.getBoundingClientRect();
    const distance = Math.abs((rect.top + rect.bottom) / 2 - midY);
    if (distance >= nearestDistance) continue;
    nearestDistance = distance;
    nearest = el;
  }
  if (nearest) return measureLine(nearest);
  return preferred.isConnected && preferred.offsetWidth > 0 ? measureLine(preferred) : null;
}
