<template>
  <aside class="queue-panel">
    <section class="queue-now">
      <div class="queue-title">{{ $t("player.queue.nowPlaying") }}</div>
      <div v-if="currentSong" class="now-card">
        <img class="now-cover" :src="coverUrl(currentSong.album?.picUrl, 80)" alt="cover" />
        <div class="now-meta">
          <div class="now-name text-hidden">{{ currentSong.name }}</div>
          <AllArtists class="now-artists text-hidden" :artistsData="currentSong.artist" />
        </div>
      </div>
      <div v-else class="queue-empty">{{ $t("other.playlistEmpty") }}</div>
    </section>

    <section class="queue-list-section">
      <div class="queue-list-header">
        <span>{{ $t("player.queue.playingNext") }}</span>
        <div v-if="music.getPlaylists.length" class="queue-header-actions">
          <span class="queue-count">
            {{ $t("general.name.songSize", { size: music.getPlaylists.length }) }}
          </span>
          <button
            v-if="!music.isMultiRoom"
            class="queue-clear"
            type="button"
            @click="music.clearPlaylists()"
          >
            {{ $t("player.queue.clear") }}
          </button>
        </div>
      </div>
      <n-virtual-list
        v-if="music.getPlaylists.length"
        ref="virtualListRef"
        class="queue-scroll"
        :items="queueRows"
        :item-size="58"
        :item-resizable="true"
        key-field="key"
        :show-scrollbar="false"
      >
        <template #default="{ item: row }">
          <div
            v-button
            :id="`queue-row-${row.index}`"
            :aria-disabled="music.isMultiRoom"
            :tabindex="music.isMultiRoom ? -1 : 0"
            :class="[
              'queue-row',
              {
                active: row.index === music.persistData.playSongIndex,
                'queue-row-odd': row.index % 2 === 0,
                'queue-row-even': row.index % 2 === 1,
                'queue-row-first': row.index === 0,
                'queue-row-last': row.index === music.getPlaylists.length - 1,
              },
            ]"
            @click="changeIndex(row.index)"
          >
            <div class="queue-index">
              <span v-if="row.index !== music.persistData.playSongIndex">
                {{ row.index + 1 }}
              </span>
              <div v-else class="queue-bars">
                <span v-for="bar in 3" :key="bar" :style="{ animationDelay: `${bar * 0.12}s` }" />
              </div>
            </div>
            <img
              class="queue-cover"
              :src="coverUrl(row.item.album?.picUrl, 60)"
              alt="cover"
              loading="lazy"
            />
            <div class="queue-meta">
              <div class="queue-name text-hidden">{{ row.item.name }}</div>
              <AllArtists class="queue-artists text-hidden" :artistsData="row.item.artist" />
            </div>
            <n-icon
              v-if="!music.isMultiRoom"
              v-button
              :aria-label="$t('player.queue.remove')"
              class="queue-remove"
              :size="17"
              :component="DeleteFour"
              @click.stop="music.removeSong(row.index)"
            />
          </div>
        </template>
      </n-virtual-list>
      <div v-else class="queue-empty">{{ $t("other.playlistEmpty") }}</div>
    </section>

    <!-- 底部整宽定位按钮：滚动区之外，常驻面板底边。 -->
    <button
      v-if="music.getPlaylists.length"
      class="queue-locate"
      type="button"
      @click="scrollToCurrent"
    >
      <n-icon :size="16" :component="Aiming" />
      <span>{{ $t("player.queue.locate") }}</span>
    </button>
  </aside>
</template>

<script setup lang="ts">
import { vButton } from "@/utils/ui/buttonRole";
import { NIcon, NVirtualList } from "naive-ui";
import { DeleteFour, Aiming } from "@icon-park/vue-next";
import { musicStore } from "@/store";
import { coverUrl } from "@/utils/ncm/coverUrl";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { locateVirtualRow } from "@/utils/ui/locateRow";
import AllArtists from "@/components/DataList/AllArtists.vue";

const music = musicStore();

const virtualListRef = ref(null);
let locateHandle = null;

const currentSong = computed(() => music.getPlaySongData);
const queueRows = computed(() =>
  music.getPlaylists.map((item, index) => ({
    item,
    index,
    key: `${item.id}-${index}`,
  })),
);

const changeIndex = (index) => {
  if (!music.isMultiRoom) music.selectPlaySongByIndex(index);
};

// 把正在播放的那行顶到列表上沿，下面接着就是「接下来播放」。抽屉打开时调用，也供底部
// 按钮点击。近处滑过去，远处（含刚打开）一跳到位，见 `utils/ui/locateRow`。
const scrollToCurrent = () => {
  const index = music.persistData.playSongIndex;
  if (index < 0 || index >= music.getPlaylists.length) return;
  locateHandle?.cancel();
  locateHandle = locateVirtualRow(virtualListRef.value, index, {
    rowSelector: `#queue-row-${index}`,
    align: "start",
    instant: prefersReducedMotion(),
  });
};

onBeforeUnmount(() => locateHandle?.cancel());

defineExpose({ scrollToCurrent });
</script>

<style lang="scss" scoped>
.queue-panel {
  height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  // 容器可以自己提供底色。底部抽屉把它设成 transparent，因为玻璃在抽屉那一层，
  // 这里再刷一层实色就把模糊盖掉了。
  background-color: var(--queue-surface-bg, var(--app-shell-bg, var(--layout-bg, #fff)));
}

.queue-now {
  padding: 16px 14px 12px;
  border-bottom: 1px solid var(--acrylic-border, rgba(0, 0, 0, 0.06));
}

.queue-title,
.queue-list-header {
  font-size: 13px;
  font-weight: 700;
  color: var(--n-text-color);
}

.now-card {
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr);
  gap: 10px;
  align-items: center;
  margin-top: 12px;
  padding: 8px;
  border-radius: var(--sheet-card-radius, var(--radius-md));
  background-color: color-mix(in srgb, var(--n-text-color) 6%, transparent);
}

.now-cover,
.queue-cover {
  width: 42px;
  height: 42px;
  border-radius: var(--radius-sm);
  object-fit: cover;
}

.now-meta,
.queue-meta {
  min-width: 0;
}

.now-name,
.queue-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--n-text-color);
}

.now-artists,
.queue-artists {
  margin-top: 2px;
  font-size: 12px;
  color: var(--text-tertiary);
}

.queue-list-section {
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
}

.queue-list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 14px 8px;
}

.queue-header-actions {
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.queue-count {
  flex: 0 0 auto;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-tertiary);
}

.queue-clear {
  flex: 0 0 auto;
  padding: 4px 8px;
  border: 0;
  border-radius: var(--radius-sm);
  color: var(--text-tertiary);
  background: transparent;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  transition:
    color 0.16s ease,
    background-color 0.16s ease;

  &:focus-visible {
    color: var(--n-text-color);
    background-color: color-mix(in srgb, var(--n-text-color) 9%, transparent);
  }

  @media (hover: hover) {
    &:hover {
      color: var(--n-text-color);
      background-color: color-mix(in srgb, var(--n-text-color) 9%, transparent);
    }
  }
}

.queue-scroll {
  min-height: 0;
  flex: 1;
  // 底边留量由容器给：底部抽屉贴着屏幕底边，要在这里让出 home indicator 的高度。
  padding: 0 8px var(--queue-pad-bottom, 12px);
  // The scrollbar root is width: 100%; content-box let the padding push it 16px past the
  // panel, whose overflow: hidden then cut off the right gutter and the rows' right corners.
  box-sizing: border-box;
  overflow-x: clip;
  overscroll-behavior: contain;
  contain: layout paint style;

  :deep(.v-vl) {
    overflow-x: hidden !important;
    scrollbar-width: none;
  }

  :deep(.v-vl::-webkit-scrollbar) {
    width: 0;
    height: 0;
  }
}

.queue-list {
  padding: 0 8px 12px;
  border-radius: var(--radius-md);
  overflow: hidden;
}

.queue-row {
  display: grid;
  grid-template-columns: 26px 34px minmax(0, 1fr) 28px;
  align-items: center;
  gap: 8px;
  min-height: 48px;
  padding: 5px 6px;
  // One striped stack, rounded at its two ends — the detail pages' song list
  // (`style/detail-song-list.scss`), in every host: column, popover and sheet.
  border-radius: 0;
  cursor: pointer;
  color: var(--text-secondary);
  transition:
    background-color 0.16s ease,
    color 0.16s ease;

  // Index classes, not :first-child / :nth-child: the list is virtualised, so position
  // selectors matched the first *rendered* row and rounded a mid-list row on one side.
  &.queue-row-first {
    border-top-left-radius: var(--sheet-card-radius, var(--radius-md));
    border-top-right-radius: var(--sheet-card-radius, var(--radius-md));
  }

  &.queue-row-last {
    border-bottom-right-radius: var(--sheet-card-radius, var(--radius-md));
    border-bottom-left-radius: var(--sheet-card-radius, var(--radius-md));
  }

  &.queue-row-odd {
    background-color: color-mix(in srgb, var(--n-text-color) 3%, transparent);
  }

  &.queue-row-even {
    background-color: color-mix(in srgb, var(--n-text-color) 6%, transparent);
  }

  // Touch has no hover: show the press instead.
  @media (hover: none) {
    &:active {
      background-color: color-mix(in srgb, var(--n-text-color) 10%, transparent);
    }
  }

  @media (hover: hover) {
    &:hover {
      background-color: color-mix(in srgb, var(--n-text-color) 10%, transparent);

      .queue-remove {
        opacity: 1;
      }
    }
  }

  &.active {
    color: var(--main-color);
    background-color: color-mix(in srgb, var(--main-color) 13%, transparent);

    .queue-name,
    .queue-artists,
    .queue-index,
    .queue-remove {
      color: var(--main-color);
    }
  }
}

.queue-index {
  text-align: center;
  font-size: 11px;
  color: var(--text-tertiary);
}

.queue-cover {
  width: 34px;
  height: 34px;
}

.queue-remove {
  justify-self: center;
  padding: 5px;
  border-radius: var(--radius-sm);
  color: var(--text-tertiary);
  opacity: 0;
  transition:
    opacity 0.16s ease,
    background-color 0.16s ease;

  &:focus-visible {
    opacity: 1;
  }

  // Touch has no row hover; an invisible but tappable remove button is a mis-tap trap.
  @media (hover: none) {
    opacity: 0.6;
  }

  @media (hover: hover) {
    &:hover {
      background-color: color-mix(in srgb, var(--n-text-color) 10%, transparent);
    }
  }
}

.queue-empty {
  padding: 14px;
  font-size: 12px;
  color: var(--text-tertiary);
}

// 底部整宽定位按钮。在树内，直接用作用域内的 naive/全局 token。底边留量沿用
// `--queue-pad-bottom`，让它在底部抽屉里避开 home indicator。
.queue-locate {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin: 4px 8px max(8px, var(--queue-pad-bottom, 8px));
  padding: 11px 16px;
  border: 0;
  border-radius: var(--sheet-card-radius, var(--radius-md));
  color: var(--main-color);
  background-color: color-mix(in srgb, var(--main-color) 12%, transparent);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    transform 0.16s ease;

  .n-icon {
    color: var(--main-color);
  }

  &:focus-visible {
    background-color: color-mix(in srgb, var(--main-color) 18%, transparent);
  }

  @media (hover: hover) {
    &:hover {
      background-color: color-mix(in srgb, var(--main-color) 18%, transparent);
    }
  }

  &:active {
    transform: scale(0.98);
  }
}

.queue-bars {
  height: 16px;
  display: flex;
  align-items: end;
  justify-content: center;
  gap: 2px;

  // A bar of 8 to 15px, cut to its height: animating the height laid the page out again on every
  // frame, and a transform gets a layer of its own, which shows white at the frame's corners.
  span {
    width: 3px;
    height: 15px;
    background-color: currentColor;
    clip-path: inset(5px 0 0 round 1.5px);
    animation: queue-bar 0.9s ease-in-out infinite;
  }
}

@keyframes queue-bar {
  0%,
  100% {
    clip-path: inset(7px 0 0 round 1.5px);
  }

  50% {
    clip-path: inset(0 0 0 round 1.5px);
  }
}
</style>
