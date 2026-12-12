<template>
  <ActionMenu
    :sheet="touchOnly || undefined"
    :options="options"
    :label="$t('player.controls.output')"
    :placement="placement"
    :z-index="Z_OVERLAY"
    trigger="click"
    scrollable
    @update:show="
      (show: boolean) => {
        emit('update:show', show);
        if (show) refresh();
      }
    "
    @select="handleSelect"
  >
    <template #header>
      <div class="sheet-song">
        <div class="sheet-song-text">
          <div class="sheet-song-name">{{ $t("player.controls.output") }}</div>
        </div>
      </div>
    </template>
    <button
      v-bind="$attrs"
      type="button"
      class="output-device-button"
      :aria-label="$t('player.controls.output')"
      @click="refresh"
    >
      <!-- The bare svg, like the lyrics and queue icons beside it: an n-icon box is 1em, and the
           parent's 34px svg overflowed it down and to the right, off the row's centre line. -->
      <AirplayRound />
    </button>
  </ActionMenu>
</template>

<script setup lang="ts">
/**
 * Apple Music's AirPlay button for the native output: the list of devices, the current one
 * ticked. Reuses ActionMenu (glass dropdown on desktop, GlassSheet tray on mobile/MiniPlayer).
 * Tauri only — the parent decides whether to render it. Picking writes
 * `setting.audioOutputDevice`; `useAudioOutputSetting` sends it to the backend.
 */
import { Z_OVERLAY } from "@/utils/ui/layers";
import { computed, h, ref } from "vue";
import { NIcon, type DropdownOption } from "naive-ui";
import { useI18n } from "vue-i18n";
import { AirplayRound, CheckRound } from "@vicons/material";
import ActionMenu from "@/components/Common/ActionMenu.vue";
import { settingStore } from "@/store";
import { isTouchOnly } from "@/utils/ui/touchOnly";
import { audioListOutputDevices } from "@/utils/tauri/audio/bridge";

defineOptions({ inheritAttrs: false });
withDefaults(defineProps<{ placement?: "top" | "top-end" }>(), { placement: "top" });
const emit = defineEmits<{ "update:show": [show: boolean] }>();

const DEFAULT_DEVICE_KEY = "__default__";

const { t } = useI18n();
const setting = settingStore();
const touchOnly = isTouchOnly();
const devices = ref<string[]>([]);

// Listed on open, not once: devices come and go while the app runs.
const refresh = async () => {
  devices.value = await audioListOutputDevices();
};

const renderCheck = () => h(NIcon, null, { default: () => h(CheckRound) });
const renderBlank = () => h("span", { class: "output-device-check-spacer", "aria-hidden": "true" });

const options = computed<DropdownOption[]>(() => {
  const chosen = setting.audioOutputDevice;
  const entries: { label: string; value: string }[] = [
    { label: t("player.controls.outputDefault"), value: "" },
    ...devices.value.map((name) => ({ label: name, value: name })),
  ];
  // A remembered device that is unplugged stays listed, so the tick says what was picked;
  // the backend plays on the default until it returns.
  if (chosen && !devices.value.includes(chosen)) {
    entries.push({ label: `${chosen} · ${t("player.controls.outputUnavailable")}`, value: chosen });
  }
  return entries.map(({ label, value }) => ({
    label,
    key: value || DEFAULT_DEVICE_KEY,
    icon: value === chosen ? renderCheck : renderBlank,
    props: { title: label },
  }));
});

const handleSelect = (key: string | number) => {
  setting.audioOutputDevice = key === DEFAULT_DEVICE_KEY ? "" : String(key);
};
</script>

<style lang="scss" scoped>
// The parent sizes and colours it; this is only the reset a native <button> needs.
.output-device-button {
  appearance: none;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;

  // The AMLL toggle glyphs fill about 70% of their box, Material's about 85%; match their weight.
  :deep(svg) {
    transform: scale(0.82);
  }
}
</style>

<style lang="scss">
.output-device-check-spacer {
  display: inline-block;
  width: 1em;
  height: 1em;
}
</style>
