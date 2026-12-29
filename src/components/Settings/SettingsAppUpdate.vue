<template>
  <SettingsRow :label="t('setting.appUpdate')">
    <template v-if="status || hasUpdate" #tip>
      <span v-if="hasUpdate" class="versions">
        {{ t("setting.versionCurrent") }} v{{ updaterState.update?.currentVersion }}
        <n-icon :component="ArrowForwardRound" />
        {{ t("setting.versionLatest") }}
        <strong>v{{ updaterState.update?.version }}</strong>
      </span>
      <span v-else-if="status" class="status">
        <n-icon
          class="status-icon"
          :class="{ spin: status.spin, 'motion-essential': status.spin }"
          :component="status.icon"
          :style="{ color: status.color }"
        />
        {{ status.text }}
      </span>
    </template>

    <n-button
      strong
      secondary
      round
      :circle="showInstallButton"
      :aria-label="t('setting.checkUpdate')"
      :loading="updaterState.status === 'checking'"
      :disabled="isBusy"
      @click="handleCheckUpdate"
    >
      <template #icon>
        <n-icon :component="RefreshRound" />
      </template>
      <template v-if="!showInstallButton" #default>{{ t("setting.checkUpdate") }}</template>
    </n-button>
    <n-button
      v-if="showInstallButton"
      strong
      secondary
      round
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

    <template v-if="showUpdaterDetails" #below>
      <UpdateProgress v-if="isDownloading || isInstalling" />

      <n-alert v-if="updaterState.status === 'installed'" type="success" :bordered="false">
        {{ t("setting.updateInstalledTip", { version: updaterState.installedVersion }) }}
      </n-alert>
      <n-alert v-else-if="updaterState.status === 'error'" type="error" :bordered="false">
        {{ updaterState.error || t("setting.updateFailed") }}
      </n-alert>

      <ReleaseNotes v-if="updaterState.update?.body" :markdown="updaterState.update.body" />
    </template>
  </SettingsRow>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useThemeVars } from "naive-ui";
import {
  ArrowForwardRound,
  CheckCircleRound,
  DownloadingRound,
  ErrorOutlineRound,
  RefreshRound,
  RocketLaunchRound,
  TaskAltRound,
} from "@vicons/material";
import { useAppUpdater } from "@/composables/useAppUpdater";
import SettingsRow from "./SettingsRow.vue";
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

/** Each status in a line: its text, icon and colour. A new version is told by its number. */
const status = computed(() => {
  const { infoColor, primaryColor, successColor, errorColor } = themeVars.value;
  switch (updaterState.status) {
    case "checking":
      return {
        text: t("setting.checkingUpdate"),
        icon: RefreshRound,
        color: infoColor,
        spin: true,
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
      return undefined;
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
.status {
  display: inline-flex;
  align-items: center;
  gap: 6px;

  .status-icon {
    flex-shrink: 0;
    font-size: 15px;
  }

  // .motion-essential：reduced-motion 下仍要转，它是「正在检查/下载」的唯一提示
  .spin {
    animation: updater-spin 1s linear infinite;
  }
}

.versions {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-variant-numeric: tabular-nums;

  strong {
    color: var(--main-color);
    font-weight: 600;
  }
}

@keyframes updater-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
