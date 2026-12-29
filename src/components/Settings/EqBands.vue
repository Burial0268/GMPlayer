<!-- The equaliser's bands, a column each. -->
<template>
  <div class="eq-stage" :class="{ disabled }">
    <div class="eq-ruler">
      <span>+12</span>
      <span>0</span>
      <span>-12</span>
    </div>
    <div class="eq-strip">
      <div v-for="(band, index) in bands" :key="index" class="eq-band">
        <span class="band-gain">{{ formatDb(band.gainDb) }}</span>
        <n-slider
          class="band-slider"
          vertical
          :value="band.gainDb"
          :min="-12"
          :max="12"
          :step="0.1"
          :disabled="disabled || !band.enabled"
          :format-tooltip="formatDb"
          @update:value="(gainDb) => edit(index, { gainDb })"
        />
        <n-button
          class="band-enable"
          size="tiny"
          strong
          secondary
          :type="band.enabled ? 'primary' : 'default'"
          :disabled="disabled"
          @click="edit(index, { enabled: !band.enabled })"
        >
          {{ band.enabled ? "ON" : "OFF" }}
        </n-button>
        <span class="band-frequency">{{ formatFrequency(band.frequency) }}</span>
        <n-select
          class="band-filter"
          size="small"
          :value="band.filterType"
          :options="filterTypeOptions"
          :disabled="disabled"
          @update:value="(filterType) => edit(index, { filterType })"
        />
        <n-input-number
          class="band-frequency-input"
          size="small"
          :show-button="false"
          :value="band.frequency"
          :min="10"
          :max="22000"
          :step="frequencyStep(band.frequency)"
          :disabled="disabled"
          @update:value="(value) => editNumber(index, 'frequency', value, 10, 22000)"
        />
        <n-input-number
          class="band-q"
          size="small"
          :show-button="false"
          :value="band.q"
          :min="0.1"
          :max="18"
          :step="0.1"
          :disabled="disabled"
          @update:value="(value) => editNumber(index, 'q', value, 0.1, 18)"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import type { DspEqBandSetting } from "@/store/settingData";
import { formatDb } from "./eqPresets";

const props = defineProps<{ bands: DspEqBandSetting[]; disabled: boolean }>();
/** A band was changed by hand. */
const emit = defineEmits<{ edit: [] }>();

const { t } = useI18n();

const filterTypeOptions = computed(() => [
  { label: t("setting.dspFilterLowShelf"), value: "lowShelf" },
  { label: t("setting.dspFilterPeaking"), value: "peaking" },
  { label: t("setting.dspFilterHighShelf"), value: "highShelf" },
]);

const formatFrequency = (frequency: number) => {
  if (frequency >= 1000) return `${Number((frequency / 1000).toFixed(2))}k`;
  return `${Number(frequency.toFixed(1))}`;
};

const frequencyStep = (frequency: number) => {
  if (frequency >= 10000) return 100;
  if (frequency >= 1000) return 10;
  return 1;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

// The bands are the store's own rows.
function edit(index: number, change: Partial<DspEqBandSetting>) {
  Object.assign(props.bands[index], change);
  emit("edit");
}

function editNumber(
  index: number,
  key: "frequency" | "q",
  value: number | null,
  min: number,
  max: number,
) {
  if (value !== null) edit(index, { [key]: clamp(value, min, max) });
}
</script>

<style lang="scss" scoped>
.eq-stage {
  width: 100%;
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr);
  gap: 10px;
  padding: 10px 0 2px;
  transition: opacity var(--duration-150) var(--ease-out);

  &.disabled {
    opacity: 0.56;
  }
}

.eq-ruler {
  // Each label is centred on its place along the sliders beside it.
  height: 212px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding-top: 20px;
  color: var(--text-tertiary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  box-sizing: border-box;
}

.eq-strip {
  min-width: 0;
  display: flex;
  justify-content: space-between;
  gap: 10px;
  padding: 2px 2px 10px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: thin;
}

.eq-band {
  flex: 0 0 72px;
  min-width: 72px;
  display: grid;
  grid-template-rows: 20px 176px;
  align-items: center;
  justify-items: center;
  gap: 6px;
}

.band-slider {
  height: 176px;
}

.band-enable {
  width: 46px;
  height: 22px;
  font-size: 11px;
  font-weight: 700;
}

.band-frequency,
.band-gain {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  opacity: 0.72;
}

.band-filter,
.band-frequency-input,
.band-q {
  width: 68px;
}

@container settings-content (max-width: 480px) {
  .eq-stage {
    grid-template-columns: 28px minmax(0, 1fr);
  }
}
</style>
