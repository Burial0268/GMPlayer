<template>
  <component :is="item.component" v-if="item.control === 'custom'" />

  <SettingsSelect
    v-else-if="item.control === 'select'"
    :label="label"
    :tip="tip"
    :dev="item.dev"
    :value="value"
    :options="options"
    :disabled="disabled"
    @update:value="update"
  />

  <SettingsRow v-else :label="label" :tip="tip" :dev="item.dev" :disabled="disabled">
    <n-switch
      v-if="item.control === 'switch'"
      :class="{ 'row-hit': !disabled }"
      :value="value"
      :round="false"
      :disabled="disabled"
      @update:value="update"
    />
    <n-input-number
      v-else-if="item.control === 'number'"
      class="number"
      :value="value"
      :min="item.min"
      :max="item.max"
      :step="item.step"
      :disabled="disabled"
      :input-props="NEXT_TO_ITS_UNIT"
      @update:value="updateNumber"
    >
      <template v-if="item.unit" #suffix>
        <span class="unit">{{ item.unit }}</span>
      </template>
    </n-input-number>
    <n-button
      v-else-if="item.control === 'button'"
      strong
      secondary
      round
      type="error"
      @click="item.onClick?.()"
    >
      {{ resolve(item.buttonText) }}
    </n-button>
    <button
      v-else-if="item.control === 'link'"
      type="button"
      class="value row-hit"
      :aria-label="status ? `${label}: ${status}` : label"
      @click="item.to ? emit('open', item.to) : item.onClick?.()"
    >
      {{ status }}
      <n-icon :size="20" :component="ChevronRightRound" />
    </button>

    <template v-if="item.control === 'slider' || item.control === 'text'" #below>
      <n-slider
        v-if="item.control === 'slider'"
        :value="value"
        :min="item.min"
        :max="item.max"
        :step="item.step"
        :marks="marks"
        :tooltip="!item.marks"
        @update:value="update"
      />
      <SettingsText v-else :value="value" :placeholder="placeholder" @update:value="update" />
    </template>
  </SettingsRow>
</template>

<script setup lang="ts">
import { ChevronRightRound } from "@vicons/material";
import { settingStore } from "@/store";
import SettingsRow from "./SettingsRow.vue";
import SettingsSelect from "./SettingsSelect.vue";
import SettingsText from "./SettingsText.vue";
import { useSettingText } from "./useSettingText";
import type { SettingsItem } from "./types";

const props = defineProps<{ item: SettingsItem }>();
/** The section a link leads to. */
const emit = defineEmits<{ open: [section: string] }>();

const setting = settingStore() as Record<string, any>;
const { resolve } = useSettingText();

const label = computed(() => resolve(props.item.label));
const tip = computed(() => resolve(props.item.tip));
const placeholder = computed(() => resolve(props.item.placeholder));
const status = computed(() => resolve(props.item.status));
const disabled = computed(() => props.item.disabled?.() ?? false);

const value = computed<any>(() => props.item.model?.get() ?? setting[props.item.key]);
const update = (next: unknown) => {
  const { key, model, onUpdate } = props.item;
  if (model) model.set(next);
  else setting[key] = next;
  onUpdate?.(next);
};

const NEXT_TO_ITS_UNIT = { style: "text-align: right" };
/** An emptied field is not a value: what was there stays until another number is typed. */
const updateNumber = (next: number | null) => next !== null && update(next);

const options = computed(() =>
  (props.item.options ?? []).map((option) => ({ ...option, label: resolve(option.label) })),
);
const marks = computed(
  () =>
    props.item.marks &&
    Object.fromEntries(
      Object.entries(props.item.marks).map(([at, text]) => [Number(at), resolve(text)]),
    ),
);
</script>

<style lang="scss" scoped>
.number {
  width: 136px;

  // Its buttons are as wide as a finger there.
  @media (max-width: 768px) and (pointer: coarse) {
    width: 176px;
  }
}

.unit {
  font-size: var(--font-size-footnote);
  color: var(--text-secondary);
}
</style>
