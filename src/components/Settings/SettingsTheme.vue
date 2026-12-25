<template>
  <SettingsHeading class="heading" :title="t('setting.themeType')" :tip="t('setting.themeTypeTip')">
    <n-button v-if="themeType !== 'red'" strong secondary @click="restore">
      {{ t("general.name.restore") }}
    </n-button>
  </SettingsHeading>
  <div class="color-select">
    <button
      v-for="item in PRESETS"
      :key="item.label"
      type="button"
      :style="{
        '--color': item.primaryColor,
        '--on-color': textOnColor(item.primaryColor, swatchBackground),
      }"
      :class="['color-item', { check: item.label === themeType }]"
      :aria-pressed="item.label === themeType"
      @click="choose(item)"
    >
      <span>{{ language === "zh-CN" ? item.name : item.label }}</span>
    </button>
    <button
      type="button"
      :class="['color-item', { check: themeType === 'custom' }]"
      :style="{
        '--color': themeData.primaryColor,
        '--on-color': textOnColor(themeData.primaryColor, swatchBackground),
      }"
      :aria-pressed="themeType === 'custom'"
      aria-haspopup="dialog"
      @click="pickCustom"
    >
      <span>{{ t("general.name.customTheme") }}</span>
    </button>
  </div>

  <GlassSheet v-model:show="picking" :title="t('general.name.customTheme')">
    <n-form class="color-custom" :model="picked">
      <n-form-item
        v-for="(name, key) in COLORS"
        :key="key"
        :label="`${t('general.name.primaryColor')}${name}`"
        :path="key"
      >
        <n-color-picker v-model:value="picked[key]" />
      </n-form-item>
    </n-form>
    <template #footer>
      <n-button strong secondary round @click="picking = false">{{
        t("general.dialog.cancel")
      }}</n-button>
      <n-button strong secondary round type="primary" @click="applyCustom">
        {{ t("general.name.customTheme") }}
      </n-button>
    </template>
  </GlassSheet>
</template>

<script setup lang="ts">
import { storeToRefs } from "pinia";
import { useI18n } from "vue-i18n";
import GlassSheet from "@/components/Common/GlassSheet.vue";
import { textOnColor } from "@/components/Provider/interfaceTheme";
import themeColorData from "@/components/Provider/themeColor.json";
import { settingStore } from "@/store";
import SettingsHeading from "./SettingsHeading.vue";

type Preset = (typeof themeColorData)[keyof typeof themeColorData];

const PRESETS: Preset[] = Object.values(themeColorData);
/** The custom theme's colours, and what tells each from the first. */
const COLORS = {
  primaryColor: "",
  primaryColorHover: " Hover",
  primaryColorSuppl: " Suppl",
  primaryColorPressed: " Pressed",
};

const { t } = useI18n();
const setting = settingStore();
const { themeType, themeData, language } = storeToRefs(setting);
const swatchBackground = computed(() => (setting.getSiteTheme === "dark" ? "#18181c" : "#ffffff"));

function choose({ name, label }: Preset) {
  $message.success(t("setting.themeChange", { name }));
  themeType.value = label;
}

function restore() {
  $dialog.warning({
    title: t("general.name.restore"),
    content: t("setting.themeTypeDialog"),
    positiveText: t("general.name.restore"),
    negativeText: t("general.dialog.cancel"),
    onPositiveClick: () => {
      $message.success(t("other.cleanAll"));
      themeType.value = "red";
    },
  });
}

const picking = ref(false);
const picked = ref({ ...COLORS });

function pickCustom() {
  const { primaryColor, primaryColorHover, primaryColorSuppl, primaryColorPressed } =
    themeData.value;
  picked.value = { primaryColor, primaryColorHover, primaryColorSuppl, primaryColorPressed };
  picking.value = true;
}

function applyCustom() {
  themeType.value = "custom";
  themeData.value = { label: "custom", name: t("general.name.customTheme"), ...picked.value };
  picking.value = false;
}
</script>

<style lang="scss" scoped>
.color-select {
  width: 100%;
  margin-top: 14px;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(108px, 1fr));
  gap: 10px;

  .color-item {
    position: relative;
    width: 100%;
    min-height: 58px;
    padding: var(--space-3);
    border: 0;
    font: inherit;
    color: var(--on-color);
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--radius-md);
    background-color: var(--color, var(--main-color));
    cursor: pointer;
    overflow: hidden;
    transition:
      transform var(--duration-150) var(--ease-out),
      box-shadow var(--duration-150) var(--ease-out);

    &::before {
      content: "";
      position: absolute;
      inset: 4px;
      border: 2px solid currentColor;
      border-radius: var(--radius-sm);
      opacity: 0;
      transition: opacity var(--duration-150) var(--ease-out);
    }

    &.check::before {
      opacity: 1;
    }

    &:active {
      transform: scale(0.98);
    }

    span {
      position: relative;
      color: inherit;
      font-size: 13px;
      font-weight: 600;
    }
  }
}

@container settings-content (max-width: 480px) {
  .heading {
    flex-direction: column;
  }
}
</style>
