<!-- In a room: its number and link, who is here, what plays, and the way out. -->
<template>
  <div class="room-layout" :style="statusColors">
    <div class="room-banner">
      <div class="banner-meta">
        <n-tag
          :type="room.isHost ? 'primary' : 'success'"
          size="small"
          round
          :bordered="false"
          class="role-tag"
        >
          <template #icon>
            <n-icon :component="room.isHost ? StarRound : PersonRound" size="12" />
          </template>
          {{ room.isHost ? $t("other.listenTogether.host") : $t("other.listenTogether.guest") }}
        </n-tag>

        <div class="room-id-row">
          <span class="room-id-label">{{ $t("other.listenTogether.roomId") }}</span>
          <code class="room-id-code">{{ room.roomId }}</code>
          <n-button
            text
            size="tiny"
            class="icon-btn touch-target"
            :aria-label="$t('menu.text.copy')"
            @click="copy(room.roomId)"
          >
            <template #icon>
              <n-icon :component="ContentCopyRound" size="14" />
            </template>
          </n-button>
        </div>
      </div>

      <n-button size="small" strong secondary round class="share-btn" @click="copy(room.shareLink)">
        <template #icon>
          <n-icon :component="ShareRound" />
        </template>
        {{ $t("other.listenTogether.copyLink") }}
      </n-button>
    </div>

    <!-- For a guest always, for the host only when it fails -->
    <Transition name="lt-slide">
      <div
        v-if="room.isGuest || room.syncStatus === 'error'"
        :class="['sync-bar', `sync-bar--${room.syncStatus}`]"
      >
        <span class="sync-dot" />
        <span class="sync-label">{{
          $t(SYNC_TEXT[room.syncStatus] ?? "other.listenTogether.synced")
        }}</span>
      </div>
    </Transition>

    <div class="section">
      <div class="section-header">
        <span class="section-title s-label">{{ $t("other.listenTogether.onlineUsers") }}</span>
        <n-badge
          :value="room.onlineCount"
          :max="99"
          type="success"
          :show-zero="true"
          class="count-badge"
        />
      </div>

      <n-scrollbar class="users-scroll">
        <div class="users-list">
          <RoomMember v-if="room.hostInfo" :member="room.hostInfo" host />
          <RoomMember v-for="user in room.users" :key="user.userId" :member="user" />
          <div v-if="!room.hostInfo && !room.users.length" class="users-empty">
            {{ $t("other.listenTogether.waitingForHost") }}
          </div>
        </div>
      </n-scrollbar>
    </div>

    <div v-if="song" class="section now-playing-section">
      <div class="section-header">
        <span class="section-title s-label">{{ $t("general.name.play") }}</span>
        <Transition name="lt-fade">
          <div v-if="music.getPlayState" class="playing-badge">
            <span class="playing-dot" />
            <span>{{ $t("other.listenTogether.playing") }}</span>
          </div>
        </Transition>
      </div>

      <div class="now-playing-card">
        <div :class="['np-cover', { 'np-cover--spinning': music.getPlayState }]">
          <img :src="coverUrl(song.album?.picUrl, 100)" class="np-cover-img" alt="cover" />
        </div>
        <div class="np-info">
          <div class="np-name text-hidden">{{ song.name }}</div>
          <AllArtists :artistsData="song.artist" class="np-artists" />
        </div>
      </div>
    </div>

    <n-button
      :type="room.isHost ? 'error' : 'default'"
      size="large"
      block
      strong
      secondary
      round
      :loading="busy"
      class="action-btn"
      @click="$emit('leave')"
    >
      {{
        room.isHost ? $t("other.listenTogether.closeRoom") : $t("other.listenTogether.leaveRoom")
      }}
    </n-button>
  </div>
</template>

<script setup lang="ts">
import { useThemeVars } from "naive-ui";
import { useI18n } from "vue-i18n";
import { ContentCopyRound, PersonRound, ShareRound, StarRound } from "@vicons/material";
import AllArtists from "@/components/DataList/AllArtists.vue";
import { useListenTogetherStore, useMusicDataStore } from "@/store";
import { coverUrl } from "@/utils/ncm/coverUrl";
import RoomMember from "./RoomMember.vue";

const SYNC_TEXT: Record<string, string> = {
  syncing: "other.listenTogether.syncing",
  error: "other.listenTogether.syncError",
};

defineProps<{ busy: boolean }>();
defineEmits<{ leave: [] }>();

const { t } = useI18n();
const music = useMusicDataStore();
const room = useListenTogetherStore();
const song = computed(() => music.getPlaySongData);

// The theme's status colours: they follow the appearance, fixed hex values did not.
const themeVars = useThemeVars();
const statusColors = computed(() => ({
  "--status-success": themeVars.value.successColor,
  "--status-warning": themeVars.value.warningColor,
  "--status-warning-text": themeVars.value.warningColorPressed,
  "--status-error": themeVars.value.errorColor,
}));

async function copy(text: string | null) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    $message.success(t("other.listenTogether.copySuccess"));
  } catch {
    $message.error(t("other.listenTogether.copyFailed"));
  }
}
</script>

<style lang="scss" scoped>
.room-layout {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.room-banner {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border-radius: var(--sheet-card-radius, var(--radius-md));
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--main-color) 12%, transparent),
    color-mix(in srgb, var(--main-color) 6%, transparent)
  );
  border: 1px solid color-mix(in srgb, var(--main-color) 20%, transparent);

  .banner-meta {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .role-tag {
    align-self: flex-start;
    font-weight: 600;
  }

  .room-id-row {
    display: flex;
    align-items: center;
    gap: 6px;

    .room-id-label {
      font-size: 11px;
      color: var(--text-tertiary);
      white-space: nowrap;
    }

    .room-id-code {
      font-family: var(--font-family-mono);
      font-size: 16px;
      font-weight: 700;
      letter-spacing: 1px;
      color: var(--main-color);
      line-height: 1;
    }

    .icon-btn {
      color: var(--text-tertiary);
      transition: color var(--duration-200) var(--ease-out);

      @media (hover: hover) {
        &:hover {
          color: var(--main-color);
        }
      }
    }
  }

  .share-btn {
    flex-shrink: 0;
    margin-top: 2px;
  }
}

.sync-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  border-radius: var(--radius-md);
  font-size: 12px;
  font-weight: 500;
  transition: background-color var(--duration-300) var(--ease-out);

  // idle / synced
  &.sync-bar--idle {
    background-color: color-mix(in srgb, var(--status-success) 10%, transparent);
    color: var(--status-success);

    .sync-dot {
      background-color: var(--status-success);
    }
  }

  // syncing
  &.sync-bar--syncing {
    background-color: color-mix(in srgb, var(--status-warning) 10%, transparent);
    color: var(--status-warning-text);

    .sync-dot {
      background-color: var(--status-warning);
      animation: sync-pulse 1s ease-in-out infinite;
    }
  }

  // error
  &.sync-bar--error {
    background-color: color-mix(in srgb, var(--status-error) 10%, transparent);
    color: var(--status-error);

    .sync-dot {
      background-color: var(--status-error);
      animation: sync-blink 0.8s step-start infinite;
    }
  }

  .sync-dot {
    flex-shrink: 0;
    width: 7px;
    height: 7px;
    border-radius: 50%;
  }

  .sync-label {
    line-height: 1;
  }
}

.section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;

  .section-title {
    color: var(--text-tertiary);
  }

  .count-badge :deep(.n-badge-sup) {
    height: 18px;
    line-height: 18px;
    min-width: 18px;
    padding: 0 5px;
    font-size: 10px;
    border-radius: var(--radius-pill);
  }
}

// n-scrollbar's container inherits this max-height.
.users-scroll {
  max-height: 168px;
}

.users-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.users-empty {
  padding: 12px 10px;
  font-size: 12px;
  color: var(--text-tertiary);
  text-align: center;
}

.now-playing-section {
  padding: 12px 14px;
  background-color: var(--sheet-fill);
  border-radius: var(--sheet-card-radius, var(--radius-md));
  border: 1px solid var(--sheet-separator);
}

.playing-badge {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 600;
  color: var(--status-success);

  .playing-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background-color: var(--status-success);
    animation: pulse-ring 1.4s ease-in-out infinite;
    flex-shrink: 0;
  }
}

.now-playing-card {
  display: flex;
  align-items: center;
  gap: 12px;
}

.np-cover {
  flex-shrink: 0;
  width: 48px;
  height: 48px;
  border-radius: var(--radius-md);
  overflow: hidden;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.18);
  transition: border-radius var(--duration-400) var(--ease-out);

  &.np-cover--spinning {
    border-radius: 50%;
    animation: spin-slow 12s linear infinite;
  }

  .np-cover-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
}

.np-info {
  flex: 1;
  min-width: 0;

  .np-name {
    font-size: 14px;
    font-weight: 600;
    line-height: 1.4;
    margin-bottom: 3px;
  }

  :deep(.np-artists .artists) {
    font-size: 12px;
    color: var(--text-tertiary);
  }
}

.action-btn {
  margin-top: 2px;
}

.lt-slide-enter-active,
.lt-slide-leave-active {
  transition:
    opacity var(--duration-200) var(--ease-out),
    transform var(--duration-200) var(--ease-out),
    max-height var(--duration-300) var(--ease-out);
  overflow: hidden;
  max-height: 60px;
}

.lt-slide-enter-from,
.lt-slide-leave-to {
  opacity: 0;
  transform: translateY(-6px);
  max-height: 0;
}

.lt-fade-enter-active,
.lt-fade-leave-active {
  transition: opacity var(--duration-200) var(--ease-out);
}

.lt-fade-enter-from,
.lt-fade-leave-to {
  opacity: 0;
}

@keyframes pulse-ring {
  0%,
  100% {
    opacity: 0.5;
    transform: scale(0.9);
  }
  50% {
    opacity: 1;
    transform: scale(1.1);
  }
}

@keyframes sync-pulse {
  0%,
  100% {
    opacity: 0.5;
    transform: scale(0.85);
  }
  50% {
    opacity: 1;
    transform: scale(1.15);
  }
}

@keyframes sync-blink {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.2;
  }
}

@keyframes spin-slow {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
</style>
