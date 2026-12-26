<template>
  <GlassSheet
    :show="sheet === 'eplor'"
    :title="t('setting.eploryBackgroundConfig')"
    @update:show="sheet = null"
  >
    <n-form class="settings-form">
      <n-form-item :label="t('setting.eplorySetting.fps.title')">
        <n-input-number v-model:value="fps" :min="0.1" />
        <template #feedback>{{ t("setting.eplorySetting.fps.tip") }}</template>
      </n-form-item>
      <n-form-item :label="t('setting.dynamicFlowSpeed')">
        <n-switch v-model:value="dynamicFlowSpeed" :round="false" />
        <template #feedback>{{ t("setting.dynamicFlowSpeedTip") }}</template>
      </n-form-item>
      <n-form-item :label="t('setting.dynamicFlowSpeedScale')">
        <n-input-number
          v-model:value="dynamicFlowSpeedScale"
          :min="0.1"
          :disabled="!dynamicFlowSpeed"
        />
        <template #feedback>{{ t("setting.dynamicFlowSpeedScaleTip") }}</template>
      </n-form-item>
      <n-form-item :label="t('setting.eplorySetting.flowSpeed.title')">
        <n-input-number v-model:value="flowSpeed" :min="0.1" :disabled="dynamicFlowSpeed" />
        <template #feedback>{{ t("setting.eplorySetting.flowSpeed.tip") }}</template>
      </n-form-item>
      <n-form-item :label="t('setting.eplorySetting.renderScale.title')">
        <n-input-number v-model:value="renderScale" :min="0.1" />
        <template #feedback>{{ t("setting.eplorySetting.renderScale.tip") }}</template>
      </n-form-item>
      <n-form-item :label="t('setting.eplorySetting.albumImageUrl.title')">
        <n-input v-model:value="albumImageUrl" />
        <template #feedback>{{ t("setting.eplorySetting.albumImageUrl.tip") }}</template>
      </n-form-item>
    </n-form>
  </GlassSheet>

  <GlassSheet
    :show="sheet === 'blur'"
    :title="t('setting.blurBackgroundConfig')"
    @update:show="sheet = null"
  >
    <n-form class="settings-form">
      <n-form-item :label="t('setting.blurFps')">
        <n-input-number v-model:value="fps" :min="1" :max="60" />
        <template #feedback>{{ t("setting.blurFpsTip") }}</template>
      </n-form-item>
      <n-form-item :label="t('setting.blurAmount')">
        <n-input-number v-model:value="blurAmount" :min="1" :max="100" />
        <template #feedback>{{ t("setting.blurAmountTip") }}</template>
      </n-form-item>
      <n-form-item :label="t('setting.contrastAmount')">
        <n-input-number v-model:value="contrastAmount" :min="0.1" :max="3" :step="0.1" />
        <template #feedback>{{ t("setting.contrastAmountTip") }}</template>
      </n-form-item>
      <n-form-item :label="t('setting.blurRenderScale')">
        <n-input-number v-model:value="renderScale" :min="0.1" :max="1" :step="0.1" />
        <template #feedback>{{ t("setting.blurRenderScaleTip") }}</template>
      </n-form-item>
    </n-form>
  </GlassSheet>
</template>

<script setup lang="ts">
import { storeToRefs } from "pinia";
import { useI18n } from "vue-i18n";
import GlassSheet from "@/components/Common/GlassSheet.vue";
import { settingStore } from "@/store";

/** Which background's options are open. */
const sheet = defineModel<"eplor" | "blur" | null>({ required: true });

const { t } = useI18n();
const {
  fps,
  flowSpeed,
  renderScale,
  albumImageUrl,
  dynamicFlowSpeed,
  dynamicFlowSpeedScale,
  blurAmount,
  contrastAmount,
} = storeToRefs(settingStore());
</script>

<style lang="scss" scoped>
.settings-form {
  margin-top: 12px;

  :deep(.n-form-item-feedback-wrapper) {
    min-height: 0;
  }
}
</style>
