<template>
  <div class="progress-block">
    <div class="progress-bar-row">
      <n-progress
        class="progress-bar"
        type="line"
        :percentage="isDownloading ? (progressPercent ?? 0) : 100"
        :show-indicator="false"
        :height="8"
        :border-radius="6"
        :processing="isInstalling || progressPercent === null"
      />
      <span class="progress-pct">{{ progressLabel }}</span>
    </div>
    <div class="progress-meta">
      <span v-if="isDownloading" class="meta-item">
        <n-icon :component="CloudDownloadRound" />
        {{ downloadedSizeText }}
      </span>
      <span v-if="isDownloading && updaterState.downloadSpeed > 0" class="meta-item">
        <n-icon :component="SpeedRound" />
        {{ speedText }}
      </span>
      <span v-if="isDownloading && etaText" class="meta-item">
        <n-icon :component="ScheduleRound" />
        {{ t("setting.updateEta", { time: etaText }) }}
      </span>
      <span v-if="isInstalling" class="meta-item">{{ t("setting.installingUpdate") }}...</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { CloudDownloadRound, ScheduleRound, SpeedRound } from "@vicons/material";
import { useAppUpdater } from "@/composables/useAppUpdater";

const { t } = useI18n();
const { updaterState, progressPercent, etaSeconds } = useAppUpdater();
const isDownloading = computed(() => updaterState.status === "downloading");
const isInstalling = computed(() => updaterState.status === "installing");

const formatBytes = (bytes: number) => {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
};

const downloadedSizeText = computed(() => {
  if (!updaterState.contentLength) return formatBytes(updaterState.downloadedBytes);
  return `${formatBytes(updaterState.downloadedBytes)} / ${formatBytes(updaterState.contentLength)}`;
});

const speedText = computed(() => `${formatBytes(updaterState.downloadSpeed)}/s`);
const progressLabel = computed(() => {
  if (isInstalling.value) return "";
  if (progressPercent.value === null) return "";
  return `${progressPercent.value}%`;
});
const etaText = computed(() => {
  if (etaSeconds.value === null) return "";
  const total = Math.max(0, Math.ceil(etaSeconds.value));
  if (total >= 3600) {
    return `${Math.floor(total / 3600)}h ${Math.floor((total % 3600) / 60)}m`;
  }
  if (total >= 60) return `${Math.floor(total / 60)}m ${total % 60}s`;
  return `${total}s`;
});
</script>

<style lang="scss" scoped>
.progress-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.progress-bar-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.progress-bar {
  flex: 1 1 auto;
}

.progress-pct {
  min-width: 42px;
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.progress-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  font-size: 12px;
  opacity: 0.75;

  .meta-item {
    display: inline-flex;
    align-items: center;
    gap: 4px;

    .n-icon {
      font-size: 14px;
      opacity: 0.8;
    }
  }
}
</style>
