<template>
  <HintTooltip :label="t('setting.listenTogether')">
    <div
      v-button
      class="listen-together-status"
      :aria-label="ariaLabel"
      @click.stop="$emit('click')"
    >
      <ListenTogetherBadge :offset="[1, 1]">
        <n-icon size="22" :component="PeopleRound" />
      </ListenTogetherBadge>
    </div>
    <template v-if="listenTogether.isInRoom" #content>
      <div class="popover-content">
        <div class="room-info-line">
          <span class="label">{{ t("other.listenTogether.roomId") }}:</span>
          <code>{{ listenTogether.roomId }}</code>
        </div>
        <div class="users-count">{{ roomSummary }}</div>
        <div class="sync-status" v-if="listenTogether.syncStatus === 'error'">
          <n-text type="error">{{ t("other.listenTogether.syncError") }}</n-text>
        </div>
      </div>
    </template>
  </HintTooltip>
</template>

<script setup lang="ts">
import { vButton } from "@/utils/ui/buttonRole";
import HintTooltip from "@/components/Common/HintTooltip.vue";
import { useI18n } from "vue-i18n";
import { listenTogetherStore } from "@/store";
import { PeopleRound } from "@vicons/material";
import ListenTogetherBadge from "./ListenTogetherBadge.vue";

const { t } = useI18n();
const listenTogether = listenTogetherStore();

const roomSummary = computed(() => {
  const role = t(`other.listenTogether.${listenTogether.isHost ? "host" : "guest"}`);
  return `${role} · ${t("other.listenTogether.onlineUsers")}: ${listenTogether.onlineCount}`;
});
const ariaLabel = computed(() =>
  listenTogether.isInRoom
    ? `${t("setting.listenTogether")}, ${roomSummary.value}`
    : t("setting.listenTogether"),
);

defineEmits<{
  click: [];
}>();
</script>

<style scoped lang="scss">
.listen-together-status {
  display: flex;
  align-items: center;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: all var(--duration-200) var(--ease-out);
  color: var(--player-accent-color);

  // Only on the phone's bar; a wider one keeps it under "more" (BarMenu).
  @media (min-width: 641px) {
    display: none;
  }

  @media (hover: hover) {
    &:hover {
      background-color: var(--player-accent-color);
      color: var(--n-color-embedded);
    }
  }
}

.popover-content {
  .room-info-line {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 4px;

    .label {
      color: var(--text-tertiary);
    }

    code {
      font-family: var(--font-family-mono);
      color: var(--main-color);
      background-color: var(--hover-overlay);
      padding: 2px 6px;
      border-radius: var(--radius-xs);
    }
  }

  .users-count {
    font-size: 12px;
    color: var(--text-secondary);
  }

  .sync-status {
    margin-top: 4px;
    font-size: 11px;
  }
}
</style>
