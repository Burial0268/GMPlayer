<template>
  <div v-if="!music.getSearchHistory[0] && !hot[0]" class="suggest-tip">
    <n-icon size="16" :component="Find" />
    <span>{{ $t("nav.search.searchTip") }}</span>
  </div>
  <div v-if="music.getSearchHistory[0] && setting.searchHistory" class="history-list">
    <div class="list-title">
      <n-icon size="16" :component="History" />
      <n-text>{{ $t("nav.search.history") }}</n-text>
    </div>
    <n-space>
      <n-tag
        v-for="item in music.getSearchHistory"
        :key="item"
        v-button
        :bordered="false"
        round
        @click="$emit('search', item)"
      >
        {{ item }}
      </n-tag>
    </n-space>
    <div v-button class="del" @click="clearHistory">
      <n-icon size="16" :depth="3">
        <DeleteFour theme="filled" />
      </n-icon>
      <n-text :depth="3">{{ $t("nav.search.delHistory") }}</n-text>
    </div>
  </div>
  <div v-if="hot[0]" class="hot-list">
    <div class="list-title">
      <n-icon size="16">
        <Fire theme="filled" />
      </n-icon>
      <n-text>{{ $t("nav.search.hotList") }}</n-text>
    </div>
    <div
      v-for="(item, index) in hot"
      :key="item.searchWord"
      v-button
      class="hot-item"
      @click="$emit('search', item.searchWord)"
    >
      <div :class="index < 3 ? 'num hot' : 'num'">{{ index + 1 }}</div>
      <div class="title">
        <span class="name">
          <span class="label">{{ item.searchWord }}</span>
          <n-tag v-if="item.iconUrl" class="tag" round :bordered="false" size="small">
            {{ item.iconType == 1 ? "HOT" : "UP" }}
          </n-tag>
        </span>
        <n-text class="tip" depth="3">{{ item.content }}</n-text>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/** What the search layer offers before anything is typed: past searches and the hot ones. */
import { useI18n } from "vue-i18n";
import { DeleteFour, Find, Fire, History } from "@icon-park/vue-next";
import { musicStore, settingStore } from "@/store";
import { vButton } from "@/utils/ui/buttonRole";
import type { HotSearch } from "./useSearchData";

defineProps<{ hot: HotSearch[] }>();
defineEmits<{ search: [query: string] }>();

const { t } = useI18n();
const music = musicStore();
const setting = settingStore();

const clearHistory = () =>
  $dialog.warning({
    title: t("general.dialog.delete"),
    content: t("nav.search.tip"),
    positiveText: t("general.dialog.delete"),
    negativeText: t("general.dialog.cancel"),
    onPositiveClick: () => {
      music.setSearchHistory(null, true);
      $message.success(t("general.message.deleteSuccess"));
    },
  });
</script>

<style lang="scss" scoped>
.list-title {
  color: var(--main-color);
  display: flex;
  align-items: center;
  margin-bottom: 6px;
  .n-text {
    margin-left: 4px;
    font-size: 13px;
    color: var(--main-color);
    line-height: 0;
  }
}
.history-list {
  margin-bottom: 14px;
  .n-space {
    margin: 10px 0;
    .n-tag {
      --n-color: var(--search-chip-bg);
      --n-color-hover: var(--search-chip-bg-hover);
      --n-text-color: var(--search-chip-text);
      --n-border: 1px solid var(--search-chip-border);
      background-color: var(--search-chip-bg);
      box-shadow:
        inset 0 0 0 1px var(--search-chip-border),
        0 1px 2px rgb(0 0 0 / 4%);
      color: var(--search-chip-text);
      font-size: 12px;
      cursor: pointer;
      transition: all var(--duration-300) var(--ease-out);
      @media (hover: hover) {
        &:hover {
          background-color: var(--search-chip-bg-hover);
          box-shadow:
            inset 0 0 0 1px color-mix(in srgb, var(--main-color) 34%, transparent),
            0 3px 8px rgb(0 0 0 / 8%);
          color: var(--main-color);
        }
      }
      &:active {
        transform: scale(0.95);
      }
    }
  }
  .del {
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    cursor: pointer;
    .n-icon {
      margin-right: 4px;
    }
  }
}
.hot-list {
  margin-top: 4px;
  .hot-item {
    display: flex;
    flex-direction: row;
    align-items: center;
    margin-bottom: 6px;
    cursor: pointer;
    border-radius: var(--radius-md);
    padding: 5px;
    transition: all var(--duration-300) var(--ease-out);

    &:nth-last-of-type(1) {
      margin-bottom: 0;
    }

    @media (hover: hover) {
      &:hover {
        background-color: var(--n-border-color);
      }
    }
    .num {
      width: 26px;
      height: 26px;
      min-width: 26px;
      text-align: center;
      line-height: 26px;
      font-size: 14px;
      font-weight: 500;
      margin-right: 6px;
      &.hot {
        color: var(--main-color);
      }
    }
    // flex:1 + min-width:0 lets the label truncate instead of pushing
    // the row past the fixed 280px panel and getting hard-clipped.
    .title {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-width: 0;
      .name {
        font-size: 14px;
        display: flex;
        flex-direction: row;
        align-items: center;
        min-width: 0;
        .label {
          min-width: 0;
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
        }
        .tag {
          flex: 0 0 auto;
          transform: scale(0.9);
          margin-left: 6px;
          height: 18px;
          color: var(--main-color);
          background-color: var(--main-second-color);
          border-color: var(--main-color);
        }
      }
      .tip {
        font-size: 12px;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
      }
    }
  }
}
.suggest-tip {
  display: flex;
  flex-direction: row;
  justify-content: center;
  align-items: center;
  .n-icon {
    margin-right: 6px;
  }
}
</style>
