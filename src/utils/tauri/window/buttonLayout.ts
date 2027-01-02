/**
 * Which window buttons the DOM title bar draws, and on which side, following the
 * desktop's own setting where there is one (GNOME's `button-layout`).
 */
import type { DesktopEnvironment } from "../core/env";

export type WindowButton = "minimize" | "maximize" | "close";

export interface WindowButtonLayout {
  side: "left" | "right";
  buttons: WindowButton[];
}

const DEFAULT_LAYOUT: WindowButtonLayout = {
  side: "right",
  buttons: ["minimize", "maximize", "close"],
};

const isWindowButton = (token: string): token is WindowButton =>
  token === "minimize" || token === "maximize" || token === "close";

const buttonsIn = (part: string | undefined) =>
  (part ?? "")
    .split(",")
    .map((token) => token.trim())
    .filter(isWindowButton);

/**
 * `"left:right"`, each a comma list that may also hold `appmenu`, `icon` or `spacer`.
 * A layout naming no button at all falls back to the default: an undecorated window
 * would otherwise have no way to close.
 */
export function parseButtonLayout(layout: string | null | undefined): WindowButtonLayout {
  if (!layout) return DEFAULT_LAYOUT;
  const [leftPart, rightPart] = layout.split(":");
  const left = buttonsIn(leftPart);
  const right = buttonsIn(rightPart);
  // shortcut: a layout split across both sides (e.g. "close:minimize") goes on the
  // right in its written order; two clusters need two floating pills.
  if (left.length && !right.length) return { side: "left", buttons: left };
  if (!left.length && !right.length) return DEFAULT_LAYOUT;
  return { side: "right", buttons: [...left, ...right] };
}

export const windowButtonLayout = (environment: DesktopEnvironment | null) =>
  parseButtonLayout(environment?.buttonLayout);
