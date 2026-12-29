<!-- The head of the About page: what this is and which one, and under it what it runs on. -->
<template>
  <div class="about">
    <img class="logo" :src="siteLogo" alt="" />
    <h2 class="name">{{ siteTitle }}</h2>
    <button type="button" class="version" :title="t('setting.aboutCopyInfo')" @click="copyInfo">
      v{{ version }}
      <n-icon :component="ContentCopyRound" />
    </button>
    <p class="desc">{{ siteDesc }}</p>

    <dl class="runtime">
      <div v-for="[name, value] in facts" :key="name">
        <dt>{{ name }}</dt>
        <dd>{{ value }}</dd>
      </div>
    </dl>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { ContentCopyRound } from "@vicons/material";
import { appInfo } from "@/utils/app/appInfo";
import { getRuntimeInfo, type RuntimeInfo } from "@/utils/app/systemInfo";

const { t } = useI18n();

const siteTitle = import.meta.env.VITE_SITE_TITLE;
const siteDesc = import.meta.env.VITE_SITE_DES;
const siteLogo = (import.meta.env.VITE_SITE_LOGO as string) || "/favicon.ico";

const KINDS = {
  desktop: "setting.aboutRuntimeDesktop",
  mobile: "setting.aboutRuntimeMobile",
  web: "setting.aboutRuntimeWeb",
};

const runtime = ref<RuntimeInfo | null>(null);

const version = computed(() => runtime.value?.appVersion ?? appInfo.version);
/** What it runs on, as far as that is known. */
const facts = computed(() => {
  if (!runtime.value) return [];
  const { kind, tauriVersion, webVersion, os, arch, engine } = runtime.value;
  return [
    [t(KINDS[kind]), tauriVersion ? `Tauri ${tauriVersion}` : `v${webVersion}`],
    [t("setting.aboutSystem"), [os, arch].filter(Boolean).join(" · ")],
    [t("setting.aboutEngine"), engine],
  ].filter(([, value]) => value);
});

/** For a bug report. */
const copyInfo = async () => {
  const lines = facts.value.map((fact) => fact.join(": "));
  try {
    await navigator.clipboard.writeText([`${siteTitle} v${version.value}`, ...lines].join("\n"));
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
// Miuix's lit backdrop, in the theme's colour and what lies to either side of it.
.about {
  --cool: color-mix(in oklch, var(--main-color) 45%, #6d8dff);
  --warm: color-mix(in oklch, var(--main-color) 45%, #ffb35c);

  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 40px 20px 20px;
  text-align: center;
  background:
    radial-gradient(
      70% 90% at 12% 0%,
      color-mix(in srgb, var(--main-color) 26%, transparent),
      transparent
    ),
    radial-gradient(
      60% 90% at 92% 0%,
      color-mix(in srgb, var(--cool) 28%, transparent),
      transparent
    ),
    radial-gradient(
      50% 60% at 55% 0%,
      color-mix(in srgb, var(--warm) 24%, transparent),
      transparent
    );
}

.logo {
  box-sizing: border-box;
  width: 88px;
  height: 88px;
  padding: 14px;
  border-radius: 24px;
  background: #fff;
  box-shadow: var(--shadow-2);
}

.name {
  margin: 16px 0 6px;
  font-size: var(--font-size-large-title);
  font-weight: 700;
  line-height: var(--line-height-heading);
}

.version {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px;
  border: 0;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: var(--font-size-footnote);
  font-variant-numeric: tabular-nums;
  cursor: pointer;

  @media (hover: hover) {
    &:hover {
      background: var(--hover-overlay);
    }
  }

  &:active {
    background: var(--active-overlay);
  }
}

.desc {
  max-width: 42em;
  margin: 10px 0 0;
  font-size: var(--font-size-footnote);
  line-height: var(--line-height-body);
  text-wrap: balance;
  color: var(--text-secondary);
}

.runtime {
  display: grid;
  grid-auto-columns: minmax(0, 1fr);
  grid-auto-flow: column;
  gap: 12px;
  width: 100%;
  // Its place is kept while the system is asked.
  min-height: 44px;
  margin: 28px 0 0;

  dt {
    font-size: var(--font-size-caption);
    line-height: var(--line-height-body);
    color: var(--text-secondary);
  }

  dd {
    margin: 2px 0 0;
    font-size: var(--font-size-footnote);
    font-weight: 600;
    line-height: var(--line-height-body);
  }
}
</style>
