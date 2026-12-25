<template>
  <div class="settings-app-update">
    <div class="top">
      <div class="name">
        <div class="dev">
          {{ t("setting.appUpdate") }}
          <n-tag
            v-if="hasUpdate && updaterState.update"
            type="warning"
            size="small"
            round
            :bordered="false"
          >
            v{{ updaterState.update.version }}
          </n-tag>
        </div>
        <span class="tip updater-status">
          <n-icon
            class="status-icon"
            :class="{ spin: status.spin, 'motion-essential': status.spin }"
            :component="status.icon"
            :style="{ color: status.color }"
          />
          {{ status.text }}
        </span>
      </div>
      <div class="actions">
        <n-button
          strong
          secondary
          :loading="updaterState.status === 'checking'"
          :disabled="isBusy"
          @click="handleCheckUpdate"
        >
          <template #icon>
            <n-icon :component="RefreshRound" />
          </template>
          {{ t("setting.checkUpdate") }}
        </n-button>
        <n-button
          v-if="showInstallButton"
          strong
          secondary
          type="primary"
          :loading="updaterState.status === 'downloading' || updaterState.status === 'installing'"
          :disabled="updaterState.status === 'checking'"
          @click="handleInstallUpdate"
        >
          <template #icon>
            <n-icon :component="RocketLaunchRound" />
          </template>
          {{ installButtonText }}
        </n-button>
      </div>
    </div>

    <div v-if="showUpdaterDetails" class="more">
      <div v-if="updaterState.update" class="version-row">
        <div class="version-item">
          <span class="version-label">{{ t("setting.versionCurrent") }}</span>
          <span class="version-value">v{{ updaterState.update.currentVersion }}</span>
        </div>
        <n-icon class="version-arrow" :component="ArrowForwardRound" />
        <div class="version-item is-latest">
          <span class="version-label">{{ t("setting.versionLatest") }}</span>
          <span class="version-value" :style="{ color: themeVars.primaryColor }">
            v{{ updaterState.update.version }}
          </span>
        </div>
      </div>

      <UpdateProgress v-if="isDownloading || isInstalling" />

      <n-alert v-if="updaterState.status === 'installed'" type="success" :bordered="false">
        {{ t("setting.updateInstalledTip", { version: updaterState.installedVersion }) }}
      </n-alert>
      <n-alert v-else-if="updaterState.status === 'error'" type="error" :bordered="false">
        {{ updaterState.error || t("setting.updateFailed") }}
      </n-alert>

      <ReleaseNotes v-if="updaterState.update?.body" :markdown="updaterState.update.body" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useThemeVars } from "naive-ui";
import {
  ArrowForwardRound,
  CheckCircleRound,
  DownloadingRound,
  ErrorOutlineRound,
  NewReleasesRound,
  RefreshRound,
  RocketLaunchRound,
  SystemUpdateAltRound,
  TaskAltRound,
} from "@vicons/material";
import { useAppUpdater } from "@/composables/useAppUpdater";
import UpdateProgress from "./UpdateProgress.vue";

// Its Markdown parser loads with the first notes to show.
const ReleaseNotes = defineAsyncComponent(() => import("./ReleaseNotes.vue"));

const { t } = useI18n();
const themeVars = useThemeVars();
const {
  updaterState,
  hasUpdate,
  isBusy,
  checkForUpdate,
  installAvailableUpdate,
  linkOnly,
  openReleasePage,
} = useAppUpdater();

const isDownloading = computed(() => updaterState.status === "downloading");
const isInstalling = computed(() => updaterState.status === "installing");
const showInstallButton = computed(
  () => hasUpdate.value || isDownloading.value || isInstalling.value,
);

/** Each status in a line: its text, icon and colour. */
const status = computed(() => {
  const { infoColor, warningColor, primaryColor, successColor, errorColor, textColor3 } =
    themeVars.value;
  switch (updaterState.status) {
    case "checking":
      return {
        text: t("setting.checkingUpdate"),
        icon: RefreshRound,
        color: infoColor,
        spin: true,
      };
    case "available":
      return {
        text: t("setting.updateAvailableTip", { version: updaterState.update?.version }),
        icon: NewReleasesRound,
        color: warningColor,
      };
    case "not-available":
      return { text: t("setting.noUpdate"), icon: CheckCircleRound, color: successColor };
    case "downloading":
      return { text: t("setting.downloadingUpdate"), icon: DownloadingRound, color: primaryColor };
    case "installing":
      return { text: t("setting.installingUpdate"), icon: RocketLaunchRound, color: primaryColor };
    case "installed":
      return { text: t("setting.updateInstalled"), icon: TaskAltRound, color: successColor };
    case "error":
      return { text: t("setting.updateFailed"), icon: ErrorOutlineRound, color: errorColor };
    default:
      return { text: t("setting.appUpdateTip"), icon: SystemUpdateAltRound, color: textColor3 };
  }
});

const installButtonText = computed(() => {
  if (updaterState.status === "installing") return t("setting.installingUpdate");
  if (updaterState.status === "downloading") return t("setting.downloadingUpdate");
  return t(linkOnly ? "setting.downloadUpdate" : "setting.installUpdate");
});

const showUpdaterDetails = computed(
  () =>
    !!updaterState.update ||
    ["downloading", "installing", "installed", "error"].includes(updaterState.status),
);

const handleCheckUpdate = async () => {
  const update = await checkForUpdate();
  if (update) {
    $message?.success(t("setting.updateAvailableTip", { version: update.version }));
  } else if (updaterState.status === "error") {
    $message?.error(updaterState.error || t("setting.updateFailed"));
  } else {
    $message?.success(t("setting.noUpdate"));
  }
};

const handleInstallUpdate = () => {
  if (!updaterState.update) return;
  if (linkOnly) {
    void openReleasePage();
    return;
  }
  $dialog.warning({
    title: t("setting.installUpdate"),
    content: t("setting.installUpdateConfirm", { version: updaterState.update.version }),
    positiveText: t("setting.installUpdate"),
    negativeText: t("general.dialog.cancel"),
    // 不要在这里 await：naive-ui 只有在 onPositiveClick 返回的 Promise resolve
    // 之后才会关闭对话框，而整个下载 + `install()` 都在这个 Promise 里 —— 且
    // `install()` 会交给安装程序并以 `std::process::exit(0)` 结束，永远不会
    // resolve。于是对话框会一直盖在它本该让出的进度界面上。
    onPositiveClick: () => {
      void installAvailableUpdate().then((installed) => {
        if (installed) {
          $message?.success(t("setting.updateInstalled"));
        } else {
          $message?.error(updaterState.error || t("setting.updateFailed"));
        }
      });
    },
  });
};
</script>

<style lang="scss" scoped>
.settings-app-update {
  width: 100%;

  .top {
    display: flex;
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    width: 100%;
  }

  .name {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 15px;

    .dev {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }

    .tip {
      font-size: 12px;
      opacity: 0.68;
    }
  }

  .actions {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
  }

  .updater-status {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-top: 2px;

    .status-icon {
      flex-shrink: 0;
      font-size: 15px;
    }

    // .motion-essential：reduced-motion 下仍要转，它是「正在检查/下载」的唯一提示
    .spin {
      animation: updater-spin 1s linear infinite;
    }
  }

  .more {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin-top: 12px;
  }

  .version-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    font-size: 12px;
  }

  .version-item {
    display: inline-flex;
    align-items: baseline;
    gap: 6px;

    .version-label {
      opacity: 0.6;
    }

    .version-value {
      font-size: 13px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
  }

  .version-arrow {
    font-size: 18px;
    opacity: 0.4;
  }
}

@container settings-content (max-width: 480px) {
  .settings-app-update {
    .top {
      flex-direction: column;
      align-items: flex-start;
    }

    .actions {
      width: 100%;
    }
  }
}

@keyframes updater-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
</style>
