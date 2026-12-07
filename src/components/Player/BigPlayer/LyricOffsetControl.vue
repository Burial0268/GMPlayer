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
          <n-icon size="18" :component="TranslateRound" />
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
        <n-icon size="18" :component="AddRound" />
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
        <n-icon size="18" :component="RemoveRound" />
      </div>
    </HintTooltip>
  </div>
</template>

<script setup lang="ts">
import HintTooltip from "@/components/Common/HintTooltip.vue";
import { vButton } from "@/utils/ui/buttonRole";
import { AddRound, RemoveRound, TranslateRound } from "@vicons/material";
import { useI18n } from "vue-i18n";
import { LYRIC_OFFSET_STEP, useLyricControls } from "@/composables/useLyricControls";

const { t } = useI18n();

defineProps<{
  visible?: boolean;
}>();

const { languageOptions, selectedLanguage, offset, offsetDisplay, adjustOffset, resetOffset } =
  useLyricControls();
</script>

<style lang="scss" scoped>
.lyric-offset-control {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  z-index: 10;
  // Hidden state: skip paint entirely
  visibility: hidden;
  opacity: 0;
  pointer-events: none;
  transition:
    opacity var(--duration-200) var(--ease-out),
    visibility var(--duration-200) var(--ease-out);

  // When offset ≠ 0: show only the badge
  &.has-offset .offset-value {
    visibility: visible;
    opacity: 0.6;
    pointer-events: auto;
  }

  // When parent says visible: show everything
  &.visible {
    visibility: visible;
    opacity: 1;
    pointer-events: auto;

    .offset-btn {
      visibility: visible;
      opacity: 0.6;
    }

    .offset-value {
      visibility: visible;
      opacity: 0.6;
    }

    &.has-offset .offset-value {
      opacity: 0.8;
    }
  }
}

.offset-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  cursor: pointer;
  color: var(--main-cover-color);
  // Hidden by default
  visibility: hidden;
  opacity: 0;
  transition:
    opacity var(--duration-200) var(--ease-out),
    visibility var(--duration-200) var(--ease-out),
    background-color var(--duration-150) var(--ease-out),
    transform var(--duration-150) var(--ease-out);

  @media (hover: hover) {
    &:hover {
      opacity: 1 !important;
      background: rgba(255, 255, 255, 0.12);
    }
  }

  &:active {
    transform: scale(0.88);
  }
}

.offset-value {
  font-size: 11px;
  font-family: "SF Mono", "Menlo", "Monaco", "Consolas", monospace;
  color: var(--main-cover-color);
  cursor: pointer;
  padding: 3px 8px;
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
      opacity: 1 !important;
      background: rgba(255, 255, 255, 0.12);
    }
  }
}
</style>
