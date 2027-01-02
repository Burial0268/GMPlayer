export const writeStyle = (element: HTMLElement, style: string | null | undefined) => {
  if (style === null || style === undefined) element.removeAttribute("style");
  else element.setAttribute("style", style);
};

/** The inline style each page had before a transition took it over. */
export function createPageStyles() {
  const styles = new Map<HTMLElement, string | null>();
  const restore = (element: HTMLElement) => {
    if (!styles.has(element)) return;
    writeStyle(element, styles.get(element));
    styles.delete(element);
    element.inert = false;
    element.removeAttribute("data-passive");
    element.removeAttribute("aria-hidden");
  };
  return {
    has: (element: HTMLElement) => styles.has(element),
    /** `before` for a page a gesture has already restyled. */
    save: (element: HTMLElement, before?: { style: string | null }) => {
      if (before) styles.set(element, before.style);
      else if (!styles.has(element)) styles.set(element, element.getAttribute("style"));
    },
    restore,
    restoreAll: () => styles.forEach((_style, element) => restore(element)),
  };
}
