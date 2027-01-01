<!-- Outside a room: open one for the song playing, or join with an invite link or room ID. -->
<template>
  <n-tabs type="segment" v-model:value="tab" animated>
    <n-tab-pane name="create" :tab="$t('other.listenTogether.createRoom')">
      <div class="tab-pane">
        <template v-if="!user.userLogin">
          <n-alert type="warning" :bordered="false" class="auth-alert">
            {{ $t("other.listenTogether.needLogin") }}
          </n-alert>
        </template>

        <template v-else-if="!song?.id || song.id < 0">
          <n-empty
            :description="$t('other.listenTogether.onlineSongRequired')"
            class="empty-hint"
            size="medium"
          />
        </template>

        <template v-else>
          <!-- Current song preview -->
          <div class="song-preview-card">
            <div class="song-cover-wrap">
              <img :src="coverUrl(song.album?.picUrl, 120)" class="song-cover-img" alt="cover" />
              <!-- Pulse ring when playing -->
              <div v-if="music.getPlayState" class="cover-pulse" />
            </div>
            <div class="song-preview-info">
              <div class="preview-name text-hidden">
                {{ song.name }}
              </div>
              <AllArtists :artistsData="song.artist" class="preview-artists" />
            </div>
          </div>

          <n-radio-group v-model:value="mode" :disabled="busy" class="room-type">
            <n-radio-button value="pair">{{ $t("other.listenTogether.pairRoom") }}</n-radio-button>
            <n-radio-button value="multi">{{
              $t("other.listenTogether.multiRoom")
            }}</n-radio-button>
          </n-radio-group>
          <label v-if="mode === 'multi'" class="public-choice">
            {{ $t("other.listenTogether.allowPublic") }}
            <n-switch v-model:value="isPublic" :disabled="busy" />
          </label>
          <p class="create-hint">
            {{
              $t(
                mode === "pair"
                  ? "other.listenTogether.createHint"
                  : "other.listenTogether.followHint",
              )
            }}
          </p>

          <n-button
            type="primary"
            size="large"
            block
            strong
            secondary
            round
            :loading="busy"
            @click="$emit('create', mode === 'pair' ? 'pair' : isPublic ? 'public' : 'private')"
          >
            <template #icon>
              <n-icon :component="PeopleRound" />
            </template>
            {{ $t("other.listenTogether.createRoom") }}
          </n-button>
        </template>
      </div>
    </n-tab-pane>

    <n-tab-pane name="join" :tab="$t('other.listenTogether.joinRoom')">
      <div class="tab-pane">
        <template v-if="!user.userLogin">
          <n-alert type="warning" :bordered="false" class="auth-alert">
            {{ $t("other.listenTogether.needLogin") }}
          </n-alert>
        </template>

        <template v-else>
          <n-input
            v-model:value="roomId"
            :placeholder="$t('other.listenTogether.roomIdPlaceholder')"
            size="large"
            clearable
            maxlength="512"
            @keydown.enter="$emit('join')"
          >
            <template #prefix>
              <n-icon :component="KeyRound" />
            </template>
          </n-input>

          <n-button
            type="primary"
            size="large"
            block
            strong
            secondary
            round
            :loading="busy"
            :disabled="!roomId.trim()"
            @click="$emit('join')"
          >
            {{ $t("other.listenTogether.joinRoom") }}
          </n-button>
        </template>
      </div>
    </n-tab-pane>
  </n-tabs>
</template>

<script setup lang="ts">
import { KeyRound, PeopleRound } from "@vicons/material";
import AllArtists from "@/components/DataList/AllArtists.vue";
import { useMusicDataStore, useUserDataStore } from "@/store";
import { coverUrl } from "@/utils/ncm/coverUrl";

defineProps<{ busy: boolean }>();
defineEmits<{ create: [mode: "pair" | "private" | "public"]; join: [] }>();
const mode = ref<"pair" | "multi">("pair");
const isPublic = ref(false);
const tab = defineModel<string>("tab", { required: true });
const roomId = defineModel<string>("roomId", { required: true });

const music = useMusicDataStore();
const user = useUserDataStore();

const song = computed(() => music.getPlaySongData);
</script>

<style lang="scss" scoped>
.tab-pane {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-top: 18px;

  .auth-alert {
    border-radius: var(--radius-md);
  }

  .empty-hint {
    padding: 24px 0;
  }
}

// ─── Song preview card (Create tab) ─────────────────────────────────────────
.song-preview-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 12px 14px;
  background-color: var(--sheet-fill);
  border-radius: var(--sheet-card-radius, var(--radius-md));
  border: 1px solid var(--sheet-separator);

  .song-cover-wrap {
    position: relative;
    flex-shrink: 0;
    width: 56px;
    height: 56px;
    border-radius: var(--radius-md);
    overflow: visible;

    .song-cover-img {
      width: 56px;
      height: 56px;
      border-radius: var(--radius-md);
      object-fit: cover;
      display: block;
    }

    // Animated pulse ring when song is playing
    .cover-pulse {
      position: absolute;
      inset: -4px;
      border-radius: var(--radius-md);
      border: 2px solid var(--main-color);
      opacity: 0.7;
      animation: pulse-ring 2s ease-in-out infinite;
      pointer-events: none;
    }
  }

  .song-preview-info {
    flex: 1;
    min-width: 0;

    .preview-name {
      font-size: 14px;
      font-weight: 600;
      line-height: 1.4;
      margin-bottom: 4px;
    }

    :deep(.preview-artists .artists) {
      font-size: 12px;
      color: var(--text-tertiary);
    }
  }
}

.room-type {
  display: flex;

  :deep(.n-radio-button) {
    flex: 1;
    text-align: center;
  }
}

.public-choice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
}

.create-hint {
  margin: 0;
  font-size: 12px;
  color: var(--text-tertiary);
  text-align: center;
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
</style>
