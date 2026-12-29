<template>
  <SettingsRow :label="t('setting.download.title')" :tip="t('setting.download.tip')">
    <n-button strong secondary round size="small" @click="openManager">
      {{ t("download.manager") }}
    </n-button>
    <template v-if="!available" #below>
      <n-alert type="warning" :bordered="false">{{ t("download.tauriOnly") }}</n-alert>
    </template>
  </SettingsRow>

  <template v-if="available">
    <SettingsRow :label="t('download.destination')">
      <template #tip>
        <div class="path">{{ destination }}</div>
        <div v-if="usingDefault">{{ t(defaultHintKey) }}</div>
      </template>
      <n-button v-if="revealable" quaternary size="small" @click="reveal">
        {{ t("download.reveal") }}
      </n-button>
      <n-button strong secondary round size="small" @click="pick">
        {{ t("download.change") }}
      </n-button>
    </SettingsRow>

    <SettingsSelect
      :label="t('setting.download.defaultBr')"
      :tip="t('setting.download.defaultBrTip')"
      :value="settings?.defaultBr ?? 320000"
      :options="brOptions"
      @update:value="(value) => patch({ defaultBr: Number(value) })"
    />

    <SettingsRow
      :label="t('setting.download.concurrency')"
      :tip="t('setting.download.concurrencyTip')"
    >
      <n-input-number
        class="number"
        :value="settings?.concurrency ?? 3"
        :min="1"
        :max="6"
        :step="1"
        @update:value="(value) => patch({ concurrency: Number(value) || 1 })"
      />
    </SettingsRow>

    <SettingsRow :label="t('setting.download.segments')" :tip="t('setting.download.segmentsTip')">
      <n-input-number
        class="number"
        :value="settings?.segments ?? 4"
        :min="1"
        :max="8"
        :step="1"
        @update:value="(value) => patch({ segments: Number(value) || 1 })"
      />
    </SettingsRow>

    <SettingsRow :label="t('setting.download.template')" :tip="t('setting.download.templateTip')">
      <template #below>
        <n-input
          :value="template"
          :placeholder="DEFAULT_TEMPLATE"
          @update:value="(value) => (template = value)"
          @blur="commitTemplate"
          @keyup.enter="commitTemplate"
        />
      </template>
    </SettingsRow>

    <SettingsRow :label="t('setting.download.embedTags')" :tip="t('setting.download.embedTagsTip')">
      <n-switch
        class="row-hit"
        :value="settings?.embedTags ?? true"
        :round="false"
        @update:value="(value) => patch({ embedTags: value })"
      />
    </SettingsRow>

    <SettingsRow
      :label="t('setting.download.writeLyric')"
      :tip="t('setting.download.writeLyricTip')"
    >
      <n-switch
        class="row-hit"
        :value="settings?.writeLyric ?? true"
        :round="false"
        @update:value="(value) => patch({ writeLyric: value })"
      />
    </SettingsRow>

    <SettingsRow
      :label="t('setting.download.writeCover')"
      :tip="t('setting.download.writeCoverTip')"
    >
      <n-switch
        class="row-hit"
        :value="settings?.writeCover ?? false"
        :round="false"
        @update:value="(value) => patch({ writeCover: value })"
      />
    </SettingsRow>
  </template>

  <DownloadManager ref="managerRef" />
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useDownloadStore } from "@/store";
import { dirIsRevealable, dirLabelOf, downloadAvailable } from "@/utils/library/download";
import { revealInFileManager } from "@/utils/app/openLink";
import DownloadManager from "@/components/DataModal/DownloadManager.vue";
import SettingsRow from "./SettingsRow.vue";
import SettingsSelect from "./SettingsSelect.vue";

const { t } = useI18n();
const download = useDownloadStore();

const DEFAULT_TEMPLATE = "{artist} - {title}";

const available = downloadAvailable();
const managerRef = ref<InstanceType<typeof DownloadManager> | null>(null);
const settings = computed(() => download.settings);

/**
 * 模板是本页唯一的自由文本，所以它是本地 ref 而不是直接双向绑到 store。
 *
 * 每敲一个字符都写一次 Rust 就是每敲一个字符都 `fsync` 一次 `download.json`；提交时机
 * 定在 blur 和回车。
 */
const template = ref(DEFAULT_TEMPLATE);

const destination = computed(() => dirLabelOf(download.settings) || t("download.noDestination"));
const revealable = computed(() => dirIsRevealable(download.settings));
/** 还没选过目录：桌面会在第一次下载时自动落到平台的音乐目录。 */
const usingDefault = computed(() => available && !download.settings?.dir);
/**
 * Android 没有可以先说出来的默认值，所以这两句话不能共用一句。
 *
 * `defaultDir` 在 Android 上是 app 私有目录，`dirLabelOf` 故意不显示它，于是"会落到
 * 上面这个目录"上面什么都没有。那里真正会发生的是弹一次目录选择框——而 `Download`
 * 从 targetSdk 30 起根本授不了权，所以落点是 Music 下的子目录。
 */
const defaultHintKey = computed(() =>
  download.settings?.requiresPick
    ? "setting.download.usingDefaultPick"
    : "setting.download.usingDefault",
);

const brOptions = computed(() => [
  { label: t("general.type.quality.l"), value: 128000 },
  { label: t("general.type.quality.m"), value: 192000 },
  { label: t("general.type.quality.h"), value: 320000 },
  { label: t("general.type.quality.sq"), value: 420000 },
  { label: "Hi-Res", value: 999000 },
]);

const patch = async (value: Parameters<typeof download.patchConfig>[0]) => {
  try {
    await download.patchConfig(value);
  } catch (error) {
    $message.error(String(error));
  }
};

const commitTemplate = () => {
  const next = template.value.trim() || DEFAULT_TEMPLATE;
  template.value = next;
  if (next === download.settings?.filenameTemplate) return;
  patch({ filenameTemplate: next });
};

const pick = async () => {
  try {
    await download.pick();
  } catch (error) {
    $message.error(String(error));
  }
};

/** 桌面独有：Android 的 `content://` 文档没有可以交给文件管理器的路径。 */
const reveal = async () => {
  const dir = download.settings?.dir;
  if (!dir) return;
  try {
    await revealInFileManager(dir);
  } catch (error) {
    $message.error(String(error));
  }
};

const openManager = () => managerRef.value?.open();

onMounted(async () => {
  await download.hydrate();
  template.value = download.settings?.filenameTemplate || DEFAULT_TEMPLATE;
});

// 目录换了之后 Rust 会把整份配置推回来，模板输入框要跟上——否则一次外部改动会被
// 下一次 blur 用陈旧的本地值覆盖掉。
watch(
  () => download.settings?.filenameTemplate,
  (value) => {
    if (value && value !== template.value) template.value = value;
  },
);
</script>

<style lang="scss" scoped>
.number {
  width: 132px;
}

.path {
  word-break: break-all;
}
</style>
