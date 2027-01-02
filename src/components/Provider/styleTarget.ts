const sheets = new Map<string, Element>();

/**
 * `<head>` as naive writes its style sheets to it, which remembers the ones that are there. Each
 * component looks its own up as it mounts: some 900 searches through every sheet of the app for a
 * page of 30 songs.
 */
export const styleTarget = {
  querySelector: (selector: string) => {
    // Naive's other query is for the first sheet, to insert before, and that changes.
    if (!selector.startsWith("style[cssr-id")) return document.head.querySelector(selector);
    const known = sheets.get(selector);
    if (known?.isConnected) return known;
    const found = document.head.querySelector(selector);
    if (found) sheets.set(selector, found);
    return found;
  },
  insertBefore: (sheet: Node, before: Node | null) => document.head.insertBefore(sheet, before),
  appendChild: (sheet: Node) => document.head.appendChild(sheet),
} as unknown as ParentNode;
