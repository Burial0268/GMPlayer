import { onBeforeUnmount, type VNode } from "vue";

/**
 * A safe triangle for naive's dropdown submenus.
 *
 * Naive hands the hover to whichever option the pointer touches, so a diagonal path from an
 * option to its submenu crossed a sibling and closed the submenu on the way. While the pointer
 * travels inside the triangle between where it left the last option it hovered and the
 * submenu's near edge, its mouse events stop at the menu and never reach the options it
 * crosses; if it rests there for `GRACE_MS`, the option under it takes the hover as usual.
 *
 * Returns a `menu-props` piece: the top menu gets the capture listeners (every submenu is its
 * DOM descendant, teleported or not), each submenu reports its mount and unmount.
 */

export interface Point {
  x: number;
  y: number;
}

const GRACE_MS = 300;
// The apex sits this far behind the exit point, so a pointer that wavers as it leaves the
// option still counts as heading for the submenu.
const APEX_BLEED = 2;

const cross = (a: Point, b: Point, p: Point) =>
  (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

/** Is `point` inside the triangle from `from` to the near vertical edge of `rect`? */
export function headsInto(
  from: Point,
  point: Point,
  rect: { left: number; right: number; top: number; bottom: number },
): boolean {
  const toRight = from.x < (rect.left + rect.right) / 2;
  const edge = toRight ? rect.left : rect.right;
  const apex = { x: from.x + (toRight ? -APEX_BLEED : APEX_BLEED), y: from.y };
  const top = { x: edge, y: rect.top };
  const bottom = { x: edge, y: rect.bottom };
  const sides = [cross(apex, top, point), cross(top, bottom, point), cross(bottom, apex, point)];
  return !(sides.some((side) => side < 0) && sides.some((side) => side > 0));
}

export function useMenuAim() {
  // Open submenus, outermost first.
  const submenus: Element[] = [];
  let anchor: Point | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let releasing = false;

  // The submenu the pointer may be heading for: the active one opened from the deepest menu
  // holding it. Ignore menus playing their leave transition so switching between two submenus
  // does not aim against the closing menu's rect.
  const submenuAfter = (target: Node) => {
    const active = submenus.filter(
      (menu) => menu.isConnected && !String(menu.className).includes("-leave-"),
    );
    let level = -1;
    active.forEach((menu, index) => {
      if (menu.contains(target)) level = index;
    });
    return active[level + 1];
  };

  const onPointer = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Node)) return;
    const point = { x: event.clientX, y: event.clientY };
    const submenu = releasing ? undefined : submenuAfter(target);
    clearTimeout(timer);
    if (submenu && anchor && headsInto(anchor, point, submenu.getBoundingClientRect())) {
      event.stopPropagation();
      // Resting on an option: give it the hover naive was kept from seeing.
      timer = setTimeout(() => {
        releasing = true;
        target.dispatchEvent(
          new MouseEvent("mousemove", { bubbles: true, clientX: point.x, clientY: point.y }),
        );
        releasing = false;
      }, GRACE_MS);
      return;
    }
    anchor = point;
  };

  const reset = () => {
    clearTimeout(timer);
    anchor = null;
  };
  onBeforeUnmount(reset);

  const rootProps = {
    onMouseenterCapture: onPointer,
    onMousemoveCapture: onPointer,
    onMouseleave: reset,
    onVnodeBeforeUnmount: reset,
  };
  const submenuProps = {
    onVnodeMounted: (vnode: VNode) => {
      if (vnode.el instanceof Element) submenus.push(vnode.el);
    },
    onVnodeBeforeUnmount: (vnode: VNode) => {
      const index = submenus.indexOf(vnode.el as Element);
      if (index >= 0) submenus.splice(index, 1);
    },
  };
  // naive calls `menu-props` with no option for the top menu and the parent option for a submenu.
  return (option: unknown) => (option ? submenuProps : rootProps);
}
