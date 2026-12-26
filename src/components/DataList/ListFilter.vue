<template>
  <div ref="root" :class="['list-filter', { filtering: !!keyword.trim() }]" :style="accent">
    <n-input
      v-model:value="keyword"
      :class="['field', { 'has-value': !!keyword }]"
      clearable
      size="small"
      :placeholder="placeholder ?? $t('general.name.filterInList')"
    >
      <!-- 搜索时后台还在补齐没加载的行，前缀图标就地变成 spinner：用户的视线本来就在这儿。 -->
      <template #prefix>
        <n-spin v-if="busy" :size="13" />
        <n-icon v-else :component="Filter" />
      </template>
    </n-input>
    <slot />
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import { Filter } from "@icon-park/vue-next";
import { usePageAccent } from "@/composables/useContentPanelAccent";
import { alignListUnderToolbar } from "@/utils/ui/listFilterScroll";

/** The search field that stays above a page's song list. Goes right before its `<DataLists>`. */
defineProps<{ busy?: boolean; placeholder?: string }>();
/** Further round controls after the field; they get its glass. */
defineSlots<{ default?(): unknown }>();
const keyword = defineModel<string>({ required: true });
const root = ref<HTMLElement | null>(null);
const accent = usePageAccent();

// Each keyword makes a new list, best match first: show it from the top.
watch(
  () => keyword.value.trim(),
  () => alignListUnderToolbar(root.value),
);
</script>

<style lang="scss" scoped>
@use "@/style/material";

// 横条整条透明，只有药丸自己有玻璃底：页面底色是封面取样的渐变，横条填任何实色都是一条突兀的带子。
.list-filter {
  // 结构同 Nav 的悬浮按钮，但掺了封面色、也更实：静止时药丸背后是一片平坦的面板底，模糊它看不出
  // 层次，只能由填充自己给；滚动时还要压得住顶部那条玻璃带。
  --field-base: rgba(255, 255, 255, 0.72);
  --field-border: rgba(0, 0, 0, 0.06);

  position: sticky;
  // Nav 的下沿，由 shell 提供（App.vue）。
  top: var(--content-sticky-top, 0px);
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin: 2px 0 10px;
  // 空白处放行，否则这条透明的带子会吃掉底下每一行的点击。
  pointer-events: none;

  @media (max-width: 768px) {
    --field-base: rgba(255, 255, 255, 0.8);
    --field-border: rgba(0, 0, 0, 0.07);

    margin: 0 0 8px;
  }

  html[data-theme="dark"] & {
    --field-base: rgba(24, 24, 24, 0.62);
    --field-border: rgba(255, 255, 255, 0.11);

    @media (max-width: 768px) {
      --field-base: rgba(32, 32, 38, 0.72);
    }
  }
}

// 结果比视口短时，浏览器会把滚动位置夹回去，搜索框随之跳离钉住的位置。
.list-filter.filtering + :deep(.datalists) {
  min-height: calc(100dvh - var(--content-sticky-top, 0px));
}

.list-filter > :deep(*) {
  border-radius: var(--radius-pill);
  background-color: color-mix(
    in srgb,
    rgb(var(--content-panel-accent-rgb, 255, 255, 255)) 12%,
    var(--field-base)
  );
  box-shadow:
    var(--shadow-1),
    inset 0 1px 0 var(--material-highlight);
  pointer-events: auto;
  @include material.glass-filter;
}

// 常态收窄，聚焦或有内容时展开；右缘对齐列表的时长列。
.field {
  width: 170px;
  transition: width var(--duration-300) var(--ease-out);

  &:focus-within,
  &.has-value {
    width: min(300px, 100%);
  }

  @media (max-width: 768px) {
    &,
    &:focus-within,
    &.has-value {
      flex: 1;
      width: auto;
      min-width: 0;
    }
  }

  :deep(:is(.n-input__border, .n-input__state-border)) {
    border: 1px solid var(--field-border);
    border-radius: var(--radius-pill);
  }
}
</style>
