import {
  inject,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  provide,
  shallowRef,
  type InjectionKey,
  type ShallowRef,
} from "vue";
import { getCoverPalette, type CoverPalette } from "@/utils/color/coverPalette";

type AccentVars = Record<`--content-panel-${string}`, string>;
type Accent = ShallowRef<AccentVars | undefined>;

const PAGE_ACCENT: InjectionKey<Accent> = Symbol("page-accent");

/**
 * The colours of the page on screen, for what is round it: the panel's frame and the play bar.
 * Bound where they are read, never on `<html>`: there, every page opened or left restyled the
 * whole document.
 */
export const shellAccent: Accent = shallowRef();
let owner: Accent | undefined;

/** The colours of the page the component is in. */
export const usePageAccent = () => inject(PAGE_ACCENT, undefined);

const accentVars = (palette: CoverPalette): AccentVars => ({
  "--content-panel-accent-rgb": palette.panelAccentColor,
  "--content-panel-button-rgb": palette.buttonColor,
  "--content-panel-on-button-rgb": palette.onButtonColor,
  "--content-panel-stage-gradient": palette.panelGradient,
  "--content-panel-border-accent-strength": "12%",
});

/** Colours a page after its cover. */
export const useContentPanelAccent = () => {
  // Until its own are known, a page has the colours of the one before it, as the shell does.
  const accent: Accent = shallowRef(shellAccent.value);
  provide(PAGE_ACCENT, accent);
  owner = accent;
  let own: AccentVars | undefined;
  let requestId = 0;

  const show = () => {
    accent.value = own;
    if (owner === accent) shellAccent.value = own;
  };

  const applyContentPanelAccent = async (coverUrl?: string) => {
    const id = ++requestId;
    const palette = coverUrl ? await getCoverPalette(coverUrl) : undefined;
    if (id !== requestId) return;
    own = palette && accentVars(palette);
    show();
  };

  onActivated(() => {
    owner = accent;
    if (own) show();
  });

  const release = () => {
    accent.value = own;
    if (owner !== accent) return;
    owner = undefined;
    shellAccent.value = undefined;
  };
  onDeactivated(release);
  onBeforeUnmount(release);

  return { applyContentPanelAccent };
};
