<template>
  <div
    class="lyric-offset-control"
    :class="{
      visible: visible,
      'has-offset': offset !== 0,
    }"
  >
    <!-- 翻译语言：仅 TTML 带多种语言翻译时出现 -->
    <!-- The hint wraps the popselect: naive nests popovers only that way round. -->
    <HintTooltip v-if="languageOptions.length > 1" :label="t('setting.lyricTranslationLanguage')">
      <n-popselect
        v-model:value="selectedLanguage"
        :options="languageOptions"
        trigger="click"
        size="small"
      >
        <div
          v-button
          class="offset-btn"
          :aria-label="t('setting.lyricTranslationLanguage')"
          @click.stop
        >
          <n-icon class="offset-icon offset-icon--lang" :component="TranslateRound" />
        </div>
      </n-popselect>
    </HintTooltip>

    <!-- [+] button -->
    <HintTooltip :label="t('setting.lyricOffsetAdvance')">
      <div
        v-button
        class="offset-btn"
        @click.stop="adjustOffset(LYRIC_OFFSET_STEP)"
        :aria-label="t('setting.lyricOffsetAdvance')"
      >
        <n-icon class="offset-icon" :component="AddRound" />
      </div>
    </HintTooltip>

    <!-- Offset value badge (click to reset) -->
    <HintTooltip :label="t('setting.lyricOffsetReset')">
      <div
        v-button
        class="offset-value"
        @click.stop="resetOffset"
        :aria-label="t('setting.lyricOffsetReset')"
      >
        {{ offsetDisplay }}
      </div>
    </HintTooltip>

    <!-- [-] button -->
    <HintTooltip :label="t('setting.lyricOffsetDelay')">
      <div
        v-button
        class="offset-btn"
        @click.stop="adjustOffset(-LYRIC_OFFSET_STEP)"
        :aria-label="t('setting.lyricOffsetDelay')"
      >
        <n-icon class="offset-icon" :component="RemoveRound" />
      </div>
    </HintTooltip>

    <!-- 播放页快捷设置：与歌词偏移同列收纳在右侧轨道 -->
    <template v-if="showSettings">
      <div class="rail-divider" aria-hidden="true" />
      <HintTooltip :label="t('setting.showLyricSetting')">
        <button
          type="button"
          class="offset-btn settings-btn"
          :aria-label="t('setting.showLyricSetting')"
          @click.stop="$emit('openSettings')"
        >
          <IconLyricSettings class="settings-icon" />
        </button>
      </HintTooltip>
    </template>
  </div>
</template>

<script setup lang="ts">
import HintTooltip from "@/components/Common/HintTooltip.vue";
import { vButton } from "@/utils/ui/buttonRole";
import { AddRound, RemoveRound, TranslateRound } from "@vicons/material";
import { useI18n } from "vue-i18n";
import { LYRIC_OFFSET_STEP, useLyricControls } from "@/composables/useLyricControls";
import IconLyricSettings from "../icons/IconLyricSettings.vue";

const { t } = useI18n();

defineProps<{
  visible?: boolean;
  showSettings?: boolean;
}>();

defineEmits<{
  openSettings: [];
}>();

const { languageOptions, selectedLanguage, offset, offsetDisplay, adjustOffset, resetOffset } =
  useLyricControls();
</script>

<style lang="scss" scoped>
.lyric-offset-control {
  --offset-btn-size: 42px;
  --offset-icon-size: 26px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  z-index: 10;
  color: var(--main-cover-mix-color, rgb(239, 239, 239));
  mix-blend-mode: plus-lighter;
  // Hidden state: skip paint entirely
  visibility: hidden;
  opacity: 0;
  pointer-events: none;
  transition:
    opacity var(--duration-200) var(--ease-out),
    visibility var(--duration-200) var(--ease-out);

  @media screen and (max-width: 1600px), (max-height: 1000px) {
    --offset-btn-size: 38px;
    --offset-icon-size: 24px;
  }

  // When offset ≠ 0: show only the badge
  &.has-offset .offset-value {
    visibility: visible;
    opacity: 0.6;
    pointer-events: auto;
  }

  // When parent says visible (or keyboard focus enters the rail): show everything
  &.visible,
  &:focus-within {
    visibility: visible;
    opacity: 1;
    pointer-events: auto;

    .offset-btn {
      visibility: visible;
      opacity: 0.55;
    }

    .offset-value {
      visibility: visible;
      opacity: 0.65;
    }

    .rail-divider {
      visibility: visible;
      opacity: 0.22;
    }

    &.has-offset .offset-value {
      opacity: 0.88;
    }
  }
}

.rail-divider {
  width: 20px;
  height: 1.5px;
  margin: 6px 0;
  border-radius: 1px;
  background: currentColor;
  visibility: hidden;
  opacity: 0;
  transition:
    opacity var(--duration-200) var(--ease-out),
    visibility var(--duration-200) var(--ease-out);
}

.offset-btn {
  appearance: none;
  border: none;
  background: transparent;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--offset-btn-size);
  height: var(--offset-btn-size);
  border-radius: 50%;
  cursor: pointer;
  color: currentColor;
  // Hidden by default
  visibility: hidden;
  opacity: 0;
  transition:
    opacity var(--duration-200) var(--ease-out),
    visibility var(--duration-200) var(--ease-out),
    background-color var(--duration-150) var(--ease-out),
    transform var(--duration-200) cubic-bezier(0.34, 1.56, 0.64, 1);

  @media (hover: hover) {
    &:hover {
      opacity: 0.96 !important;
      background: color-mix(in srgb, currentColor 14%, transparent);
      transform: scale(1.06);
    }
  }

  &:active {
    transform: scale(0.9);
  }
}

.offset-icon {
  font-size: var(--offset-icon-size);

  &--lang {
    font-size: calc(var(--offset-icon-size) - 2px);
  }
}

.settings-icon {
  width: var(--offset-icon-size);
  height: var(--offset-icon-size);
  display: block;
}

.offset-value {
  font-size: 13px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  font-family: "SF Mono", "Menlo", "Monaco", "Consolas", monospace;
  color: currentColor;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: var(--radius-md);
  white-space: nowrap;
  text-align: center;
  line-height: 1.2;
  user-select: none;
  // Hidden by default
  visibility: hidden;
  opacity: 0;
  transition:
    opacity var(--duration-200) var(--ease-out),
    visibility var(--duration-200) var(--ease-out),
    background-color var(--duration-150) var(--ease-out);

  @media (hover: hover) {
    &:hover {
      opacity: 0.96 !important;
      background: color-mix(in srgb, currentColor 14%, transparent);
    }
  }
}
</style>
