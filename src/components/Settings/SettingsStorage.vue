<template>
  <SettingsRow :label="t('setting.storage.title')" :tip="t('setting.storage.tip')">
    <n-button quaternary size="small" :loading="loading" @click="refresh">
      {{ t("setting.storage.refresh") }}
    </n-button>
  </SettingsRow>

  <SettingsSelect
    :label="t('setting.storage.budget')"
    :tip="t('setting.storage.budgetTip')"
    :value="setting.audioCacheBudget"
    :options="budgetOptions"
    @update:value="setBudget"
  />

  <SettingsRow v-for="row in rows" :key="row.kind" :label="t(row.label)" :tip="t(row.tip)">
    <span class="s-num">{{ usage ? formatBytes(usage[row.kind]) : "…" }}</span>
    <n-button
      strong
      secondary
      round
      size="small"
      :disabled="!usage || usage[row.kind] === 0"
      :loading="clearing === row.kind"
      @click="clear(row.kind)"
    >
      {{ t("setting.storage.clear") }}
    </n-button>
  </SettingsRow>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { settingStore } from "@/store";
import {
  storageClear,
  storageUsage,
  type StorageKind,
  type StorageUsage,
} from "@/utils/tauri/storage";
import SettingsRow from "./SettingsRow.vue";
import SettingsSelect from "./SettingsSelect.vue";

const { t } = useI18n();
const setting = settingStore();

const MB = 1024 * 1024;
const GB = 1024 * MB;

const rows: { kind: StorageKind; label: string; tip: string }[] = [
  { kind: "audio", label: "setting.storage.audio", tip: "setting.storage.audioTip" },
  { kind: "api", label: "setting.storage.api", tip: "setting.storage.apiTip" },
  {
    kind: "localStream",
    label: "setting.storage.localStream",
    tip: "setting.storage.localStreamTip",
  },
  { kind: "temp", label: "setting.storage.temp", tip: "setting.storage.tempTip" },
];

const budgetOptions = computed(() => [
  { label: t("setting.storage.off"), value: 0 },
  { label: "256 MB", value: 256 * MB },
  { label: "512 MB", value: 512 * MB },
  { label: "1 GB", value: GB },
  { label: "2 GB", value: 2 * GB },
  { label: "4 GB", value: 4 * GB },
]);

const usage = ref<StorageUsage | null>(null);
const loading = ref(false);
const clearing = ref<StorageKind | null>(null);

const formatBytes = (bytes: number): string =>
  bytes >= GB ? `${(bytes / GB).toFixed(2)} GB` : `${(bytes / MB).toFixed(1)} MB`;

const refresh = async () => {
  loading.value = true;
  try {
    usage.value = await storageUsage();
  } catch (error) {
    $message.error(String(error));
  } finally {
    loading.value = false;
  }
};

const clear = async (kind: StorageKind) => {
  clearing.value = kind;
  try {
    const freed = await storageClear(kind);
    $message.success(t("setting.storage.cleared", { size: formatBytes(freed) }));
  } catch (error) {
    $message.error(String(error));
  } finally {
    clearing.value = null;
    await refresh();
  }
};

// main.ts pushes the new budget to Rust, which evicts at once; show the result.
const setBudget = (value: string | number) => {
  setting.audioCacheBudget = Number(value);
  setTimeout(refresh, 300);
};

onMounted(refresh);
</script>
