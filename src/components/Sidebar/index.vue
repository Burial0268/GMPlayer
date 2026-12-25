<template>
  <aside
    :class="[
      'sidebar',
      {
        dark: setting.getSiteTheme === 'dark',
        collapsed: setting.sidebarCollapsed,
        'search-active': site.searchInputActive,
        'scroll-top-shadow': sidebarShowTopShadow,
        'scroll-bottom-shadow': sidebarShowBottomShadow,
      },
    ]"
    :style="{ width: setting.sidebarCollapsed ? '56px' : '208px' }"
    :data-tauri-drag-region="isTauri || undefined"
  >
    <!-- Header: search + collapse toggle -->
    <div :class="['sidebar-header', { collapsed: setting.sidebarCollapsed }]">
      <div :class="['sidebar-search', { hidden: setting.sidebarCollapsed }]">
        <SearchInp />
      </div>
      <HintTooltip
        placement="right"
        :label="$t(setting.sidebarCollapsed ? 'sidebar.expand' : 'sidebar.collapse')"
        :disabled="!setting.sidebarCollapsed"
      >
        <n-icon
          v-button
          :aria-label="$t(setting.sidebarCollapsed ? 'sidebar.expand' : 'sidebar.collapse')"
          class="sidebar-toggle"
          :size="18"
          :component="setting.sidebarCollapsed ? IndentRight : IndentLeft"
          @click="setting.sidebarCollapsed = !setting.sidebarCollapsed"
        />
      </HintTooltip>
    </div>

    <!-- Scrollable nav area -->
    <div class="sidebar-nav-viewport">
      <AnimatePresence :initial="false">
        <Motion
          v-if="!setting.sidebarCollapsed"
          key="expanded-navigation"
          tag="div"
          class="sidebar-nav-layer"
          :initial="navLayerHidden"
          :animate="navLayerShown"
          :exit="navLayerHidden"
          :transition="navLayerFade"
        >
          <n-virtual-list
            class="sidebar-scroll sidebar-virtual expanded"
            :items="expandedNavItems"
            :item-size="38"
            key-field="key"
            :show-scrollbar="false"
            @scroll="handleSidebarScroll"
          >
            <template #default="{ item }">
              <div :class="['sidebar-virtual-row expanded', `type-${item.type}`]">
                <SidebarItem
                  v-if="item.type === 'route'"
                  :to="item.to"
                  :icon="item.icon"
                  :label="item.label"
                />
                <SidebarPlaylistItem
                  v-else-if="item.type === 'playlist'"
                  :id="item.id"
                  :cover="item.cover"
                  :name="item.name"
                  :active="isOpenPlaylist(item.id)"
                  @navigate="goToPlaylist"
                  @menu="openPlaylistMenu($event, item.id)"
                />
                <div
                  v-else-if="item.type === 'section'"
                  class="sidebar-section-header sidebar-virtual-section-header"
                  @click="toggleSection(item.section)"
                >
                  <button
                    type="button"
                    class="section-toggle"
                    :aria-expanded="sectionOpen[item.section]"
                    @click.stop="toggleSection(item.section)"
                  >
                    <span class="s-label">{{ item.label }}</span>
                  </button>
                  <div class="section-actions">
                    <HintTooltip
                      v-if="item.action === 'create'"
                      placement="top"
                      :label="$t('menu.create')"
                    >
                      <n-icon
                        v-button
                        :aria-label="$t('menu.create')"
                        class="section-action"
                        :size="15"
                        :component="Plus"
                        @click.stop="openCreatePlaylistModal"
                      />
                    </HintTooltip>
                    <n-icon
                      class="section-chevron"
                      :class="{ open: sectionOpen[item.section] }"
                      :size="13"
                      :component="Right"
                    />
                  </div>
                </div>
                <n-skeleton
                  v-else-if="item.type === 'skeleton'"
                  :height="32"
                  width="100%"
                  :round="true"
                />
                <div v-else-if="item.type === 'empty'" class="sidebar-empty">
                  {{ item.label }}
                </div>
                <div v-else class="sidebar-virtual-divider" />
              </div>
            </template>
          </n-virtual-list>
        </Motion>

        <Motion
          v-else
          key="collapsed-navigation"
          tag="div"
          class="sidebar-nav-layer collapsed"
          :initial="navLayerHidden"
          :animate="navLayerShown"
          :exit="navLayerHidden"
          :transition="navLayerFade"
        >
          <n-virtual-list
            class="sidebar-scroll sidebar-virtual collapsed"
            :items="collapsedNavItems"
            :item-size="38"
            key-field="key"
            :show-scrollbar="false"
            @scroll="handleSidebarScroll"
          >
            <template #default="{ item }">
              <div class="sidebar-virtual-row collapsed">
                <SidebarItem
                  v-if="item.type === 'route'"
                  :to="item.to"
                  :icon="item.icon"
                  :label="item.label"
                  :collapsed="true"
                  :badge="item.badge"
                />
                <SidebarPlaylistItem
                  v-else-if="item.type === 'playlist'"
                  :id="item.id"
                  :cover="item.cover"
                  :name="item.name"
                  :collapsed="true"
                  :active="isOpenPlaylist(item.id)"
                  @navigate="goToPlaylist"
                  @menu="openPlaylistMenu($event, item.id)"
                />
                <n-skeleton
                  v-else-if="item.type === 'skeleton'"
                  :height="32"
                  :width="32"
                  :round="true"
                />
                <div v-else class="sidebar-virtual-divider" />
              </div>
            </template>
          </n-virtual-list>
        </Motion>
      </AnimatePresence>
    </div>

    <!-- Footer: history, settings, avatar -->
    <div :class="['sidebar-footer', { collapsed: setting.sidebarCollapsed }]">
      <SidebarItem
        :to="'/history'"
        :icon="History"
        :label="$t('sidebar.history')"
        :collapsed="setting.sidebarCollapsed"
      />
      <SidebarItem
        :to="'/setting/appearance'"
        :icon="SettingTwo"
        :label="$t('sidebar.settings')"
        :collapsed="setting.sidebarCollapsed"
        :badge="hasUpdate"
      />
      <ActionMenu
        trigger="click"
        placement="top-start"
        :disabled="!user.userLogin"
        :options="userMenuOptions"
        @select="handleUserMenuSelect"
      >
        <!-- Not HintTooltip: the dropdown hands its click to a naive popover directly inside it. -->
        <n-tooltip
          placement="right"
          :disabled="!setting.sidebarCollapsed || isTouchOnly()"
          :delay="300"
        >
          <template #trigger>
            <div
              v-button
              :class="['sidebar-user', { collapsed: setting.sidebarCollapsed }]"
              @click="!user.userLogin && router.push('/login')"
            >
              <n-avatar
                round
                :size="22"
                :src="
                  user.getUserData.avatarUrl
                    ? user.getUserData.avatarUrl.replace(/^http:/, 'https:') + '?param=60y60'
                    : '/images/ico/user-filling.svg'
                "
                fallback-src="/images/ico/user-filling.svg"
              />
              <span
                :class="['sidebar-user-name text-hidden', { hidden: setting.sidebarCollapsed }]"
              >
                {{ user.userLogin ? user.getUserData.nickname : $t("nav.avatar.notLogin") }}
              </span>
            </div>
          </template>
          {{ user.userLogin ? user.getUserData.nickname : $t("nav.avatar.notLogin") }}
        </n-tooltip>
      </ActionMenu>
    </div>

    <!-- 新建歌单弹窗（我的歌单标题栏的 `+`） -->
    <component
      :is="CreatePlaylistComponent"
      v-if="CreatePlaylistComponent"
      ref="createPlaylistRef"
    />
    <!-- 歌单右键菜单：与歌单卡片（CoverLists）同一套操作 -->
    <ActionMenu
      v-model:show="playlistMenuShow"
      manual
      :sheet="playlistMenuSheet"
      style="--n-font-size: 14px; --n-border-radius: var(--radius-sm)"
      placement="bottom-start"
      size="large"
      :x="playlistMenuX"
      :y="playlistMenuY"
      :options="playlistMenuOptions"
      :on-clickoutside="() => (playlistMenuShow = false)"
      @select="playlistMenuShow = false"
    />
    <PlaylistUpdate ref="playlistUpdateRef" />
  </aside>
</template>

<script setup lang="ts">
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { vButton } from "@/utils/ui/buttonRole";
import {
  HomeTwo,
  FindOne,
  CalendarThirty,
  MusicList,
  RecordDisc,
  Voice,
  CloudStorage,
  FolderMusic,
  History,
  SettingTwo,
  IndentLeft,
  IndentRight,
  Plus,
  Right,
  Logout,
  User,
  Editor,
  DeleteFour,
  Like,
  Unlike,
  LinkTwo,
} from "@icon-park/vue-next";
import { NIcon, NAvatar, NSkeleton, NTooltip, NDropdown, NVirtualList } from "naive-ui";
import { Motion, AnimatePresence } from "motion-v";
import { settingStore, siteStore, userStore } from "@/store";
import { isTauri as isTauriRuntime } from "@/utils/tauri/core/runtime";
import { useRoute, useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import type { Component } from "vue";
import type { DropdownOption } from "naive-ui";
import HintTooltip from "@/components/Common/HintTooltip.vue";
import SidebarItem from "./SidebarItem.vue";
import { useLazyModal } from "@/composables/useLazyModal";
import SidebarPlaylistItem from "./SidebarPlaylistItem.vue";
import SearchInp from "@/components/SearchInp/index.vue";
import ActionMenu from "@/components/Common/ActionMenu.vue";
import PlaylistUpdate from "@/components/DataModal/PlaylistUpdate.vue";
import { copyNeteaseLink } from "@/utils/ui/copyText";
import { isTouchContextMenu, isTouchOnly } from "@/utils/ui/touchOnly";
import { usePlaylistActions } from "@/composables/usePlaylistActions";
import { useAppUpdater } from "@/composables/useAppUpdater";

const router = useRouter();
const route = useRoute();
const setting = settingStore();
const site = siteStore();
const user = userStore();
const { t } = useI18n();
const { hasUpdate, checkForUpdate } = useAppUpdater();

type SidebarSectionKey = "library" | "own" | "liked";

type SidebarNavItem =
  | {
      type: "route";
      key: string;
      to: string | { path: string; query?: Record<string, string | number> };
      icon: Component;
      label: string;
      badge?: boolean;
    }
  | {
      type: "playlist";
      key: string;
      id: number;
      cover: string;
      name: string;
    }
  | {
      type: "divider" | "skeleton";
      key: string;
    }
  | {
      type: "section";
      key: string;
      section: SidebarSectionKey;
      label: string;
      /**
       * A trailing action button on the section header.
       *
       * `create` is 我的歌单's `+`. It sits inside the header rather than in a
       * separate row so it stays put while the section collapses, and its click
       * must stop propagation — the header itself is the collapse toggle.
       */
      action?: "create";
    }
  | {
      type: "empty";
      key: string;
      label: string;
    };

// 用户条下拉菜单（登录后点击头像弹出）
const userMenuOptions = computed(() => [
  {
    key: "profile",
    label: t("nav.avatar.profile"),
    icon: () => h(NIcon, null, { default: () => h(User) }),
  },
  {
    key: "logout",
    label: t("nav.avatar.logout"),
    icon: () => h(NIcon, null, { default: () => h(Logout) }),
  },
]);

const handleUserMenuSelect = (key: string) => {
  if (key === "profile") router.push("/user");
  else if (key === "logout") handleLogout();
};

// 退出登录
const handleLogout = () => {
  $dialog.warning({
    title: t("nav.avatar.logout"),
    content: t("nav.avatar.tip"),
    positiveText: t("nav.avatar.logout"),
    negativeText: t("general.dialog.cancel"),
    onPositiveClick: () => {
      user.userLogOut();
      $message.success(t("nav.avatar.success"));
      router.push("/");
    },
  });
};

const reducedMotionQuery =
  typeof window !== "undefined" ? window.matchMedia?.("(prefers-reduced-motion: reduce)") : null;
const reducedMotion = ref(prefersReducedMotion());
const onReducedMotionChange = (event: MediaQueryListEvent) => {
  reducedMotion.value = event.matches;
};
// Bound as constants, not template literals: motion-v restarts a <Motion>'s animation on every
// update, and a fresh object each render is an update.
const navLayerHidden = { opacity: 0 };
const navLayerShown = { opacity: 1 };
const navLayerFade = computed(() => ({
  duration: reducedMotion.value ? 0 : 0.22,
  ease: "easeInOut" as const,
}));
const sidebarShowTopShadow = ref(false);
const sidebarShowBottomShadow = ref(false);
const sectionOpen = reactive({
  library: true,
  own: true,
  liked: true,
});

const expandedNavItems = computed<SidebarNavItem[]>(() => {
  const items: SidebarNavItem[] = [
    { type: "route", key: "home", to: "/", icon: HomeTwo, label: t("nav.home") },
    { type: "route", key: "discover", to: "/discover", icon: FindOne, label: t("nav.discover") },
  ];

  // Before the login gate on purpose: an imported folder is not the account's,
  // so requiring a Netease session to reach it would be wrong — and on mobile
  // this is the destination the bottom bar falls back to when signed out.
  if (isTauriRuntime()) {
    items.push({
      type: "route",
      key: "local",
      to: "/local",
      icon: FolderMusic,
      label: t("sidebar.localMusic"),
    });
  }

  if (!user.userLogin) return items;

  items.push({
    type: "route",
    key: "dailySongs",
    to: "/dailySongs",
    icon: CalendarThirty,
    label: t("sidebar.dailySongs"),
  });
  items.push({
    type: "section",
    key: "section-library",
    section: "library",
    label: t("sidebar.library"),
  });
  if (sectionOpen.library) {
    items.push(
      {
        type: "route",
        key: "library-playlists",
        to: "/user/playlists",
        icon: MusicList,
        label: t("sidebar.playlists"),
      },
      {
        type: "route",
        key: "library-album",
        to: "/user/album",
        icon: RecordDisc,
        label: t("sidebar.albums"),
      },
      {
        type: "route",
        key: "library-artists",
        to: "/user/artists",
        icon: Voice,
        label: t("sidebar.artists"),
      },
      {
        type: "route",
        key: "library-cloud",
        to: "/user/cloud",
        icon: CloudStorage,
        label: t("sidebar.cloud"),
      },
    );
  }

  items.push({
    type: "section",
    key: "section-own",
    section: "own",
    label: t("sidebar.myPlaylists"),
    action: "create",
  });
  if (sectionOpen.own) {
    if (user.getUserPlayLists.isLoading) {
      items.push(
        { type: "skeleton", key: "own-skeleton-1" },
        { type: "skeleton", key: "own-skeleton-2" },
        { type: "skeleton", key: "own-skeleton-3" },
      );
    } else if (user.getUserPlayLists.own.length) {
      for (const playlist of user.getUserPlayLists.own) {
        items.push({
          type: "playlist",
          key: `own-${playlist.id}`,
          id: playlist.id,
          cover: playlist.cover,
          name: playlist.name,
        });
      }
    } else {
      items.push({ type: "empty", key: "own-empty", label: t("sidebar.noPlaylists") });
    }
  }

  if (user.getUserPlayLists.like.length) {
    items.push({
      type: "section",
      key: "section-liked",
      section: "liked",
      label: t("sidebar.likedPlaylists"),
    });
    if (sectionOpen.liked) {
      for (const playlist of user.getUserPlayLists.like) {
        items.push({
          type: "playlist",
          key: `liked-${playlist.id}`,
          id: playlist.id,
          cover: playlist.cover,
          name: playlist.name,
        });
      }
    }
  }

  return items;
});

const collapsedNavItems = computed<SidebarNavItem[]>(() => {
  const items: SidebarNavItem[] = [
    { type: "route", key: "home", to: "/", icon: HomeTwo, label: t("nav.home") },
    { type: "route", key: "discover", to: "/discover", icon: FindOne, label: t("nav.discover") },
  ];

  // Before the login gate on purpose: an imported folder is not the account's,
  // so requiring a Netease session to reach it would be wrong — and on mobile
  // this is the destination the bottom bar falls back to when signed out.
  if (isTauriRuntime()) {
    items.push({
      type: "route",
      key: "local",
      to: "/local",
      icon: FolderMusic,
      label: t("sidebar.localMusic"),
    });
  }

  if (user.userLogin) {
    items.push({
      type: "route",
      key: "dailySongs",
      to: "/dailySongs",
      icon: CalendarThirty,
      label: t("sidebar.dailySongs"),
    });
    items.push({ type: "divider", key: "divider-library" });

    if (sectionOpen.library) {
      items.push(
        {
          type: "route",
          key: "library-playlists",
          to: "/user/playlists",
          icon: MusicList,
          label: t("sidebar.playlists"),
        },
        {
          type: "route",
          key: "library-album",
          to: "/user/album",
          icon: RecordDisc,
          label: t("sidebar.albums"),
        },
        {
          type: "route",
          key: "library-artists",
          to: "/user/artists",
          icon: Voice,
          label: t("sidebar.artists"),
        },
        {
          type: "route",
          key: "library-cloud",
          to: "/user/cloud",
          icon: CloudStorage,
          label: t("sidebar.cloud"),
        },
      );
    }

    items.push({ type: "divider", key: "divider-own" });
    if (sectionOpen.own) {
      if (user.getUserPlayLists.isLoading) {
        items.push(
          { type: "skeleton", key: "own-skeleton-1" },
          { type: "skeleton", key: "own-skeleton-2" },
          { type: "skeleton", key: "own-skeleton-3" },
        );
      } else {
        for (const playlist of user.getUserPlayLists.own) {
          items.push({
            type: "playlist",
            key: `own-${playlist.id}`,
            id: playlist.id,
            cover: playlist.cover,
            name: playlist.name,
          });
        }
      }
    }

    if (user.getUserPlayLists.like.length) {
      items.push({ type: "divider", key: "divider-liked" });
      if (sectionOpen.liked) {
        for (const playlist of user.getUserPlayLists.like) {
          items.push({
            type: "playlist",
            key: `liked-${playlist.id}`,
            id: playlist.id,
            cover: playlist.cover,
            name: playlist.name,
          });
        }
      }
    }
  }

  return items;
});

const toggleSection = (key: SidebarSectionKey) => {
  sectionOpen[key] = !sectionOpen[key];
  resetSidebarScrollShadow();
};

const {
  component: CreatePlaylistComponent,
  instance: createPlaylistRef,
  open: withCreatePlaylist,
} = useLazyModal<{ openCreatePlaylist: () => void }>(
  () => import("@/components/DataModal/CreatePlaylist.vue"),
);

/**
 * Open the create-playlist dialog, and make sure 我的歌单 is expanded so the new
 * entry is visible when it lands — creating a playlist into a collapsed section
 * looks like nothing happened.
 */
const openCreatePlaylistModal = () => {
  sectionOpen.own = true;
  void withCreatePlaylist((modal) => modal.openCreatePlaylist());
};

const resetSidebarScrollShadow = () => {
  sidebarShowTopShadow.value = false;
  sidebarShowBottomShadow.value = false;
};

const handleSidebarScroll = (event: Event) => {
  if (!(event.target instanceof HTMLElement)) {
    resetSidebarScrollShadow();
    return;
  }

  const { scrollTop, clientHeight, scrollHeight } = event.target;
  const awayFromTop = scrollTop > 2;
  sidebarShowTopShadow.value = awayFromTop;
  sidebarShowBottomShadow.value = awayFromTop && scrollTop + clientHeight < scrollHeight - 2;
};

// Tauri detection
const isTauri = ref(false);
onMounted(() => {
  reducedMotionQuery?.addEventListener("change", onReducedMotionChange);
  isTauri.value = isTauriRuntime();
  if (isTauri.value) checkForUpdate({ silent: true });
});

onBeforeUnmount(() => {
  reducedMotionQuery?.removeEventListener("change", onReducedMotionChange);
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

watch(
  () => [
    setting.sidebarCollapsed,
    collapsedNavItems.value.length,
    user.getUserPlayLists.own.length,
    user.getUserPlayLists.like.length,
  ],
  () => {
    resetSidebarScrollShadow();
  },
);

const goToPlaylist = (id: number) => {
  router.push({ path: "/playlist", query: { id, page: 1 } });
};
// The playlist is in the query, which router-link's active matching ignores.
const isOpenPlaylist = (id: number) => route.name === "playlist" && Number(route.query.id) === id;

const { isLikeOrDislike, toChangeLike, toDelPlayList } = usePlaylistActions();
const playlistUpdateRef = ref<InstanceType<typeof PlaylistUpdate> | null>(null);
const playlistMenuShow = ref(false);
const playlistMenuSheet = ref(false);
const playlistMenuX = ref(0);
const playlistMenuY = ref(0);
const playlistMenuOptions = ref<DropdownOption[] | null>(null);
const menuIcon = (icon: Component) => () => h(NIcon, null, { default: () => h(icon) });

// Own playlists can be edited and deleted, liked ones uncollected: what the playlist cards offer.
const openPlaylistMenu = (e: MouseEvent, id: number) => {
  e.preventDefault();
  const own = user.getUserPlayLists.own.find((playlist) => playlist.id === id);
  const playlist = own ?? user.getUserPlayLists.like.find((entry) => entry.id === id);
  if (!playlist) return;
  playlistMenuSheet.value = isTouchContextMenu(e);
  // Close first so a second right-click reopens the dropdown at the new point.
  playlistMenuShow.value = false;
  nextTick(() => {
    const uncollected = isLikeOrDislike("playlist", id);
    playlistMenuOptions.value = [
      {
        key: "update",
        label: t("menu.update"),
        show: Boolean(own),
        icon: menuIcon(Editor),
        props: { onClick: () => playlistUpdateRef.value?.openUpdateModal(playlist) },
      },
      {
        key: "del",
        label: t("menu.del"),
        show: Boolean(own),
        icon: menuIcon(DeleteFour),
        props: { onClick: () => toDelPlayList(playlist) },
      },
      {
        key: "likePlaylist",
        label: uncollected
          ? t("menu.collection", { name: t("general.name.playlist") })
          : t("menu.cancelCollection", { name: t("general.name.playlist") }),
        show: !own,
        icon: menuIcon(uncollected ? Like : Unlike),
        props: { onClick: () => toChangeLike("playlist", id) },
      },
      {
        key: "copy",
        label: t("menu.copy", { name: t("general.name.playlist"), other: t("general.name.link") }),
        icon: menuIcon(LinkTwo),
        props: { onClick: () => copyNeteaseLink("playlist", id) },
      },
    ];
    playlistMenuX.value = e.clientX;
    playlistMenuY.value = e.clientY;
    playlistMenuShow.value = true;
  });
};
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
    width 0.22s ease-in-out,
    padding 0.22s ease-in-out;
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

.sidebar-scroll {
  height: 100%;
  min-height: 0;
  max-height: 100%;
  min-width: 0;
  width: 100%;
  overflow: hidden;
  overscroll-behavior: contain;
}

.sidebar-virtual {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  overscroll-behavior: contain;
  scrollbar-width: none;
  touch-action: pan-y;

  :deep(.v-vl),
  :deep(.v-vl-items),
  :deep(.n-virtual-list) {
    overflow-x: hidden !important;
    overscroll-behavior: contain;
  }

  :deep(.v-vl) {
    scrollbar-width: none;
  }

  :deep(.v-vl::-webkit-scrollbar) {
    display: none;
  }

  &.expanded,
  &.expanded :deep(.v-vl),
  &.expanded :deep(.v-vl-items),
  &.expanded :deep(.n-virtual-list) {
    width: 100% !important;
    min-width: 0 !important;
    max-width: 100% !important;
  }

  &.collapsed,
  &.collapsed :deep(.v-vl),
  &.collapsed :deep(.v-vl-items),
  &.collapsed :deep(.n-virtual-list) {
    width: 56px !important;
    min-width: 56px !important;
    max-width: 56px !important;
  }
}

.sidebar-virtual-row {
  height: 38px;
  display: flex;
  align-items: center;
  overflow: hidden;
  box-sizing: border-box;

  &.expanded {
    width: 100%;
    min-width: 0;
    padding: 2px 8px;
    justify-content: stretch;
  }

  &.collapsed {
    width: 56px;
    min-width: 56px;
    max-width: 56px;
    padding-inline: 8px;
    justify-content: center;
  }

  &.type-section {
    padding-top: 4px;
  }
}

.sidebar-virtual-divider {
  width: 14px;
  height: 1px;
  border-radius: var(--radius-pill);
  background-color: var(--sidebar-divider);
}

.sidebar-section {
  padding: 1px 8px;
  max-width: 100%;
  box-sizing: border-box;
  transition: padding var(--duration-300) var(--ease-out);

  &.collapsed {
    padding: 1px 8px;
  }

  & + .sidebar-section {
    margin-top: 10px;
    padding-top: 2px;
  }
}

.sidebar-primary {
  padding-top: 4px;
}

.sidebar-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 24px;
  color: var(--sidebar-text-secondary);
  padding: 1px 7px 3px 11px;
  white-space: nowrap;
  overflow: hidden;
  cursor: pointer;
  opacity: 1;
  position: relative;
  transition:
    color var(--duration-200),
    opacity 0.18s ease,
    padding 0.22s ease;

  .section-toggle {
    appearance: none;
    flex: 1;
    min-width: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  span {
    opacity: 1;
    transition: opacity var(--duration-200) var(--ease-out);
  }

  .section-actions {
    display: flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }

  .section-action {
    // Only shown on hover/focus of the header: a permanently visible `+` in an
    // 11px uppercase label row reads as clutter. Kept at opacity 0 rather than
    // `display: none` so it does not reflow the header on hover.
    opacity: 0;
    padding: 2px;
    border-radius: var(--radius-sm, 4px);
    transition:
      opacity 0.18s ease,
      background-color 0.18s ease,
      color 0.18s ease;

    @media (hover: hover) {
      &:hover {
        color: var(--sidebar-text);
        background-color: var(--sidebar-item-hover, rgba(128, 128, 128, 0.16));
      }
    }
  }

  .section-chevron {
    opacity: 0.68;
    transition:
      opacity var(--duration-200),
      transform var(--duration-200);

    &.open {
      transform: rotate(90deg);
    }
  }

  @media (hover: hover) {
    &:hover {
      color: var(--sidebar-text);

      .section-chevron {
        opacity: 1;
      }

      .section-action {
        opacity: 0.72;
      }
    }
  }
}

// Touch has no hover, so the action would be unreachable there.
@media (hover: none) {
  .sidebar-section-header .section-action {
    opacity: 0.72;
  }
}

.sidebar-virtual-section-header {
  width: 100%;
  min-height: 32px;
  box-sizing: border-box;
}

.sidebar-section-content {
  overflow: hidden;
}

.sidebar-section.collapsed {
  .sidebar-section-header {
    padding: 1px 0 3px;
    cursor: default;
    opacity: 1;
    pointer-events: none;

    span,
    .n-icon {
      opacity: 0;
    }

    &::after {
      content: "";
      position: absolute;
      left: 13px;
      right: 13px;
      top: 50%;
      height: 1px;
      border-radius: var(--radius-pill);
      background-color: var(--sidebar-divider);
      transform: translateY(-50%);
    }
  }
}

.sidebar-empty {
  font-size: 12px;
  color: var(--sidebar-text-secondary);
  padding: 8px 12px;
  white-space: nowrap;
  overflow: hidden;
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

.sidebar-user {
  display: grid;
  grid-template-columns: var(--sidebar-item-slot) minmax(0, 1fr);
  align-items: center;
  width: 100%;
  margin-top: 4px;
  padding: 0;
  min-height: 32px;
  border-radius: var(--radius-md);
  background-color: var(--sidebar-hover-bg);
  cursor: pointer;
  transition: background-color var(--duration-200) var(--ease-out);
  overflow: hidden;
  white-space: nowrap;

  &.collapsed {
    grid-template-columns: var(--sidebar-item-slot) 0;
  }

  :deep(.n-avatar) {
    justify-self: center;
  }

  @media (hover: hover) {
    &:hover {
      background-color: var(--sidebar-active-bg);
    }
  }
}

.sidebar-user-name {
  min-width: 0;
  padding-right: 10px;
  font-size: 13px;
  color: var(--sidebar-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: 1;
  transform: translateX(0);
  transition:
    opacity var(--duration-200) ease var(--duration-100),
    transform var(--duration-300) ease;

  &.hidden {
    opacity: 0;
    transform: translateX(-4px);
    transition:
      opacity var(--duration-100) ease,
      transform var(--duration-300) ease;
  }
}

// Text fade transition for section titles
.sidebar-text-fade-enter-active {
  transition: opacity var(--duration-200) var(--ease-out) var(--duration-150);
}

.sidebar-text-fade-leave-active {
  transition: opacity var(--duration-150) var(--ease-out);
}

.sidebar-text-fade-enter-from,
.sidebar-text-fade-leave-to {
  opacity: 0;
}
</style>
