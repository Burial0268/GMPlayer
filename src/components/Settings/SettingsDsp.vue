<template>
  <div class="settings-dsp">
    <SettingsHeading :title="t('setting.dspTitle')" :tip="t('setting.dspTip')">
      <n-switch v-model:value="dspEnabled" :round="false" />
    </SettingsHeading>

    <n-alert v-if="!isTauri()" type="warning" :bordered="false">
      {{ t("setting.dspNativeOnly") }}
    </n-alert>

    <div class="dsp-controls">
      <div class="control-grid">
        <div class="control-row is-switch">
          <div class="row-name">
            {{ t("setting.dspEqualizer") }}
            <span>{{ t("setting.dspEqualizerTip") }}</span>
          </div>
          <n-switch v-model:value="dspEqEnabled" :round="false" :disabled="!dspEnabled" />
        </div>

        <div class="control-row">
          <div class="row-name">
            {{ t("setting.dspPreset") }}
            <span>{{ t("setting.dspPresetTip") }}</span>
          </div>
          <n-select
            class="compact-control"
            :value="dspEqPreset"
            :options="presetOptions"
            :disabled="eqDisabled"
            @update:value="applyPreset"
          />
        </div>

        <div class="control-row">
          <div class="row-name">
            {{ t("setting.dspBandCount") }}
            <span>{{ t("setting.dspBandCountTip") }}</span>
          </div>
          <n-select
            class="compact-control"
            :value="dspEqBandCount"
            :options="bandCountOptions"
            :disabled="eqDisabled"
            @update:value="setBandCount"
          />
        </div>
      </div>

      <div class="preamp-row">
        <span>{{ t("setting.dspPreamp") }}</span>
        <n-slider
          :value="dspEqPreampDb"
          :min="-12"
          :max="12"
          :step="0.1"
          :disabled="eqDisabled"
          :format-tooltip="formatDb"
          @update:value="setPreamp"
        />
        <strong>{{ formatDb(dspEqPreampDb) }}</strong>
      </div>

      <EqBands :bands="dspEqBands" :disabled="eqDisabled" @edit="dspEqPreset = 'custom'" />

      <div class="button-row">
        <n-button strong secondary :disabled="eqDisabled" @click="applyPreset('flat')">
          {{ t("setting.dspResetEq") }}
        </n-button>
      </div>

      <n-divider />

      <div class="control-row is-switch">
        <div class="row-name">
          {{ t("setting.dspLimiter") }}
          <span>{{ t("setting.dspLimiterTip") }}</span>
        </div>
        <n-switch v-model:value="dspLimiterEnabled" :round="false" :disabled="!dspEnabled" />
      </div>

      <div class="limiter-grid">
        <n-form-item :label="t('setting.dspLimiterThreshold')">
          <n-input-number
            v-model:value="dspLimiterThresholdDb"
            :min="-24"
            :max="-0.1"
            :step="0.5"
            :disabled="!dspEnabled || !dspLimiterEnabled"
          />
        </n-form-item>
        <n-form-item :label="t('setting.dspLimiterCeiling')">
          <n-input-number
            v-model:value="dspLimiterCeilingDb"
            :min="-12"
            :max="0"
            :step="0.5"
            :disabled="!dspEnabled || !dspLimiterEnabled"
          />
        </n-form-item>
        <n-form-item :label="t('setting.dspLimiterRelease')">
          <n-input-number
            v-model:value="dspLimiterReleaseMs"
            :min="5"
            :max="2000"
            :step="5"
            :disabled="!dspEnabled || !dspLimiterEnabled"
          />
        </n-form-item>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { storeToRefs } from "pinia";
import { useI18n } from "vue-i18n";
import { settingStore } from "@/store";
import { DSP_EQ_BAND_COUNTS, defaultDspEqBands } from "@/store/settingData";
import { isTauri } from "@/utils/tauri";
import EqBands from "./EqBands.vue";
import SettingsHeading from "./SettingsHeading.vue";
import { EQ_PRESETS, formatDb } from "./eqPresets";

const { t } = useI18n();
const {
  dspEnabled,
  dspEqEnabled,
  dspEqPreampDb,
  dspEqPreset,
  dspEqBandCount,
  dspEqBands,
  dspLimiterEnabled,
  dspLimiterThresholdDb,
  dspLimiterCeilingDb,
  dspLimiterReleaseMs,
} = storeToRefs(settingStore());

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
function setBandCount(count: number) {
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

function applyPreset(value: string) {
  const preset = EQ_PRESETS.find((item) => item.value === value);
  if (!preset) return;
  dspEqPreset.value = value;
  dspEqPreampDb.value = 0;
  for (const band of dspEqBands.value) {
    band.enabled = true;
    band.gainDb = Number(preset.gainAt(band.frequency).toFixed(1));
  }
}
</script>

<style lang="scss" scoped>
.settings-dsp {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 14px;

  .dsp-controls {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .control-grid {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .control-row,
  .preamp-row,
  .button-row {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
  }

  .control-row {
    min-width: 0;
  }

  .row-name {
    min-width: 0;
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: var(--font-size-body);
    font-weight: 500;
    color: var(--text-primary);

    span {
      font-size: var(--font-size-footnote);
      font-weight: 400;
      line-height: var(--line-height-body);
      color: var(--text-secondary);
    }
  }

  .compact-control {
    flex: 0 0 auto;
    width: clamp(150px, 32cqi, 210px);
    max-width: 100%;
  }

  .preamp-row {
    display: grid;
    grid-template-columns: auto minmax(120px, 1fr) 64px;
    align-items: center;

    > span {
      font-size: var(--font-size-footnote);
      color: var(--text-secondary);
      white-space: nowrap;
    }

    strong {
      font-size: var(--font-size-footnote);
      font-variant-numeric: tabular-nums;
      text-align: right;
    }
  }

  .button-row {
    justify-content: flex-end;
  }

  .limiter-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 12px;

    :deep(.n-form-item-feedback-wrapper) {
      min-height: 0;
    }

    :deep(.n-input-number) {
      width: 100%;
    }
  }
}

@container settings-content (max-width: 480px) {
  .settings-dsp {
    .control-row:not(.is-switch) {
      align-items: stretch;
      flex-direction: column;
      gap: 8px;
    }

    .compact-control {
      width: 100%;
    }

    .preamp-row {
      grid-template-columns: 1fr auto;
      row-gap: 6px;

      :deep(.n-slider) {
        grid-column: 1 / -1;
        order: 3;
      }
    }
  }
}
</style>
