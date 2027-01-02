<template>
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
import {
  storageClear,
  storageUsage,
  type StorageKind,
  type StorageUsage,
} from "@/utils/tauri/storage";
import SettingsRow from "./SettingsRow.vue";

const { t } = useI18n();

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

const usage = ref<StorageUsage | null>(null);
const clearing = ref<StorageKind | null>(null);

const formatBytes = (bytes: number): string =>
  bytes >= GB ? `${(bytes / GB).toFixed(2)} GB` : `${(bytes / MB).toFixed(1)} MB`;

const refresh = async () => {
  try {
    usage.value = await storageUsage();
  } catch (error) {
    $message.error(String(error));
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

onMounted(refresh);
</script>
