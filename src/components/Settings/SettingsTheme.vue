<template>
  <SettingsRow :label="t('setting.themeType')" :tip="t('setting.themeTypeTip')">
    <n-button v-if="themeType !== 'red'" strong secondary @click="restore">
      {{ t("general.name.restore") }}
    </n-button>
    <template #below>
      <div class="swatches">
        <button
          v-for="item in PRESETS"
          :key="item.label"
          type="button"
          class="swatch"
          :aria-pressed="item.label === themeType"
          @click="choose(item)"
        >
          <span class="dot" :style="dotStyle(item.primaryColor)">
            <n-icon v-if="item.label === themeType" :component="CheckRound" />
          </span>
          {{ language === "zh-CN" ? item.name : item.label }}
        </button>
        <button
          type="button"
          class="swatch"
          :aria-pressed="themeType === 'custom'"
          aria-haspopup="dialog"
          @click="pickCustom"
        >
          <span class="dot" :style="dotStyle(themeData.primaryColor)">
            <n-icon :component="themeType === 'custom' ? CheckRound : EditRound" />
          </span>
          {{ t("general.name.customTheme") }}
        </button>
      </div>
    </template>
  </SettingsRow>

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
import { CheckRound, EditRound } from "@vicons/material";
import GlassSheet from "@/components/Common/GlassSheet.vue";
import { textOnColor } from "@/components/Provider/interfaceTheme";
import themeColorData from "@/components/Provider/themeColor.json";
import { settingStore } from "@/store";
import SettingsRow from "./SettingsRow.vue";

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
const dotStyle = (color: string) => ({
  backgroundColor: color,
  color: textOnColor(color, swatchBackground.value),
});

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
.swatches {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(76px, 1fr));
  gap: 8px;
}

.swatch {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 8px 4px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: var(--font-size-caption);
  cursor: pointer;
  transition: background-color var(--duration-150) var(--ease-out);

  @media (hover: hover) {
    &:hover {
      background-color: var(--hover-overlay);
    }
  }

  &[aria-pressed="true"] {
    color: var(--text-primary);
    font-weight: 600;
  }
}

.dot {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  font-size: 20px;
}
</style>
