<template>
  <!-- "过渡" replaces the whole quality badge in one centred slot, so it is centred whatever the
       quality badge's width (global `.automix-tag-slot`). -->
  <span v-if="text || transitioning" class="automix-tag-slot">
    <Transition name="automix-tag-swap">
      <span v-if="transitioning" key="automix" class="quality-badge automix-tag">
        <span class="automix-tag-text">{{ $t("player.autoMixTransition") }}</span>
      </span>
      <button
        v-else
        key="quality"
        type="button"
        class="quality-badge"
        :aria-label="$t('player.quality.title')"
        @click="open = true"
      >
        <n-icon v-if="lossless" :component="IconLossless" />
        <span class="quality-label">{{ text }}</span>
      </button>
    </Transition>
    <GlassSheet v-model:show="open" :title="$t('player.quality.title')" :width="400">
      <section v-for="(group, index) in groups" :key="index" class="sheet-group quality-sheet">
        <div v-for="[label, value] in group" :key="label" class="sheet-row">
          <span class="row-label">{{ label }}</span>
          <span class="row-meta">{{ value }}</span>
        </div>
      </section>
    </GlassSheet>
  </span>
</template>

<script setup lang="ts">
/**
 * The player's quality badge, shared by every big-player layout. Clicking it opens a sheet with
 * the decoded stream and, on the native backend, what the output device is fed.
 */
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import GlassSheet from "@/components/Common/GlassSheet.vue";
import IconLossless from "./icons/IconLossless.vue";
import { formatBitrate, formatSampleRate, useQualityText } from "@/composables/useQualityText";
import { nativeOutput, nativeOutputLatencyMs } from "@/utils/AudioContext/native/NativeOutputInfo";

defineProps<{ transitioning: boolean }>();

const { t } = useI18n();
const { text, lossless, quality, level } = useQualityText();
const open = ref(false);

const formatChannels = (n: number) =>
  n === 1
    ? t("player.quality.mono")
    : n === 2
      ? t("player.quality.stereo")
      : n > 2
        ? t("player.quality.channelCount", { n })
        : null;

// cpal's sample format names: F32, I16, I24, U8…
const formatSampleFormat = (format: string) => {
  const match = /^([FIU])(\d+)$/.exec(format);
  if (!match) return format;
  return t(match[1] === "F" ? "player.quality.float" : "player.quality.integer", {
    bits: match[2],
  });
};

const groups = computed(() => {
  const source = quality.value;
  const output = nativeOutput.value;
  const latency = nativeOutputLatencyMs.value;
  const resampling =
    source && output && source.sampleRate > 0
      ? source.sampleRate === output.sampleRate
        ? t("player.quality.resampleNone")
        : `${formatSampleRate(source.sampleRate)} → ${formatSampleRate(output.sampleRate)}`
      : null;
  const rows: [string, string | null | undefined][][] = [
    [
      [t("player.quality.level"), level.value],
      [t("player.quality.codec"), source?.codec?.replace(/_/g, " ").toUpperCase()],
      [t("player.quality.bitDepth"), source?.bitsPerSample ? `${source.bitsPerSample}-bit` : null],
      [t("player.quality.sampleRate"), source && formatSampleRate(source.sampleRate)],
      [t("player.quality.bitrate"), source && formatBitrate(source.bitrate)],
      [t("player.quality.channels"), source && formatChannels(source.channels)],
    ],
    output
      ? [
          [
            t("player.quality.device"),
            output.isDefault
              ? `${output.deviceName} · ${t("player.controls.outputDefault")}`
              : output.deviceName,
          ],
          [
            t("player.quality.outputFormat"),
            [
              formatSampleRate(output.sampleRate),
              formatSampleFormat(output.sampleFormat),
              formatChannels(output.channels),
            ]
              .filter(Boolean)
              .join(" · "),
          ],
          [t("player.quality.resampling"), resampling],
          [t("player.quality.latency"), latency ? `${Math.round(latency)} ms` : null],
        ]
      : [],
  ];
  return rows
    .map((group) => group.filter((row): row is [string, string] => !!row[1]))
    .filter((group) => group.length);
});
</script>

<style lang="scss" scoped>
.quality-badge {
  appearance: none;
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  padding: 2px 8px;
  border: 0;
  border-radius: var(--radius-xs);
  background-color: rgba(255, 255, 255, 0.1);
  color: inherit;
  font: inherit;
  white-space: nowrap;

  .quality-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
}

button.quality-badge {
  cursor: pointer;
  transition:
    background-color var(--duration-150) var(--ease-out),
    transform var(--duration-150) var(--ease-out);

  @media (hover: hover) {
    &:hover {
      background-color: rgba(255, 255, 255, 0.18);
    }
  }

  &:active {
    transform: scale(0.96);
  }
}
</style>

<style lang="scss">
// Teleported with the sheet, out of reach of the scoped attribute. No icon column to indent past.
.quality-sheet {
  --sheet-row-inset: 14px;

  .row-label {
    flex: 0 0 auto;
  }

  // Device names run long; let the value take the room and wrap, not the label.
  .row-meta {
    flex: 1 1 auto;
    min-width: 0;
    padding: 8px 0;
    font-variant-numeric: tabular-nums;
    text-align: right;
    overflow-wrap: anywhere;
  }
}
</style>
