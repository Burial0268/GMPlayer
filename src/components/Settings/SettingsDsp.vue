<template>
  <SettingsRow
    :label="t('setting.dspEqualizer')"
    :tip="t('setting.dspEqualizerTip')"
    :disabled="!dspEnabled"
  >
    <n-switch
      v-model:value="dspEqEnabled"
      :class="{ 'row-hit': dspEnabled }"
      :round="false"
      :disabled="!dspEnabled"
    />
  </SettingsRow>

  <SettingsSelect
    :label="t('setting.dspPreset')"
    :tip="t('setting.dspPresetTip')"
    :value="dspEqPreset"
    :options="presetOptions"
    :disabled="eqDisabled"
    @update:value="applyPreset"
  />

  <SettingsRow :label="t('setting.dspPreamp')" :disabled="eqDisabled">
    <span class="s-num">{{ formatDb(dspEqPreampDb) }}</span>
    <template #below>
      <n-slider
        :value="dspEqPreampDb"
        :min="-12"
        :max="12"
        :step="0.1"
        :disabled="eqDisabled"
        :format-tooltip="formatDb"
        @update:value="setPreamp"
      />
    </template>
  </SettingsRow>

  <SettingsSelect
    :label="t('setting.dspBandCount')"
    :tip="t('setting.dspBandCountTip')"
    :value="dspEqBandCount"
    :options="bandCountOptions"
    :disabled="eqDisabled"
    @update:value="setBandCount"
  >
    <template #below>
      <EqBands :bands="dspEqBands" :disabled="eqDisabled" @edit="dspEqPreset = 'custom'" />
      <n-button class="reset" strong secondary :disabled="eqDisabled" @click="applyPreset('flat')">
        {{ t("setting.dspResetEq") }}
      </n-button>
    </template>
  </SettingsSelect>
</template>

<script setup lang="ts">
import { storeToRefs } from "pinia";
import { useI18n } from "vue-i18n";
import { settingStore } from "@/store";
import { DSP_EQ_BAND_COUNTS, defaultDspEqBands } from "@/store/settingData";
import EqBands from "./EqBands.vue";
import SettingsRow from "./SettingsRow.vue";
import SettingsSelect from "./SettingsSelect.vue";
import { EQ_PRESETS, formatDb } from "./eqPresets";

const { t } = useI18n();
const { dspEnabled, dspEqEnabled, dspEqPreampDb, dspEqPreset, dspEqBandCount, dspEqBands } =
  storeToRefs(settingStore());

const eqDisabled = computed(() => !dspEnabled.value || !dspEqEnabled.value);

const presetOptions = computed(() => [
  ...EQ_PRESETS.map(({ label, value }) => ({ label: t(label), value })),
  { label: t("setting.dspPresetCustom"), value: "custom", disabled: true },
]);
const bandCountOptions = DSP_EQ_BAND_COUNTS.map((value) => ({ label: `${value}`, value }));

function setPreamp(value: number) {
  dspEqPreampDb.value = value;
  dspEqPreset.value = "custom";
}

/** The new bands take over what the nearest of the old ones was set to. */
function setBandCount(value: string | number) {
  const count = Number(value);
  const previous = dspEqBands.value;
  const nearest = (frequency: number) => {
    const distance = (band: { frequency: number }) =>
      Math.abs(Math.log2(band.frequency) - Math.log2(frequency));
    return previous.reduce((best, band) => (distance(band) < distance(best) ? band : best));
  };
  dspEqBandCount.value = count;
  dspEqBands.value = defaultDspEqBands(count).map((band) => {
    if (!previous.length) return band;
    const { enabled, gainDb } = nearest(band.frequency);
    return { ...band, enabled, gainDb };
  });
  dspEqPreset.value = "custom";
}

function applyPreset(value: string | number) {
  const preset = EQ_PRESETS.find((item) => item.value === value);
  if (!preset) return;
  dspEqPreset.value = preset.value;
  dspEqPreampDb.value = 0;
  for (const band of dspEqBands.value) {
    band.enabled = true;
    band.gainDb = Number(preset.gainAt(band.frequency).toFixed(1));
  }
}
</script>

<style lang="scss" scoped>
.reset {
  align-self: flex-end;
}
</style>
