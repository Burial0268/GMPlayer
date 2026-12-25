export type SiteTheme = "light" | "dark";

/** What the window is painted with beside naive's own theme. */
export const shellColors: Record<SiteTheme, Record<`--${string}`, string>> = {
  light: {
    "--message-bg": "rgba(255, 255, 255, 0.72)",
    "--message-border": "rgba(0, 0, 0, 0.06)",
    "--acrylic-bg": "rgba(255, 255, 255, 0.45)",
    "--acrylic-border": "rgba(0, 0, 0, 0.04)",
    "--app-shell-bg": "#f2f2f4",
    "--app-shell-rgb": "242, 242, 244",
    "--layout-bg": "#f2f2f4",
    "--content-panel-bg": "#fff",
    "--content-panel-border-base": "rgba(0, 0, 0, 0.12)",
    "--content-panel-edge-shadow": "rgba(0, 0, 0, 0.08)",
    "--content-panel-gradient-overlay": "rgba(255, 255, 255, 0.86)",
    "--content-panel-hero-wash-opacity": "0.16",
    "--content-panel-mid-wash-opacity": "0.075",
    "--content-panel-side-wash-opacity": "0.045",
    "--content-panel-wash-opacity": "0.04",
    "--content-panel-shadow":
      "inset 0 1px 0 rgba(255, 255, 255, 0.72), inset 1px 0 0 rgba(255, 255, 255, 0.28)",
  },
  dark: {
    "--message-bg": "rgba(48, 48, 51, 0.72)",
    "--message-border": "rgba(255, 255, 255, 0.08)",
    "--acrylic-bg": "rgba(24, 24, 28, 0.45)",
    "--acrylic-border": "rgba(255, 255, 255, 0.04)",
    "--app-shell-bg": "#121216",
    "--app-shell-rgb": "18, 18, 22",
    "--layout-bg": "#121216",
    "--content-panel-bg": "#18181c",
    "--content-panel-border-base": "rgba(255, 255, 255, 0.14)",
    "--content-panel-edge-shadow": "rgba(0, 0, 0, 0.42)",
    "--content-panel-gradient-overlay": "rgba(24, 24, 28, 0.62)",
    "--content-panel-hero-wash-opacity": "0.42",
    "--content-panel-mid-wash-opacity": "0.18",
    "--content-panel-side-wash-opacity": "0.22",
    "--content-panel-wash-opacity": "0.24",
    "--content-panel-shadow":
      "inset 0 1px 0 rgba(255, 255, 255, 0.08), inset 1px 0 0 rgba(255, 255, 255, 0.035)",
  },
};

export const setRootVariables = (variables: Record<string, string>) => {
  const { style } = document.documentElement;
  for (const [name, value] of Object.entries(variables)) style.setProperty(name, value);
};
