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
      @scroll="onListScroll"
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
          <span class="queue-section-title">{{ group.label }}</span>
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
            @pointerdown="!item.history && startSwipe($event, item.index)"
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
                @pointerdown.stop="startDrag($event, item.index)"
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
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type CSSProperties,
} from "vue";
import { animateMini } from "motion-v";
import { DeleteRound, DragHandleRound } from "@vicons/material";
import { musicStore } from "@/store";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { isTouchOnly } from "@/utils/ui/touchOnly";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { viewTimelines } from "@/utils/ui/viewTimelines";
import QueueModeButtons from "./QueueModeButtons.vue";
import { useI18n } from "vue-i18n";

const emit = defineEmits<{ scroll: [event: Event] }>();
const props = withDefaults(defineProps<{ rowPrefix: string; nowPlaying?: boolean }>(), {
  nowPlaying: true,
});

// Fixed heights, so a group's offset and each window are arithmetic, not measurement; the
// stylesheet pins `.queue-section` and `.queue-row` to these.
const ROW = 56;
const HEADER = 52;
// Rows rendered beyond each edge of the viewport.
const BUFFER = 8;

type Song = { id: number; name: string; artist?: { name: string }[]; album?: { picUrl?: string } };
// Enough to look back with; the store keeps about a hundred.
const HISTORY_LIMIT = 20;

type Row = { key: string; index: number; song: Song; history: boolean };
// `anchor`: the first upcoming section, which opening the queue puts under the card.
type Group = { key: string; label: string; clear?: boolean; anchor?: boolean; rows: Row[] };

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
// Personal FM owns its own queue.
const reorderable = computed(() => !music.getPersonalFmMode);

const cover = (song: Song, size: number) => coverUrl(song.album?.picUrl, size);
const artists = (song: Song) =>
  (song.artist ?? [])
    .filter(Boolean)
    .map((artist) => artist.name)
    .join(" / ");

const playing = computed<Song | undefined>(() => music.getPlaylists[current.value]);

const groups = computed<Group[]>(() => {
  const list: Song[] = music.getPlaylists;
  const at = current.value;
  const nowPlaying = playing.value;
  // Keyed by song, not slot, so a reordered row keeps its element; a repeated song gets a count.
  const seen = new Map<number, number>();
  const keyOf = (song: Song) => {
    const n = (seen.get(song.id) ?? 0) + 1;
    seen.set(song.id, n);
    return `${song.id}#${n}`;
  };
  const queueRow = (song: Song, index: number): Row => ({
    key: keyOf(song),
    index,
    song,
    history: false,
  });
  const result: Group[] = [];

  const history = (music.getPlayHistory as Song[])
    .filter((song) => song.id !== nowPlaying?.id)
    .slice(0, HISTORY_LIMIT)
    .reverse();
  if (history.length)
    result.push({
      key: "history",
      label: t("player.queue.history"),
      rows: history.map((song) => ({
        key: `history-${song.id}`,
        index: -1,
        song,
        history: true,
      })),
    });
  if (!nowPlaying) return result;

  const after = list.slice(at + 1);
  const before = list.slice(0, at);
  if (after.length)
    result.push({
      key: "next",
      label: t("player.queue.playingNext"),
      clear: true,
      anchor: true,
      rows: after.map((song, offset) => queueRow(song, at + 1 + offset)),
    });
  if (before.length)
    result.push({
      key: "from-top",
      label: t("player.queue.fromTop"),
      clear: !after.length,
      anchor: !after.length,
      rows: before.map((song, index) => queueRow(song, index)),
    });
  return result;
});

const groupTop = (index: number) =>
  groups.value.slice(0, index).reduce((top, group) => top + HEADER + group.rows.length * ROW, 0);
/** Where the list opens: what plays next right under the playing song. Undefined for its end. */
const anchorTop = () => {
  const anchor = groups.value.findIndex((group) => group.anchor);
  return anchor < 0 ? undefined : groupTop(anchor);
};

// ── Windowing ────────────────────────────────────────────────────────────────
// Quantised to whole rows, so scrolling re-renders only when a row crosses the edge.
const openingRow = () => Math.floor((anchorTop() ?? 0) / ROW);
const firstVisibleRow = ref(openingRow());
const visibleRows = ref(16);

const windowed = computed(() => {
  const from = (firstVisibleRow.value - BUFFER) * ROW;
  const to = (firstVisibleRow.value + visibleRows.value + BUFFER) * ROW;
  let top = 0;
  return groups.value.map((group) => {
    const rowsTop = top + HEADER;
    const count = group.rows.length;
    top = rowsTop + count * ROW;
    const first = Math.min(count, Math.max(0, Math.floor((from - rowsTop) / ROW)));
    const last = Math.min(count, Math.max(first, Math.ceil((to - rowsTop) / ROW)));
    return {
      ...group,
      rows: group.rows.slice(first, last),
      before: first,
      after: count - last,
      // Of `rows`: the rest are only there for the next scroll (`.buffered`).
      shownFrom: Math.floor((from - rowsTop) / ROW) + BUFFER - first,
      shownTo: Math.ceil((to - rowsTop) / ROW) - BUFFER - first,
    };
  });
});

/** Both hosts make a closed queue inert, and a closed player is. */
const closed = () => Boolean(scrollRef.value?.closest("[inert]"));
// Closed, the list keeps the rows it will open at, or opening builds them all before its first
// frame. Not scrolled: that would lay the hidden list out at every song.
watch(groups, () => {
  if (closed()) firstVisibleRow.value = openingRow();
});

const measureWindow = () => {
  const scroller = scrollRef.value;
  if (!scroller) return;
  const first = Math.floor(scroller.scrollTop / ROW);
  const visible = Math.ceil(scroller.clientHeight / ROW) + 1;
  if (first !== firstVisibleRow.value) firstVisibleRow.value = first;
  if (visible !== visibleRows.value) visibleRows.value = visible;
};

// Of a row: gone by then under the title, so its text never sits on the title's. The stylesheet's
// exit range.
const EDGE_FADE = 0.4;
let fadedBoxes = new Map<HTMLElement, number>();
/**
 * Rows fade as they slide under the sticky title, as Apple's do, and come in over the list's foot
 * across their whole height, so the edge only cuts a row as far as it is faded. With
 * `viewTimelines` the stylesheet does that on the compositor and this does nothing; elsewhere it
 * walks the rendered window rather than hit-testing: rows take no pointer events while the queue is
 * hidden, so the row resting on the foot would be missed until the first scroll. Per box, not a
 * mask: a mask on the list would cut every row's plus-lighter off from the background.
 */
const fadeFallback = () => {
  const scroller = scrollRef.value;
  if (viewTimelines || !scroller) return;
  const view = scroller.clientHeight;
  // Not laid out (a closed player): the resize observer calls again once it is.
  if (!view) return;
  // Every read before the first write: a write in between would restyle the list for the next read.
  const faded = new Map<HTMLElement, number>();
  for (const el of scroller.querySelectorAll<HTMLElement>(".queue-row, .queue-section")) {
    // Its layout place in the list (the scroller is every box's offset parent), as the timelines
    // read it: a row gliding into place or dragged is moved by a transform, and its fade would go
    // stale once the glide ends without a scroll.
    const top = el.offsetTop - scroller.scrollTop;
    const height = el.offsetHeight;
    if (top + height <= 0 || top >= view || el.classList.contains("lifted")) continue;
    const title = el.classList.contains("queue-section");
    // A title stuck at the top is past its entry; it leaves when the next one pushes it out.
    const under = title ? 1 : 1 - (HEADER - top) / (height * EDGE_FADE);
    // No empty band at the foot: it read as the list ending while the next row hid in it.
    const over = (view - top) / height;
    const shown = Math.max(0, Math.min(1, under, over));
    if (shown >= 1) continue;
    faded.set(el, shown * (el.classList.contains("history") ? 0.55 : 1));
  }
  // The variable, not the box's opacity, which would isolate its plus-lighter.
  for (const [el, opacity] of faded) el.style.setProperty("--row-opacity", String(opacity));
  for (const el of fadedBoxes.keys()) if (!faded.has(el)) el.style.removeProperty("--row-opacity");
  fadedBoxes = faded;
};
// A new window or list moves rows onto the edges without a scroll.
if (!viewTimelines) watch(windowed, () => void nextTick(fadeFallback));

const onListScroll = (event: Event) => {
  emit("scroll", event);
  measureWindow();
  fadeFallback();
};

let resizeObserver: ResizeObserver | null = null;
onMounted(() => {
  scrollToCurrent();
  if (scrollRef.value) {
    resizeObserver = new ResizeObserver(() => {
      measureWindow();
      fadeFallback();
    });
    resizeObserver.observe(scrollRef.value);
  }
});

const tap = (item: Row) => {
  // A tap while a row rests open only closes it, as on iOS.
  if (swipe.value || suppressClick) {
    suppressClick = false;
    closeSwipe();
    return;
  }
  // A history song plays from where it is in the queue, or joins the end of it.
  if (item.history) music.addSongToPlaylists(item.song as never, true);
  else music.selectPlaySongByIndex(item.index);
};

// ── Drag to reorder ──────────────────────────────────────────────────────────
type Drag = {
  from: number;
  to: number;
  dy: number;
  height: number;
  pointerY: number;
  startY: number;
  startScroll: number;
  released: boolean;
};
const drag = ref<Drag | null>(null);
// One frame with transitions off while the committed order replaces the transforms.
const settling = ref(false);
let autoScroll = 0;
let dragCommitTimer: number | null = null;
const EDGE = 56; // px from the list edge where dragging scrolls it
const MAX_SCROLL = 14; // px per frame at the very edge

const scroller = () => scrollRef.value;

const rowStyle = (index: number): CSSProperties | undefined => {
  const d = drag.value;
  if (!d) return undefined;
  if (index === d.from) return { transform: `translateY(${d.dy}px)`, zIndex: 2 };
  if (d.from < d.to && index > d.from && index <= d.to)
    return { transform: `translateY(${-d.height}px)` };
  if (d.to < d.from && index >= d.to && index < d.from)
    return { transform: `translateY(${d.height}px)` };
  return undefined;
};

const updateDrag = () => {
  const d = drag.value;
  const container = scroller();
  if (!d || !container) return;
  d.dy = d.pointerY - d.startY + (container.scrollTop - d.startScroll);
  // A row moves within its own section: after the playing song, or "from the top" before it.
  const [low, high] =
    d.from > current.value
      ? [current.value + 1, music.getPlaylists.length - 1]
      : [0, current.value - 1];
  d.to = Math.min(high, Math.max(low, d.from + Math.round(d.dy / d.height)));
};

const scrollStep = () => {
  const d = drag.value;
  const container = scroller();
  if (!d || d.released || !container) return;
  const box = container.getBoundingClientRect();
  const speed =
    d.pointerY < box.top + EDGE
      ? -MAX_SCROLL * ((box.top + EDGE - d.pointerY) / EDGE)
      : d.pointerY > box.bottom - EDGE
        ? MAX_SCROLL * ((d.pointerY - (box.bottom - EDGE)) / EDGE)
        : 0;
  if (speed) {
    container.scrollTop += speed;
    updateDrag();
  }
  autoScroll = requestAnimationFrame(scrollStep);
};

const onDragMove = (event: PointerEvent) => {
  if (!drag.value) return;
  drag.value.pointerY = event.clientY;
  updateDrag();
};

const endDragListeners = () => {
  window.removeEventListener("pointermove", onDragMove);
  window.removeEventListener("pointerup", endDrag);
  window.removeEventListener("pointercancel", endDrag);
  cancelAnimationFrame(autoScroll);
};

const cancelDrag = () => {
  endDragListeners();
  if (dragCommitTimer !== null) {
    window.clearTimeout(dragCommitTimer);
    dragCommitTimer = null;
  }
  drag.value = null;
};

const endDrag = () => {
  endDragListeners();
  const d = drag.value;
  if (!d || d.released) return;
  // Settle the lifted row into its slot, then commit; the commit frame runs without transitions
  // so the new order replaces the transforms in place instead of animating from them.
  d.released = true;
  d.dy = (d.to - d.from) * d.height;
  dragCommitTimer = window.setTimeout(
    () => {
      dragCommitTimer = null;
      settling.value = true;
      if (d.to !== d.from) music.moveSong(d.from, d.to);
      drag.value = null;
      requestAnimationFrame(() => requestAnimationFrame(() => (settling.value = false)));
    },
    prefersReducedMotion() ? 0 : 160,
  );
};

const startDrag = (event: PointerEvent, index: number) => {
  const row = (event.currentTarget as HTMLElement).closest(".queue-row");
  const container = scroller();
  if (!row || !container || drag.value) return;
  closeSwipe();
  event.preventDefault();
  drag.value = {
    from: index,
    to: index,
    dy: 0,
    height: row.getBoundingClientRect().height,
    pointerY: event.clientY,
    startY: event.clientY,
    startScroll: container.scrollTop,
    released: false,
  };
  window.addEventListener("pointermove", onDragMove);
  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", endDrag);
  autoScroll = requestAnimationFrame(scrollStep);
};

// The song changing under a drag moves the "Playing Next" boundary the indices were taken
// against; `moveSong` would refuse the drop anyway, so let go now rather than mid-air.
watch(current, () => {
  if (!drag.value || drag.value.released) return;
  endDragListeners();
  drag.value = null;
});

// ── Swipe left to remove (touch) ─────────────────────────────────────────────
type Swipe = { index: number; x: number; base: number; width: number; tracking: boolean };
const swipe = ref<Swipe | null>(null);
const REVEAL = 88; // px the delete action takes when a row rests open
let swipeStart: {
  id: number;
  index: number;
  x: number;
  y: number;
  width: number;
  base: number;
} | null = null;
let swipeCloseTimer: number | null = null;
let swipeRemoveTimer: number | null = null;
let suppressClick = false;

const clearSwipeTimers = () => {
  if (swipeCloseTimer !== null) {
    window.clearTimeout(swipeCloseTimer);
    swipeCloseTimer = null;
  }
  if (swipeRemoveTimer !== null) {
    window.clearTimeout(swipeRemoveTimer);
    swipeRemoveTimer = null;
  }
};

const bodyStyle = (index: number): CSSProperties | undefined => {
  const s = swipe.value;
  if (!s || s.index !== index) return undefined;
  return {
    transform: `translateX(${s.x}px)`,
    transition: s.tracking ? "none" : undefined,
  };
};

const closeSwipe = () => {
  if (swipeCloseTimer !== null) {
    window.clearTimeout(swipeCloseTimer);
    swipeCloseTimer = null;
  }
  if (swipe.value) swipe.value = { ...swipe.value, x: 0, tracking: false };
  swipeCloseTimer = window.setTimeout(() => {
    swipeCloseTimer = null;
    if (swipe.value?.x === 0) swipe.value = null;
  }, 220);
};

const onSwipeMove = (event: PointerEvent) => {
  const start = swipeStart;
  if (!start || event.pointerId !== start.id) return;
  const dx = event.clientX - start.x;
  const dy = event.clientY - start.y;
  if (!swipe.value?.tracking) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
    // Vertical: the list (or the page) scrolls; this was never a swipe.
    if (Math.abs(dx) < Math.abs(dy) * 1.2) return void stopSwipeTracking();
    swipe.value = {
      index: start.index,
      x: start.base,
      base: start.base,
      width: start.width,
      tracking: true,
    };
  }
  swipe.value.x = Math.min(0, start.base + dx);
};

const stopSwipeTracking = () => {
  window.removeEventListener("pointermove", onSwipeMove);
  window.removeEventListener("pointerup", endSwipe);
  window.removeEventListener("pointercancel", endSwipe);
  swipeStart = null;
};

const endSwipe = (event: PointerEvent) => {
  if (event.pointerId !== swipeStart?.id) return;
  const s = swipe.value;
  stopSwipeTracking();
  if (!s?.tracking) return;
  suppressClick = true;
  if (-s.x > s.width * 0.55) {
    // A long swipe deletes outright, the row sliding out first.
    const expectedSongId = music.getPlaylists[s.index]?.id;
    swipe.value = { ...s, x: -s.width, tracking: false };
    if (swipeRemoveTimer !== null) window.clearTimeout(swipeRemoveTimer);
    swipeRemoveTimer = window.setTimeout(
      () => {
        swipeRemoveTimer = null;
        if (expectedSongId !== undefined && music.getPlaylists[s.index]?.id === expectedSongId) {
          remove(s.index);
        } else {
          swipe.value = null;
        }
      },
      prefersReducedMotion() ? 0 : 180,
    );
  } else if (-s.x > REVEAL * 0.6) swipe.value = { ...s, x: -REVEAL, tracking: false };
  else closeSwipe();
};

const startSwipe = (event: PointerEvent, index: number) => {
  // A second finger leaves the swipe with the first.
  if (swipeStart && !event.isPrimary) return;
  // Every gesture starts clean: a swipe released off the row never got its click to consume.
  suppressClick = false;
  if (!touchOnly || event.pointerType !== "touch" || drag.value) return;
  if (swipe.value && swipe.value.index !== index) closeSwipe();
  const body = event.currentTarget as HTMLElement;
  swipeStart = {
    id: event.pointerId,
    index,
    x: event.clientX,
    y: event.clientY,
    width: body.getBoundingClientRect().width,
    base: swipe.value?.index === index ? swipe.value.x : 0,
  };
  window.addEventListener("pointermove", onSwipeMove);
  window.addEventListener("pointerup", endSwipe);
  window.addEventListener("pointercancel", endSwipe);
};

const remove = (index: number) => {
  swipe.value = null;
  music.removeSong(index);
};

// ── Locate ───────────────────────────────────────────────────────────────────
/**
 * Puts what plays next right under the playing song, history a scroll up away. Instant when the
 * queue opens (Apple Music opens in place); `smooth` follows a song change while it is open.
 * With nothing upcoming, the end of the history is what shows.
 */
const scrollToCurrent = (smooth = false) => {
  const scroller = scrollRef.value;
  // A song change the list is animating has already put the list where this would.
  if (!scroller || (smooth && switching)) return;
  const top = anchorTop() ?? scroller.scrollHeight;
  scroller.scrollTo({ top, behavior: smooth && !prefersReducedMotion() ? "smooth" : "instant" });
  // A re-sorted list put back where it was fires no scroll event, though its rows moved.
  measureWindow();
  fadeFallback();
};

// ── Song change ──────────────────────────────────────────────────────────────
/**
 * When the new song was on screen in the list, the list moves as one: the rows it skipped (and
 * the song itself, now in the card) fade out sliding up, and the rows after it glide up into
 * "Playing Next" from where they were. Without this the groups re-sorted in one frame and the
 * parent's smooth scroll followed, which read as the list scrolling first and the song changing
 * after. Read before the DOM patches (`flush: "pre"`), played after it.
 */
const SWITCH = { duration: 0.38, ease: [0.25, 1, 0.5, 1] as [number, number, number, number] };
let switching = false;

type SwitchPlan = {
  songId: string;
  // Viewport top of the first row after the new song, i.e. where the remaining list starts.
  restTop: number;
  leaving: { el: HTMLElement; top: number; left: number; width: number }[];
};

const planSwitch = (from: number, to: number): SwitchPlan | null => {
  const scroller = scrollRef.value;
  // Hidden: no frame would run to play it, and `switching` would hold off scrolling until shown.
  // Closed: a row of animations nobody sees, at every song change.
  if (
    !scroller ||
    to <= from ||
    drag.value ||
    document.hidden ||
    closed() ||
    prefersReducedMotion()
  ) {
    return null;
  }
  const box = scroller.getBoundingClientRect();
  const target = scroller.querySelector<HTMLElement>(`#${props.rowPrefix}-${to}`);
  const targetBox = target?.getBoundingClientRect();
  if (!target || !targetBox || targetBox.bottom <= box.top || targetBox.top >= box.bottom) {
    return null;
  }
  const leaving: SwitchPlan["leaving"] = [];
  for (const row of scroller.querySelectorAll<HTMLElement>(".queue-row[data-index]")) {
    const index = Number(row.dataset.index);
    if (index <= from || index > to) continue;
    const rect = row.getBoundingClientRect();
    if (rect.bottom <= box.top || rect.top >= box.bottom) continue;
    leaving.push({ el: row, top: rect.top, left: rect.left, width: rect.width });
  }
  // Read the song id from the pre-patch DOM row (`data-key = "${song.id}#${n}"`) rather than
  // `music.getPlaylists[to]`: if the queue was replaced, `getPlaylists` already holds the new
  // list, which would make `playSwitch`'s identity check a tautology.
  const domSongId = target.dataset.key?.split("#")[0] ?? "";
  return { songId: domSongId, restTop: targetBox.bottom, leaving };
};

const playSwitch = (plan: SwitchPlan) => {
  const scroller = scrollRef.value;
  // A replaced list moves the cursor too; only animate the song that was actually on screen.
  if (!scroller || String(playing.value?.id) !== plan.songId) return void (switching = false);
  scrollToCurrent();
  requestAnimationFrame(() => {
    const box = scroller.getBoundingClientRect();
    const anchor = groups.value.findIndex((group) => group.anchor);
    if (anchor < 0) return void (switching = false);
    // Where the remaining list starts now. "Playing Next" keeps its title at the top, so its rows
    // start under it; with nothing left after the song, "from the top" (title included) moves up.
    const keepsTitle = groups.value[anchor].key === "next";
    const shift = plan.restTop - box.top - (keepsTitle ? HEADER : 0);
    const moving = [
      ...scroller.querySelectorAll<HTMLElement>(".queue-row"),
      ...[...scroller.querySelectorAll<HTMLElement>(".queue-group")]
        .filter((_, index) => !keepsTitle || index !== anchor)
        .map((group) => group.querySelector<HTMLElement>(".queue-section"))
        .filter((section): section is HTMLElement => !!section),
    ];
    // The skipped rows have already left the DOM (Vue re-sorted the groups), so copies of them
    // play the exit where they stood.
    const ghosts = plan.leaving.map(({ el, top, left, width }) => {
      const ghost = el.cloneNode(true) as HTMLElement;
      ghost.removeAttribute("id");
      Object.assign(ghost.style, {
        position: "absolute",
        top: `${top - box.top + scroller.scrollTop}px`,
        left: `${left - box.left}px`,
        width: `${width}px`,
        zIndex: "1",
        pointerEvents: "none",
      });
      scroller.appendChild(ghost);
      return ghost;
    });
    // WAAPI, so the rows' own CSS transform transition never sees a change. Ending on `none`:
    // the final keyframe is committed inline, and a leftover transform would isolate every row's
    // plus-lighter from the cover.
    const animations = [
      ...moving.map((el) =>
        animateMini(el, { transform: [`translateY(${shift}px)`, "none"] }, SWITCH),
      ),
      ...ghosts.map((ghost) =>
        animateMini(
          ghost,
          { transform: ["none", `translateY(${-shift}px)`], opacity: [1, 0] },
          SWITCH,
        ),
      ),
    ];
    void Promise.all(animations).then(() => {
      for (const ghost of ghosts) ghost.remove();
      for (const el of moving) el.style.removeProperty("transform");
      switching = false;
    });
  });
};

watch(
  current,
  (to, from) => {
    const plan = planSwitch(from, to);
    if (!plan) return;
    switching = true;
    // The first tick renders the new groups; scrolling then moves the window, which the second
    // renders.
    nextTick(() => {
      scrollToCurrent();
      nextTick(() => playSwitch(plan));
    });
  },
  { flush: "pre" },
);

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  cancelDrag();
  stopSwipeTracking();
  clearSwipeTimers();
});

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
