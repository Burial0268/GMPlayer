import { debounce } from "throttle-debounce";
import { onMounted, watch } from "vue";
import { listenTogetherStore, musicStore } from "@/store";

/** Listen together: joining or resuming a room, and telling it about changes to the queue. */
export const useRoomSync = () => {
  const music = musicStore();
  const room = listenTogetherStore();

  // 一起听是「一份列表，两个消费者」：任何一方加歌 / 删歌 / 插播下一首，两边都要跟上。
  // 只在房间里才读 playlists：不在房间时不登记依赖，对普通播放路径零开销。
  const queueSignature = () => {
    if (!room.isInRoom) return "";
    const { playlists } = music.persistData;
    return `${playlists.length},${playlists.map((song) => song?.id).join()}`;
  };
  // 回推抑制靠 store 里的 lastPlaylistSignature（内容比对），不靠这里的时序：debounce 之后才跑，
  // 任何「正在处理远端命令」的标志早已清掉。
  const syncQueue = debounce(400, () => {
    if (room.isInRoom) void room.syncCurrentPlaylist();
  });
  watch(queueSignature, (now, before) => {
    // 空签名 = 不在房间，进出房间本身不该触发上报。
    if (now && before) syncQueue();
  });

  // URL 邀请优先（用户的显式动作），否则尝试恢复重载前的房间。只在主窗口执行：从窗口不挂载本组件。
  onMounted(() => {
    setTimeout(async () => {
      if (!(await room.joinFromUrl())) void room.resumePersistedRoom();
    }, 1000);
  });
};
