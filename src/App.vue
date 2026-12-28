<template>
  <!-- Standalone windows (tray popup etc.) — bare router-view, no nav/player/titlebar -->
  <template v-if="isStandaloneWindow">
    <router-view />
  </template>
  <!-- Normal app layout -->
  <Provider v-else>
    <div :class="['app-body', { 'bigplayer-open': music.showBigPlayer }, bodyClasses]">
      <div
        :class="[
          'app-layout-wrapper',
          { 'sidebar-collapsed': setting.sidebarCollapsed, covered: music.bigPlayerCovers },
        ]"
      >
        <div class="sidebar-slot">
          <Sidebar />
        </div>
        <n-layout
          :class="[
            'app-layout',
            {
              'player-visible': hasPlayBar,
              'column-open': columnOpen,
              'viewport-resizing': viewportResizing,
            },
          ]"
          :theme-overrides="seeThrough ? transparentLayoutTheme : undefined"
          style="height: 100vh"
        >
          <div v-if="drawsTitleBar" class="nav-drag-layer" data-tauri-drag-region />
          <Nav :class="['app-nav-overlay', { 'tauri-nav': drawsTitleBar }]" />
          <ContentFrame />
          <TopGlass ref="topGlass" />
          <n-layout-content
            position="absolute"
            :class="[
              hasPlayBar ? 'show' : '',
              {
                'settings-route': route.name === 'setting',
              },
            ]"
            :native-scrollbar="false"
            embedded
          >
            <div :class="['content-stage', stageClasses]">
              <main
                ref="mainContent"
                :class="['main', { 'settings-main': route.name === 'setting' }]"
                id="mainContent"
              >
                <BackToTop :above-player="hasPlayBar" />
                <AppLayerHost :top-glass="topGlass?.element ?? null" @scroll="onPageScroll" />
              </main>
              <aside class="queue-column" :aria-hidden="!queueOpen">
                <QueuePanel v-if="columnFits" />
              </aside>
            </div>
          </n-layout-content>
          <LyricPreview :shown="lyricsOpen" />
          <Player />
        </n-layout>
      </div>
      <BottomGlass :has-player="hasPlayBar" />
      <MobileTabBar />
    </div>
    <TitleBar v-if="drawsTitleBar" />
    <TextMenu />
  </Provider>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import TextMenu from "@/components/Common/TextMenu.vue";
import Nav from "@/components/Nav/index.vue";
import AppLayerHost from "@/components/Navigation/AppLayerHost.vue";
import Player from "@/components/Player/index.vue";
import Provider from "@/components/Provider/index.vue";
import QueuePanel from "@/components/QueuePanel/index.vue";
import BackToTop from "@/components/Shell/BackToTop.vue";
import BottomGlass from "@/components/Shell/BottomGlass.vue";
import ContentFrame from "@/components/Shell/ContentFrame.vue";
import LyricPreview from "@/components/Shell/LyricPreview.vue";
import TopGlass from "@/components/Shell/TopGlass.vue";
import { showStartupNotices } from "@/components/Shell/startupNotices";
import { useMainWindow } from "@/components/Shell/useMainWindow";
import { useSession } from "@/components/Shell/useSession";
import { useSideColumn } from "@/components/Shell/useSideColumn";
import { useWindowChrome } from "@/components/Shell/useWindowChrome";
import MobileTabBar from "@/components/Sidebar/MobileTabBar.vue";
import Sidebar from "@/components/Sidebar/index.vue";
import TitleBar from "@/components/TitleBar/index.vue";
import { musicStore, settingStore, siteStore } from "@/store";
import { resetPersistedStorage } from "@/store/resetPersistence";
import { pageCacheKey } from "@/utils/navigation/layers";
import { pageHold } from "@/utils/navigation/pageChrome";
import { setKeepScreenOn } from "@/utils/tauri/platform/screenOrientation";
import { backTopShown, glideToTop } from "@/utils/ui/backTop";
import { currentPageScroller } from "@/utils/ui/pageScroller";

const BACK_TOP_FROM = 180;
const transparentLayoutTheme = { color: "transparent", colorEmbedded: "transparent" };
const siteName = import.meta.env.VITE_SITE_TITLE;

const { t } = useI18n();
const music = musicStore();
const setting = settingStore();
const site = siteStore();
const route = useRoute();

/** A window that holds one page and none of the app around it, such as the tray popup. */
const isStandaloneWindow = computed(() => !!route.meta.standalone);
const hasPlayBar = computed(() => Boolean(music.getPlaylists[0] && music.showPlayBar));
const mainContent = ref<HTMLElement | null>(null);
const topGlass = ref<InstanceType<typeof TopGlass> | null>(null);

// 挂载方法至全局。在 setup 里挂，**不能**放进 onMounted：Vue 的挂载顺序是子先于父，刷新后的首屏页面
// 若在自己的 onMounted 里同步调 `$setSiteTitle`，那时 App 还没跑到，抛出的 TypeError 会中止该子树的
// 挂载 —— 主内容空白，控制台没有 error。同步调的页面有 19 个。
window.$scrollToTop = () => void nextTick(glideToTop);
window.$cleanAll = async () => {
  if ($message) $message.success(t("other.cleanAll"));
  else alert(t("other.cleanAll"));
  await resetPersistedStorage();
  document.location.reload();
};
const showTitle = (title: string) => {
  site.siteTitle = title;
  sessionStorage.setItem("siteTitle", title);
  if (!music.getPlayState) document.title = title;
};
/** The title of each page, and of each of its tabs: they set it once, and are then kept alive. */
const titles = new Map<string, string>();
const titleKeys = () => {
  const page = pageCacheKey(route);
  return [`${page} ${route.path}`, page];
};
window.$setSiteTitle = (val) => {
  if (!val) return showTitle(sessionStorage.getItem("siteTitle") ?? siteName);
  const title = val === siteName ? val : `${val} - ${siteName}`;
  for (const key of titleKeys()) titles.set(key, title);
  showTitle(title);
};
watch(
  () => route.fullPath,
  () => {
    const known = titleKeys().find((key) => titles.has(key));
    if (known) showTitle(titles.get(known)!);
  },
);

const { drawsTitleBar, seeThrough, bodyClasses } = useWindowChrome();
const {
  fits: columnFits,
  open: columnOpen,
  queueOpen,
  lyricsOpen,
  stageClasses,
} = useSideColumn(mainContent, hasPlayBar);
useMainWindow();

// Opt-in: keep the screen on while the lyric player is open and playing (Tauri mobile only).
watch(
  () => setting.keepScreenOnLyrics && music.showBigPlayer && music.getPlayState,
  (on) => void setKeepScreenOn(on),
  { immediate: true },
);

const onPageScroll = (top = currentPageScroller()?.scrollTop ?? 0) => {
  topGlass.value?.follow(top);
  backTopShown.value = top >= BACK_TOP_FROM;
};
watch(pageHold, () => onPageScroll());
// A kept-alive page can come back already offset, and a reload can restore the scroller mid-page;
// neither emits a scroll event.
const resyncScroll = () => void nextTick(() => onPageScroll());
watch(() => route.fullPath, resyncScroll);

/** True while the window is being resized; see `.viewport-resizing` in the styles. */
const viewportResizing = ref(false);
let resizeTimer: ReturnType<typeof setTimeout> | undefined;
const onResize = () => {
  viewportResizing.value = true;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => (viewportResizing.value = false), 200);
};

// 空格暂停与播放
const onKeydown = (event: KeyboardEvent) => {
  if (event.code !== "Space" || route.name === "video") return;
  if (!(event.target instanceof HTMLElement) || event.target.tagName !== "BODY") return;
  event.preventDefault();
  music.setPlayState(!music.getPlayState);
};

onMounted(() => {
  window.addEventListener("resize", onResize);
  window.addEventListener("keydown", onKeydown);
  resyncScroll();
  document.documentElement.setAttribute("lang", setting.language);
  showStartupNotices();
});
onBeforeUnmount(() => {
  window.removeEventListener("resize", onResize);
  window.removeEventListener("keydown", onKeydown);
  clearTimeout(resizeTimer);
});

useSession();
</script>

<style lang="scss" scoped>
.n-layout-content {
  top: 0;
  bottom: var(--layout-content-bottom);
  scroll-padding-top: var(--content-stage-padding-top);
  // Mirrors the clip-path's bottom inset so programmatic scrolls (scrollIntoView,
  // hash anchors) can't park a target in the clipped strip below the frame.
  scroll-padding-bottom: var(--content-stage-padding-y);
  clip-path: inset(
    var(--content-stage-padding-top) var(--content-stage-padding-right)
      var(--content-stage-padding-y) var(--content-stage-padding-x) round var(--radius-panel)
  );
  transition: bottom var(--duration-300) var(--ease-in-out);
  background-color: transparent !important;
  z-index: 1;

  // Only offset the scrollbar owned by this layout content. A descendant selector
  // also catches rails inside routed pages (for example Settings' virtual list),
  // shifting those rails left by the queue width when the inline queue is open.
  > :deep(.n-scrollbar > .n-scrollbar-rail--vertical) {
    right: var(--content-scrollbar-right) !important;
    // `.main` 设了 position:relative + z-index:2，与滚动条 thumb(Naive 内部 z-index:1)
    // 共享同一层叠上下文（.n-scrollbar / .n-scrollbar-container 均不成栈），
    // 内容层因此盖在 thumb 之上、吞掉拖拽。抬高 rail 使 thumb 位于内容之上即可恢复拖拽；
    // rail 轨道本身 pointer-events:none，普通内容点击不受影响。
    z-index: 3;
  }

  // Desktop Settings scrolls inside its own panes; in the mobile shell it is a page like any other.
  @media (min-width: 769px) {
    &.settings-route {
      overflow: hidden;

      :deep(.n-layout-scroll-container) {
        overflow: hidden !important;
      }

      .content-stage {
        height: 100%;
        min-height: 0;
        overflow: hidden;
      }
    }
  }

  .main {
    position: relative;
    z-index: 2;
    flex: 1 1 auto;
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    min-height: var(--content-panel-height);
    margin: 0;
    padding-top: 48px;
    scroll-margin-top: var(--content-stage-padding-top);
    background: transparent;
    transition:
      min-height var(--duration-300) var(--ease-in-out),
      background-color var(--duration-200) var(--ease-out);

    &.settings-main {
      height: var(--content-panel-height);
      min-height: var(--content-panel-height);
      max-height: var(--content-panel-height);
      overflow: hidden;

      // Desktop Settings scrolls inside its own panes (nav + virtual list), not .main;
      // drop global.scss's 54px outer-scroll bottom padding so the panes reach the frame bottom.
      @media (min-width: 769px) {
        padding-inline: clamp(16px, 2.5vw, 28px);
        padding-bottom: 16px;
      }
    }
  }

  .content-stage {
    position: relative;
    min-height: 100%;
    box-sizing: border-box;
    display: flex;
    align-items: stretch;
    justify-content: flex-start;
    gap: 0;
    padding: var(--content-stage-padding-y) var(--content-stage-padding-right)
      var(--content-stage-padding-y) var(--content-stage-padding-x);
    padding-top: var(--content-stage-padding-top);
    scroll-margin-top: 0;

    // On the curve of `.queue-column` and the frame, or closing the column would push the page back
    // by the gap on the first frame.
    transition: padding-right var(--duration-300) var(--ease-in-out);

    // A page of cards takes and gives back the room in one step, and the cards glide to their new
    // places with the frame (`glideCards`).
    &.glided,
    &.glided .queue-column {
      transition-property: opacity, transform;
    }

    // Over `.main`, whose cards cross the column's edge on their way.
    &.glided .queue-column {
      z-index: 3;
    }

    // The queue then fades where it stood, over the room the page has already taken back.
    &.glided.column-leaving .queue-column {
      flex-basis: var(--side-column-width);
      width: var(--side-column-width);
      margin: 0 calc(-1 * var(--content-stage-padding-right)) 0
        calc(var(--content-stage-padding-right) - var(--side-column-width));
    }

    // Out of sight, still laid out.
    &:not(.queue-open, .column-leaving) :deep(.queue-bars span) {
      animation-play-state: paused;
    }

    // The room; the lyrics (LyricPreview) stand over it when it is not the queue's.
    &.column-open .queue-column {
      flex-basis: var(--side-column-width);
      width: var(--side-column-width);
    }

    &.queue-open .queue-column {
      opacity: 1;
      transform: translateX(0);
      pointer-events: auto;
    }
  }

  .queue-column {
    flex: 0 0 0;
    z-index: 0;
    width: 0;
    min-width: 0;
    height: var(--content-panel-height);
    position: sticky;
    top: var(--content-stage-padding-top);
    overflow: hidden;
    opacity: 0;
    transform: translateX(16px);
    pointer-events: none;
    transition:
      opacity var(--duration-200) var(--ease-out),
      transform var(--duration-300) var(--ease-in-out),
      flex-basis var(--duration-300) var(--ease-in-out),
      width var(--duration-300) var(--ease-in-out);

    :deep(.queue-panel) {
      // Its text does not wrap anew while the column opens around it.
      width: var(--side-column-width);
      height: 100%;
    }
  }

  // The column only exists at >= 1041px (SIDE_COLUMN_MEDIA_QUERY); below it the queue is
  // PlayListDrawer's popover.
  @media (max-width: 1040px) {
    .queue-column {
      display: none;
    }
  }

  @media (max-width: 768px) {
    clip-path: none;
    // The bottom chrome (mini player + tab bar) is glass, so content has to pass
    // *under* it. Each page scrolls in its own sheet over this whole box and pads
    // itself clear of the chrome (AppLayerHost.vue).
    bottom: 0;

    .content-stage,
    .content-stage.column-open {
      // As .app-body: a percentage has no height to resolve against inside naive's scrollbar.
      height: 100vh;
      padding: 0;
    }

    .main,
    .main.settings-main {
      height: auto;
      min-height: 0;
      max-height: none;
      padding: 0;
      overflow: visible;
    }
  }
}

// AMLL-style: .app-body is the outer wrapper (no transform → ::after position:fixed works)
// .app-layout-wrapper is the flexbox container that holds sidebar + content
.app-body {
  height: 100vh;
  overflow: hidden;
  background-color: var(--app-shell-bg, var(--layout-bg, #fff));

  // Dark overlay — on the non-transformed wrapper so position:fixed covers the full viewport
  &::after {
    content: "";
    display: block;
    position: fixed;
    left: 0;
    top: 0;
    width: 100vw;
    height: 100vh;
    pointer-events: none;
    opacity: 0;
    background-color: #000;
    transition: opacity var(--duration-500) var(--ease-out);
    z-index: var(--z-player-scrim);
  }

  &.bigplayer-open::after {
    opacity: 0.75;
    // Scrim 作为模态背板：BigPlayer 打开时吞掉未被其捕获的指针输入，
    // 防止点击穿透到下方层级更低的 mini player(.player z-index:2) 与主内容。
    // BigPlayer(z-index:2000) 在 scrim(1999) 之上，其自身交互不受影响；
    // TitleBar(9999)、侧栏搜索浮层(--z-search-overlay:2200) 亦在其上，窗口控制仍可点。
    pointer-events: auto;

    // 手机上遮罩由 BigPlayer 按开合进度自己画（像抽屉的背板）；这里只留吞指针的作用。
    @media (max-width: 768px) {
      opacity: 0;
    }
  }

  &.native-traffic-lights {
    --app-titlebar-gap: 0px;
    // The system puts the lights 9 to 69px in, past the 56px collapsed sidebar (macOS 26; a little
    // further left before): 78px holds them, centred.
    --sidebar-collapsed-gutter: 11px;
  }

  // Controls on the left (traffic lights, or DOM ones by the desktop's layout): nothing
  // to clear on the right, and the sidebar header starts below them.
  &.native-traffic-lights,
  &.titlebar-left {
    --app-titlebar-width: 0px;
    --app-native-traffic-light-reserve-y: 42px;

    :deep(.sidebar .sidebar-header) {
      min-height: calc(var(--app-native-traffic-light-reserve-y) + 46px);
      padding-top: var(--app-native-traffic-light-reserve-y);
    }
  }

  &.native-window-effect {
    background: transparent;

    .app-layout-wrapper {
      background: transparent !important;
    }

    .app-layout {
      background: transparent !important;
    }

    :deep(.sidebar) {
      background: transparent;
    }

    :deep(.sidebar .sidebar-header),
    :deep(.sidebar .sidebar-footer) {
      background: transparent;
    }

    :deep(.queue-panel) {
      background: transparent;
    }

    :deep(.player) {
      --player-surface-bg: transparent;
      --player-surface-border: transparent;
      background: transparent !important;
      border-top-color: transparent;
      box-shadow: none;
    }

    :deep(.player::before) {
      background: transparent;
      box-shadow: none;
    }
  }
}

.app-layout-wrapper {
  display: flex;
  height: 100vh;
  background-color: var(--app-shell-bg, var(--layout-bg, #fff));
  overflow: hidden;

  .bigplayer-open & {
    overflow: hidden;
  }

  // Out of sight under the open player (`desktopSettled` in BigPlayer). Not content-visibility:
  // closing reads the page's scroll offset first, which then lays the skipped page out, and again
  // as it wakes.
  &.covered {
    visibility: hidden;
  }
}

// Holds the sidebar's place in the row, in step with the sidebar's own width. The page is laid out
// on every frame of it, and WebKit does that as fast as it slid the finished page over, now that the
// covers' badges have no glass there.
.sidebar-slot {
  flex: 0 0 auto;
  width: var(--sidebar-width);
  transition: width 0.22s ease-in-out;

  @media (max-width: 768px) {
    display: none;
  }
}

.app-layout {
  position: relative;
  flex: 1;
  min-width: 0;
  --content-stage-padding-x: 0px;
  --content-stage-padding-right: calc(8px + var(--app-shell-edge-right));
  // Effectively the *bottom* gap: the top edge has its own
  // --content-stage-padding-top, and .content-stage re-overrides padding-top
  // after the shorthand uses this for both.
  --content-stage-padding-y: 0px;
  --content-stage-padding-top: calc(var(--app-shell-top-gap) + var(--app-shell-edge-top));
  // Where a routed page's own `position: sticky` chrome may pin. The Nav floats
  // *over* the scrollport (position: fixed, z-index 1600) and the scrollport's top
  // is additionally clipped away by --content-stage-padding-top, so a page pinning
  // at 0 pins behind the Nav and outside the clip — the element simply disappears
  // as you scroll. This is the Nav's bottom edge (--app-floating-control-top plus
  // the 34px .nav height) plus 2px, i.e. the same 48px `.main`'s padding-top uses
  // to clear it. Pages cannot compute this themselves: --nav-control-height and the
  // Nav's own tokens are declared inside `.nav`.
  --content-sticky-top: calc(var(--app-floating-control-top) + 36px);
  // The same for `position: sticky; bottom`: how much of the scrollport's bottom is
  // hidden. On desktop the scroller already stops above the play bar, so only the
  // clip inset remains; on mobile it runs under the glass bottom chrome (see below).
  --content-sticky-bottom: var(--content-stage-padding-y);
  --content-scrollbar-right: calc(var(--content-stage-padding-right) + 2px);
  --player-right-inset: var(--content-stage-padding-right);
  --layout-content-bottom: 0px;
  --side-column-width: var(--app-side-column-width);
  --content-panel-height: calc(
    100vh - var(--layout-content-bottom) - var(--content-stage-padding-top) - var(
        --content-stage-padding-y
      )
  );
  background-color: var(--app-shell-bg, var(--layout-bg, #fff)) !important;

  &.player-visible {
    --layout-content-bottom: calc(70px + var(--app-shell-edge-bottom));
  }

  // The shell's geometry is built from vw clamps, breakpoint vars and 100vh. Its transitions
  // are for column / play-bar toggles; during a window drag they would make the panel, queue
  // and content trail the window, and re-open the column from width 0 crossing 1041px.
  &.viewport-resizing {
    .n-layout-content,
    .main,
    .content-stage,
    .queue-column,
    .content-panel-frame,
    .content-top-shadow {
      transition: none;
    }
  }

  // With the play bar hidden the frame had nothing holding it off the window
  // bottom, so it ran flush to the edge while the top kept its shell gap. Mirror
  // the top gap. When the play bar IS visible it already provides that inset via
  // --layout-content-bottom, so this stays 0 there.
  //
  // Desktop only: the mobile shell is edge-to-edge (padding-top and
  // padding-right both collapse to 0 under 768px) and always has the tab bar
  // below, so a gap there would be out of place.
  @media (min-width: 769px) {
    &:not(.player-visible) {
      --content-stage-padding-y: calc(var(--app-shell-top-gap) + var(--app-shell-edge-bottom));
    }
  }

  &.column-open {
    --content-stage-padding-right: var(--app-shell-edge-right);
    --content-scrollbar-right: calc(var(--side-column-width) + 2px + var(--app-shell-edge-right));
    --player-right-inset: calc(var(--side-column-width) + 8px + var(--app-shell-edge-right));
  }

  @media (max-width: 768px) {
    --content-stage-padding-top: 0px;
    --content-stage-padding-right: 0px;
    --content-scrollbar-right: 0px;
    --player-right-inset: 0px;
    // Below the top glass band, not just the Nav: the band (`.content-top-shadow`) paints
    // above the whole scroller, so a toolbar pinned inside it was blurred and unclickable.
    --content-sticky-top: var(--app-mobile-glass-bottom);
    --content-sticky-bottom: var(--layout-content-bottom);
    // 底部 chrome 的高度统一由 :root 的 --app-bottom-chrome* 提供
    // (global.scss)，其中 tab bar 高度已经含 safe-area-bottom，不要再加一次。
    --layout-content-bottom: var(--app-bottom-chrome);

    &.player-visible {
      --layout-content-bottom: var(--app-bottom-chrome-with-player);
    }
  }
}

.nav-drag-layer {
  position: fixed;
  top: 0;
  left: var(--sidebar-width, 208px);
  right: calc(
    var(--app-floating-control-inset, 14px) + var(--app-titlebar-width, 114px) +
      var(--app-titlebar-gap, 10px)
  );
  height: var(--app-drag-region-height);
  z-index: var(--z-nav-drag);
  pointer-events: auto;
  // Keep the native drag region in lockstep with the animated sidebar.
  // --sidebar-width changes immediately when the setting flips, while the
  // Sidebar itself eases to its new width over 220ms.
  transition:
    left 0.22s ease-in-out,
    right 0.22s ease-in-out;

  @media (max-width: 768px) {
    display: none;
  }
}

.app-nav-overlay {
  position: fixed;
  top: var(--app-floating-control-top);
  left: calc(var(--sidebar-width, 208px) + var(--app-floating-control-inset, 14px));
  right: calc(var(--app-floating-control-inset, 14px) + var(--app-shell-edge-right));
  width: auto;
  z-index: var(--z-nav);
  pointer-events: none;
  // The sidebar width custom property is discrete; animate dependent fixed
  // offsets so the nav does not jump ahead of the sidebar's width tween.
  transition:
    left 0.22s ease-in-out,
    right 0.22s ease-in-out;

  &.tauri-nav {
    right: calc(
      var(--app-floating-control-inset, 14px) + var(--app-titlebar-width, 114px) +
        var(--app-titlebar-gap, 10px)
    );
  }

  // Left-side controls are wider than the collapsed sidebar; the nav starts past them.
  .titlebar-left &.tauri-nav {
    left: max(
      calc(var(--sidebar-width, 208px) + var(--app-floating-control-inset, 14px)),
      calc(
        var(--app-floating-control-inset, 14px) + var(--app-titlebar-left-width, 114px) +
          var(--app-titlebar-gap, 10px)
      )
    );
  }

  @media (max-width: 768px) {
    top: 0;
    left: 12px;
    right: 12px;
    width: auto;
  }
}

// Video fullscreen (Plyr native or CSS fallback): rotating a phone to landscape pushes
// width past 768px into the desktop shell, whose clip-path and z-index on .n-layout-content
// would otherwise clip and bury the fullscreen player behind the desktop chrome.
// Each selector sits whole inside :global(): Vue drops anything after a scoped `:global(x)`,
// which once collapsed the hiding rule to `html.video-fullscreen` and blanked the app.
:global(html.video-fullscreen .n-layout-content) {
  clip-path: none !important;
  z-index: auto !important;
}

:global(html.video-fullscreen .n-layout-content .main) {
  z-index: auto !important;
}

:global(html.video-fullscreen .app-nav-overlay),
:global(html.video-fullscreen .content-top-shadow),
:global(html.video-fullscreen .content-panel-frame) {
  visibility: hidden !important;
}
</style>
