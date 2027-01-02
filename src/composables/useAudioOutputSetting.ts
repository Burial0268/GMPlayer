import { watch } from "vue";
import useSettingDataStore from "@/store/settingData";
import { isTauri } from "@/utils/tauri/core/runtime";
import { getAudioBackendTransport } from "@/utils/tauri/audio/transport";

/**
 * Keeps the native output on the device the user picked (`setting.audioOutputDevice`).
 *
 * The backend starts on the system default and does not remember a pick across launches, so a
 * stored name is sent once at startup. An empty one is not: `SetAudioOutput` forces an output
 * refresh, which a backend already on the default does not need.
 */
export function useAudioOutputSetting() {
  const setting = useSettingDataStore();
  watch(
    () => setting.audioOutputDevice,
    (name, previous) => {
      if (previous === undefined && !name) return;
      if (isTauri()) getAudioBackendTransport().send({ type: "setAudioOutput", name });
    },
    { immediate: true },
  );
}
