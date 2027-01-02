<template>
  <div ref="anchorRef" class="search-anchor">
    <div
      v-if="isMobile"
      class="searchInp search-trigger touch-target"
      role="button"
      tabindex="0"
      :aria-label="$t('navigation.search')"
      @pointerdown="loadHot"
      @click="open"
      @keydown.enter="open"
      @keydown.space.prevent="open"
    >
      <n-input
        class="input"
        round
        readonly
        :input-props="{ tabindex: -1 }"
        :placeholder="$t('nav.search.placeholder')"
        aria-hidden="true"
      >
        <template #prefix><n-icon size="16" :component="Search" /></template>
      </n-input>
    </div>
    <!-- Not to the body: `#app` is one layer there, and no page in it could pass over the search. -->
    <Teleport to="#app" :disabled="!isMobile">
      <div v-if="isMobile" v-show="moving" ref="scrimRef" class="search-scrim" />
      <div
        v-show="!isMobile || rendered"
        ref="rootRef"
        :class="['searchInp', { active, 'mobile-search-layer': isMobile }]"
        :data-navigation-layer="active ? 'search' : undefined"
        :role="active ? 'dialog' : undefined"
        :aria-modal="active || undefined"
        :aria-label="$t('navigation.search')"
        :inert="isMobile && !active"
      >
        <div class="search-toolbar">
          <n-input
            ref="inputRef"
            v-model:value="term"
            :class="expanded ? 'input focus' : 'input'"
            :input-props="{
              autocomplete: 'off',
              enterkeyhint: 'search',
              'aria-label': $t('navigation.search'),
            }"
            :placeholder="$t('nav.search.placeholder')"
            round
            clearable
            @focus="open"
            @keydown="onKeydown"
            @clear="$event.stopPropagation()"
            @pointerdown.stop="pressField"
            @touchstart.stop="pressField"
            @click.stop="open"
          >
            <template #prefix>
              <n-icon
                v-button
                :aria-label="$t('navigation.search')"
                size="16"
                :class="expanded ? 'active' : ''"
                :component="Search"
                @pointerdown.stop
                @touchstart.stop
                @click.stop="active ? close() : open($event)"
              />
            </template>
          </n-input>
          <div
            :class="['search-cancel-slot', { show: expanded }]"
            :inert="!active"
            :aria-hidden="!active"
          >
            <div class="search-cancel-clip">
              <button type="button" class="search-cancel" @click="close">
                {{ $t("navigation.cancel") }}
              </button>
            </div>
          </div>
        </div>
        <Transition name="search-dropdown" :css="!isMobile">
          <n-card
            v-show="expanded && !term"
            class="list"
            :inert="!active"
            content-style="padding: 0"
            @pointerdown.stop
            @touchstart.stop
            @click.stop
          >
            <n-scrollbar><SearchHome :hot="hot" @search="search" /></n-scrollbar>
          </n-card>
        </Transition>
        <Transition name="search-dropdown" :css="!isMobile">
          <n-card
            v-show="expanded && term"
            class="list"
            :inert="!active"
            content-style="padding: 0"
            @pointerdown.stop
            @touchstart.stop
            @click.stop
          >
            <n-scrollbar><SearchSuggest :suggest="suggest" @open="openResult" /></n-scrollbar>
          </n-card>
        </Transition>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { InputInst } from "naive-ui";
import { Search } from "@icon-park/vue-next";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { musicStore } from "@/store";
import { useLayerNavigation } from "@/utils/navigation";
import { pageHold } from "@/utils/navigation/pageChrome";
import { isRestoringSourceFocus } from "@/utils/navigation/sources";
import { vButton } from "@/utils/ui/buttonRole";
import SearchHome from "./SearchHome.vue";
import SearchSuggest from "./SearchSuggest.vue";
import { useSearchData } from "./useSearchData";
import { useSearchMotion } from "./useSearchMotion";

const { location = "sidebar" } = defineProps<{ location?: "sidebar" | "nav" }>();

const navigation = useLayerNavigation();
const music = musicStore();
const { isMobile } = useResponsiveLayout();

const inputRef = ref<InputInst | null>(null);
const rootRef = ref<HTMLElement | null>(null);
const anchorRef = ref<HTMLElement | null>(null);
const scrimRef = ref<HTMLElement | null>(null);

/** Both places have a field; the layout decides whose the layer is. */
const ownsSearch = computed(() => location === (isMobile.value ? "nav" : "sidebar"));
const active = computed(() => ownsSearch.value && navigation.searchVisible.value);
const presented = computed(() => {
  if (!ownsSearch.value) return false;
  // Shown under a page that a back gesture holds.
  if (pageHold.value && navigation.state.value.layers.at(-2)?.presentation === "search")
    return true;
  return navigation.presentedOverlays.value.some((layer) => layer.kind === "search");
});
// The field keeps its own term, so closing the layer over results leaves what was typed or
// cleared there instead of showing the results' query again.
const draft = ref("");
const term = computed({
  get: () => draft.value,
  set: (value) => {
    draft.value = value ?? "";
    navigation.updateSearchQuery(draft.value);
  },
});

const { hot, suggest, loadHot } = useSearchData(term, active);
const { rendered, moving, finish, cascadeIn } = useSearchMotion({
  root: rootRef,
  scrim: scrimRef,
  anchor: anchorRef,
  isMobile,
  active,
  presented,
  isSuspended: () => navigation.hasLayer("search"),
});
// Keep the mobile surface intact until its exit animation finishes.
const expanded = computed(() => (isMobile.value ? rendered.value : active.value));
// The first open usually beats the hot list over the network.
watch(
  () => hot.value.length > 0,
  (loaded) => {
    if (loaded) void cascadeIn(".hot-list");
  },
);

const open = (event?: Event) => {
  if (active.value || (event?.type === "focus" && isRestoringSourceFocus())) return;
  void navigation.openSearch(
    isMobile.value
      ? anchorRef.value?.querySelector<HTMLElement>(".search-trigger")
      : ((event?.currentTarget as HTMLElement | null) ?? rootRef.value),
    draft.value,
  );
};
const close = () => {
  inputRef.value?.blur();
  navigation.closeTop("search");
};
// On the closed field naive's × (marked data-clear) only clears the term: opening on its press
// would slide the cancel button in and push × out from under the click. Cancelling the
// pointerdown keeps naive from focusing the input on mousedown; `@clear` keeps the click closed.
const pressField = (event: Event) => {
  if (active.value || !(event.target as Element).closest?.("[data-clear]")) open(event);
  else if (event.type === "pointerdown") event.preventDefault();
};

const search = (value: string) => {
  inputRef.value?.blur();
  const query = String(value ?? "").trim();
  if (!query) return;
  term.value = query;
  music.setSearchHistory(query);
  void navigation.replacePage({ path: "/search/songs", query: { keywords: query, page: 1 } });
};
const openResult = (path: string, id: number, origin: Event) => {
  inputRef.value?.blur();
  const query = path === "/playlist" ? { id, page: 1 } : { id };
  void navigation.openPage({ path, query }, { origin });
};
const onKeydown = (event: KeyboardEvent) => {
  if (event.key === "Enter" && !event.isComposing) search(term.value);
};

const KEEP_SEARCH_OPEN =
  ".glass-sheet, .action-sheet, .v-binder-follower-container, .n-modal-container";
const closeFromOutside = ({ target }: Event) => {
  if (!active.value || isMobile.value) return;
  if (target instanceof Node && rootRef.value?.contains(target)) return;
  if (target instanceof Element && target.closest(KEEP_SEARCH_OPEN)) return;
  close();
};
onMounted(() => document.addEventListener("pointerdown", closeFromOutside, true));
onBeforeUnmount(() => {
  finish();
  document.removeEventListener("pointerdown", closeFromOutside, true);
});

watch(
  // On a phone the keyboard waits for a page going back to the search: it resizes the window.
  () => active.value && !(isMobile.value && navigation.isTransitioning.value),
  (show) => {
    if (!show) return;
    void loadHot();
    void nextTick(() => rootRef.value?.querySelector("input")?.focus({ preventScroll: true }));
  },
  { immediate: true },
);
// The term follows the open layer (history can restore one with its query) and a change of results.
const follow = (query: string | undefined) => {
  if (query !== undefined) draft.value = query;
};
watch(() => (active.value ? navigation.searchLayer.value?.search?.query : undefined), follow, {
  immediate: true,
});
watch(
  () =>
    [...navigation.state.value.layers].reverse().find((layer) => layer.search?.phase === "results")
      ?.search?.query,
  follow,
  { immediate: true },
);
</script>

<style lang="scss" scoped>
.searchInp {
  position: relative;
  z-index: 1;
  width: clamp(180px, 22vw, 260px);
  display: flex;
  justify-content: flex-start;
  pointer-events: none;
  --search-surface-bg: var(--material-regular-bg);
  --search-surface-bg-focus: var(--surface-content);
  --search-dropdown-bg: var(--material-popup-bg);
  --search-surface-border: var(--material-border);
  --search-chip-bg: color-mix(in srgb, var(--content-panel-bg, #fff) 90%, var(--main-color) 10%);
  --search-chip-bg-hover: color-mix(
    in srgb,
    var(--content-panel-bg, #fff) 82%,
    var(--main-color) 18%
  );
  --search-chip-border: color-mix(in srgb, var(--main-color) 24%, transparent);
  --search-chip-text: inherit;
  --search-backdrop-filter: var(--material-filter);
  --search-dropdown-backdrop-filter: var(--material-popup-filter);

  @media (max-width: 450px) {
    width: auto;
  }

  &.active {
    z-index: var(--z-search-overlay, 1900);
  }

  .input {
    // Authoritative size for BOTH the typed text and the placeholder: Naive gives
    // the input `font-size: var(--n-font-size)` and every child (input-el,
    // placeholder) `font-size: inherit`. The global fontSizeMedium bump (14→15px)
    // flowed straight into this, so the 7-glyph "搜索音乐/视频" placeholder outgrew
    // its box and clipped "频". Pin it here rather than chasing `.n-input__placeholder`.
    --n-font-size: 13px;
    --n-color: transparent;
    --n-color-focus: transparent;
    --n-color-hover: transparent;
    --n-border: 1px solid var(--search-surface-border);
    --n-border-hover: 1px solid var(--main-color);
    --n-border-focus: 1px solid var(--main-color);
    --n-box-shadow-focus: 0 0 0 2px var(--main-second-color);
    pointer-events: auto;
    width: 100%;
    height: 32px;
    overflow: hidden;
    background-color: var(--search-surface-bg);
    -webkit-backdrop-filter: var(--search-backdrop-filter);
    backdrop-filter: var(--search-backdrop-filter);
    box-shadow:
      0 8px 24px rgb(0 0 0 / 8%),
      inset 0 0 0 1px var(--acrylic-border, rgba(255, 255, 255, 0.16));
    transition:
      width var(--duration-300) var(--ease-out),
      background-color var(--duration-200) var(--ease-out),
      box-shadow var(--duration-200) var(--ease-out);

    @media (max-width: 450px) {
      width: 36px;
      height: 36px;
      border-radius: var(--radius-pill);
      box-shadow:
        0 8px 20px rgb(0 0 0 / 8%),
        inset 0 0 0 1px var(--acrylic-border, rgba(255, 255, 255, 0.16));
    }

    &.focus {
      width: 100%;
      background-color: var(--search-surface-bg-focus);

      :deep(input) {
        color: var(--text-primary);
      }

      @media (max-width: 450px) {
        width: min(54vw, 220px);
        height: 32px;
        border-radius: var(--radius-pill);
      }

      @media (max-width: 380px) {
        width: 50vw;
      }

      @media (max-width: 320px) {
        width: 48vw;
      }
    }

    :deep(.n-input-wrapper) {
      background-color: transparent !important;
      // The placeholder is an absolute overflow:hidden layer that fills this
      // wrapper's content box, so its right clip edge sits at the padding edge.
      // 10px each side left the 7-glyph "搜索音乐/视频" a hair too wide and shaved
      // "频". The prefix icon already insets the left, so trim the right to give
      // the text box the extra couple px it needs.
      padding-left: 10px;
      padding-right: 6px;

      @media (max-width: 450px) {
        padding-inline: 0;
        justify-content: center;
      }
    }

    :deep(.n-input__input-el) {
      background-color: transparent !important;
      height: 32px;
    }

    :deep(.n-input__input),
    :deep(.n-input__suffix),
    :deep(.n-input__border),
    :deep(.n-input__state-border) {
      background-color: transparent !important;
    }

    :deep(.n-input__prefix) {
      margin-right: 4px;

      @media (max-width: 450px) {
        margin-right: 0;
      }
    }

    :deep(.n-input__prefix) {
      .n-icon {
        transition: color var(--duration-300) var(--ease-out);
        &.active {
          color: var(--main-color);
        }
      }
    }

    @media (max-width: 450px) {
      &:not(.focus) {
        :deep(.n-input__input),
        :deep(.n-input__suffix) {
          display: none;
        }
      }

      &.focus {
        :deep(.n-input-wrapper) {
          padding-inline: 10px;
          justify-content: flex-start;
        }

        :deep(.n-input__prefix) {
          margin-right: 4px;
        }
      }
    }
  }
  .list {
    --n-color: transparent;
    --n-border-color: var(--search-surface-border);
    position: absolute;
    top: calc(var(--app-safe-area-top, 0px) + 38px);
    left: 0;
    border-radius: var(--radius-panel);
    width: 280px;
    z-index: var(--z-search-overlay, 1900);
    pointer-events: auto;
    overflow: hidden;
    background-color: var(--search-dropdown-bg);
    -webkit-backdrop-filter: var(--search-dropdown-backdrop-filter);
    backdrop-filter: var(--search-dropdown-backdrop-filter);
    box-shadow:
      0 18px 46px rgb(0 0 0 / 14%),
      inset 0 0 0 1px var(--acrylic-border, rgba(255, 255, 255, 0.14));

    @media (min-width: 769px) {
      &.search-dropdown-enter-active,
      &.search-dropdown-leave-active {
        transition:
          clip-path var(--duration-300) var(--ease-out),
          opacity var(--duration-200) var(--ease-out);
      }

      &.search-dropdown-enter-from,
      &.search-dropdown-leave-to {
        clip-path: inset(0 0 100% 0);
        opacity: 0;
      }

      &.search-dropdown-enter-to,
      &.search-dropdown-leave-from {
        clip-path: inset(0);
        opacity: 1;
      }

      &.search-dropdown-leave-active {
        pointer-events: none;
      }
    }

    @media (max-width: 450px) {
      position: fixed;
      width: auto;
      top: calc(var(--app-safe-area-top, 0px) + 56px);
      right: 12px;
      left: 12px;
      border-radius: var(--radius-panel);
      z-index: var(--z-search-overlay, 1900);
    }

    :deep(.n-card__content) {
      background-color: transparent;
    }

    :deep(.n-scrollbar) {
      background-color: transparent;
      max-height: 68vh;
      @media (max-width: 450px) {
        max-height: min(58vh, calc(100vh - var(--app-safe-area-top, 0px) - 148px));
        box-sizing: border-box;
      }
      .n-scrollbar-rail {
        width: 4px;
      }
      .n-scrollbar-container {
        background-color: transparent;
        @media (max-width: 450px) {
          padding-top: 8px;
        }
        .n-scrollbar-content {
          background-color: transparent;
          padding: 10px;
        }
      }
    }
  }
}

.search-anchor {
  position: relative;
  width: inherit;
  min-width: 0;
}
.search-toolbar {
  display: flex;
  align-items: center;
  width: 100%;
}
.search-cancel-slot {
  display: grid;
  grid-template-columns: 0fr;
  flex: 0 0 auto;
  opacity: 0;

  // Animate the space taken from the input, including the localized button width.
  @media (min-width: 769px) {
    transition:
      grid-template-columns var(--duration-300) var(--ease-out),
      opacity var(--duration-200) var(--ease-out);
  }

  &.show {
    grid-template-columns: 1fr;
    opacity: 1;
  }
}
.search-cancel-clip {
  min-width: 0;
  overflow: hidden;
}
.search-cancel {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  min-width: 44px;
  min-height: 44px;
  border: 0;
  padding: 0 8px;
  margin-left: 8px;
  font: inherit;
  white-space: nowrap;
  color: var(--main-color);
  cursor: pointer;
  background: transparent;
  border-radius: var(--radius-pill);
  pointer-events: auto;
}
.search-trigger {
  --search-surface-bg: rgba(var(--app-shell-rgb, 242, 242, 244), 0.58);
  --search-surface-border: var(--acrylic-border, rgba(0, 0, 0, 0.08));
  --search-backdrop-filter: blur(18px) saturate(180%);
  width: 100%;
  cursor: pointer;
  pointer-events: auto;
  .input {
    pointer-events: none;
  }
  &:focus-visible {
    outline: 2px solid var(--main-color);
    outline-offset: 2px;
    border-radius: var(--radius-pill);
  }
}
.searchInp:not(.mobile-search-layer) .search-cancel {
  min-width: 40px;
  min-height: 32px;
  font-size: 12px;
}
.search-scrim {
  position: fixed;
  inset: 0;
  z-index: var(--z-overlay);
  background: rgb(0 0 0 / 24%);
  -webkit-backdrop-filter: blur(16px);
  backdrop-filter: blur(16px);
}
.searchInp.mobile-search-layer {
  position: fixed;
  inset: 0;
  z-index: var(--z-overlay);
  width: 100%;
  height: 100dvh;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: calc(var(--app-safe-area-top, 0px) + 8px) 16px
    max(16px, var(--app-safe-area-bottom, 0px));
  pointer-events: auto;
  background: var(--app-shell-bg, #fff);
  // A page opens over it or goes back to it, so it lies under all of the shell but its ground.
  html[data-navigation-overlay-handoff] & {
    z-index: 0;
  }
  .search-toolbar {
    flex: 0 0 auto;
    min-height: 44px;
    margin-bottom: 12px;
  }
  .input,
  .input.focus {
    width: 100%;
    min-width: 0;
    height: 44px;
    flex: 1;
    box-shadow: none;
  }
  // Full-screen layer has room for the real body size; drive text + placeholder
  // together so they match (see the --n-font-size note above).
  .input {
    --n-font-size: var(--font-size-body);
  }
  .input :deep(.n-input__input-el) {
    height: 44px;
  }
  .input :deep(.n-input-wrapper) {
    padding-inline: 12px;
  }
  .list {
    position: relative;
    inset: auto;
    width: 100%;
    flex: 1;
    min-height: 0;
    background: transparent;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    :deep(.n-card__content) {
      display: flex;
      flex-direction: column;
      min-height: 0;
    }
    :deep(.n-scrollbar) {
      height: 100%;
      max-height: none;
    }
    :deep(.hot-item),
    :deep(.names) {
      min-height: 44px;
      box-sizing: border-box;
    }
  }
}
</style>
