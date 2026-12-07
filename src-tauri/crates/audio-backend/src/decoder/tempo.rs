//! Finite AutoMix stretching, adapted from SPlayer-Next PR #429.
//! Real look-ahead primes the algorithm; synthetic drain samples never advance source time.

use signalsmith_stretch::Stretch;

/// Rates a stretch may reach: 15% either way, log-symmetric so that a rate and its inverse are both
/// in range (a beat-mix glides A to `r` while B enters at `1 / r`). Pitch is kept at every rate.
pub(crate) const RATE_RANGE: std::ops::RangeInclusive<f64> = (1.0 / 1.15)..=1.15;

/// -1.5 dBFS: below it a stretched sample passes untouched.
const PEAK_KNEE: f32 = 0.841_395;
/// -0.26 dBFS, the mixer's overlap ceiling (`OVERLAP_LIMIT_DB`).
const PEAK_CEILING: f32 = 0.970_510;

/// Resynthesis loses a mastered track's phase alignment, not its power: on a limited master any
/// rate (even 0.99) leaves the RMS within 0.1 dB but raises peaks up to 6 dB over full scale, on
/// about 0.5% of samples. Run through the zero-attack overlap limiter, those peaks pulled A down
/// 2-3 dB at the fade (and a ride starts before the fade, unlimited, so they clipped). A soft
/// knee above -1.5 dBFS puts them back under the ceiling for 0.2 dB of level.
fn tame_peaks(samples: &mut [f32]) {
    const SPAN: f32 = PEAK_CEILING - PEAK_KNEE;
    for sample in samples {
        let magnitude = sample.abs();
        if magnitude > PEAK_KNEE {
            *sample =
                (PEAK_KNEE + SPAN * ((magnitude - PEAK_KNEE) / SPAN).tanh()).copysign(*sample);
        }
    }
}

pub(crate) struct AutoMixStretch {
    stretch: Stretch,
    channels: usize,
    /// The rate of the block just processed.
    pub(crate) rate: f64,
    /// The rate a ramp starts from.
    from: f64,
    target: f64,
    /// Source frames over which the rate eases from `from` to `target`; zero holds `target`
    /// throughout.
    ramp_frames: f64,
    /// An entry hands back to the plain source once its ramp reaches 1.0 (`retire`), and keeps the
    /// raw input it still holds for that; empty otherwise.
    history: Vec<f32>,
    retires: bool,
    emitted_frames: u64,
    priming: Vec<f32>,
    primed: bool,
    preroll: usize,
    scratch: Vec<f32>,
    zeros: Vec<f32>,
    tail: Vec<f32>,
    frame_fraction: f64,
    source_fraction: f64,
    pending_source: u64,
}

impl AutoMixStretch {
    /// Called on the prepare thread, never by the mixer or device callback.
    pub(crate) fn new(channels: u16, sample_rate: u32, rate: f64) -> Self {
        Self::build(channels, sample_rate, rate, rate, false)
    }

    /// B's entry in a beat-mix: starts at `from` (A's tempo over B's) and eases linearly, by source
    /// position, to B's own speed over `frames` source frames, then retires.
    pub(crate) fn entry(channels: u16, sample_rate: u32, from: f64, frames: usize) -> Self {
        let mut stretch = Self::build(channels, sample_rate, from, 1.0, true);
        stretch.ramp_frames = frames as f64;
        stretch
    }

    fn build(channels: u16, sample_rate: u32, from: f64, target: f64, retires: bool) -> Self {
        assert!(RATE_RANGE.contains(&from) && RATE_RANGE.contains(&target));
        let stretch = Stretch::preset_default(u32::from(channels), sample_rate);
        let channels = channels as usize;
        let input_latency = stretch.input_latency();
        let output_latency = stretch.output_latency();
        // Sized for the slowest rate it passes through, so a ramp never reallocates.
        let slowest = from.min(target).min(1.0);
        let capacity = ((input_latency + 512) as f64 / slowest).ceil() as usize + output_latency;
        // Everything given but not yet played back, plus the block being retired.
        let held = if retires {
            (2 * (input_latency + output_latency) + 2048) * channels
        } else {
            0
        };
        Self {
            stretch,
            channels,
            rate: from,
            from,
            target,
            ramp_frames: 0.0,
            history: Vec::with_capacity(held),
            retires,
            emitted_frames: 0,
            priming: Vec::with_capacity((input_latency + 512) * channels),
            primed: false,
            preroll: output_latency,
            scratch: Vec::with_capacity(capacity * channels),
            zeros: vec![0.0; input_latency * channels],
            tail: Vec::with_capacity(capacity * channels),
            frame_fraction: 0.0,
            source_fraction: 0.0,
            pending_source: 0,
        }
    }

    /// Starts at the song's own speed and eases linearly, by source position, to the target rate
    /// over `frames` source frames. One multiply per block: the stretch takes its ratio from each
    /// call's input and output lengths, so a changing rate costs nothing more.
    pub(crate) fn ramping(mut self, frames: usize) -> Self {
        if frames > 0 {
            self.rate = 1.0;
            self.from = 1.0;
            self.ramp_frames = frames as f64;
        }
        self
    }

    pub(crate) fn output_capacity(&self, drain: bool) -> usize {
        if drain {
            self.scratch.capacity() + self.tail.capacity() + self.history.capacity()
        } else {
            ((512.0 / self.rate.min(self.target)).ceil() as usize + 1) * self.channels
        }
    }

    /// An entry whose ramp has reached 1.0: the next block goes through `retire`.
    pub(crate) fn settled(&self) -> bool {
        self.retires && self.primed && self.emitted_frames as f64 >= self.ramp_frames
    }

    pub(crate) fn process(&mut self, input: &[f32], output: &mut Vec<f32>) -> u64 {
        if self.ramp_frames > 0.0 {
            let progress = self.emitted_frames as f64 / self.ramp_frames;
            self.rate = if progress >= 1.0 {
                self.target
            } else {
                self.from + (self.target - self.from) * progress
            };
        }
        if self.retires {
            self.history.extend_from_slice(input);
            let keep = self.history.capacity() / 2;
            if self.history.len() > keep {
                self.history.drain(..self.history.len() - keep);
            }
        }
        self.pending_source += input.len() as u64;
        let input = if self.primed {
            input
        } else {
            self.priming.extend_from_slice(input);
            let latency = self.stretch.input_latency() * self.channels;
            if self.priming.len() < latency {
                return 0;
            }
            self.stretch.seek(&self.priming[..latency], self.rate);
            self.primed = true;
            &self.priming[latency..]
        };
        let exact = input.len() as f64 / self.channels as f64 / self.rate + self.frame_fraction;
        let frames = exact.floor() as usize;
        self.frame_fraction = exact - frames as f64;
        self.scratch.resize(frames * self.channels, 0.0);
        if frames > 0 {
            self.stretch.process(input, &mut self.scratch);
        }
        self.priming.clear();
        let discard = self.preroll.min(frames);
        self.preroll -= discard;
        tame_peaks(&mut self.scratch[discard * self.channels..]);
        output.extend_from_slice(&self.scratch[discard * self.channels..]);
        let source_frames = (frames - discard) as f64 * self.rate + self.source_fraction;
        let consumed =
            (source_frames.floor() as u64 * self.channels as u64).min(self.pending_source);
        self.source_fraction = source_frames - source_frames.floor();
        self.pending_source -= consumed;
        self.emitted_frames += consumed / self.channels as u64;
        consumed
    }

    /// Hands a settled entry back to the plain source: this block is rendered both ways and
    /// crossfaded, then everything the stretcher still holds is passed through raw. At unity the
    /// stretched output lines up with its input, so the two differ only by resynthesis; cutting
    /// from one to the other would step between them. Returns every source sample still pending.
    pub(crate) fn retire(&mut self, input: &[f32], output: &mut Vec<f32>) -> u64 {
        debug_assert!(self.settled());
        self.history.extend_from_slice(input);
        self.pending_source += input.len() as u64;
        let pending = self.pending_source as usize;
        debug_assert!(pending <= self.history.len());
        let frames = input.len() / self.channels;
        self.scratch.resize(input.len(), 0.0);
        if frames > 0 {
            self.stretch.process(input, &mut self.scratch);
        }
        tame_peaks(&mut self.scratch);
        // The stretched block covers the oldest pending samples; the raw history ends with them.
        let raw = &self.history[self.history.len() - pending..];
        for (i, (stretched, raw)) in self.scratch.iter().zip(raw).enumerate() {
            let w = (i / self.channels) as f32 / frames as f32;
            output.push(stretched + (raw - stretched) * w);
        }
        output.extend_from_slice(&raw[self.scratch.len()..]);
        self.pending_source = 0;
        self.history.clear();
        pending as u64
    }

    pub(crate) fn flush(&mut self, output: &mut Vec<f32>) -> u64 {
        let pending = self.pending_source;
        if !self.primed {
            output.extend_from_slice(&self.priming);
            self.priming.clear();
            self.pending_source = 0;
            return pending;
        }
        if pending == 0 {
            return 0;
        }
        let frames = (self.stretch.input_latency() as f64 / self.rate).ceil() as usize;
        self.scratch.resize(frames * self.channels, 0.0);
        self.stretch.process(&self.zeros, &mut self.scratch);
        self.tail.clear();
        self.tail.extend_from_slice(&self.scratch);
        let offset = self.tail.len();
        self.tail
            .resize(offset + self.stretch.output_latency() * self.channels, 0.0);
        self.stretch.flush(&mut self.tail[offset..]);
        let discard = self.preroll.min(self.tail.len() / self.channels) * self.channels;
        let wanted =
            (pending as f64 / self.channels as f64 / self.rate).round() as usize * self.channels;
        let end = (discard + wanted).min(self.tail.len());
        tame_peaks(&mut self.tail[discard..end]);
        output.extend_from_slice(&self.tail[discard..end]);
        self.pending_source = 0;
        pending
    }
}

/// A tape stop for tempos too far apart to blend: speed, and pitch with it, falls linearly from 1
/// to 0 over `total` output frames, then the deck is silent at its own pace (zeros for source
/// frames, so its clock keeps running until the fade retires it).
pub(crate) struct Brake {
    channels: usize,
    total: f64,
    elapsed: f64,
    /// Fractional frame in `held` the next output frame reads.
    position: f64,
    held: Vec<f32>,
    /// Source per output frame over the block just processed.
    pub(crate) rate: f64,
}

impl Brake {
    /// Called on the prepare thread, never by the mixer or device callback.
    pub(crate) fn new(channels: u16, sample_rate: u32, seconds: f64) -> Self {
        let channels = channels as usize;
        Self {
            channels,
            total: (seconds * f64::from(sample_rate)).max(1.0),
            elapsed: 0.0,
            position: 0.0,
            held: Vec::with_capacity((512 + 2) * channels),
            rate: 1.0,
        }
    }

    pub(crate) fn output_capacity(&self, _drain: bool) -> usize {
        (self.total as usize + 512 + 1) * self.channels
    }

    pub(crate) fn process(&mut self, input: &[f32], output: &mut Vec<f32>) -> u64 {
        let c = self.channels;
        let start = output.len();
        if self.elapsed >= self.total {
            output.resize(start + input.len(), 0.0);
            self.rate = 1.0;
            return input.len() as u64;
        }
        self.held.extend_from_slice(input);
        let frames = self.held.len() / c;
        // Linear interpolation: slowing down only stretches the waveform, so nothing above the
        // source band appears to alias.
        while self.elapsed < self.total {
            let i = self.position as usize;
            if i + 1 >= frames {
                break;
            }
            let fraction = (self.position - i as f64) as f32;
            for ch in 0..c {
                let (a, b) = (self.held[i * c + ch], self.held[(i + 1) * c + ch]);
                output.push(a + (b - a) * fraction);
            }
            self.position += 1.0 - self.elapsed / self.total;
            self.elapsed += 1.0;
        }
        let consumed = if self.elapsed >= self.total {
            // Stopped: whatever is left of this block plays as silence at its own length.
            let rest = self.held.len() - (self.position as usize).min(frames) * c;
            output.resize(output.len() + rest, 0.0);
            let all = self.held.len();
            self.held.clear();
            self.position = 0.0;
            all
        } else {
            let done = (self.position as usize) * c;
            self.held.drain(..done);
            self.position -= (done / c) as f64;
            done
        };
        let emitted = output.len() - start;
        self.rate = if emitted == 0 { 0.0 } else { consumed as f64 / emitted as f64 };
        consumed as u64
    }

    /// End of source mid-stop: what is held is dropped, as the deck is fading out anyway.
    pub(crate) fn flush(&mut self, _output: &mut Vec<f32>) -> u64 {
        let held = self.held.len() as u64;
        self.held.clear();
        held
    }
}

/// What the decoder applies from a future source position: one call per block, never per sample.
pub(crate) enum TempoProcessor {
    Stretch(AutoMixStretch),
    Brake(Brake),
}

impl From<AutoMixStretch> for TempoProcessor {
    fn from(stretch: AutoMixStretch) -> Self {
        Self::Stretch(stretch)
    }
}

impl From<Brake> for TempoProcessor {
    fn from(brake: Brake) -> Self {
        Self::Brake(brake)
    }
}

impl TempoProcessor {
    pub(crate) fn rate(&self) -> f64 {
        match self {
            Self::Stretch(p) => p.rate,
            Self::Brake(p) => p.rate,
        }
    }

    pub(crate) fn settled(&self) -> bool {
        matches!(self, Self::Stretch(p) if p.settled())
    }

    pub(crate) fn output_capacity(&self, drain: bool) -> usize {
        match self {
            Self::Stretch(p) => p.output_capacity(drain),
            Self::Brake(p) => p.output_capacity(drain),
        }
    }

    pub(crate) fn process(&mut self, input: &[f32], output: &mut Vec<f32>) -> u64 {
        match self {
            Self::Stretch(p) if p.settled() => p.retire(input, output),
            Self::Stretch(p) => p.process(input, output),
            Self::Brake(p) => p.process(input, output),
        }
    }

    pub(crate) fn flush(&mut self, output: &mut Vec<f32>) -> u64 {
        match self {
            Self::Stretch(p) => p.flush(output),
            Self::Brake(p) => p.flush(output),
        }
    }
}

#[cfg(test)]
mod stream_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "manual release benchmark: cargo test --release -p gmplayer-audio-backend benchmark_automix_tempo -- --ignored --nocapture"]
    fn benchmark_automix_tempo() {
        let input: Vec<f32> = (0..48_000 * 30 * 2)
            .map(|i| {
                let t = (i / 2) as f32 / 48_000.0;
                ((t * std::f32::consts::TAU * (440.0 + (i % 2) as f32 * 90.0)).sin() * 0.2
                    + (t * std::f32::consts::TAU * 1900.0).sin() * 0.1)
                    * (0.6 + 0.4 * (t * 2.0).fract())
            })
            .collect();
        for (rate, ramp) in [(0.97, 0), (1.03, 0), (0.93, 48_000 * 4)] {
            let mut processor = AutoMixStretch::new(2, 48_000, rate).ramping(ramp);
            let mut output = Vec::with_capacity((input.len() as f64 / rate).ceil() as usize + 4096);
            let begin = std::time::Instant::now();
            let mut source = 0;
            for block in input.chunks(1024) {
                source += processor.process(block, &mut output);
            }
            source += processor.flush(&mut output);
            let seconds = begin.elapsed().as_secs_f64();
            assert_eq!(source, input.len() as u64);
            println!(
                "rate={rate}, ramp={ramp}, process_ms={:.2}, realtime_x={:.1}",
                seconds * 1000.0,
                30.0 / seconds
            );
            std::hint::black_box(output);
        }
    }

    #[test]
    fn a_ramp_eases_into_its_rate_and_keeps_every_source_sample() {
        let (sample_rate, rate) = (48_000, 0.93);
        let input: Vec<f32> = (0..sample_rate * 6)
            .map(|i| (std::f32::consts::TAU * 1000.0 * i as f32 / sample_rate as f32).sin() * 0.5)
            .collect();
        let ramp = sample_rate * 2;
        let mut processor = AutoMixStretch::new(1, sample_rate as u32, rate).ramping(ramp);
        let mut output = Vec::with_capacity(input.len() * 2);
        let mut consumed = 0;
        for block in input.chunks(512) {
            consumed += processor.process(block, &mut output);
        }
        consumed += processor.flush(&mut output);
        assert_eq!(consumed, input.len() as u64);
        // Linear in source position: ln(rate) / (rate - 1) per ramped frame, 1 / rate after.
        let expected = ramp as f64 * rate.ln() / (rate - 1.0) + (input.len() - ramp) as f64 / rate;
        assert!(
            (output.len() as f64 - expected).abs() < 600.0,
            "{} vs {expected}",
            output.len()
        );
        let held = &output[output.len() - 72_000..output.len() - 24_000];
        let crossings = held
            .windows(2)
            .filter(|pair| pair[0] <= 0.0 && pair[1] > 0.0)
            .count();
        assert!(
            (crossings as f64 - 1000.0).abs() < 2.0,
            "pitch moved: {crossings} Hz"
        );
    }

    #[test]
    fn stretched_peaks_stay_under_the_ceiling_and_quiet_samples_pass_untouched() {
        let mut samples = vec![0.5, -0.84, 0.9, -1.0, 2.0, -4.0];
        tame_peaks(&mut samples);
        assert_eq!(&samples[..2], &[0.5, -0.84]);
        assert!(samples[2..]
            .iter()
            .all(|s| s.abs() > PEAK_KNEE && s.abs() <= PEAK_CEILING));
        assert!(samples[2] < samples[3].abs() && samples[3].abs() < samples[4]);
        assert!(samples[3] < 0.0 && samples[5] < 0.0);
    }

    #[test]
    fn pitch_is_preserved_when_tempo_changes() {
        let input: Vec<f32> = (0..96_000)
            .map(|i| (std::f32::consts::TAU * 1000.0 * i as f32 / 48_000.0).sin() * 0.5)
            .collect();
        let mut processor = AutoMixStretch::new(1, 48_000, 1.04);
        let mut output = Vec::with_capacity(input.len());
        for block in input.chunks(512) {
            processor.process(block, &mut output);
        }
        processor.flush(&mut output);
        let middle = &output[24_000..72_000];
        let crossings = middle
            .windows(2)
            .filter(|pair| pair[0] <= 0.0 && pair[1] > 0.0)
            .count();
        assert!(
            (crossings as f64 - 1000.0).abs() < 2.0,
            "pitch moved: {crossings} Hz"
        );
    }

    #[test]
    fn stretching_preserves_pitch_pulses_and_all_source_samples() {
        let sample_rate = 48_000;
        for rate in [0.97, 1.04] {
            let mut processor = AutoMixStretch::new(1, sample_rate, rate);
            let input: Vec<f32> = (0..sample_rate * 4)
                .map(|i| {
                    if (i + sample_rate / 10) % (sample_rate / 2) < sample_rate / 50 {
                        (std::f32::consts::TAU * i as f32 * 1000.0 / sample_rate as f32).sin() * 0.5
                    } else {
                        0.0
                    }
                })
                .collect();
            let mut output = Vec::with_capacity(input.len() * 2);
            let mut consumed = 0;
            for block in input.chunks(512) {
                consumed += processor.process(block, &mut output);
            }
            consumed += processor.flush(&mut output);
            assert_eq!(consumed, input.len() as u64);
            assert!((output.len() as f64 - input.len() as f64 / rate).abs() <= 2.0);
            for beat in 1..7 {
                let expected =
                    ((beat as f64 * 0.5 - 0.1 + 0.01) * sample_rate as f64 / rate) as usize;
                let energy: f32 = output[expected - 100..expected + 100]
                    .iter()
                    .map(|s| s * s)
                    .sum();
                assert!(energy > 1.0, "pulse shifted: {beat}, {rate}");
            }
        }
    }

    /// Something music-like: a few unrelated partials and a decaying click every 0.3 s.
    fn music(frames: usize, channels: usize) -> Vec<f32> {
        (0..frames * channels)
            .map(|i| {
                let (n, ch) = (i / channels, i % channels);
                let t = n as f32 / 48_000.0;
                let click = (-((n % 14_400) as f32) / 600.0).exp();
                (std::f32::consts::TAU * (220.0 + 3.0 * ch as f32) * t).sin() * 0.25
                    + (std::f32::consts::TAU * 1_337.0 * t).sin() * 0.1
                    + (std::f32::consts::TAU * 4_100.0 * t).sin() * click * 0.3
            })
            .collect()
    }

    /// Plays an entry the way the decoder does: `process` until settled, one `retire`, then the
    /// raw source.
    fn play_entry(input: &[f32], from: f64, ramp: usize, channels: usize) -> (Vec<f32>, u64, usize) {
        let mut processor = AutoMixStretch::entry(channels as u16, 48_000, from, ramp);
        let (mut output, mut consumed, mut retired_at) = (Vec::new(), 0, None);
        for block in input.chunks(512 * channels) {
            if retired_at.is_some() {
                output.extend_from_slice(block);
                consumed += block.len() as u64;
            } else if processor.settled() {
                retired_at = Some(output.len());
                consumed += processor.retire(block, &mut output);
            } else {
                consumed += processor.process(block, &mut output);
            }
        }
        (output, consumed, retired_at.expect("the entry never settled"))
    }

    #[test]
    fn an_entry_eases_back_to_unity_then_hands_over_to_the_raw_source_seamlessly() {
        let channels = 2;
        let input = music(48_000 * 4, channels);
        let (from, ramp) = (1.0 / 1.15, 48_000);
        let (output, consumed, retired_at) = play_entry(&input, from, ramp, channels);
        assert_eq!(consumed, input.len() as u64, "every source sample, once");
        // Linear in source position: ln(1 / from) / (1 - from) output frames per ramped frame.
        let expected = ramp as f64 * (1.0 / from).ln() / (1.0 - from) + (48_000 * 3) as f64;
        let frames = (output.len() / channels) as f64;
        assert!((frames - expected).abs() < 600.0, "{frames} vs {expected}");
        // After the handover B is exactly its source, sample for sample.
        let offset = output.len() - input.len();
        assert!(output[retired_at + 512 * channels..]
            .iter()
            .zip(&input[retired_at + 512 * channels - offset..])
            .all(|(out, raw)| out == raw));
        // The crossfade blends two renderings of the same samples, not two moments: nothing
        // cancels, so its level is the source's.
        let blend = retired_at..retired_at + 512 * channels;
        let power = |samples: &[f32]| samples.iter().map(|s| f64::from(*s).powi(2)).sum::<f64>();
        let db = 10.0
            * (power(&output[blend.clone()])
                / power(&input[blend.start - offset..blend.end - offset]))
            .log10();
        assert!(db.abs() < 1.0, "crossfade level {db:.2} dB");
        // No step where the two meet.
        let steps = |range: std::ops::Range<usize>| {
            output[range]
                .windows(channels + 1)
                .map(|w| (w[channels] - w[0]).abs())
                .fold(0.0f32, f32::max)
        };
        let junction = steps(retired_at - 64..retired_at + 512 * channels + 64);
        let elsewhere = steps(retired_at + 4_096 * channels..retired_at + 48_000 * channels);
        assert!(junction <= elsewhere * 1.1, "junction {junction} > {elsewhere}");
    }

    #[test]
    fn at_unity_the_stretch_lines_up_with_its_source() {
        let input = music(48_000 * 3, 2);
        let mut processor = AutoMixStretch::new(2, 48_000, 1.0);
        let mut output = Vec::with_capacity(input.len() + 8_192);
        for block in input.chunks(1024) {
            processor.process(block, &mut output);
        }
        let window = 48_000 * 2..48_000 * 4;
        let (mut error, mut power) = (0.0f64, 0.0f64);
        for i in window {
            let raw = f64::from(input[i]);
            error += (f64::from(output[i]) - raw).powi(2);
            power += raw * raw;
        }
        let db = 10.0 * (error / power).log10();
        assert!(db < -20.0, "stretched and raw differ by {db:.1} dB at unity");
    }

    /// Amplitude of `frequency` in `samples` (mono, 48 kHz), Hann-windowed.
    fn partial(samples: &[f32], frequency: f64) -> f64 {
        let n = samples.len() as f64;
        let (mut re, mut im) = (0.0, 0.0);
        for (i, s) in samples.iter().enumerate() {
            let w = 0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / n).cos();
            let phase = std::f64::consts::TAU * frequency * i as f64 / 48_000.0;
            re += f64::from(*s) * w * phase.cos();
            im += f64::from(*s) * w * phase.sin();
        }
        (re * re + im * im).sqrt() * 4.0 / n
    }

    #[test]
    fn a_voice_keeps_its_pitch_and_formants_at_the_widest_rates() {
        // A sung vowel: 196 Hz with formants near 700 Hz and 1.2 kHz.
        let f0 = 196.0;
        let envelope = |f: f64| {
            (-((f - 700.0) / 250.0).powi(2)).exp()
                + 0.6 * (-((f - 1_200.0) / 300.0).powi(2)).exp()
                + 0.05
        };
        let input: Vec<f32> = (0..48_000 * 3)
            .map(|n| {
                let t = n as f64 / 48_000.0;
                (1..=20)
                    .map(|k| {
                        let f = f0 * k as f64;
                        envelope(f) * (std::f64::consts::TAU * f * t + k as f64).sin() * 0.05
                    })
                    .sum::<f64>() as f32
            })
            .collect();
        let reference: Vec<f64> = (1..=20)
            .map(|k| partial(&input[48_000..48_000 + 9_600], f0 * k as f64))
            .collect();
        for rate in [*RATE_RANGE.start(), *RATE_RANGE.end()] {
            let mut processor = AutoMixStretch::new(1, 48_000, rate);
            let mut output = Vec::with_capacity(input.len() * 2);
            for block in input.chunks(512) {
                processor.process(block, &mut output);
            }
            let middle = &output[output.len() / 2 - 4_800..output.len() / 2 + 4_800];
            for (k, expected) in reference.iter().enumerate() {
                // The partials that carry the vowel stay where they were, at the same level.
                if *expected < 0.2 * 0.05 {
                    continue;
                }
                let got = partial(middle, f0 * (k + 1) as f64);
                let db = 20.0 * (got / expected).log10();
                assert!(db.abs() < 1.5, "rate {rate}: partial {} moved {db:.2} dB", k + 1);
            }
        }
    }

    #[test]
    fn a_brake_slows_to_a_stop_then_keeps_time_in_silence() {
        let input: Vec<f32> = (0..96_000)
            .map(|n| (std::f32::consts::TAU * 440.0 * n as f32 / 48_000.0).sin() * 0.5)
            .collect();
        let mut brake = Brake::new(1, 48_000, 0.5);
        let mut output = Vec::new();
        let mut consumed = 0;
        for block in input.chunks(512) {
            consumed += brake.process(block, &mut output);
        }
        consumed += brake.flush(&mut output);
        assert_eq!(consumed, input.len() as u64);
        // Half a second of output takes a quarter of a second of source; the rest is silent 1:1.
        assert!((output.len() as i64 - (24_000 + 96_000 - 12_000)).abs() <= 2);
        let crossings = |range: std::ops::Range<usize>| {
            output[range]
                .windows(2)
                .filter(|p| p[0] <= 0.0 && p[1] > 0.0)
                .count()
        };
        // Pitch falls with the speed: 440 Hz at the top, about half way through.
        assert!((crossings(0..4_800) as i64 - 40).abs() <= 2, "{}", crossings(0..4_800));
        assert!((crossings(12_000..16_800) as i64 - 18).abs() <= 3, "{}", crossings(12_000..16_800));
        assert!(output[24_001..].iter().all(|s| *s == 0.0));
    }
}
