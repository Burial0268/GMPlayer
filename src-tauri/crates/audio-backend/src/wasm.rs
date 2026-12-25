//! Web/WASM IPC state machine for the audio backend contract.
//!
//! The browser owns actual playback through a media output host.
//! This module keeps the AMLL-style message/event contract identical to the
//! native backend and returns explicit effects that the JS runtime applies.

use std::io::Cursor;

use audio_analysis::{visualization_downmix_gain, FftConfig, FftProcessor, FFT_SIZE};
use serde::Serialize;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::{FormatOptions, FormatReader, Track};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use wasm_bindgen::prelude::*;

use crate::automix::sections::{
    confident_tempo, segment_song, SectionHints, StructureFeatureExtractor,
};
use crate::types::{
    AudioQuality, AudioThreadEvent, AudioThreadMessage, CommandEnvelope, DisplayAudioInfo,
    EventEnvelope, PlaybackState, SongData,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WebBackendReply {
    events: Vec<EventEnvelope>,
    effects: Vec<WebBackendEffect>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AnalysisFrameReply<'a> {
    events: Vec<AnalysisEventMessage<'a>>,
    effects: [WebBackendEffect; 0],
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AnalysisEventMessage<'a> {
    seq: u64,
    epoch: u64,
    ack: u64,
    data: AnalysisFrameEvent<'a>,
}

#[derive(Serialize)]
#[serde(tag = "type", content = "data")]
enum AnalysisFrameEvent<'a> {
    #[serde(rename = "fftData")]
    FftData { data: &'a [f32] },
    #[serde(rename = "lowFreqBins")]
    LowFreqBins { bins: [f32; 2] },
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum WebBackendEffect {
    #[serde(rename_all = "camelCase")]
    LoadTrack {
        src: String,
        initial_position: f64,
        music_id: String,
        current_play_index: usize,
    },
    Play,
    Pause,
    #[serde(rename_all = "camelCase")]
    Seek {
        position: f64,
    },
    #[serde(rename_all = "camelCase")]
    SetVolume {
        volume: f64,
    },
    #[serde(rename_all = "camelCase")]
    SetOutputDevice {
        name: String,
    },
    Close,
}

struct DecodedAudio {
    samples: Vec<f32>,
    sample_rate: u32,
    channels: u16,
    duration: f64,
}

#[wasm_bindgen]
pub struct DecodedAudioJs {
    samples: Vec<f32>,
    sample_rate: u32,
    channels: u16,
    duration: f64,
}

#[wasm_bindgen]
impl DecodedAudioJs {
    #[wasm_bindgen(js_name = "samples")]
    pub fn samples(&self) -> Vec<f32> {
        self.samples.clone()
    }

    /// Move PCM into JavaScript without first cloning the complete track in
    /// WASM memory. `samples()` remains available for compatibility.
    #[wasm_bindgen(js_name = "takeSamples")]
    pub fn take_samples(&mut self) -> Vec<f32> {
        std::mem::take(&mut self.samples)
    }

    #[wasm_bindgen(js_name = "sampleRate")]
    pub fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    #[wasm_bindgen(js_name = "channels")]
    pub fn channels(&self) -> u16 {
        self.channels
    }

    #[wasm_bindgen(js_name = "duration")]
    pub fn duration(&self) -> f64 {
        self.duration
    }
}

/// AutoMix song sections for the Web path — the same analysis the native
/// backend runs. Fed in chunks so a whole track is never copied into linear
/// memory, which only ever grows.
#[wasm_bindgen]
pub struct SongStructureAnalyzer {
    extractor: StructureFeatureExtractor,
}

#[wasm_bindgen]
impl SongStructureAnalyzer {
    #[wasm_bindgen(constructor)]
    pub fn new(sample_rate: u32) -> Self {
        Self {
            extractor: StructureFeatureExtractor::new(sample_rate),
        }
    }

    pub fn push(&mut self, samples: &[f32]) {
        self.extractor.push(samples);
    }

    /// Consumes the analyzer. `content_end` excludes trailing silence; a
    /// `bpm` of 0 means unknown. Returns `SectionAnalysis` JSON, or `null`
    /// when the track has no structure worth planning around.
    #[wasm_bindgen(js_name = "finishJson")]
    pub fn finish_json(
        self,
        duration: f32,
        content_end: f32,
        bpm: f32,
        bpm_confidence: f32,
    ) -> String {
        let features = self.extractor.finish();
        let sections = segment_song(
            &features,
            &SectionHints {
                duration,
                content_end,
                tempo: confident_tempo(bpm, bpm_confidence),
                vocal_activity: None,
            },
        );
        serde_json::to_string(&sections).unwrap_or_else(|_| "null".to_string())
    }
}

struct AnalysisState {
    samples: Vec<f32>,
    sample_rate: u32,
    channels: u16,
    duration: f64,
    fft: FftProcessor,
    next_sample_index: usize,
    spectrum_elapsed_ms: f64,
}

impl AnalysisState {
    fn new(mut decoded: DecodedAudio, freq_min: f32, freq_max: f32) -> Self {
        let fft = FftProcessor::new(FftConfig {
            freq_min,
            freq_max,
            ..FftConfig::visualization()
        });
        let sample_rate = decoded.sample_rate.max(1);
        let channels = decoded.channels.max(1);
        // Offline AutoMix keeps the decoder's averaged PCM; only visuals use this gain.
        let gain = visualization_downmix_gain(channels);
        if gain != 1.0 {
            decoded
                .samples
                .iter_mut()
                .for_each(|sample| *sample *= gain);
        }

        Self {
            samples: decoded.samples,
            sample_rate,
            channels,
            duration: decoded.duration,
            fft,
            next_sample_index: 0,
            spectrum_elapsed_ms: 50.0,
        }
    }

    fn set_freq_range(&mut self, from: f32, to: f32) {
        self.fft.set_freq_range(from, to);
    }

    fn clear(&mut self) {
        self.fft.clear_queue();
        self.next_sample_index = 0;
        self.spectrum_elapsed_ms = 50.0;
    }

    fn process(&mut self, position: f64) -> bool {
        let target = sample_index_for_position(position, self.sample_rate, self.samples.len());
        if target == self.next_sample_index {
            return false;
        }
        if target >= self.samples.len() {
            self.fft.clear_queue();
            self.next_sample_index = self.samples.len();
            return true;
        }

        let seek_forward_edge = self
            .next_sample_index
            .saturating_add((self.sample_rate as usize / 2).max(FFT_SIZE));
        if target < self.next_sample_index || target > seek_forward_edge {
            self.clear();
            self.next_sample_index = target.saturating_sub(FFT_SIZE);
        }

        // End the window at the media clock, as native analysis does at audible PCM.
        self.fft.push_pcm(
            &self.samples[self.next_sample_index..target],
            self.sample_rate,
        );
        self.next_sample_index = target;
        self.fft.read_spectrum_raw()
    }
}

/// WASM-side state holder for the browser IPC runtime.
///
/// It deliberately does not touch sockets, threads, files, CPAL, or Tauri.
/// Browser code calls `sendMessageJson`, applies returned effects to the Web
/// output host, and feeds media callbacks back via the `apply*` methods so
/// events stay in the same shape as the native backend.
#[wasm_bindgen]
pub struct WasmAudioBackend {
    state: PlaybackState,
    position: f64,
    duration: f64,
    volume: f64,
    load_position: f64,
    playlist: Vec<SongData>,
    playlist_inited: bool,
    current_play_index: usize,
    music_info: DisplayAudioInfo,
    quality: AudioQuality,
    analysis: Option<AnalysisState>,
    analysis_freq_min: f32,
    analysis_freq_max: f32,
    analysis_fft_enabled: bool,
    seq: u64,
    /// Mirrors the native `PlayerClock::epoch`: bumped whenever a new track's
    /// timeline starts, so the shared frontend controller can apply one rule on
    /// both transports instead of special-casing the web one.
    timeline_epoch: u64,
    /// Last frontend command taken up — the native bus's `ack`.
    ack: u64,
}

#[wasm_bindgen]
impl WasmAudioBackend {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self {
            state: PlaybackState::Stopped,
            position: 0.0,
            duration: 0.0,
            volume: 1.0,
            load_position: 0.0,
            playlist: Vec::new(),
            playlist_inited: false,
            current_play_index: 0,
            music_info: DisplayAudioInfo::default(),
            quality: AudioQuality::default(),
            analysis: None,
            analysis_freq_min: FftConfig::visualization().freq_min,
            analysis_freq_max: FftConfig::visualization().freq_max,
            analysis_fft_enabled: true,
            seq: 0,
            timeline_epoch: 0,
            ack: 0,
        }
    }

    /// Process a `CommandEnvelope` JSON string.
    ///
    /// Returns `{ events, effects }` as JSON. Parse failures are returned as a
    /// `loadError` event instead of panicking across the WASM boundary.
    #[wasm_bindgen(js_name = "sendMessageJson")]
    pub fn send_message_json(&mut self, envelope_json: &str) -> String {
        let envelope = match serde_json::from_str::<CommandEnvelope>(envelope_json) {
            Ok(envelope) => envelope,
            Err(err) => {
                return self.reply(
                    vec![AudioThreadEvent::LoadError {
                        music_id: String::new(),
                        load_request_id: None,
                        error: format!("invalid audio message JSON: {err}"),
                    }],
                    Vec::new(),
                );
            }
        };

        if envelope.cmd != 0 {
            self.ack = envelope.cmd;
        }
        self.handle_message(envelope.data)
    }

    /// Feed browser metadata once the HTML media element has loaded.
    #[wasm_bindgen(js_name = "applyLoadedTrack")]
    pub fn apply_loaded_track(
        &mut self,
        duration: f64,
        sample_rate: u32,
        channels: u16,
        bitrate: u32,
    ) -> String {
        let analysis_quality = self
            .analysis
            .as_ref()
            .map(|analysis| (analysis.duration, analysis.sample_rate, analysis.channels));
        let (duration, sample_rate, channels) = analysis_quality.unwrap_or_else(|| {
            (
                finite_nonnegative(duration),
                sample_rate.max(1),
                channels.max(1),
            )
        });

        self.duration = duration;
        self.music_info.duration = self.duration;
        self.music_info.position = self.position;
        self.quality = AudioQuality {
            bitrate,
            sample_rate,
            channels,
            ..Default::default()
        };

        let mut events = vec![AudioThreadEvent::LoadAudio {
            music_id: self.current_music_id(),
            music_info: self.music_info.clone(),
            quality: self.quality.clone(),
            current_play_index: self.current_play_index,
            load_request_id: None,
            // The web backend has no identity to report: there is no manifest
            // and no planner here, and `local:<url>` is already an exact key
            // because the page that resolved the URL is the page consuming this.
            identity: None,
            timeline_epoch: self.timeline_epoch,
        }];

        events.push(self.sync_status_event());
        if self.state == PlaybackState::Playing {
            events.push(AudioThreadEvent::PlayStatus { is_playing: true });
        }

        self.reply(events, Vec::new())
    }

    /// Decode browser-fetched audio bytes for the WASM analysis path.
    ///
    /// Playback remains owned by the browser media host; this sidechain feeds
    /// the same Rust `audio-analysis` processor used by native playback.
    #[wasm_bindgen(js_name = "loadAnalysisBytes")]
    pub fn load_analysis_bytes(
        &mut self,
        bytes: Vec<u8>,
        extension: String,
        music_id: String,
    ) -> String {
        if music_id != self.current_music_id() {
            return self.reply(Vec::new(), Vec::new());
        }

        let decoded = match decode_audio_bytes(bytes, &extension) {
            Ok(decoded) => decoded,
            Err(err) => {
                return format!(
                    r#"{{"events":[],"effects":[],"error":"{}"}}"#,
                    escape_json_string(&format!("WASM audio analysis decode failed: {err}"))
                );
            }
        };

        self.start_analysis(decoded)
    }

    /// As `loadAnalysisBytes` for a track whose sound comes with `processAnalysisSamples`: the
    /// first bytes of the file are enough to tell its format.
    #[wasm_bindgen(js_name = "loadAnalysisStream")]
    pub fn load_analysis_stream(
        &mut self,
        head: Vec<u8>,
        extension: String,
        music_id: String,
        duration: f64,
    ) -> String {
        if music_id != self.current_music_id() {
            return self.reply(Vec::new(), Vec::new());
        }
        let params = probe_audio(head, &extension).map(|(_, track)| track.codec_params);
        let params = params.unwrap_or_default();
        self.start_analysis(DecodedAudio {
            samples: Vec::new(),
            sample_rate: params.sample_rate.unwrap_or(44_100),
            channels: params.channels.map_or(2, |channels| channels.count() as u16),
            duration: finite_nonnegative(duration),
        })
    }

    /// Decode browser-fetched audio bytes into mono PCM for offline AutoMix analysis.
    ///
    /// This is intentionally state-independent: AutoMix analysis must not mutate
    /// the playback backend's playlist/current-track state.
    #[wasm_bindgen(js_name = "decodeAudioBytes")]
    pub fn decode_audio_bytes(
        &self,
        bytes: Vec<u8>,
        extension: String,
    ) -> Result<DecodedAudioJs, JsValue> {
        decode_audio_bytes(bytes, &extension)
            .map(|decoded| DecodedAudioJs {
                samples: decoded.samples,
                sample_rate: decoded.sample_rate,
                channels: decoded.channels,
                duration: decoded.duration,
            })
            .map_err(|err| JsValue::from_str(&err))
    }

    #[wasm_bindgen(js_name = "processAnalysisFrame")]
    pub fn process_analysis_frame(&mut self, position: f64, delta_ms: f64) -> String {
        self.position = finite_nonnegative(position);
        self.music_info.position = self.position;

        let Some(analysis) = self.analysis.as_mut() else {
            return self.reply(Vec::new(), Vec::new());
        };

        if delta_ms.is_finite() {
            analysis.spectrum_elapsed_ms += delta_ms.clamp(0.0, 100.0);
        }
        if !analysis.process(self.position) {
            return self.reply(Vec::new(), Vec::new());
        }
        self.analysis_frame()
    }

    /// As `processAnalysisFrame`, with the sound itself: the latest mono samples of the element.
    #[wasm_bindgen(js_name = "processAnalysisSamples")]
    pub fn process_analysis_samples(
        &mut self,
        mut samples: Vec<f32>,
        sample_rate: u32,
        delta_ms: f64,
    ) -> String {
        let Some(analysis) = self.analysis.as_mut() else {
            return self.reply(Vec::new(), Vec::new());
        };
        if delta_ms.is_finite() {
            analysis.spectrum_elapsed_ms += delta_ms.clamp(0.0, 100.0);
        }
        let gain = visualization_downmix_gain(analysis.channels);
        samples.iter_mut().for_each(|sample| *sample *= gain);
        analysis.fft.push_pcm(&samples, sample_rate);
        if !analysis.fft.read_spectrum_raw() {
            return self.reply(Vec::new(), Vec::new());
        }
        self.analysis_frame()
    }

    #[wasm_bindgen(js_name = "applyPlaybackState")]
    pub fn apply_playback_state(&mut self, is_playing: bool) -> String {
        self.state = if is_playing {
            PlaybackState::Playing
        } else {
            PlaybackState::Paused
        };
        self.reply(
            vec![AudioThreadEvent::PlayStatus { is_playing }],
            Vec::new(),
        )
    }

    #[wasm_bindgen(js_name = "applyPlayPosition")]
    pub fn apply_play_position(&mut self, position: f64) -> String {
        self.position = finite_nonnegative(position);
        self.music_info.position = self.position;
        self.reply(
            vec![AudioThreadEvent::PlayPosition {
                position: self.position,
                timeline_epoch: self.timeline_epoch,
            }],
            Vec::new(),
        )
    }

    #[wasm_bindgen(js_name = "applyPlaybackFinished")]
    pub fn apply_playback_finished(&mut self) -> String {
        self.state = PlaybackState::Ended;
        self.position = self.duration;
        self.music_info.position = self.position;
        self.reply(
            vec![AudioThreadEvent::AudioPlayFinished {
                music_id: self.current_music_id(),
            }],
            Vec::new(),
        )
    }

    #[wasm_bindgen(js_name = "applyVolume")]
    pub fn apply_volume(&mut self, volume: f64) -> String {
        self.volume = volume.clamp(0.0, 1.0);
        self.reply(
            vec![AudioThreadEvent::VolumeChanged {
                volume: self.volume,
            }],
            Vec::new(),
        )
    }

    #[wasm_bindgen(js_name = "applyLoadError")]
    pub fn apply_load_error(&mut self, error: String) -> String {
        self.reply(
            vec![AudioThreadEvent::LoadError {
                music_id: self.current_music_id(),
                load_request_id: None,
                error,
            }],
            Vec::new(),
        )
    }

    #[wasm_bindgen(js_name = "applyPlayError")]
    pub fn apply_play_error(&mut self, error: String) -> String {
        self.state = PlaybackState::Paused;
        self.reply(vec![AudioThreadEvent::PlayError { error }], Vec::new())
    }

    #[wasm_bindgen(js_name = "syncStatusJson")]
    pub fn sync_status_json(&mut self) -> String {
        self.reply(vec![self.sync_status_event()], Vec::new())
    }

    #[wasm_bindgen(js_name = "stateJson")]
    pub fn state_json(&self) -> String {
        let state = match self.state {
            PlaybackState::Stopped => "stopped",
            PlaybackState::Playing => "playing",
            PlaybackState::Paused => "paused",
            PlaybackState::Ended => "ended",
        };

        serde_json::json!({
            "state": state,
            "isPlaying": self.state == PlaybackState::Playing,
            "position": self.position,
            "duration": self.duration,
            "volume": self.volume,
            "playlistInited": self.playlist_inited,
            "currentPlayIndex": self.current_play_index,
            "musicId": self.current_music_id(),
        })
        .to_string()
    }
}

impl WasmAudioBackend {
    fn start_analysis(&mut self, decoded: DecodedAudio) -> String {
        self.duration = decoded.duration;
        self.music_info.duration = decoded.duration;
        self.music_info.position = self.position;
        self.quality = AudioQuality {
            bitrate: 0,
            sample_rate: decoded.sample_rate.max(1),
            channels: decoded.channels.max(1),
            ..Default::default()
        };
        self.analysis = Some(AnalysisState::new(
            decoded,
            self.analysis_freq_min,
            self.analysis_freq_max,
        ));

        self.reply(
            vec![
                AudioThreadEvent::LoadAudio {
                    music_id: self.current_music_id(),
                    music_info: self.music_info.clone(),
                    quality: self.quality.clone(),
                    current_play_index: self.current_play_index,
                    load_request_id: None,
                    identity: None,
                    timeline_epoch: self.timeline_epoch,
                },
                self.sync_status_event(),
            ],
            Vec::new(),
        )
    }

    /// What `analysis` has just worked out, as the events it is told with.
    fn analysis_frame(&mut self) -> String {
        let Some(analysis) = self.analysis.as_mut() else {
            return self.reply(Vec::new(), Vec::new());
        };
        let bins = analysis.fft.low_frequency_bins();
        // Low bins follow the 16 ms hop; the full spectrum matches native's 50 ms cadence.
        let send_spectrum = self.analysis_fft_enabled && analysis.spectrum_elapsed_ms >= 50.0;
        if send_spectrum {
            analysis.spectrum_elapsed_ms %= 50.0;
        }
        let epoch = self.timeline_epoch;
        let spectrum;
        let mut events = Vec::with_capacity(2);
        events.push(AnalysisEventMessage {
            seq: 0,
            epoch,
            ack: 0,
            data: AnalysisFrameEvent::LowFreqBins { bins },
        });
        if send_spectrum {
            spectrum = self
                .analysis
                .as_ref()
                .expect("analysis exists")
                .fft
                .display_spectrum();
            events.push(AnalysisEventMessage {
                seq: 0,
                epoch,
                ack: 0,
                data: AnalysisFrameEvent::FftData { data: &spectrum },
            });
        }
        let reply = AnalysisFrameReply {
            events,
            effects: [],
        };

        serde_json::to_string(&reply)
            .unwrap_or_else(|err| format!(r#"{{"events":[],"effects":[],"error":"{err}"}}"#))
    }

    fn handle_message(&mut self, message: AudioThreadMessage) -> String {
        match message {
            AudioThreadMessage::ResumeAudio => self.reply(Vec::new(), vec![WebBackendEffect::Play]),
            AudioThreadMessage::PauseAudio => self.reply(Vec::new(), vec![WebBackendEffect::Pause]),
            AudioThreadMessage::ResumeOrPauseAudio => {
                if self.state == PlaybackState::Playing {
                    self.handle_message(AudioThreadMessage::PauseAudio)
                } else {
                    self.handle_message(AudioThreadMessage::ResumeAudio)
                }
            }
            AudioThreadMessage::SeekAudio { position, .. } => {
                self.position = finite_nonnegative(position);
                self.music_info.position = self.position;
                if let Some(analysis) = self.analysis.as_mut() {
                    analysis.clear();
                }
                self.reply(
                    vec![AudioThreadEvent::PlayPosition {
                        position: self.position,
                        timeline_epoch: self.timeline_epoch,
                    }],
                    vec![WebBackendEffect::Seek {
                        position: self.position,
                    }],
                )
            }
            AudioThreadMessage::JumpToSong { song_index } => self.start_track(song_index, 0.0),
            AudioThreadMessage::JumpToSongAt {
                song_index,
                position,
            } => self.start_track(song_index, position),
            AudioThreadMessage::PrevSong => {
                if self.playlist.is_empty() {
                    self.reply(Vec::new(), Vec::new())
                } else {
                    let next = self
                        .current_play_index
                        .checked_sub(1)
                        .unwrap_or(self.playlist.len() - 1);
                    self.start_track(next, 0.0)
                }
            }
            AudioThreadMessage::NextSong | AudioThreadMessage::NextSongGapless => {
                if self.playlist.is_empty() {
                    self.reply(Vec::new(), Vec::new())
                } else {
                    self.start_track((self.current_play_index + 1) % self.playlist.len(), 0.0)
                }
            }
            // `windowed` is a native-queue hint (Tauri prefill windows); the web
            // backend never auto-advances, so positional semantics are enough.
            AudioThreadMessage::SetPlaylist { songs, .. } => {
                self.playlist = songs;
                self.playlist_inited = true;
                if self.current_play_index >= self.playlist.len() {
                    self.current_play_index = 0;
                }
                self.reply(
                    vec![AudioThreadEvent::PlayListChanged {
                        playlist: self.playlist.clone(),
                        current_play_index: self.current_play_index,
                    }],
                    Vec::new(),
                )
            }
            AudioThreadMessage::SetVolume { volume } => {
                self.volume = volume.clamp(0.0, 1.0);
                self.reply(
                    vec![AudioThreadEvent::VolumeChanged {
                        volume: self.volume,
                    }],
                    vec![WebBackendEffect::SetVolume {
                        volume: self.volume,
                    }],
                )
            }
            AudioThreadMessage::SetVolumeRelative { volume } => {
                self.volume = (self.volume + volume).clamp(0.0, 1.0);
                self.reply(
                    vec![AudioThreadEvent::VolumeChanged {
                        volume: self.volume,
                    }],
                    vec![WebBackendEffect::SetVolume {
                        volume: self.volume,
                    }],
                )
            }
            AudioThreadMessage::SetFFT { enabled } => {
                self.analysis_fft_enabled = enabled;
                if enabled {
                    if let Some(analysis) = self.analysis.as_mut() {
                        analysis.spectrum_elapsed_ms = 50.0;
                    }
                }
                self.reply(Vec::new(), Vec::new())
            }
            AudioThreadMessage::SetFFTRange { from_freq, to_freq } => {
                self.analysis_freq_min = from_freq;
                self.analysis_freq_max = to_freq;
                if let Some(analysis) = self.analysis.as_mut() {
                    analysis.set_freq_range(from_freq, to_freq);
                }
                self.reply(Vec::new(), Vec::new())
            }
            AudioThreadMessage::SetAudioOutput { name } => {
                self.reply(Vec::new(), vec![WebBackendEffect::SetOutputDevice { name }])
            }
            AudioThreadMessage::SetAnalysis { .. }
            | AudioThreadMessage::SetEqualizer { .. }
            | AudioThreadMessage::SetDsp { .. }
            | AudioThreadMessage::SetMediaControlsEnabled { .. }
            | AudioThreadMessage::AutomixSetEnabled { .. }
            | AudioThreadMessage::AutomixConfigure { .. }
            | AudioThreadMessage::AutomixPrepareNext { .. }
            | AudioThreadMessage::AutomixCancel
            | AudioThreadMessage::AutomixForceStart { .. }
            | AudioThreadMessage::AutomixCompleteNative { .. }
            // Manifest/planner messages are Tauri-only: on the web the browser
            // media host owns playback and JS is never frozen, so there is
            // nothing for a native planner to drive. Accepting-and-ignoring
            // keeps the protocol wire-compatible in both directions.
            | AudioThreadMessage::SetNativeManifest { .. }
            | AudioThreadMessage::ClearNativeManifest { .. }
            | AudioThreadMessage::SetNativeResolverConfig { .. }
            | AudioThreadMessage::SetNativePlannerEnabled { .. }
            | AudioThreadMessage::SyncNativePlannerStatus
            // The native FM reservoir has no web owner; the browser keeps its
            // bounded JS fallback and must not run a second queue here.
            | AudioThreadMessage::StartPersonalFm { .. }
            | AudioThreadMessage::StopPersonalFm { .. }
            | AudioThreadMessage::TrashPersonalFm { .. }
            // `AnnounceTrack` exists to drive the OS media session, which has no
            // web counterpart: `navigator.mediaSession` is fed from the page.
            | AudioThreadMessage::AnnounceTrack { .. }
            // Session controls are an OS-session concern. On the web the page
            // *is* the only surface: it owns the play-mode setting and the like
            // button directly, so routing them through here would add a hop and
            // a second copy of the value for no gain.
            | AudioThreadMessage::SetSessionControls { .. }
            | AudioThreadMessage::SetNextPlayMode
            | AudioThreadMessage::ToggleFavourite => {
                self.reply(Vec::new(), Vec::new())
            }
            AudioThreadMessage::SyncStatus => {
                self.reply(vec![self.sync_status_event()], Vec::new())
            }
            AudioThreadMessage::Close => {
                self.state = PlaybackState::Stopped;
                self.position = 0.0;
                self.duration = 0.0;
                self.load_position = 0.0;
                self.playlist.clear();
                self.playlist_inited = false;
                self.current_play_index = 0;
                self.music_info = DisplayAudioInfo::default();
                self.quality = AudioQuality::default();
                self.analysis = None;
                self.reply(
                    vec![AudioThreadEvent::PlayStatus { is_playing: false }],
                    vec![WebBackendEffect::Close],
                )
            }
        }
    }

    fn start_track(&mut self, song_index: usize, initial_position: f64) -> String {
        let Some(song) = self.playlist.get(song_index).cloned() else {
            return self.reply(
                vec![AudioThreadEvent::LoadError {
                    music_id: String::new(),
                    load_request_id: None,
                    error: format!("invalid playlist index: {song_index}"),
                }],
                Vec::new(),
            );
        };

        let Some(src) = song.file_path().map(ToOwned::to_owned) else {
            return self.reply(
                vec![AudioThreadEvent::LoadError {
                    music_id: song.get_id(),
                    load_request_id: None,
                    error: "web audio backend only supports local/filePath song entries".into(),
                }],
                Vec::new(),
            );
        };

        self.current_play_index = song_index;
        // New source, new timeline — the same boundary the native backend marks
        // in `start_playing_song_inner`.
        self.timeline_epoch = self.timeline_epoch.wrapping_add(1);
        self.position = finite_nonnegative(initial_position);
        self.load_position = self.position;
        self.duration = 0.0;
        self.analysis = None;
        self.music_info = DisplayAudioInfo {
            name: infer_name_from_src(&src),
            duration: 0.0,
            position: self.position,
            ..Default::default()
        };
        self.quality = AudioQuality::default();

        let music_id = song.get_id();
        self.reply(
            vec![AudioThreadEvent::LoadingAudio {
                music_id: music_id.clone(),
                current_play_index: self.current_play_index,
                load_request_id: None,
            }],
            vec![WebBackendEffect::LoadTrack {
                src,
                initial_position: self.position,
                music_id,
                current_play_index: self.current_play_index,
            }],
        )
    }

    fn sync_status_event(&self) -> AudioThreadEvent {
        AudioThreadEvent::SyncStatus {
            music_id: self.current_music_id(),
            music_info: self.music_info.clone(),
            is_playing: self.state == PlaybackState::Playing,
            duration: self.duration,
            position: self.position,
            volume: self.volume,
            load_position: self.load_position,
            playlist: self.playlist.clone(),
            current_play_index: self.current_play_index,
            playlist_inited: self.playlist_inited,
            quality: self.quality.clone(),
            identity: None,
            timeline_epoch: self.timeline_epoch,
        }
    }

    fn current_music_id(&self) -> String {
        self.playlist
            .get(self.current_play_index)
            .map(SongData::get_id)
            .unwrap_or_default()
    }

    fn reply(&mut self, events: Vec<AudioThreadEvent>, effects: Vec<WebBackendEffect>) -> String {
        let events = events
            .into_iter()
            .map(|event| self.wrap_event(event))
            .collect::<Vec<_>>();

        serde_json::to_string(&WebBackendReply { events, effects })
            .unwrap_or_else(|err| format!(r#"{{"events":[],"effects":[],"error":"{err}"}}"#))
    }

    fn wrap_event(&mut self, event: AudioThreadEvent) -> EventEnvelope {
        EventEnvelope {
            seq: self.next_seq(),
            epoch: self.timeline_epoch,
            ack: self.ack,
            data: event,
        }
    }

    fn next_seq(&mut self) -> u64 {
        self.seq = self.seq.wrapping_add(1).max(1);
        self.seq
    }
}

impl Default for WasmAudioBackend {
    fn default() -> Self {
        Self::new()
    }
}

fn finite_nonnegative(value: f64) -> f64 {
    if value.is_finite() {
        value.max(0.0)
    } else {
        0.0
    }
}

fn infer_name_from_src(src: &str) -> String {
    src.rsplit(['/', '\\'])
        .next()
        .filter(|name| !name.is_empty())
        .unwrap_or("Unknown")
        .to_string()
}

fn sample_index_for_position(position: f64, sample_rate: u32, sample_count: usize) -> usize {
    let raw = finite_nonnegative(position) * sample_rate.max(1) as f64;
    if !raw.is_finite() || raw <= 0.0 {
        return 0;
    }
    raw.floor().min(sample_count as f64) as usize
}

/// The file opened, and its audio track.
fn probe_audio(bytes: Vec<u8>, extension: &str) -> Result<(Box<dyn FormatReader>, Track), String> {
    if bytes.is_empty() {
        return Err("empty audio data".into());
    }

    let cursor = Cursor::new(bytes);
    let mss = MediaSourceStream::new(Box::new(cursor), Default::default());
    let mut hint = Hint::new();
    let extension = extension.trim_start_matches('.').to_ascii_lowercase();
    if !extension.is_empty() {
        hint.with_extension(&extension);
    }

    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|err| err.to_string())?;
    let format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|track| track.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| "no supported audio track".to_string())?
        .clone();
    Ok((format, track))
}

fn decode_audio_bytes(bytes: Vec<u8>, extension: &str) -> Result<DecodedAudio, String> {
    let (mut format, track) = probe_audio(bytes, extension)?;
    let track_id = track.id;
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|err| err.to_string())?;

    let mut sample_rate = track.codec_params.sample_rate.unwrap_or(44_100).max(1);
    let mut channels = track
        .codec_params
        .channels
        .map(|channels| channels.count() as u16)
        .unwrap_or(1)
        .max(1);
    let sample_capacity = track
        .codec_params
        .n_frames
        .and_then(|frames| usize::try_from(frames).ok())
        .unwrap_or(0);
    let mut samples = Vec::<f32>::with_capacity(sample_capacity);
    let mut sample_buf = None::<SampleBuffer<f32>>;

    loop {
        let packet = match format.next_packet() {
            Ok(packet) => packet,
            Err(SymphoniaError::IoError(_)) | Err(SymphoniaError::ResetRequired) => break,
            Err(err) => return Err(err.to_string()),
        };

        if packet.track_id() != track_id {
            continue;
        }

        match decoder.decode(&packet) {
            Ok(decoded) => {
                let spec = *decoded.spec();
                sample_rate = spec.rate.max(1);
                channels = (spec.channels.count() as u16).max(1);

                let channel_count = channels as usize;
                let required_samples = decoded.capacity().saturating_mul(channel_count);
                let needs_buffer = sample_buf
                    .as_ref()
                    .map(|buf| buf.capacity() < required_samples)
                    .unwrap_or(true);
                if needs_buffer {
                    sample_buf = Some(SampleBuffer::<f32>::new(decoded.capacity() as u64, spec));
                }
                let sample_buf = sample_buf.as_mut().expect("sample buffer initialized");
                sample_buf.copy_interleaved_ref(decoded);
                let decoded_samples = sample_buf.samples();

                if channel_count == 1 {
                    samples.extend_from_slice(decoded_samples);
                } else if channel_count == 2 {
                    samples.extend(
                        decoded_samples
                            .chunks_exact(2)
                            .map(|frame| (frame[0] + frame[1]) * 0.5),
                    );
                } else {
                    let inv_channels = 1.0 / channel_count as f32;
                    for frame in decoded_samples.chunks_exact(channel_count) {
                        samples.push(frame.iter().copied().sum::<f32>() * inv_channels);
                    }
                }
            }
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(err) => return Err(err.to_string()),
        }
    }

    if samples.is_empty() {
        return Err("no decodable audio samples".into());
    }

    let duration = samples.len() as f64 / sample_rate.max(1) as f64;
    Ok(DecodedAudio {
        samples,
        sample_rate,
        channels,
        duration,
    })
}

fn escape_json_string(value: &str) -> String {
    serde_json::to_string(value)
        .map(|quoted| quoted.trim_matches('"').to_string())
        .unwrap_or_else(|_| "unknown error".to_string())
}
