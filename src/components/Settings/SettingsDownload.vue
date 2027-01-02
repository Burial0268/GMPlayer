<template>
  <SettingsRow :label="t('download.destination')">
    <template #tip>
      <div class="path">{{ destination }}</div>
      <div v-if="!settings?.dir">{{ t(unsetHint) }}</div>
    </template>
    <n-button v-if="dirIsRevealable(settings)" quaternary round size="small" @click="reveal">
      {{ t("download.reveal") }}
    </n-button>
    <n-button strong secondary round size="small" @click="pick">
      {{ t("download.change") }}
    </n-button>
  </SettingsRow>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { downloadStore } from "@/store";
import { dirIsRevealable, dirLabelOf } from "@/utils/library/download";
import { revealInFileManager } from "@/utils/app/openLink";
import SettingsRow from "./SettingsRow.vue";

const { t } = useI18n();
const download = downloadStore();

const settings = computed(() => download.settings);
const destination = computed(() => dirLabelOf(settings.value) || t("download.noDestination"));
/**
 * Android 没有可以先说出来的默认值，所以这两句话不能共用一句。
 *
 * `defaultDir` 在 Android 上是 app 私有目录，`dirLabelOf` 故意不显示它，于是"会落到
 * 上面这个目录"上面什么都没有。那里真正会发生的是弹一次目录选择框——而 `Download`
 * 从 targetSdk 30 起根本授不了权，所以落点是 Music 下的子目录。
 */
const unsetHint = computed(() =>
  settings.value?.requiresPick
    ? "setting.download.usingDefaultPick"
    : "setting.download.usingDefault",
);

const pick = () => download.pick().catch((error) => $message.error(String(error)));

/** 桌面独有：Android 的 `content://` 文档没有可以交给文件管理器的路径。 */
const reveal = () =>
  revealInFileManager(settings.value!.dir!).catch((error) => $message.error(String(error)));
</script>

<style lang="scss" scoped>
.path {
  word-break: break-all;
}
</style>
