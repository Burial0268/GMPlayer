<template>
  <div :class="['player-queue', { 'view-fade': viewTimelines }]">
    <div
      ref="scrollRef"
      :class="['player-queue-list', 'player-queue-scroll', { reordering: !!drag, settling }]"
      @scroll="onScroll"
    >
      <!-- Every section is in the DOM so its title can be natively sticky: the browser keeps it
           at the top and lets the next title push it out on the compositor, in step
           with the scroll. Only the rows are windowed, with spacers for the rest. -->
      <section
        v-for="group in windowed"
        :key="group.key"
        :id="group.anchor ? `${rowPrefix}-upcoming` : undefined"
        class="queue-group"
      >
        <div class="queue-section">
          <ListEdgeFade sticky>
            <div class="queue-section-content">
              <span class="queue-section-title">{{ labels[group.key]() }}</span>
              <button
                v-if="group.clear && !music.isMultiRoom"
                class="queue-clear"
                type="button"
                @click="music.clearUpcoming()"
              >
                {{ $t("player.queue.clear") }}
              </button>
            </div>
          </ListEdgeFade>
        </div>
        <div :style="{ height: rowsTall(group.before) }" aria-hidden="true"></div>
        <QueueRow
          v-for="(item, position) in group.rows"
          :key="item.key"
          :id="item.history ? undefined : `${rowPrefix}-${item.index}`"
          :data-key="item.key"
          :data-index="item.index"
          :class="{ buffered: position < group.shownFrom || position >= group.shownTo }"
          :style="drag?.from === item.index ? gapsOf(group) : undefined"
          :item="item"
          :drag="drag?.from === item.index ? drag : undefined"
          :shift="shiftOf(item.index)"
          :swipe="swipe?.index === item.index ? swipe : undefined"
          :reorderable="reorderable"
          :read-only="music.isMultiRoom"
          :touch-only="touchOnly"
          @press="pressRow($event, item)"
          @grab="pressHandle($event, item)"
          @tap="tap(item)"
          @remove="remove(item.index)"
        />
        <div :style="{ height: rowsTall(group.after) }" aria-hidden="true"></div>
      </section>
      <p v-if="!groups.some((group) => group.anchor)" class="queue-empty">
        {{ $t("player.queue.empty") }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * The big player's queue, as Apple Music lays it out. Shared by the mobile queue page and the
 * desktop queue column; each owns its own chrome around it. The playing song is not in it: both
 * show it beside or above the list. Top to bottom:
 *
 * - History: songs actually played (`playHistory`), oldest first, so the most recent sits just
 *   above the playing song. Not queue positions: the songs before the cursor were not
 *   necessarily played (start an album at track 5), and the queue plays them after its end.
 * - Playing Next: the songs after the cursor; then "from the top", the songs before it, which
 *   list and shuffle repeat reach after the end and Next wraps to. Each reorders within itself
 *   by its ≡ handle (`moveSong`), shuffle included: on Tauri the backend owns the permutation
 *   and takes a move made on it (`orderBase` / `orderEdits` in the manifest). Clear empties both
 *   and keeps the playing song. Touch removes a song by swiping it left; a mouse gets a delete button.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import ListEdgeFade from "@/components/Common/ListEdgeFade.vue";
import { musicStore } from "@/store";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { isTouchOnly } from "@/utils/ui/touchOnly";
import { viewTimelines } from "@/utils/ui/viewTimelines";
import QueueRow from "./QueueRow.vue";
import {
  anchorTop,
  groupQueue,
  ROW,
  scaledTop,
  windowQueue,
  type QueueRow as Row,
  type QueueSong,
} from "./queueGroups";
import { useQueueEdgeFade } from "./useQueueEdgeFade";
import { useQueueReorder } from "./useQueueReorder";
import { useQueueSongChange } from "./useQueueSongChange";
import { useQueueSwipe } from "./useQueueSwipe";

defineProps<{ rowPrefix: string }>();

const { t } = useI18n();
const music = musicStore();
const scrollRef = ref<HTMLElement | null>(null);
const touchOnly = isTouchOnly();

// Mid-crossfade the player above already shows the incoming song; anchoring on the store listed it
// again as "Playing Next", with a song added to play next one row below it.
const current = computed(() => {
  const target = music.getCrossfadeTargetIndex;
  return target >= 0 ? target : music.persistData.playSongIndex;
});
const playing = computed<QueueSong | undefined>(() => music.getPlaylists[current.value]);
// Personal FM owns its own queue.
const reorderable = computed(() => !music.getPersonalFmMode && !music.isMultiRoom);

const groups = computed(() =>
  groupQueue(
    music.getPlaylists,
    current.value,
    music.isMultiRoom ? [] : (music.getPlayHistory as QueueSong[]),
  ),
);
const labels = {
  history: () => t("player.queue.history"),
  next: () => t("player.queue.playingNext"),
  "from-top": () => t("player.queue.fromTop"),
};

const { drag, settling, start: startDrag, shiftOf } = useQueueReorder(scrollRef, current);

/** Px a row is tall: the host's `--queue-row`, which goes by the window. */
const rowHeight = ref(ROW);
const readRowHeight = (list: HTMLElement) =>
  parseFloat(getComputedStyle(list).getPropertyValue("--queue-row"));
const rowsTall = (rows: number) => `calc(var(--queue-row) * ${rows})`;

// Quantised to whole rows, so scrolling re-renders only when a row crosses the edge.
const openingRow = () =>
  Math.floor((anchorTop(groups.value, rowHeight.value) ?? 0) / rowHeight.value);
const firstVisibleRow = ref(openingRow());
const visibleRows = ref(16);
const windowed = computed(() =>
  windowQueue(
    groups.value,
    firstVisibleRow.value,
    visibleRows.value,
    rowHeight.value,
    drag.value?.from,
  ),
);
/** Keeps the dragged row in its place once the rows next to it are no longer rendered. */
const gapsOf = ({ gapAbove, gapBelow }: { gapAbove: number; gapBelow: number }) => ({
  margin: `${rowsTall(gapAbove)} 0 ${rowsTall(gapBelow)}`,
});
/** The list's `scrollTop` before the browser rounds it, which would add up as the window is sized. */
let place = 0;
const measureWindow = () => {
  const list = scrollRef.value;
  if (!list) return;
  if (Math.abs(list.scrollTop - place) >= 1) place = list.scrollTop;
  firstVisibleRow.value = Math.floor(place / rowHeight.value);
  visibleRows.value = Math.ceil(list.clientHeight / rowHeight.value) + 1;
};

/** Both hosts make a closed queue inert, and a closed player is. */
const closed = () => Boolean(scrollRef.value?.closest("[inert]"));
// Closed, the list keeps the rows it will open at, or opening builds them all before its first
// frame. Not scrolled: that would lay the hidden list out at every song.
watch(groups, () => {
  if (closed()) firstVisibleRow.value = openingRow();
});

const edges = useQueueEdgeFade(scrollRef, windowed);
const onScroll = () => {
  measureWindow();
  edges.follow();
};
/** Put or sized, not scrolled. */
const onPlaced = () => {
  measureWindow();
  edges.settle();
};
/** With the window its rows change height; the one at the top of the list stays there. */
const onResize = () => {
  const list = scrollRef.value;
  if (!list) return;
  const height = readRowHeight(list);
  if (height !== rowHeight.value) {
    place = scaledTop(groups.value, place, rowHeight.value, height);
    rowHeight.value = height;
    list.scrollTop = place;
  }
  onPlaced();
};

const { swipe, start: startSwipe, close: closeSwipe, remove, takesTap } = useQueueSwipe();
const { switching } = useQueueSongChange(scrollRef, {
  playing: current,
  playingId: () => playing.value?.id,
  groups,
  // Hidden: no frame would run to play it, and it would hold off scrolling until shown. Closed: a
  // row of animations nobody sees, at every song change.
  idle: () => drag.value !== null || document.hidden || closed(),
  scrollToCurrent: () => scrollToCurrent(),
});

const pressRow = (event: PointerEvent, item: Row) => {
  if (!music.isMultiRoom && touchOnly && !item.history && !drag.value)
    startSwipe(event, item.index);
};
const pressHandle = (event: PointerEvent, item: Row) => {
  if (!drag.value) closeSwipe();
  startDrag(event, item.index);
};
const tap = (item: Row) => {
  if (music.isMultiRoom || takesTap()) return;
  // A history song plays from where it is in the queue, or joins the end of it.
  if (item.history) music.addSongToPlaylists(item.song as never, true);
  else music.selectPlaySongByIndex(item.index);
};

/**
 * Puts what plays next at the top, history a scroll up away. Instant when the
 * queue opens (Apple Music opens in place); `smooth` follows a song change while it is open.
 * With nothing upcoming, the end of the history is what shows.
 */
const scrollToCurrent = (smooth = false) => {
  const list = scrollRef.value;
  if (!list || (smooth && switching())) return;
  // The window may have been sized while the queue was closed, which no observer saw yet.
  rowHeight.value = readRowHeight(list);
  const top = anchorTop(groups.value, rowHeight.value) ?? list.scrollHeight;
  list.scrollTo({ top, behavior: smooth && !prefersReducedMotion() ? "smooth" : "instant" });
  // A re-sorted list put back where it was fires no scroll event, though its rows moved.
  onPlaced();
};

let resizeObserver: ResizeObserver | undefined;
onMounted(() => {
  scrollToCurrent();
  resizeObserver = new ResizeObserver(onResize);
  if (scrollRef.value) resizeObserver.observe(scrollRef.value);
});
onBeforeUnmount(() => resizeObserver?.disconnect());

defineExpose({ scrollToCurrent });
</script>

<style lang="scss" scoped>
@use "@/style/mask" as *;

// Registered so that script reads a length rather than the calc(). `ROW` in queueGroups.
@property --queue-row {
  syntax: "<length>";
  inherits: true;
  initial-value: 56px;
}

// Text and icons blend with the cover-coloured background; covers and the delete action do not.
// As few blending boxes as possible, never one inside another: each is an offscreen pass every
// frame, and one nested in a blending parent only blends with that parent's transparent group.
// Both hosts fade and move these boxes one by one (DesktopQueuePanel, MobileQueuePage), because an
// opacity on any ancestor would isolate them: what dims a box for good is inside it.
.player-queue {
  display: flex;
  flex-direction: column;
  min-height: 0;
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  // 1rem at the least height, and half as fast as the rows from there. The texts are sized in em.
  font-size: calc(0.5rem + var(--queue-row) / 7);
}

.player-queue-list {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  // `FOOT`: the last row clears the fade, and so does one that takes the focus.
  padding-bottom: 72px;
  scroll-padding-bottom: 72px;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

// Sticky within its own group, so the next group's title pushes it out; positioned by the
// browser on the compositor, in step with the scroll, which a scripted copy could not be.
.queue-section {
  position: sticky;
  top: 0;
  z-index: 2;
  height: 52px;
  display: grid;
  mix-blend-mode: plus-lighter;
  // Its foot without `viewTimelines`, as a row's (QueueRow).
  @include mask(var(--edge-mask, none));
}

.queue-section-content {
  height: 100%;
  box-sizing: border-box;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  padding: 0 8px 10px;
}

.queue-empty {
  margin: 0;
  padding: 44px 8px;
  text-align: center;
  font-size: 0.92em;
  mix-blend-mode: plus-lighter;
  color: color-mix(in srgb, currentColor 56%, transparent);
}

.queue-section-title {
  font-size: 1.05em;
  font-weight: 700;
}

.queue-clear {
  appearance: none;
  padding: 4px 10px;
  border: 0;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--main-cover-color, #fff) 14%, transparent);
  color: inherit;
  font: inherit;
  font-size: 0.78em;
  cursor: pointer;
  opacity: 0.8;

  &:active {
    opacity: 1;
  }
}

// For the fades of the rows and titles (ListEdgeFade).
.view-fade .player-queue-list {
  will-change: scroll-position;
}
</style>
