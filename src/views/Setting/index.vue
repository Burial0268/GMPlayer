<template>
  <!-- 窄屏：先看到分区列表，点进去是一层新页面（有返回按钮和侧滑返回），里面的链接再进一层。 -->
  <div v-if="isMobile" class="setting">
    <h1 class="title" data-navigation-title="page">{{ title }}</h1>
    <SettingsWorkspace v-if="detail" class="content" :section="detail" paged @open="openSection" />
    <ul v-else class="section-list">
      <li v-for="s in roots" :key="s.key">
        <button type="button" class="section-row" @click="openSection(s.key)">
          <n-icon class="row-icon" :size="22" :component="s.icon" />
          <span class="row-label">{{ resolve(s.label) }}</span>
          <n-icon class="row-chevron" :size="18" :component="Right" />
        </button>
      </li>
    </ul>
  </div>

  <div v-else class="setting">
    <h1 class="title">{{ title }}</h1>
    <SettingsWorkspace v-model:active="active" class="content" />
  </div>
</template>

<script setup lang="ts">
import { useRoute, useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import SettingsWorkspace from "@/components/Settings/SettingsWorkspace.vue";
import { resolveSectionKey, useSettingsSections } from "@/components/Settings/useSettingsSections";
import { useSettingText } from "@/components/Settings/useSettingText";
import { Right } from "@icon-park/vue-next";
import { NIcon } from "naive-ui";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { useLayerNavigation } from "@/utils/navigation";

const { t } = useI18n();
const { resolve } = useSettingText();
const route = useRoute();
const router = useRouter();

const { isMobile } = useResponsiveLayout();
const navigation = useLayerNavigation();
const { sections } = useSettingsSections();
const roots = computed(() => sections.value.filter(({ parent }) => !parent));
const find = (key: string | null) => sections.value.find((section) => section.key === key);

// The query id is what gives each section its own page-cache key (and so its own layer).
const detail = computed(() => (route.query.id ? resolveSectionKey(route.query.id) : null));
const title = computed(
  () => (isMobile.value && resolve(find(detail.value)?.label)) || t("nav.avatar.setting"),
);
const openSection = (key: string) =>
  navigation.openPage(
    { name: "setting", params: { section: key }, query: { id: key } },
    { label: find(key)?.label },
  );

const active = computed({
  get: () => resolveSectionKey(route.params.section),
  set: (section) => {
    if (section !== route.params.section) {
      void router.replace({ name: "setting", params: { section } });
    }
  },
});

onMounted(() => {
  $setSiteTitle(t("nav.avatar.setting"));
  if (typeof $scrollToTop !== "undefined") $scrollToTop();
});
</script>

<style lang="scss" scoped>
.setting {
  height: 100%;
  max-height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  overflow: hidden;

  .title {
    flex: 0 0 auto;
    margin: 4px 0 16px;
    font-size: var(--font-size-large-title);
    line-height: var(--line-height-heading);
    font-weight: 700;
  }

  .content {
    flex: 1 1 auto;
    min-height: 0;
    box-sizing: border-box;
    overflow: hidden;
  }
}

@media (max-height: 620px) and (min-width: 769px) {
  .setting .title {
    margin: 0 0 8px;
    font-size: var(--font-size-title);
  }
}

.section-list {
  list-style: none;
  margin: 0;
  padding: 0;
  border-radius: var(--radius-panel);
  background: var(--surface-elevated);
  overflow: hidden;

  .section-row {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 56px;
    padding: 0 16px;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;

    &:active {
      background: var(--active-overlay);
    }
  }

  .row-icon {
    color: var(--main-color);
  }

  .row-label {
    flex: 1;
    min-width: 0;
  }

  .row-chevron {
    opacity: 0.4;
  }
}

@media (max-width: 768px) {
  .setting {
    height: auto;
    max-height: none;
    overflow: visible;

    .title {
      margin-top: 12px;
    }

    .content {
      min-height: 72vh;
      overflow: visible;
    }
  }
}
</style>
