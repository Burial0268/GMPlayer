<template>
  <GlassSheet v-model:show="show" :title="title" :width="420">
    <div class="lt-body">
      <RoomPanel v-if="room.isInRoom" :busy="busy" @leave="run(room.leaveRoom)" />
      <LobbyPanel
        v-else
        v-model:tab="tab"
        v-model:room-id="roomId"
        :busy="busy"
        @create="run(room.createRoom)"
        @join="join"
      />
    </div>
  </GlassSheet>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import GlassSheet from "@/components/Common/GlassSheet.vue";
import { useListenTogetherStore } from "@/store";
import LobbyPanel from "./LobbyPanel.vue";
import RoomPanel from "./RoomPanel.vue";

const show = ref(false);
defineExpose({ open: () => (show.value = true) });

// Kept here, past the panels: closing the sheet or a stay in a room does not clear what was typed,
// and a request outlives the panel that asked for it.
const tab = ref("create");
const roomId = ref("");
const busy = ref(false);

const { t } = useI18n();
const room = useListenTogetherStore();
const title = computed(() => {
  if (!room.isInRoom) return t("other.listenTogether.title");
  return t(room.isHost ? "other.listenTogether.titleHost" : "other.listenTogether.titleGuest");
});

async function run<T>(request: () => Promise<T>): Promise<T | undefined> {
  if (busy.value) return;
  busy.value = true;
  const result = await request();
  busy.value = false;
  return result;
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
