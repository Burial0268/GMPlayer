<template>
  <!-- Desktop has the room to show the card as it will be shared, so there
       is no separate preview step. -->
  <aside class="stage">
    <div class="stage-inner">
      <header class="stage-head">
        <div class="stage-heading">
          <span class="stage-title">{{ t("player.share.title") }}</span>
          <span :class="['stage-count', { full: count >= MAX_LINES, empty: !count }]">
            {{ count }} / {{ MAX_LINES }}
          </span>
        </div>
        <button
          type="button"
          :class="['stage-clear', { hidden: !count }]"
          :disabled="!count"
          :tabindex="count ? 0 : -1"
          :aria-hidden="!count"
          @click="emit('clear')"
        >
          <n-icon size="15" :component="DeleteSweepRound" />
          <span>{{ t("player.share.clear") }}</span>
        </button>
      </header>

      <!-- Two canvases: each draw goes into the hidden one and fades in over
           the other. The frame holds their place, so the buttons stay put. -->
      <div ref="frame" class="frame" role="img" :aria-label="t('player.share.image')">
        <canvas ref="cardA" :class="['card', { shown: front === 0 }]" />
        <canvas ref="cardB" :class="['card', { shown: front === 1 }]" />
        <div :class="['frame-empty', { shown: !count }]" aria-live="polite">
          <div class="empty-icon">
            <n-icon size="26" :component="FormatQuoteRound" />
          </div>
          <span class="empty-hint">{{ t("player.share.emptyHint", { max: MAX_LINES }) }}</span>
        </div>
      </div>

      <div class="actions">
        <n-button
          v-for="action in actions"
          :key="action.key"
          :class="['action-btn', { 'is-primary': action.primary }]"
          round
          v-bind="action.button"
          :loading="action.loading"
          :disabled="action.disabled"
          :tag="action.href ? 'a' : 'button'"
          :href="action.href"
          :download="action.download"
          @click="action.run?.()"
        >
          <template #icon><n-icon :component="action.icon" /></template>
          {{ action.label }}
        </n-button>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { onMounted, ref, useTemplateRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { DeleteSweepRound, FormatQuoteRound } from "@vicons/material";
import { CARD_METRICS, drawLyricCard } from "@/utils/lyrics/shareCard";
import type { DrawnCard } from "./useShareCard";
import { MAX_LINES } from "./useShareContext";
import type { ShareAction } from "./useShareActions";

const props = defineProps<{
  /** How many lines are picked. */
  count: number;
  drawn?: DrawnCard;
  actions: ShareAction[];
}>();
const emit = defineEmits<{ clear: [] }>();

const { t } = useI18n();

// Drawn at the size it is shown; the full 1080-wide card is rasterised only for an action.
const PREVIEW_WIDTH = 440;
const frame = useTemplateRef<HTMLElement>("frame");
const cardA = useTemplateRef<HTMLCanvasElement>("cardA");
const cardB = useTemplateRef<HTMLCanvasElement>("cardB");
const front = ref(-1);

function paint(card: DrawnCard | undefined) {
  if (!card) {
    front.value = -1;
    return;
  }
  const target = front.value === 0 ? cardB.value : cardA.value;
  if (!target) return;
  const displayWidth = Math.max(PREVIEW_WIDTH, frame.value?.clientWidth ?? 0);
  const scale = Math.min(1, (displayWidth * window.devicePixelRatio) / CARD_METRICS.width);
  drawLyricCard(card.input, card.assets, target, scale);
  front.value = target === cardA.value ? 0 : 1;
}
watch(() => props.drawn, paint);
// Mounted over a card already drawn (a phone layout widening into this one).
onMounted(() => paint(props.drawn));
</script>

<style lang="scss" scoped>
// Everything left of the lyrics column.
.stage {
  position: absolute;
  top: var(--app-safe-area-top, 0px);
  bottom: var(--app-safe-area-bottom, 0px);
  left: 0;
  width: var(--share-stage-width);
  box-sizing: border-box;
  padding: clamp(24px, 4.5vh, 48px) clamp(16px, 3vw, 44px);
  display: flex;
  align-items: center;
  justify-content: center;
  container-type: inline-size;

  // Hugs the 4:5 card vertically (capped by viewport height) so header, card, and actions
  // stay visually bound as one centred unit instead of drifting to top/bottom edges.
  .stage-inner {
    width: 100%;
    max-width: 440px;
    height: min(100%, calc(min(100cqw, 440px) * 1.28 + 132px));
    min-height: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: clamp(12px, 2vh, 18px);
  }

  .stage-head {
    width: 100%;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 28px;
    padding: 0 2px;
    box-sizing: border-box;
  }

  .stage-heading {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .stage-title {
    font-size: var(--font-size-body);
    font-weight: 600;
    letter-spacing: -0.01em;
    color: rgb(255 255 255 / 0.92);
    white-space: nowrap;
  }

  .stage-count {
    flex: 0 0 auto;
    padding: 2px 8px;
    border-radius: var(--radius-pill);
    background: rgb(255 255 255 / 0.1);
    font-size: var(--font-size-caption);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1.4;
    color: rgb(255 255 255 / 0.8);
    transition:
      background-color var(--duration-200) var(--ease-out),
      color var(--duration-200) var(--ease-out);

    &.empty {
      background: rgb(255 255 255 / 0.06);
      color: rgb(255 255 255 / 0.48);
    }

    &.full {
      background: rgb(255 255 255 / 0.2);
      color: #fff;
    }
  }

  .stage-clear {
    appearance: none;
    border: none;
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 28px;
    padding: 0 10px;
    border-radius: var(--radius-pill);
    background: transparent;
    color: rgb(255 255 255 / 0.64);
    font: inherit;
    font-size: var(--font-size-footnote);
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition:
      opacity var(--duration-150) var(--ease-out),
      background-color var(--duration-150) var(--ease-out),
      color var(--duration-150) var(--ease-out),
      transform var(--duration-150) var(--ease-out);

    @media (hover: hover) {
      &:hover:not(:disabled) {
        background: rgb(255 255 255 / 0.12);
        color: #fff;
      }
    }

    &:active:not(:disabled) {
      transform: scale(0.95);
    }

    &:focus-visible {
      outline: 2px solid rgb(255 255 255 / 0.65);
      outline-offset: 2px;
    }

    &.hidden {
      opacity: 0;
      pointer-events: none;
    }
  }

  .frame {
    position: relative;
    flex: 1;
    min-height: 0;
    width: 100%;
    container-type: size;
  }

  // Stacked and centred at their own aspect ratio; the shown one fades in over the other.
  .card {
    position: absolute;
    inset: 0;
    margin: auto;
    max-width: 100%;
    max-height: 100%;
    width: auto;
    height: auto;
    border-radius: var(--radius-lg);
    outline: 1px solid rgb(255 255 255 / 0.14);
    outline-offset: -1px;
    box-shadow:
      0 24px 64px rgb(0 0 0 / 0.46),
      0 6px 20px rgb(0 0 0 / 0.28);
    opacity: 0;
    transform: scale(0.985);
    transition:
      opacity var(--duration-200) var(--ease-out),
      transform 240ms var(--ease-out);

    &.shown {
      opacity: 1;
      transform: scale(1);
    }
  }

  // Matches the 4:5 card footprint so clearing the last line never collapses the stage into a void.
  .frame-empty {
    position: absolute;
    inset: 0;
    margin: auto;
    width: min(100cqw, calc(100cqh * 0.8), 440px);
    aspect-ratio: 4 / 5;
    border-radius: var(--radius-lg);
    background: linear-gradient(180deg, rgb(255 255 255 / 0.08) 0%, rgb(255 255 255 / 0.04) 100%);
    box-shadow:
      inset 0 1px 0 rgb(255 255 255 / 0.14),
      inset 0 0 0 1px rgb(255 255 255 / 0.1),
      0 20px 56px rgb(0 0 0 / 0.26);
    -webkit-backdrop-filter: blur(16px) saturate(140%);
    backdrop-filter: blur(16px) saturate(140%);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 14px;
    padding: 24px;
    box-sizing: border-box;
    text-align: center;
    color: rgb(255 255 255 / 0.72);
    opacity: 0;
    transform: scale(0.985);
    pointer-events: none;
    transition:
      opacity var(--duration-200) var(--ease-out),
      transform 240ms var(--ease-out);

    .empty-icon {
      width: 48px;
      height: 48px;
      border-radius: 50%;
      background: rgb(255 255 255 / 0.09);
      box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.14);
      display: grid;
      place-items: center;
      color: rgb(255 255 255 / 0.78);
    }

    .empty-hint {
      max-width: 220px;
      font-size: var(--font-size-footnote);
      line-height: 1.5;
    }

    &.shown {
      opacity: 1;
      transform: scale(1);
    }
  }

  .actions {
    width: 100%;
    flex: 0 0 auto;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 8px;

    .action-btn {
      white-space: nowrap;
      --n-height: 36px;
      --n-padding: 0 16px;
      --n-font-size: 13.5px;
      transition:
        transform var(--duration-150) var(--ease-out),
        background-color var(--duration-150) var(--ease-out),
        opacity var(--duration-150) var(--ease-out);

      &:active:not(:disabled) {
        transform: scale(0.96);
      }

      &.is-primary {
        box-shadow: 0 6px 20px rgb(0 0 0 / 0.24);
      }

      &:not(.is-primary) {
        -webkit-backdrop-filter: blur(14px) saturate(140%);
        backdrop-filter: blur(14px) saturate(140%);
        box-shadow:
          inset 0 1px 0 rgb(255 255 255 / 0.14),
          inset 0 0 0 1px rgb(255 255 255 / 0.1);
      }
    }
  }

  // Narrow desktop / split-screen stage: 2-column grid (odd last button spans full width),
  // avoiding ragged wrapping or stacked full-width buttons on web.
  @container (max-width: 360px) {
    .stage-head {
      gap: 8px;
    }

    .stage-title {
      font-size: var(--font-size-body);
    }

    .actions {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;

      .action-btn {
        width: 100%;
        --n-padding: 0 12px;
        --n-height: 34px;
        --n-font-size: 13px;

        &:last-child:nth-child(odd) {
          grid-column: 1 / -1;
        }
      }
    }
  }
}

// Compact height (short desktop windows & landscape tablets/phones falling into desktop layout).
@media (max-height: 560px) {
  .stage {
    padding: 14px clamp(14px, 2.5vw, 28px);

    .stage-inner {
      gap: 10px;
    }

    .stage-head {
      min-height: 26px;
    }

    .stage-title {
      font-size: var(--font-size-body);
    }

    .actions {
      gap: 6px;

      .action-btn {
        --n-height: 30px;
        --n-padding: 0 12px;
        --n-font-size: 12px;
      }
    }
  }
}
</style>
