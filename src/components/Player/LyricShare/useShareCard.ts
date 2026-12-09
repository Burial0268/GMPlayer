import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from "vue";
import { settingStore, siteStore } from "@/store";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { lyricCanvasFontStack } from "@/utils/ui/fontStack";
import type { LineLayout } from "@/utils/lyrics/lineBreak";
import {
  CARD_METRICS,
  drawCardBackdrop,
  loadCardAssets,
  type CardAssets,
  type LyricCardInput,
} from "@/utils/lyrics/shareCard";
import type { ShareContext, ShareRow } from "./useShareContext";

/** A card ready to draw: what it shows and what it was waiting on. */
export interface DrawnCard {
  input: LyricCardInput;
  assets: CardAssets;
}

/**
 * The card being made: the assets it waits on, and the phone's live backdrop. `drawn` follows
 * the selection once its assets are in, and a draw the selection has outrun is dropped; the
 * desktop preview and the actions take it from there.
 */
export function useShareCard(
  ctx: ShareContext,
  options: {
    /** Where the card breaks a row. */
    cardLayout: (row: ShareRow) => LineLayout;
    /** The phone card's background canvas. */
    backdrop: Readonly<Ref<HTMLCanvasElement | null>>;
    /** The phone's card, in pixels per 1080-wide unit of the image. */
    cardUnit: Readonly<Ref<number>>;
    captureStill: () => Promise<HTMLCanvasElement | undefined>;
  },
) {
  const { visible, isMobile, song, artists, run } = ctx;
  const { cardUnit } = options;
  const setting = settingStore();
  const site = siteStore();
  const lines = computed(() => ctx.pickedRows.value.map((row) => options.cardLayout(row)));

  const drawn = shallowRef<DrawnCard>();
  const backdropShown = ref(false);
  let assets: Promise<CardAssets> | undefined;
  let loadedFont = "";
  // Taken once per opening: every card drawn from it then shows the same frame.
  let still: Promise<HTMLCanvasElement | undefined> = Promise.resolve(undefined);
  let drawRun = 0;

  const cardInput = (backdrop?: HTMLCanvasElement): LyricCardInput => ({
    lines: lines.value,
    title: song.value?.name ?? "",
    artist: artists.value,
    coverSrc: coverUrl(song.value?.album?.picUrl, 512),
    backdrop,
    themeRgb: site.songPicColor,
    immersive: setting.immersivePlayer,
    fontFamily: lyricCanvasFontStack(setting.lyricFont),
    brand: "GMPlayer",
    logoSrc: "/images/logo/favicon.png",
  });

  // The card's background is the image's. A later theme or size change repaints
  // without hiding it first, so the card does not flash empty.
  function paintBackdrop() {
    run(async () => {
      const input = cardInput(await still);
      assets ??= loadCardAssets(input);
      const loaded = await assets;
      const canvas = options.backdrop.value;
      if (!canvas || !visible.value) return;
      const { clientWidth: w, clientHeight: h } = canvas;
      if (!w || !h) return;
      drawCardBackdrop(
        input,
        loaded,
        canvas,
        h / w,
        (w * window.devicePixelRatio) / CARD_METRICS.width,
      );
      backdropShown.value = true;
    });
  }

  watch(
    [
      visible,
      lines,
      isMobile,
      () => site.songPicColor,
      () => setting.immersivePlayer,
      () => setting.lyricFont,
      cardUnit,
    ],
    ([shown, chosen]) => {
      if (!shown) return;
      if (loadedFont !== setting.lyricFont) {
        assets = undefined;
        loadedFont = setting.lyricFont;
      }
      const current = ++drawRun;
      // Nothing selected: nothing to preview or share.
      if (!chosen.length) {
        drawn.value = undefined;
        return;
      }
      run(async () => {
        const input = cardInput(await still);
        assets ??= loadCardAssets(input);
        const loaded = await assets;
        if (current === drawRun) drawn.value = { input, assets: loaded };
      });
    },
  );

  watch(
    [visible, isMobile, () => site.songPicColor, () => setting.immersivePlayer, cardUnit],
    ([shown, mobile]) => {
      if (shown && mobile) paintBackdrop();
    },
  );

  // A fresh still and assets per opening; the phone's card gets its background at once. Hiding
  // drops any draw on its way, and what is shown stays while the layer fades.
  ctx.onOpen(() => {
    drawn.value = undefined;
    backdropShown.value = false;
    still = options.captureStill();
    assets = undefined;
    loadedFont = "";
    if (isMobile.value) paintBackdrop();
  });
  const cancel = () => drawRun++;
  ctx.onHide(cancel);
  ctx.onLeave(() => {
    cancel();
    drawn.value = undefined;
    backdropShown.value = false;
  });
  onScopeDispose(cancel);

  return { drawn, backdropShown };
}
