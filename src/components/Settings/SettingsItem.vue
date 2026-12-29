<template>
  <component :is="item.component" v-if="item.control === 'custom'" />

  <SettingsSelect
    v-else-if="item.control === 'select'"
    :label="label"
    :tip="tip"
    :value="value"
    :options="resolvedOptions"
    :disabled="disabled"
    @update:value="update"
  >
    <template v-if="item.dev" #badge>
      <n-tag round :bordered="false" size="small" type="warning">{{ t("setting.dev") }}</n-tag>
    </template>
  </SettingsSelect>

  <SettingsRow v-else :label="label" :tip="tip" :disabled="disabled">
    <template v-if="item.dev" #badge>
      <n-tag round :bordered="false" size="small" type="warning">{{ t("setting.dev") }}</n-tag>
    </template>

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
      @update:value="update"
    />
    <n-button
      v-else-if="item.control === 'button'"
      strong
      secondary
      :type="item.buttonType || 'default'"
      :disabled="disabled"
      @click="emit('action', item.key)"
    >
      {{ resolve(item.buttonText) }}
    </n-button>

    <template v-if="item.control === 'slider'" #below>
      <n-slider
        :value="value"
        :min="item.min"
        :max="item.max"
        :step="item.step"
        :marks="resolvedMarks"
        :tooltip="!item.marks"
        :disabled="disabled"
        @update:value="update"
      />
    </template>
  </SettingsRow>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { settingStore } from "@/store";
import SettingsRow from "./SettingsRow.vue";
import SettingsSelect from "./SettingsSelect.vue";
import { useSettingText } from "./useSettingText";
import type { SettingsItem } from "./types";

const props = defineProps<{ item: SettingsItem }>();
const emit = defineEmits<{ (e: "action", key: string): void }>();

const { t } = useI18n();
const setting = settingStore() as Record<string, any>;

// i18n key 解析：能命中则翻译，否则按原始文本显示
const { resolve } = useSettingText();

const label = computed(() => resolve(props.item.label));
const tip = computed(() => resolve(props.item.tip));
const disabled = computed(() => (props.item.disabled ? props.item.disabled() : false));

const value = computed(() => setting[props.item.key]);
const update = (v: unknown) => {
  setting[props.item.key] = v;
  props.item.onUpdate?.(v);
};

const resolvedOptions = computed(() => {
  const raw =
    typeof props.item.options === "function" ? props.item.options() : (props.item.options ?? []);
  return raw.map((o) => ({
    label: resolve(o.label),
    value: o.value as string | number,
    disabled: o.disabled,
  }));
});

const resolvedMarks = computed(() => {
  if (!props.item.marks) return undefined;
  return Object.fromEntries(
    Object.entries(props.item.marks).map(([key, value]) => [Number(key), resolve(value)]),
  );
});
</script>

<style lang="scss" scoped>
.number {
  width: 132px;
}
</style>
