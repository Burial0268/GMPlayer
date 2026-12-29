<template>
  <aside
    :class="[
      'sidebar',
      {
        dark: setting.getSiteTheme === 'dark',
        collapsed: setting.sidebarCollapsed,
        'search-active': site.searchInputActive,
        'scroll-top-shadow': moreAbove,
        'scroll-bottom-shadow': moreBelow,
      },
    ]"
    :style="{ width: setting.sidebarCollapsed ? '56px' : '208px' }"
    :data-tauri-drag-region="isTauri() || undefined"
  >
    <div :class="['sidebar-header', { collapsed: setting.sidebarCollapsed }]">
      <div :class="['sidebar-search', { hidden: setting.sidebarCollapsed }]">
        <SearchInp />
      </div>
      <HintTooltip placement="right" :label="toggleLabel" :disabled="!setting.sidebarCollapsed">
        <n-icon
          v-button
          :aria-label="toggleLabel"
          class="sidebar-toggle"
          :size="18"
          :component="setting.sidebarCollapsed ? IndentRight : IndentLeft"
          @click="setting.sidebarCollapsed = !setting.sidebarCollapsed"
        />
      </HintTooltip>
    </div>

    <div class="sidebar-nav-viewport">
      <AnimatePresence :initial="false">
        <!-- Keyed: the wide rows fade out while the folded ones fade in. -->
        <Motion
          :key="setting.sidebarCollapsed ? 'collapsed' : 'expanded'"
          tag="div"
          :class="['sidebar-nav-layer', { collapsed: setting.sidebarCollapsed }]"
          :initial="HIDDEN"
          :animate="SHOWN"
          :exit="HIDDEN"
          :transition="fade"
        >
          <SidebarNavList
            :items="items"
            :open="open"
            :open-playlist="openPlaylist"
            :folded="setting.sidebarCollapsed"
            @scroll="onScroll"
            @toggle="toggleSection"
            @create="createPlaylist"
            @navigate="router.push({ path: '/playlist', query: { id: $event, page: 1 } })"
            @menu="openPlaylistMenu"
          />
        </Motion>
      </AnimatePresence>
    </div>

    <div :class="['sidebar-footer', { collapsed: setting.sidebarCollapsed }]">
      <SidebarItem
        to="/history"
        :icon="History"
        :label="$t('sidebar.history')"
        :collapsed="setting.sidebarCollapsed"
      />
      <SidebarItem
        :to="settingsAddress"
        :icon="SettingTwo"
        :label="$t('sidebar.settings')"
        :collapsed="setting.sidebarCollapsed"
        :badge="hasUpdate"
      />
      <SidebarUser :collapsed="setting.sidebarCollapsed" />
    </div>

    <component :is="CreatePlaylist" v-if="CreatePlaylist" ref="createPlaylistRef" />
    <CardMenu ref="menuRef" />
    <component :is="PlaylistUpdate" v-if="PlaylistUpdate" ref="playlistUpdateRef" />
  </aside>
</template>

<script setup lang="ts">
import { computed, h, onMounted, ref, watch, type Component } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { NIcon } from "naive-ui";
import { AnimatePresence, Motion } from "motion-v";
import { History, IndentLeft, IndentRight, SettingTwo } from "@icon-park/vue-next";
import HintTooltip from "@/components/Common/HintTooltip.vue";
import CardMenu from "@/components/DataList/CardMenu.vue";
import SearchInp from "@/components/SearchInp/index.vue";
import { useAppUpdater } from "@/composables/useAppUpdater";
import { useLazyModal } from "@/composables/useLazyModal";
import { useMediaQuery } from "@/composables/useMediaQuery";
import { usePlaylistActions } from "@/composables/usePlaylistActions";
import { settingStore, siteStore, userStore } from "@/store";
import { isTauri } from "@/utils/tauri/core/runtime";
import { vButton } from "@/utils/ui/buttonRole";
import SidebarItem from "./SidebarItem.vue";
import SidebarNavList from "./SidebarNavList.vue";
import SidebarUser from "./SidebarUser.vue";
import { useNavItems, type NavSection } from "./useNavItems";

const { t } = useI18n();
const router = useRouter();
const route = useRoute();
const setting = settingStore();
const site = siteStore();
const user = userStore();
/** The section that is open, or the link would not be lit in any but the first. */
const settingsAddress = computed(() =>
  route.name === "setting" ? route.path : "/setting/appearance",
);
const { hasUpdate, checkForUpdate } = useAppUpdater();
const { menuOptions } = usePlaylistActions();
const { open, wide, folded } = useNavItems();

const HIDDEN = { opacity: 0 };
const SHOWN = { opacity: 1 };
const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
const fade = computed(() => ({
  duration: reducedMotion.value ? 0 : 0.22,
  ease: "easeInOut" as const,
}));

const toggleLabel = computed(() =>
  t(setting.sidebarCollapsed ? "sidebar.expand" : "sidebar.collapse"),
);
const items = computed(() => (setting.sidebarCollapsed ? folded.value : wide.value));
// The playlist is in the query, which router-link's active matching ignores.
const openPlaylist = computed(() => (route.name === "playlist" ? Number(route.query.id) : null));

/** There are rows past this edge of the list: its rows fade there. */
const moreAbove = ref(false);
const moreBelow = ref(false);
const resetEdges = () => {
  moreAbove.value = false;
  moreBelow.value = false;
};
const onScroll = ({ target }: Event) => {
  if (!(target instanceof HTMLElement)) return resetEdges();
  const { scrollTop, clientHeight, scrollHeight } = target;
  moreAbove.value = scrollTop > 2;
  moreBelow.value = moreAbove.value && scrollTop + clientHeight < scrollHeight - 2;
};
watch(() => [setting.sidebarCollapsed, items.value.length], resetEdges);

const toggleSection = (section: NavSection) => {
  open[section] = !open[section];
  resetEdges();
};

const {
  component: CreatePlaylist,
  instance: createPlaylistRef,
  open: withCreatePlaylist,
} = useLazyModal<{ openCreatePlaylist: () => void }>(
  () => import("@/components/DataModal/CreatePlaylist.vue"),
);
const createPlaylist = () => {
  // A playlist created into a folded section looks like nothing happened.
  open.own = true;
  void withCreatePlaylist((modal) => modal.openCreatePlaylist());
};

const menuRef = ref<InstanceType<typeof CardMenu> | null>(null);
const {
  component: PlaylistUpdate,
  instance: playlistUpdateRef,
  open: withPlaylistUpdate,
} = useLazyModal<{ openUpdateModal: (playlist: object) => void }>(
  () => import("@/components/DataModal/PlaylistUpdate.vue"),
);
const menuIcon = (icon: Component) => () => h(NIcon, null, { default: () => h(icon) });
// Own playlists can be edited and deleted, liked ones uncollected: what the playlist cards offer.
const openPlaylistMenu = (event: MouseEvent, id: number) => {
  const { own, like } = user.getUserPlayLists;
  const mine = own.find((entry) => entry.id === id);
  const playlist = mine ?? like.find((entry) => entry.id === id);
  if (!playlist) return event.preventDefault();
  void menuRef.value?.open(event, () =>
    menuOptions("playlist", playlist, {
      onEdit: mine && (() => void withPlaylistUpdate((modal) => modal.openUpdateModal(playlist))),
      canLike: !mine,
      icon: menuIcon,
    }),
  );
};

onMounted(() => {
  if (isTauri()) checkForUpdate({ silent: true });
});

// The sidebar mounts before anyone logs in, so a load on mount alone left the
// playlist list empty after login until a page under /user happened to fetch it.
watch(
  () => user.userLogin,
  (login) => {
    if (login && !user.getUserPlayLists.has) user.setUserPlayLists();
  },
  { immediate: true },
);
</script>

<style lang="scss" scoped>
// How much of a row is left at the list's edges while there is more to scroll to.
@property --sidebar-edge-top {
  syntax: "<number>";
  inherits: false;
  initial-value: 1;
}

@property --sidebar-edge-bottom {
  syntax: "<number>";
  inherits: false;
  initial-value: 1;
}

.sidebar {
  position: relative;
  z-index: 0;
  flex: 0 0 auto;
  // Content box: the padding keeps the column clear of the screen edges and corners, while
  // the width stays the 56/208px the layout animates (--sidebar-width adds the edge back).
  height: calc(100vh - var(--app-shell-edge-top) - var(--app-shell-edge-bottom));
  max-height: calc(100vh - var(--app-shell-edge-top) - var(--app-shell-edge-bottom));
  padding: var(--app-shell-edge-top) 0 var(--app-shell-edge-bottom) var(--app-shell-edge-left);
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  background-color: var(--app-shell-bg, var(--layout-bg, #fff));
  // In step with its place in the row (App.vue `.sidebar-slot`): same duration and curve.
  transition:
    background-color var(--duration-300) var(--ease-out),
    width var(--shell-shift),
    padding var(--shell-shift);
  overflow: hidden;
  overscroll-behavior: contain;
  contain: layout paint;

  --sidebar-text: var(--text-primary);
  --sidebar-text-secondary: var(--text-tertiary);
  --sidebar-hover-bg: rgba(0, 0, 0, 0.045);
  --sidebar-active-bg: var(--surface-selected);
  --sidebar-accent: var(--main-color);
  --sidebar-divider: rgba(0, 0, 0, 0.04);
  --sidebar-item-slot: 40px;
  --sidebar-control-size: 32px;

  // Keep the dropdown outside containment until its leave transition finishes.
  &.search-active,
  &:has(.search-dropdown-leave-active) {
    z-index: var(--z-search-overlay, 1900);
    overflow: visible;
    contain: none;
  }

  &.collapsed {
    padding-left: calc(var(--app-shell-edge-left) + var(--sidebar-collapsed-gutter, 0px));
    padding-right: var(--sidebar-collapsed-gutter, 0px);
    overflow: clip;
    contain: size layout paint;
  }

  &.scroll-top-shadow .sidebar-nav-viewport {
    --sidebar-edge-top: 0.28;
  }

  &.scroll-bottom-shadow .sidebar-nav-viewport {
    --sidebar-edge-bottom: 0.22;
  }

  &.dark {
    --sidebar-hover-bg: rgba(255, 255, 255, 0.06);
    --sidebar-divider: rgba(255, 255, 255, 0.04);
  }

  @media (max-width: 768px) {
    display: none;
  }
}

.sidebar-header {
  position: relative;
  z-index: 2;
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--sidebar-control-size);
  align-items: center;
  gap: 0;
  padding: 8px 12px;
  min-height: 46px;
  background-color: var(--app-shell-bg, var(--layout-bg, #fff));
  transition: padding var(--duration-200) var(--ease-in-out);
}

.sidebar-search {
  min-width: 0;
  opacity: 1;
  transition: opacity var(--duration-150) var(--ease-out);

  :deep(.list) {
    z-index: var(--z-search-overlay, 1900);
  }

  :deep(.searchInp) {
    width: 100%;
    --search-surface-bg: rgba(var(--app-shell-rgb, 242, 242, 244), 0.64);
    --search-surface-bg-focus: rgba(var(--app-shell-rgb, 242, 242, 244), 0.78);
  }

  :deep(.input) {
    height: 28px;
    border-radius: var(--radius-pill);
    box-shadow: none;
  }

  // Drive text + placeholder from one var (see SearchInp's note): the sidebar
  // search is denser than the nav one, so it runs a step smaller.
  :deep(.input) {
    --n-font-size: 12px;
  }

  :deep(.input .n-input__input-el) {
    height: 28px;
  }

  :deep(.list) {
    top: 34px;
    width: 276px;
  }

  &.hidden {
    opacity: 0;
    pointer-events: none;
  }
}

.sidebar-toggle {
  width: var(--sidebar-control-size);
  height: var(--sidebar-control-size);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  border-radius: var(--radius-sm);
  transition:
    background-color var(--duration-200),
    color var(--duration-200);
  color: var(--sidebar-text);

  @media (hover: hover) {
    &:hover {
      background-color: var(--sidebar-hover-bg);
    }
  }
}

.sidebar-nav-viewport {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  // The rows fade themselves: a see-through shell (macOS, Windows) has no colour to cover them with.
  -webkit-mask-image: linear-gradient(
    to bottom,
    rgba(0, 0, 0, var(--sidebar-edge-top)),
    #000 18px,
    #000 calc(100% - 18px),
    rgba(0, 0, 0, var(--sidebar-edge-bottom))
  );
  mask-image: linear-gradient(
    to bottom,
    rgba(0, 0, 0, var(--sidebar-edge-top)),
    #000 18px,
    #000 calc(100% - 18px),
    rgba(0, 0, 0, var(--sidebar-edge-bottom))
  );
  // In steps, about 60 a second: WebKit redraws the mask for every value, and at 240 Hz that cost frames.
  transition:
    --sidebar-edge-top var(--duration-200) steps(12),
    --sidebar-edge-bottom var(--duration-200) steps(12);
}

.sidebar-nav-layer {
  position: absolute;
  inset: 0;
  min-width: 0;
  min-height: 0;
  will-change: transform, opacity;

  &.collapsed {
    width: 56px;
  }
}

.sidebar-footer {
  position: relative;
  z-index: 2;
  flex: 0 0 auto;
  min-width: 0;
  padding: 7px 8px;
  border-top: 1px solid var(--sidebar-divider);
  background-color: var(--app-shell-bg, var(--layout-bg, #fff));
  transition: padding var(--duration-200) var(--ease-in-out);
}
</style>
