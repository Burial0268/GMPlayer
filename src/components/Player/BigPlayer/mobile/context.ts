import { inject, provide, type InjectionKey, type Ref } from "vue";
import type { PlayerMotion } from "./playerMotion";
import type { useControlsReveal } from "./useControlsReveal";
import type { useMobilePages } from "./useMobilePages";
import type { usePlayerSheet } from "./usePlayerSheet";
import type { useSharedElements } from "./useSharedElements";

/** What the parts of the phone player share. Built in MobilePlayer. */
export interface MobilePlayerContext {
  /** Any of the player is on screen: open, or on its way. */
  visible: Ref<boolean>;
  /** On the way between the mini bar and the open player. */
  travelling: Ref<boolean>;
  /** On the way between two of its pages. */
  switching: Ref<boolean>;
  motion: PlayerMotion;
  pages: ReturnType<typeof useMobilePages>;
  sheet: ReturnType<typeof usePlayerSheet>;
  shared: ReturnType<typeof useSharedElements>;
  controls: ReturnType<typeof useControlsReveal>;
  openMenu: () => void;
  openComments: () => void;
}

const key: InjectionKey<MobilePlayerContext> = Symbol("mobile-player");
export const provideMobilePlayer = (context: MobilePlayerContext) => provide(key, context);
export const useMobilePlayer = () => inject(key)!;
