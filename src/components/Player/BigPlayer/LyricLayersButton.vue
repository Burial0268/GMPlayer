<template>
  <ActionMenu
    v-if="options.length"
    :sheet="touchOnly || undefined"
    :options="options"
    :label="$t('player.controls.lyricLayers')"
    :placement="placement"
    :z-index="Z_OVERLAY"
    trigger="click"
    @update:show="emit('update:show', $event)"
    @select="handleSelect"
  >
    <template #header>
      <div class="sheet-song">
        <div class="sheet-song-text">
          <div class="sheet-song-name">{{ $t("player.controls.lyricLayers") }}</div>
        </div>
      </div>
    </template>
    <button
      v-bind="$attrs"
      type="button"
      :class="['lyric-layers-button', { 'is-on': on }]"
      :aria-label="$t('player.controls.lyricLayers')"
    >
      <component :is="on ? IconTranslateOn : IconTranslateOff" />
    </button>
  </ActionMenu>
</template>

<script setup lang="ts">
/**
 * Apple Music's lyrics translation button: a menu that shows or hides the translation and the
 * transliteration, listing only the ones the current lyrics carry, and nothing at all when they
 * carry neither. Reuses ActionMenu like OutputDeviceButton (glass dropdown on desktop, GlassSheet
 * tray on mobile). Rows read Show/Hide, as macOS toggle items do, under an icon like the big
 * player's "more" menu: a tick column would stand empty while both are off, the default. The
 * parent sizes and colours the button; `is-on` says a layer is showing.
 */
import { Z_OVERLAY } from "@/utils/ui/layers";
import { computed, h } from "vue";
import { NIcon, type DropdownOption } from "naive-ui";
import { useI18n } from "vue-i18n";
import { RecordVoiceOverRound, TranslateRound } from "@vicons/material";
import ActionMenu from "@/components/Common/ActionMenu.vue";
import IconTranslateOff from "../icons/IconTranslateOff.vue";
import IconTranslateOn from "../icons/IconTranslateOn.vue";
import { musicStore, settingStore } from "@/store";
import { hasRealLyrics } from "@/utils/LyricsProcessor";
import { isTouchOnly } from "@/utils/ui/touchOnly";

defineOptions({ inheritAttrs: false });
withDefaults(defineProps<{ placement?: "bottom-end" | "top-start" }>(), {
  placement: "bottom-end",
});
const emit = defineEmits<{ "update:show": [show: boolean] }>();

const { t } = useI18n();
const music = musicStore();
const setting = settingStore();
const touchOnly = isTouchOnly();

const hasTransl = computed(
  () =>
    hasRealLyrics(music.songLyric) && (music.songLyric.hasLrcTran || music.songLyric.hasYrcTran),
);
const hasRoma = computed(
  () =>
    hasRealLyrics(music.songLyric) && (music.songLyric.hasLrcRoma || music.songLyric.hasYrcRoma),
);
const on = computed(
  () => (hasTransl.value && setting.showTransl) || (hasRoma.value && setting.showRoma),
);

const translIcon = () => h(NIcon, null, { default: () => h(TranslateRound) });
// Transliteration is how the line sounds: Apple calls it Pronunciation.
const romaIcon = () => h(NIcon, null, { default: () => h(RecordVoiceOverRound) });

const options = computed<DropdownOption[]>(() => [
  ...(hasTransl.value
    ? [
        {
          key: "transl",
          label: t(
            setting.showTransl ? "player.controls.hideTransl" : "player.controls.showTransl",
          ),
          icon: translIcon,
        },
      ]
    : []),
  ...(hasRoma.value
    ? [
        {
          key: "roma",
          label: t(setting.showRoma ? "player.controls.hideRoma" : "player.controls.showRoma"),
          icon: romaIcon,
        },
      ]
    : []),
]);

const handleSelect = (key: string | number) => {
  if (key === "transl") setting.setShowTransl(!setting.showTransl);
  else if (key === "roma") setting.showRoma = !setting.showRoma;
};
</script>

<style lang="scss" scoped>
// The parent sizes and colours it; this is only the reset a native <button> needs, kept at the
// lowest specificity so the parent's `:deep()` rules win.
:where(.lyric-layers-button) {
  appearance: none;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

// The icon fills the button's content box; the parent's padding is the room round it.
:where(.lyric-layers-button) > svg {
  display: block;
  width: 100%;
  height: 100%;
}
</style>
