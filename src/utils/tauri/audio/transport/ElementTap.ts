/** What the backend's FFT looks at (`FFT_SIZE` in `audio-analysis`). */
const WINDOW = 2048;
const MAX_DELAY_S = 1;
/** A smaller change of the delay is not worth the bend it puts into the sound. */
const DELAY_STEP_S = 0.01;

type Capturing = HTMLAudioElement & { captureStream(): MediaStream };

const createGraph = (sampleRate: number) => {
  const context = new AudioContext({ sampleRate });
  const delay = new DelayNode(context, { maxDelayTime: MAX_DELAY_S });
  const analyser = new AnalyserNode(context, { fftSize: WINDOW });
  delay.connect(analyser);
  return { context, delay, analyser };
};

/** The sound of a playing `<audio>` element, read from the element. It plays on as before. */
export class ElementTap {
  private graph: ReturnType<typeof createGraph> | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private readonly samples = new Float32Array(WINDOW);

  /** Chromium only: the others have no `captureStream`. */
  static supports(audio: HTMLAudioElement): audio is Capturing {
    return "captureStream" in audio;
  }

  /** At the file's own `sampleRate`: the FFT counts samples, so it sees what it saw of the file. */
  start(audio: HTMLAudioElement, sampleRate: number): void {
    if (!ElementTap.supports(audio)) return;
    if (this.graph?.context.sampleRate !== sampleRate) {
      this.release();
      void this.graph?.context.close();
      this.graph = createGraph(sampleRate);
    }
    const { context, delay } = this.graph;
    void context.resume();
    // A stream ends with the song, though the element may play it again.
    if (this.source?.mediaStream.active) return;
    this.source?.disconnect();
    this.source = context.createMediaStreamSource(audio.captureStream());
    this.source.connect(delay);
  }

  /** The latest samples that are out of the speaker, mixed down to one channel. */
  read(): Float32Array {
    if (!this.graph) return this.samples;
    const { context, delay, analyser } = this.graph;
    // The element gives its sound out before the device has played it: up to 0.2 s on Bluetooth.
    const latency = context.baseLatency + context.outputLatency;
    if (Math.abs(delay.delayTime.value - latency) > DELAY_STEP_S) delay.delayTime.value = latency;
    analyser.getFloatTimeDomainData(this.samples);
    return this.samples;
  }

  stop(): void {
    void this.graph?.context.suspend();
  }

  release(): void {
    this.stop();
    this.source?.disconnect();
    this.source = null;
  }
}
