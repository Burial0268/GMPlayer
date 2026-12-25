import { computed, onScopeDispose, ref, type Ref, type ShallowRef } from "vue";
import { settingStore } from "@/store";
import {
  balancedRows,
  lineUnits,
  type BreakUnit,
  type LineLayout,
} from "@gmplayer/lyrics/lineBreak";
import { cardLayout as layOutOnCard } from "@/utils/lyrics/shareCard";
import { lyricCanvasFontStack } from "@/utils/ui/fontStack";
import type { LyricShareOrigin } from "@/composables/useLyricShare";
import type { ShareContext, ShareRow } from "./useShareContext";
import type { ShareMetrics } from "./useShareGeometry";

// The page's segmenter (`lyrics/segmenter`), as AMLL holds one. Without it AMLL balances nothing.
const segmenter =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "word" })
    : null;

/**
 * Where the share layer breaks a line, in the two places it shows one: AMLL's column (the
 * desktop list, the phone's lifted line) breaks it as AMLL does there, and the card (the phone's
 * list, its landing line, the image) as AMLL would at the card's width. Both measure on a canvas
 * and only for the rows on screen; a font that finishes loading measures them again.
 */
export function useShareBreaks(
  ctx: ShareContext,
  options: {
    metrics: Readonly<Ref<ShareMetrics>>;
    liveOrigin: ShallowRef<LyricShareOrigin | null>;
  },
) {
  const { request, isMobile } = ctx;
  const { metrics, liveOrigin } = options;
  const setting = settingStore();

  const fontEpoch = ref(0);
  const remeasure = () => fontEpoch.value++;
  document.fonts?.addEventListener("loadingdone", remeasure);
  onScopeDispose(() => document.fonts?.removeEventListener("loadingdone", remeasure));

  // AMLL treats a lyric as plain text when no line has more than one word.
  const plainText = computed(() => (request.value?.lines ?? []).every((l) => l.words.length <= 1));
  const unitsOf = (row: ShareRow): BreakUnit[] => {
    const units = segmenter ? lineUnits(row.words, plainText.value, segmenter) : [];
    return units.length ? units : [{ text: row.line.text, isSpace: false }];
  };

  /** Changes whenever a row may break differently. */
  const layoutKey = computed(() => {
    const m = metrics.value;
    const column = isMobile.value
      ? "card"
      : `${Math.round(m.columnWidth)}:${Math.round(m.fontSize * 10)}:${m.padding}`;
    return [
      column,
      setting.lyricFont,
      setting.lyricFontWeight,
      setting.lyricLetterSpacing,
      fontEpoch.value,
    ].join("|");
  });
  // Per opening and layout, filled as rows are rendered.
  const caches = computed(
    () => (
      request.value,
      layoutKey.value,
      { amll: new Map<number, LineLayout>(), card: new Map<number, LineLayout>() }
    ),
  );
  const cached =
    (kind: "amll" | "card", make: (row: ShareRow) => LineLayout) =>
    (row: ShareRow): LineLayout => {
      const cache = caches.value[kind];
      let layout = cache.get(row.key);
      if (!layout) cache.set(row.key, (layout = make(row)));
      return layout;
    };

  let measureCtx: CanvasRenderingContext2D | null = null;
  const amllLayout = cached("amll", (row) => {
    const origin = liveOrigin.value ?? request.value?.origin;
    const units = unitsOf(row);
    // AMLL leaves its sub lines to CSS.
    const layout = { rows: [units], subs: row.line.subs, wordSpans: !plainText.value };
    measureCtx ??= document.createElement("canvas").getContext("2d");
    if (!segmenter || !origin || !measureCtx) return layout;
    const padding = isMobile.value ? origin.padding : metrics.value.padding;
    const [, right = 0, , left = right] = padding.split(" ").map(Number.parseFloat);
    const fontSize = isMobile.value ? origin.fontSize : metrics.value.fontSize;
    const boxWidth = isMobile.value ? origin.rect.width : metrics.value.columnWidth;
    measureCtx.font = `${setting.lyricFontWeight} ${fontSize}px ${lyricCanvasFontStack(setting.lyricFont)}`;
    measureCtx.letterSpacing =
      setting.lyricLetterSpacing && setting.lyricLetterSpacing !== "normal"
        ? setting.lyricLetterSpacing
        : "0px";
    const widths = units.map((unit) => measureCtx!.measureText(unit.text).width);
    layout.rows = balancedRows(units, widths, Math.max(80, boxWidth - left - right), segmenter);
    return layout;
  });

  const cardLayout = cached("card", (row) =>
    layOutOnCard(unitsOf(row), row.line.subs, lyricCanvasFontStack(setting.lyricFont), segmenter),
  );

  return { layoutKey, amllLayout, cardLayout };
}
