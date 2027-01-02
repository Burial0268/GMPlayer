<!-- A row that picks one of a few. As in Miuix it shows the value alone, and opens from anywhere. -->
<template>
  <SettingsRow :label="label" :tip="tip" :dev="dev" :disabled="disabled">
    <n-popselect
      :value="value"
      :options="options"
      :disabled="disabled"
      trigger="click"
      placement="bottom-end"
      scrollable
      @update:value="(next: Value) => emit('update:value', next)"
    >
      <button
        type="button"
        :class="['value', { 'row-hit': !disabled }]"
        :disabled="disabled"
        :aria-label="`${label}: ${shown}`"
        aria-haspopup="listbox"
        @keydown.up.prevent="step(-1)"
        @keydown.down.prevent="step(1)"
      >
        {{ shown }}
        <n-icon :size="18" :component="UnfoldMoreRound" />
      </button>
    </n-popselect>
    <template v-if="$slots.below" #below><slot name="below" /></template>
  </SettingsRow>
</template>

<script setup lang="ts">
import { UnfoldMoreRound } from "@vicons/material";
import SettingsRow from "./SettingsRow.vue";

type Value = string | number;

const props = defineProps<{
  label: string;
  tip?: string;
  dev?: boolean;
  value: Value;
  options: { label: string; value: Value; disabled?: boolean }[];
  disabled?: boolean;
}>();
const emit = defineEmits<{ "update:value": [value: Value] }>();

const shown = computed(
  () => props.options.find(({ value }) => value === props.value)?.label ?? `${props.value}`,
);

/** The list has no keys of its own: they change the value in place, as on a closed native select. */
function step(by: 1 | -1) {
  const open = props.options.filter((o) => !o.disabled || o.value === props.value);
  const next = open[open.findIndex(({ value }) => value === props.value) + by];
  if (next) emit("update:value", next.value);
}
</script>
