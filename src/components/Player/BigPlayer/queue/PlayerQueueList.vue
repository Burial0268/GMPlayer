<template>
  <div :class="['player-queue', { 'view-fade': viewTimelines }]">
    <!-- The playing song stays put; only the list under it scrolls. -->
    <div v-if="nowPlaying && playing" class="queue-now">
      <!-- Keyed so a new song fades in, while the rows below glide up into place. -->
      <img :key="`cover-${playing.id}`" class="queue-now-cover" :src="cover(playing, 160)" alt="" />
      <div :key="`info-${playing.id}`" class="queue-info">
        <div class="queue-name text-hidden">{{ playing.name }}</div>
        <div class="queue-artists text-hidden">{{ artists(playing) }}</div>
      </div>
      <QueueModeButtons v-if="!music.getPersonalFmMode" />
    </div>
    <div
      ref="scrollRef"
      :class="['player-queue-list', 'player-queue-scroll', { reordering: !!drag, settling }]"
      @scroll="syncToScroll"
    >
      <!-- Every section is in the DOM so its title can be natively sticky: the browser keeps it
           under the playing song and lets the next title push it out on the compositor, in step
           with the scroll. Only the rows are windowed, with spacers for the rest. -->
      <section
        v-for="group in windowed"
        :key="group.key"
        :id="group.anchor ? `${rowPrefix}-upcoming` : undefined"
        class="queue-group"
      >
        <div class="queue-section">
          <span class="queue-section-title">{{ labels[group.key]() }}</span>
          <button
            v-if="group.clear"
            class="queue-clear"
            type="button"
            @click="music.clearUpcoming()"
          >
            {{ $t("player.queue.clear") }}
          </button>
        </div>
        <div :style="{ height: `${group.before * ROW}px` }" aria-hidden="true"></div>
        <div
          v-for="(item, position) in group.rows"
          :key="item.key"
          :id="item.history ? undefined : `${rowPrefix}-${item.index}`"
          :data-key="item.key"
          :data-index="item.index"
          :class="[
            'queue-row',
            {
              history: item.history,
              buffered: position < group.shownFrom || position >= group.shownTo,
              lifted: drag?.from === item.index,
              released: drag?.released,
            },
          ]"
          :style="rowStyle(item.index)"
        >
          <!-- The row is see-through (it blends with the cover), so the action exists only where a
               swipe has uncovered it, sized to the swipe. -->
          <button
            v-if="swipe?.index === item.index"
            class="queue-row-delete"
            type="button"
            tabindex="-1"
            :style="{ width: `${-swipe.x}px`, transition: swipe.tracking ? 'none' : undefined }"
            @click="remove(item.index)"
          >
            {{ $t("player.queue.remove") }}
          </button>
          <div
            class="queue-row-body"
            :style="bodyStyle(item.index)"
            role="button"
            tabindex="0"
            @pointerdown="pressRow($event, item)"
            @click="tap(item)"
            @keydown.enter.prevent="tap(item)"
          >
            <img class="queue-cover" :src="cover(item.song, 96)" alt="" loading="lazy" />
            <!-- Everything but the cover in one box, which is the row's only blend and fade. -->
            <div class="queue-row-text">
              <div class="queue-info">
                <div class="queue-name text-hidden">{{ item.song.name }}</div>
                <div class="queue-artists text-hidden">{{ artists(item.song) }}</div>
              </div>
              <button
                v-if="!touchOnly && !item.history"
                class="queue-remove"
                type="button"
                :aria-label="$t('player.queue.remove')"
                @click.stop="remove(item.index)"
              >
                <n-icon size="18" :component="DeleteRound" />
              </button>
              <button
                v-if="reorderable && !item.history"
                class="queue-handle"
                type="button"
                :aria-label="$t('player.queue.reorder')"
                @pointerdown.stop="pressHandle($event, item)"
                @click.stop
              >
                <n-icon size="22" :component="DragHandleRound" />
              </button>
            </div>
          </div>
        </div>
        <div :style="{ height: `${group.after * ROW}px` }" aria-hidden="true"></div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * The big player's queue, as Apple Music lays it out. Shared by the mobile queue page and the
 * desktop queue panel; each owns its own chrome around it. Top to bottom:
 *
 * - History: songs actually played (`playHistory`), oldest first, so the most recent sits just
 *   above the playing song. Not queue positions: the songs before the cursor were not
 *   necessarily played (start an album at track 5), and the queue plays them after its end.
 * - The playing song, with the shuffle / repeat toggles, unless the host shows it itself
 *   (`nowPlaying: false`: the mobile page, whose header is the player's).
 * - Playing Next: the songs after the cursor; then "from the top", the songs before it, which
 *   list and shuffle repeat reach after the end and Next wraps to. Each reorders within itself
 *   by its ≡ handle (`moveSong`), shuffle included: on Tauri the backend owns the permutation
 *   and takes a move made on it (`orderBase` / `orderEdits` in the manifest). Clear empties both
 *   and keeps the playing song. Touch removes a song by swiping it left; a mouse gets a delete button.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { DeleteRound, DragHandleRound } from "@vicons/material";
import { musicStore } from "@/store";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { isTouchOnly } from "@/utils/ui/touchOnly";
import { viewTimelines } from "@/utils/ui/viewTimelines";
import QueueModeButtons from "./QueueModeButtons.vue";
import {
  anchorTop,
  groupQueue,
  ROW,
  windowQueue,
  type QueueRow,
  type QueueSong,
} from "./queueGroups";
import { useQueueEdgeFade } from "./useQueueEdgeFade";
import { useQueueReorder } from "./useQueueReorder";
import { useQueueSongChange } from "./useQueueSongChange";
import { useQueueSwipe } from "./useQueueSwipe";

const props = withDefaults(defineProps<{ rowPrefix: string; nowPlaying?: boolean }>(), {
  nowPlaying: true,
});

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
const reorderable = computed(() => !music.getPersonalFmMode);

const cover = (song: QueueSong, size: number) => coverUrl(song.album?.picUrl, size);
const artists = (song: QueueSong) =>
  (song.artist ?? [])
    .filter(Boolean)
    .map((artist) => artist.name)
    .join(" / ");

const groups = computed(() =>
  groupQueue(music.getPlaylists, current.value, music.getPlayHistory as QueueSong[]),
);
const labels = {
  history: () => t("player.queue.history"),
  next: () => t("player.queue.playingNext"),
  "from-top": () => t("player.queue.fromTop"),
};

// Quantised to whole rows, so scrolling re-renders only when a row crosses the edge.
const openingRow = () => Math.floor((anchorTop(groups.value) ?? 0) / ROW);
const firstVisibleRow = ref(openingRow());
const visibleRows = ref(16);
const windowed = computed(() =>
  windowQueue(groups.value, firstVisibleRow.value, visibleRows.value),
);
const measureWindow = () => {
  const list = scrollRef.value;
  if (!list) return;
  firstVisibleRow.value = Math.floor(list.scrollTop / ROW);
  visibleRows.value = Math.ceil(list.clientHeight / ROW) + 1;
};

/** Both hosts make a closed queue inert, and a closed player is. */
const closed = () => Boolean(scrollRef.value?.closest("[inert]"));
// Closed, the list keeps the rows it will open at, or opening builds them all before its first
// frame. Not scrolled: that would lay the hidden list out at every song.
watch(groups, () => {
  if (closed()) firstVisibleRow.value = openingRow();
});

const fadeEdges = useQueueEdgeFade(scrollRef, windowed);
const syncToScroll = () => {
  measureWindow();
  fadeEdges();
};

const { drag, settling, start: startDrag, rowStyle } = useQueueReorder(scrollRef, current);
const {
  swipe,
  start: startSwipe,
  close: closeSwipe,
  remove,
  takesTap,
  bodyStyle,
} = useQueueSwipe();
const { switching } = useQueueSongChange(scrollRef, {
  playing: current,
  playingId: () => playing.value?.id,
  groups,
  // Hidden: no frame would run to play it, and it would hold off scrolling until shown. Closed: a
  // row of animations nobody sees, at every song change.
  idle: () => drag.value !== null || document.hidden || closed(),
  scrollToCurrent: () => scrollToCurrent(),
});

const pressRow = (event: PointerEvent, item: QueueRow) => {
  if (touchOnly && !item.history && !drag.value) startSwipe(event, item.index);
};
const pressHandle = (event: PointerEvent, item: QueueRow) => {
  if (!drag.value) closeSwipe();
  startDrag(event, item.index);
};
const tap = (item: QueueRow) => {
  if (takesTap()) return;
  // A history song plays from where it is in the queue, or joins the end of it.
  if (item.history) music.addSongToPlaylists(item.song as never, true);
  else music.selectPlaySongByIndex(item.index);
};

/**
 * Puts what plays next right under the playing song, history a scroll up away. Instant when the
 * queue opens (Apple Music opens in place); `smooth` follows a song change while it is open.
 * With nothing upcoming, the end of the history is what shows.
 */
const scrollToCurrent = (smooth = false) => {
  const list = scrollRef.value;
  if (!list || (smooth && switching())) return;
  const top = anchorTop(groups.value) ?? list.scrollHeight;
  list.scrollTo({ top, behavior: smooth && !prefersReducedMotion() ? "smooth" : "instant" });
  // A re-sorted list put back where it was fires no scroll event, though its rows moved.
  syncToScroll();
};

let resizeObserver: ResizeObserver | undefined;
onMounted(() => {
  scrollToCurrent();
  resizeObserver = new ResizeObserver(syncToScroll);
  if (scrollRef.value) resizeObserver.observe(scrollRef.value);
});
onBeforeUnmount(() => resizeObserver?.disconnect());

defineExpose({ scrollToCurrent });
</script>

<style lang="scss" scoped>
// Text and icons blend with the cover-coloured background; covers and the delete action do not.
// As few blending boxes as possible, never one inside another: each is an offscreen pass every
// frame, and one nested in a blending parent only blends with that parent's transparent group.
// `--queue-fade` is the mobile queue's reveal, carried by the blending boxes themselves because an
// opacity on any ancestor would isolate them; the desktop panel fades the same boxes by their
// opacity (DesktopQueuePanel).
.player-queue {
  display: flex;
  flex-direction: column;
  min-height: 0;
  color: var(--main-cover-mix-color, rgb(239, 239, 239));

  :is(.queue-section, .queue-now .queue-info, .queue-row-text) {
    mix-blend-mode: plus-lighter;
  }

  // `--row-opacity` is a title's edge fade without `viewTimelines`.
  :is(.queue-section, .queue-now-cover, .queue-now .queue-info) {
    opacity: calc(var(--row-opacity, 1) * var(--queue-fade, 1));
  }
}

.player-queue-list {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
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
  box-sizing: border-box;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  padding: 0 8px 10px;
}

.queue-section-title {
  font-size: 1.05rem;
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
  font-size: 0.78rem;
  cursor: pointer;
  opacity: 0.8;

  &:active {
    opacity: 1;
  }
}

.queue-now {
  flex: 0 0 auto;
  display: grid;
  grid-template-columns: 56px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  position: relative;
  padding: 4px 8px 13px;

  // The list scrolls under this edge; the hairline says where. A box of its own, to fade by opacity.
  &::after {
    content: "";
    position: absolute;
    inset: auto 0 0;
    height: 1px;
    background: color-mix(in srgb, var(--main-cover-mix-color, #fff) 12%, transparent);
    opacity: var(--queue-fade, 1);
  }
}

.queue-now-cover {
  width: 56px;
  height: 56px;
  border-radius: var(--radius-sm);
  object-fit: cover;
}

// On the blending box itself, never on an ancestor: that would isolate its plus-lighter.
.queue-now :is(.queue-now-cover, .queue-info) {
  // `backwards`, not `both`: once done, the rule's own opacity follows `--queue-fade` again.
  animation: queue-now-in 0.32s cubic-bezier(0.25, 1, 0.5, 1) backwards;
}

@keyframes queue-now-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }

  to {
    opacity: var(--queue-fade, 1);
    transform: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .queue-now :is(.queue-now-cover, .queue-info) {
    animation: none;
  }
}

.queue-row {
  position: relative;
  height: 56px;
  overflow: hidden;
  border-radius: var(--radius-md);
  transition: transform var(--duration-200) var(--ease-out);

  &.lifted {
    transition: none;
    background: color-mix(in srgb, var(--main-cover-color, #fff) 16%, transparent);
    box-shadow: 0 8px 24px rgb(0 0 0 / 22%);
  }

  &.lifted.released {
    transition: transform 0.16s var(--ease-out);
  }

  &.history {
    --row-opacity: 0.55;
  }
}

// Rows fade as they slide under the sticky title (52px), gone by 40% under it so their text never
// sits on the title's, and come in over the foot across their whole height, so a row the list's
// edge cuts is only as opaque as it is shown. The opacity is on the row's children, never on the
// row: an element with (animated) opacity is an isolated group, and every plus-lighter inside it
// would blend with its row instead of with the cover behind. An element carrying both its own
// opacity and the blend still blends. The row only names the timeline its children run on.
// `--row-opacity` is the resting opacity (history is dimmed), read by both the children and the
// keyframes.
.queue-row-body > * {
  opacity: calc(var(--row-opacity, 1) * var(--queue-fade, 1));
}

// WebKit blends a box with the cover only from a layer of its own. The panel's fade gives the text
// one, so without this it was bright until the fade ended and dim from then on. With `.view-fade`
// the scroll animation gives it one. Only rows in view: each layer costs its neighbours one too.
.player-queue:not(.view-fade) .queue-row:not(.buffered) .queue-row-text {
  will-change: opacity;
}

.view-fade {
  .queue-row {
    view-timeline: --queue-row block;
  }

  // In over the foot as DesktopCommentPanel's rows do. The exit is listed last, so it takes over
  // once it has begun; the keyframes leave out the resting end.
  .queue-row-body > * {
    animation:
      queue-row-rise linear both,
      queue-row-under linear forwards;
    animation-range:
      entry 0% entry 100%,
      exit 0% exit 40%;
  }

  // Over all of its height too; stuck at the top it is past its entry.
  .queue-section {
    animation: queue-row-rise linear both;
    animation-range: entry 0% entry 100%;
  }

  // Rules of their own: the minifier folds a timeline written beside `animation` into the
  // shorthand, which Chromium rejects (dropping the whole declaration).
  .player-queue-list .queue-row {
    view-timeline-inset: 52px 0px;
  }

  .player-queue-list .queue-row-body > * {
    animation-timeline: --queue-row, --queue-row;
  }

  .player-queue-list .queue-section {
    animation-timeline: view();
  }
}

@keyframes queue-row-rise {
  from {
    opacity: 0;
  }
}

@keyframes queue-row-under {
  to {
    opacity: 0;
  }
}

.settling .queue-row,
.settling .queue-row-body {
  transition: none !important;
}

.queue-row-body {
  position: relative;
  height: 56px;
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  padding: 6px 8px;
  box-sizing: border-box;
  cursor: pointer;
  // Vertical pans scroll the list; horizontal ones are the swipe to remove.
  touch-action: pan-y;
  transition: transform 0.22s var(--ease-out);

  &:active {
    background: color-mix(in srgb, var(--main-cover-color, #fff) 8%, transparent);
  }
}

.queue-row-delete {
  // A sibling of the row body, so the body's fade misses it; a swipe left open must still go with
  // the panel.
  opacity: var(--queue-fade, 1);
  position: absolute;
  inset: 0 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  padding: 0;
  white-space: nowrap;
  transition: width 0.22s var(--ease-out);
  border: 0;
  background: #ff3b30;
  color: #fff;
  font: inherit;
  font-size: 0.9rem;
  font-weight: 600;
}

.queue-cover {
  width: 44px;
  height: 44px;
  border-radius: var(--radius-sm);
  object-fit: cover;
}

.queue-row-text {
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
}

.queue-info {
  min-width: 0;
}

.queue-name {
  font-size: 0.92rem;
  font-weight: 600;
  line-height: 1.3;
}

.queue-artists {
  margin-top: 2px;
  font-size: 0.78rem;
  opacity: 0.62;
}

.queue-remove,
.queue-handle {
  appearance: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: 0.55;
}

.queue-handle {
  cursor: grab;
  // The handle takes the whole gesture: no scroll, no swipe.
  touch-action: none;

  .reordering & {
    cursor: grabbing;
  }
}

.queue-remove {
  opacity: 0;

  &:focus-visible {
    opacity: 0.8;
  }
}

@media (hover: hover) {
  .queue-row-body:hover .queue-remove {
    opacity: 0.7;
  }
}
</style>
