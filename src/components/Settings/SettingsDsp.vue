<template>
  <SettingsRow :label="t('setting.dspEqualizer')">
    <n-switch v-model:value="dspEqEnabled" class="row-hit" :round="false" />
  </SettingsRow>

  <template v-if="dspEqEnabled">
    <SettingsSelect
      :label="t('setting.dspPreset')"
      :value="dspEqPreset"
      :options="presetOptions"
      @update:value="applyPreset"
    />

    <SettingsRow :label="t('setting.dspPreamp')">
      <span class="s-num">{{ formatDb(dspEqPreampDb) }}</span>
      <template #below>
        <n-slider
          :value="dspEqPreampDb"
          :min="-12"
          :max="12"
          :step="0.1"
          :format-tooltip="formatDb"
          @update:value="setPreamp"
        />
      </template>
    </SettingsRow>

    <SettingsSelect
      :label="t('setting.dspBandCount')"
      :value="dspEqBandCount"
      :options="bandCountOptions"
      @update:value="setBandCount"
    >
      <template #below>
        <EqBands :bands="dspEqBands" :detailed="detailed" @edit="dspEqPreset = 'custom'" />
        <div class="actions">
          <n-button quaternary round size="small" @click="detailed = !detailed">
            {{ t(detailed ? "setting.dspBandLess" : "setting.dspBandMore") }}
          </n-button>
          <n-button strong secondary round size="small" @click="applyPreset('flat')">
            {{ t("setting.reset") }}
          </n-button>
        </div>
      </template>
    </SettingsSelect>
  </template>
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
const { dspEqEnabled, dspEqPreampDb, dspEqPreset, dspEqBandCount, dspEqBands } =
  storeToRefs(settingStore());

const detailed = ref(false);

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
.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
