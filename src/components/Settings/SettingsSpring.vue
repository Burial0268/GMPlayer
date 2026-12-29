<template>
  <SettingsRow :label="t('setting.springParams')" :tip="t('setting.springParamsTip')">
    <template #below>
      <n-collapse accordion>
        <n-collapse-item v-for="(title, axis) in AXES" :key="axis" :title="t(title)" :name="axis">
          <div class="spring-grid">
            <n-form-item v-for="{ key, label, min, step } in PARAMS" :key="key" :label="t(label)">
              <n-input-number v-model:value="springParams[axis][key]" :min="min" :step="step" />
            </n-form-item>
          </div>
        </n-collapse-item>
      </n-collapse>
    </template>
  </SettingsRow>
</template>

<script setup lang="ts">
import { storeToRefs } from "pinia";
import { useI18n } from "vue-i18n";
import { settingStore } from "@/store";
import SettingsRow from "./SettingsRow.vue";

const AXES = {
  posX: "setting.springPosX",
  posY: "setting.springPosY",
  scale: "setting.springScale",
};
const PARAMS = [
  { key: "mass", label: "setting.springMass", min: 0.1, step: 0.1 },
  { key: "damping", label: "setting.springDamping", min: 0, step: 1 },
  { key: "stiffness", label: "setting.springStiffness", min: 0, step: 1 },
] as const;

const { t } = useI18n();
const { springParams } = storeToRefs(settingStore());
</script>

<style lang="scss" scoped>
.spring-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 0 10px;
}
</style>
