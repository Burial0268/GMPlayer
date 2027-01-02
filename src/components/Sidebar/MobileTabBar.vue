<template>
  <div :class="['mobile-tab-bar', { dark: setting.getSiteTheme === 'dark' }]">
    <button
      v-for="tab in tabs"
      :key="tab.key"
      :class="['tab-item', { active: isActive(tab) }]"
      type="button"
      :aria-current="isActive(tab) ? 'page' : undefined"
      @click="select(tab)"
    >
      <n-icon :size="22" :component="tab.icon" />
      <span class="tab-label">{{ tab.label }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { NIcon } from "naive-ui";
import { HomeTwo, FindOne, Me, SettingTwo } from "@icon-park/vue-next";
import { settingStore } from "@/store";
import { libraryRoute, useLayerNavigation } from "@/utils/navigation";
import { ROOTS, type RootEntry } from "@/utils/navigation/layers";
import { useI18n } from "vue-i18n";
import { currentPageScroller } from "@/utils/ui/pageScroller";
import { prefersReducedMotion } from "@/utils/ui/reducedMotion";
import { yieldToBrowser } from "@/utils/ui/yieldToBrowser";

const { t } = useI18n();
const navigation = useLayerNavigation();
const setting = settingStore();

/**
 * The "library" tab's destination depends on being signed in.
 *
 * `/user` is behind a `needLogin` guard, so for a signed-out user it bounces to
 * `/login` with an error toast — which was, in practice, the *only* way to sign
 * in on mobile: the other two login entry points in the app are the sidebar
 * avatar (desktop-only) and a card on the home page. Sending the tab to
 * `/local` instead removes that bounce, so `views/Local/index.vue` carries a
 * login banner to replace it. The two changes belong together; splitting them
 * leaves a mobile build with no way to log in at all.
 */
const libraryTarget = computed(libraryRoute);

const details = computed(() => ({
  home: { to: "/", icon: HomeTwo, label: t("sidebar.tab.home") },
  discover: { to: "/discover", icon: FindOne, label: t("sidebar.tab.discover") },
  library: { to: libraryTarget.value, icon: Me, label: t("sidebar.tab.library") },
  settings: { to: "/setting/appearance", icon: SettingTwo, label: t("sidebar.tab.settings") },
}));
const tabs = computed(() => ROOTS.map((key) => ({ key, ...details.value[key] })));

/** The tab tapped, until its page is up: the bar answers in the tap's own frame, ahead of the page. */
const tapped = ref<RootEntry>();
const isActive = (tab: { key: RootEntry }) =>
  (tapped.value ?? navigation.current.value?.root) === tab.key;
const answered = () => (tapped.value = undefined);
watch(() => navigation.current.value?.id, answered);
onBeforeUnmount(navigation.onNavigationCancelled(answered));

const select = async (tab: { key: RootEntry; to: string }) => {
  tapped.value = tab.key;
  await yieldToBrowser();
  if (tapped.value !== tab.key) return;
  if (navigation.switchRoot(tab.key, tab.to)) return;
  answered();
  // Re-tapping the tab whose root is already showing scrolls it to the top, as native tab bars do.
  currentPageScroller()?.scrollTo({
    top: 0,
    behavior: prefersReducedMotion() ? "instant" : "smooth",
  });
};
</script>

<style lang="scss" scoped>
.mobile-tab-bar {
  display: none;
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  // --app-tab-bar-height is the 56px tab row PLUS --app-safe-area-bottom (the latter is
  // 0px off Tauri mobile). border-box is load-bearing here: this project has no universal
  // box-sizing reset, so under the default content-box the padding below was ADDED to the
  // height and the bar rendered one whole safe-area inset taller than every other
  // bottom-chrome consumer assumed — which is what offset the mini player sitting on it.
  box-sizing: border-box;
  height: var(--app-tab-bar-height);
  padding-bottom: var(--app-safe-area-bottom, 0px);
  // No fill and no top divider: this bar and the mini player above it share one glass
  // surface (.bottom-glass in Shell/BottomGlass.vue). Painting a background here would put a second
  // material on top of it and bring back the color step between the two bars.
  background-color: transparent;
  z-index: 1000;
  justify-content: space-around;
  align-items: center;
  will-change: transform;

  // The big player rises over it, and it goes down (useMiniBar).
  &[data-lifted] {
    z-index: 2101;
    pointer-events: none;
  }

  @media (max-width: 768px) {
    display: flex;
  }
}

.tab-item {
  // Element is a <button> (a11y), so it needs the reset a bare <div> didn't.
  border: 0;
  padding: 0 2px;
  font: inherit;
  background: transparent;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  flex: 1;
  min-width: 0;
  height: 100%;
  cursor: pointer;
  // Inactive labels are 10px, so they need the 4.5:1 floor against the glass rather than
  // the ~2.8:1 that #999 gave. The compressed backdrop sits lighter than the flat #fff
  // this used to sit on, which costs contrast instead of granting it.
  color: #6b6b73;
  transition: color var(--duration-300) var(--ease-out);

  .dark & {
    color: #adadb5;
  }

  // At once: a transition would only leave the old colour as the page switch gets going.
  &.active {
    color: var(--main-color);
    transition: none;
  }

  &:active {
    transform: scale(0.92);
  }
}

.tab-label {
  max-width: 100%;
  font-size: 10px;
  // overflow: hidden 会裁掉行盒外的部分：line-height 1 切掉英文 g/y 的下半截。
  line-height: normal;
  // 4 equal columns: keep each label on one line and clip cleanly instead of
  // wrapping to a second line that the 56px bar height then cuts in half.
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
