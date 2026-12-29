<template>
  <SettingsRow>
    <template #below>
      <div class="identity">
        <img class="logo" :src="siteLogo" :alt="siteTitle" />
        <div class="meta">
          <div class="title-row">
            <span class="name">{{ siteTitle }}</span>
            <n-tag round size="small" :bordered="false" type="primary">v{{ version }}</n-tag>
          </div>
          <span class="desc">{{ siteDesc }}</span>
          <span class="desc">
            © 2020–{{ new Date().getFullYear() }} {{ appInfo.author }} ·
            {{ t("setting.aboutLicense") }}
            <template v-if="icp">
              · <n-a href="https://beian.miit.gov.cn/" target="_blank">{{ icp }}</n-a>
            </template>
          </span>
        </div>
      </div>
    </template>
  </SettingsRow>

  <SettingsRow :label="runtimeLabel" :tip="platform">
    <n-button strong secondary round size="small" @click="copyRuntimeInfo">
      {{ t("setting.aboutCopyInfo") }}
    </n-button>
  </SettingsRow>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { appInfo } from "@/utils/app/appInfo";
import { getRuntimeInfo, type RuntimeInfo } from "@/utils/app/systemInfo";
import SettingsRow from "./SettingsRow.vue";

const { t } = useI18n();

const siteTitle = import.meta.env.VITE_SITE_TITLE;
const siteDesc = import.meta.env.VITE_SITE_DES;
const siteLogo = (import.meta.env.VITE_SITE_LOGO as string) || "/favicon.ico";
const icp = import.meta.env.VITE_ICP || null;

const runtime = ref<RuntimeInfo | null>(null);

const version = computed(() => runtime.value?.appVersion ?? appInfo.version);
const runtimeLabel = computed(() => {
  const { kind, tauriVersion } = runtime.value ?? {};
  const names = {
    desktop: "setting.aboutRuntimeDesktop",
    mobile: "setting.aboutRuntimeMobile",
    web: "setting.aboutRuntimeWeb",
  };
  const name = t(names[kind ?? "web"]);
  return tauriVersion ? `${name} · Tauri ${tauriVersion}` : name;
});
/** The system, its architecture and the web engine, as far as they are known. */
const platform = computed(() => {
  const { os, arch, engine } = runtime.value ?? {};
  return [os, arch, engine].filter(Boolean).join(" · ");
});

const copyRuntimeInfo = async () => {
  const text = [`${siteTitle} v${version.value}`, runtimeLabel.value, platform.value].join("\n");
  try {
    await navigator.clipboard.writeText(text);
    $message?.success(t("setting.aboutCopied"));
  } catch {
    $message?.error(t("setting.aboutCopyFailed"));
  }
};

onMounted(async () => {
  runtime.value = await getRuntimeInfo();
});
</script>

<style lang="scss" scoped>
.identity {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 4px 0;

  .logo {
    flex: 0 0 auto;
    width: 54px;
    height: 54px;
    border-radius: var(--radius-md);
    object-fit: cover;
  }

  .meta {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .title-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;

    .name {
      font-size: var(--font-size-title-small);
      font-weight: 700;
      line-height: var(--line-height-heading);
    }
  }

  .desc {
    font-size: var(--font-size-caption);
    line-height: var(--line-height-body);
    color: var(--text-secondary);
  }
}
</style>
