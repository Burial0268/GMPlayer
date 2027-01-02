import { debounce } from "throttle-debounce";
import { onMounted, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { listenTogetherStore, musicStore, userStore } from "@/store";
import { cancelNativeQueuePrefill } from "@/utils/AudioContext/native/NativeQueuePrefill";
import { getAutoMixEngine } from "@/utils/AudioContext";

/** Listen together: joining or resuming a room, and telling it about changes to the queue. */
export const useRoomSync = () => {
  const music = musicStore();
  const room = listenTogetherStore();
  const user = userStore();
  const route = useRoute();
  const router = useRouter();
  watch(
    () => room.isInRoom,
    (active) => {
      if (!active) return;
      if (music.persistData.personalFmMode) music.setPersonalFmMode(false);
      cancelNativeQueuePrefill();
      if (room.isMultiRoom && getAutoMixEngine().isHandoffActive())
        getAutoMixEngine().cancelCrossfade();
    },
    { flush: "sync" },
  );
  watch(
    () => user.userLogin && user.userData?.userId,
    (id, previous) => {
      if (room.isInRoom && previous && id !== previous) room.resetState();
    },
    { flush: "sync" },
  );

  // 一起听是「一份列表，两个消费者」：任何一方加歌 / 删歌 / 插播下一首，两边都要跟上。
  // 只在房间里才读 playlists：不在房间时不登记依赖，对普通播放路径零开销。
  const queueSignature = () => {
    if (!room.isInRoom || room.isMultiRoom) return "";
    const { playlists } = music.persistData;
    return `${playlists.length},${playlists.map((song) => song?.id).join()}`;
  };
  // 回推抑制靠 store 里的 lastPlaylistSignature（内容比对），不靠这里的时序：debounce 之后才跑，
  // 任何「正在处理远端命令」的标志早已清掉。
  const syncQueue = debounce(400, (generation: number) => {
    if (room.isInRoom && !room.isMultiRoom && generation === room.roomSessionGeneration)
      void room.syncCurrentPlaylist();
  });
  watch(queueSignature, (now, before) => {
    // 空签名 = 不在房间，进出房间本身不该触发上报。
    if (now && before) syncQueue(room.roomSessionGeneration);
  });

  // URL 邀请优先（用户的显式动作），否则尝试恢复重载前的房间。只在主窗口执行：从窗口不挂载本组件。
  onMounted(() => {
    const generation = room.roomSessionGeneration;
    setTimeout(async () => {
      if (generation !== room.roomSessionGeneration) return;
      const { listenTogether, ...query } = route.query;
      const [invite] = [listenTogether].flat();
      // Through the router: taken off the address behind its back, a later back put it there again.
      if (invite) await router.replace({ query, hash: route.hash });
      if (!(invite && (await room.joinRoom(invite))) && generation === room.roomSessionGeneration)
        void room.resumePersistedRoom();
    }, 1000);
  });
};
