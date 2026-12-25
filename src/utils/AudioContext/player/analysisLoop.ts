import useMusicDataStore from "@/store/musicData";
import useSettingDataStore from "@/store/settingData";
import { clearSpectrumFrame, setSpectrumFrame } from "../analysis/SpectrumFrame";
import { publishLowFreqVolume, resetLowFreqVolume } from "../analysis/lowFreqVolume";
import { getAutoMixEngine } from "../AutoMix/AutoMixService";
import { SoundManager } from "../sound/SoundManager";
import { isBackendSound, type ISound } from "../sound/types";
import { startBackgroundMonitor, stopBackgroundMonitor } from "./clock";
import { isPageVisible } from "./pageVisibility";

type Settings = ReturnType<typeof useSettingDataStore>;

// A backend sound with its analysis stream off has no frames to show, and the backend schedules
// a native mix itself (the state machine only starts the prepare and sends a fallback
// force-start), so a coarse tick serves it as well as one per display frame.
const IDLE_TICK_MS = 500;

let frame: number | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;

const isWanted = (settings: Settings): boolean =>
  settings.musicFrequency || settings.dynamicFlowSpeed || settings.autoMixEnabled;

/** Returns false for a backend sound whose analysis stream is off, i.e. one with no frames to show. */
export const syncBackendAnalysis = (sound: ISound | undefined | null): boolean => {
  if (!isBackendSound(sound)) return true;
  const settings = useSettingDataStore();
  // Both consumers (the spectrum and the background's flow speed) live in the big player. Every
  // frame of this stream is one IPC crossing (~60/s each kind), and on WebView2 each crossing
  // leaves memory behind that a GC does not fully return -- measured at ~100 MB per 8 minutes.
  const enabled =
    isPageVisible() &&
    useMusicDataStore().showBigPlayer &&
    (settings.musicFrequency || settings.dynamicFlowSpeed);
  sound.setAnalysisEnabled(enabled);
  sound.setFFTEnabled(enabled && settings.musicFrequency);
  return enabled;
};

export const stopBackendAnalysis = (): void => {
  const sound = SoundManager.getCurrentSound();
  if (!isBackendSound(sound)) return;
  sound.setFFTEnabled(false);
  sound.setAnalysisEnabled(false);
};

const stopLoop = (): void => {
  generation++;
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  if (idleTimer !== null) clearTimeout(idleTimer);
  idleTimer = null;
  clearSpectrumFrame();
  // Return the background to neutral instead of leaving it pinned at whatever
  // transient the analysis loop happened to stop on.
  resetLowFreqVolume();
  stopBackgroundMonitor();
};

export const stopAnalysis = (): void => {
  stopLoop();
  stopBackendAnalysis();
};

const showFrame = (sound: ISound, settings: Settings): void => {
  if (settings.musicFrequency) {
    // Native Rust backend: use the 512-value display frame delivered over
    // the native event Channel. Do not call getFrequencyData() here:
    // the web backend's AnalyserNode path is windowed/smoothed and only
    // 1024 bins by default.
    setSpectrumFrame(isBackendSound(sound) ? sound.getFFTData() : sound.getFrequencyData());
  } else if (settings.dynamicFlowSpeed && !isBackendSound(sound)) {
    // Web backend only: populate AnalyserNode buffer for mobile fallback.
    // NativeRustSound receives lowFreqVolume from Rust over WS; normalizing
    // its spectrum frame here would be extra main-thread work per RAF.
    sound.getFrequencyData();
  }
  // 获取低频音量 (直接从 effectManager 计算，已内置平滑处理)
  if (settings.dynamicFlowSpeed) publishLowFreqVolume(sound.getLowFrequencyVolume());
};

/** Per frame, for as long as anything needs it: AutoMix, the spectrum and the low-frequency pulse. */
export const startAnalysis = (sound: ISound): void => {
  const settings = useSettingDataStore();
  if (!isWanted(settings)) return;
  stopLoop();
  const mine = generation;
  if (!isPageVisible()) startBackgroundMonitor();
  const autoMix = getAutoMixEngine();

  const update = (): void => {
    idleTimer = null;
    if (mine !== generation || SoundManager.getCurrentSound() !== sound) return;
    autoMix.monitorPlayback(sound);
    const hasFrames = syncBackendAnalysis(sound);
    if (!isWanted(settings)) {
      stopAnalysis();
      return;
    }
    if (!hasFrames) {
      // Otherwise 240 wakeups a second on a 240 Hz display, for nothing. Opening the big player
      // restarts the loop (`Spectrum.vue`), or the next tick finds the stream on.
      idleTimer = setTimeout(update, IDLE_TICK_MS);
      return;
    }
    if (isPageVisible()) showFrame(sound, settings);
    frame = requestAnimationFrame(update);
  };

  update();
};

export const ensureSpectrumUpdate = (): void => {
  const sound = SoundManager.getCurrentSound();
  if (sound) startAnalysis(sound);
};
