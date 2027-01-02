<template>
  <GlassSheet v-model:show="show" :title="title" :width="420">
    <div class="lt-body">
      <RoomPanel v-if="room.isInRoom" :busy="busy" @leave="run(room.leaveRoom)" />
      <LobbyPanel
        v-else
        v-model:tab="tab"
        v-model:room-id="roomId"
        :busy="busy"
        @create="create"
        @join="join"
      />
    </div>
  </GlassSheet>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import GlassSheet from "@/components/Common/GlassSheet.vue";
import { useListenTogetherStore, useMusicDataStore } from "@/store";
import LobbyPanel from "./LobbyPanel.vue";
import RoomPanel from "./RoomPanel.vue";

const show = ref(false);
defineExpose({ open: () => (show.value = true) });

// Kept here, past the panels: closing the sheet or a stay in a room does not clear what was typed,
// and a request outlives the panel that asked for it.
const tab = ref((useMusicDataStore().getPlaySongData?.id ?? 0) > 0 ? "create" : "join");
const roomId = ref("");
const busy = ref(false);

const { t } = useI18n();
const room = useListenTogetherStore();
const title = computed(() => {
  if (!room.isInRoom) return t("other.listenTogether.title");
  if (room.isMultiRoom) return t("other.listenTogether.multiRoom");
  return t(room.isHost ? "other.listenTogether.titleHost" : "other.listenTogether.titleGuest");
});

async function run<T>(request: () => Promise<T>): Promise<T | undefined> {
  if (busy.value) return;
  busy.value = true;
  try {
    return await request();
  } finally {
    busy.value = false;
  }
}

function create(mode: "pair" | "private" | "public") {
  return run(() => (mode === "pair" ? room.createRoom() : room.createMultiRoom(mode === "public")));
}

async function join() {
  const id = roomId.value.trim();
  if (id && (await run(() => room.joinRoom(id)))) roomId.value = "";
}
</script>

<style lang="scss" scoped>
.lt-body {
  min-height: 220px;
}
</style>
