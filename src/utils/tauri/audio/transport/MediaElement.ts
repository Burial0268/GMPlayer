import type { AudioThreadEvent } from "@gmplayer/audio-protocol";
import { ElementTap } from "./ElementTap";

const MEDIA_ERRORS = [
  "",
  "MEDIA_ERR_ABORTED",
  "MEDIA_ERR_NETWORK",
  "MEDIA_ERR_DECODE",
  "MEDIA_ERR_SRC_NOT_SUPPORTED",
];

const describe = (error: MediaError | null): string =>
  error ? (MEDIA_ERRORS[error.code] ?? `MEDIA_ERR_${error.code}`) : "HTML media error";

export const messageOf = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

/** What an element tells while it is the one that plays. */
export interface MediaEvents {
  metadata(duration: number): void;
  play(): void;
  pause(): void;
  ended(): void;
  volume(volume: number): void;
  loadError(error: string): void;
  playError(error: string): void;
  output(event: AudioThreadEvent): void;
}

/** The `<audio>` element that plays for the WASM backend, a new one for each track. */
export class MediaElement {
  audio: HTMLAudioElement | null = null;
  private volume = 1;
  private outputDevice = "";
  private starting: Promise<void> | null = null;

  constructor(private readonly events: MediaEvents) {}

  /** The analysis may read the sound off the element, and needs no copy of the file. */
  get readable(): boolean {
    return !!this.audio?.crossOrigin;
  }

  load(src: string): void {
    this.open(src, true);
  }

  private open(src: string, readable: boolean): void {
    const audio = new Audio();
    // Reading the sound takes a server that allows it. One that does not refuses the whole file,
    // which then loads as any other media does.
    if (readable && ElementTap.supports(audio)) audio.crossOrigin = "anonymous";
    audio.preload = "auto";
    audio.src = src;
    this.audio = audio;
    this.applyVolume();
    if (this.outputDevice) this.setOutputDevice(this.outputDevice);
    this.listen(audio);
    audio.load();
  }

  private listen(audio: HTMLAudioElement): void {
    const { events } = this;
    // An element let go of still fires what it had queued.
    const on = (type: string, handle: () => void): void =>
      audio.addEventListener(type, () => {
        if (this.audio === audio) handle();
      });
    on("loadedmetadata", () =>
      events.metadata(Number.isFinite(audio.duration) ? audio.duration : 0),
    );
    on("play", () => {
      this.starting = null;
      events.play();
    });
    on("pause", () => {
      if (audio.ended) return;
      this.starting = null;
      events.pause();
    });
    on("ended", events.ended);
    on("volumechange", () => {
      this.volume = audio.volume;
      events.volume(audio.volume);
    });
    on("error", () => {
      if (!audio.crossOrigin || audio.readyState > 0) {
        events.loadError(describe(audio.error));
        return;
      }
      // Not `starting`: it is about to be refused, and that is of no interest any more.
      const wanted = !audio.paused;
      this.starting = null;
      this.open(audio.src, false);
      if (wanted) this.play();
    });
  }

  play(): void {
    const { audio } = this;
    if (!audio || (!audio.paused && !audio.ended) || this.starting) return;
    const starting = (this.starting = audio.play());
    starting
      .catch((err) => {
        if (this.starting === starting) this.events.playError(messageOf(err));
      })
      .finally(() => {
        if (this.starting === starting) this.starting = null;
      });
  }

  pause(): void {
    this.starting = null;
    this.audio?.pause();
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.applyVolume();
  }

  private applyVolume(): void {
    const { audio, volume } = this;
    if (audio && Math.abs(audio.volume - volume) >= 0.0001) audio.volume = volume;
  }

  setOutputDevice(name: string): void {
    const { audio, events } = this;
    const device = (this.outputDevice = name.trim());
    const isDefault = ["", "default", "system"].includes(device.toLowerCase());
    const changed = () =>
      events.output({
        type: "audioOutputChanged",
        data: {
          deviceName: isDefault ? "browser default" : device,
          isDefault,
          channels: 2,
          sampleRate: 44100,
          sampleFormat: "browser",
        },
      });
    const failed = (error: string) =>
      events.output({ type: "audioOutputError", data: { error, recoverable: true } });

    // Without an element there is nothing to move: the next one is given the device as it loads.
    if (audio && typeof audio.setSinkId === "function") {
      audio.setSinkId(isDefault ? "" : device).then(changed, (err) => failed(messageOf(err)));
    } else if (isDefault) changed();
    else if (audio) failed("browser does not support selecting an audio output device");
  }

  release(): void {
    const { audio } = this;
    this.starting = null;
    this.audio = null;
    if (!audio) return;
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }
}
