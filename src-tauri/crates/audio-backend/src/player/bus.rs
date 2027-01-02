//! The one ordering point for everything the player tells the outside world,
//! and the sinks that carry it there.
//!
//! [`EventBus::emit`] stamps `seq`, the current timeline epoch and the last
//! frontend command taken up, applies the event to the session snapshot, and
//! queues it — under one lock, so queue order, `seq` order and snapshot order
//! are the same order. A snapshot taken here is therefore exactly "every event
//! up to its `seq`", which is what lets a subscriber start from one with
//! neither a gap nor a stale overwrite. Analysis frames skip all of that
//! ([`EventBus::emit_ephemeral`]): each is superseded by the next and describes
//! no state.
//!
//! The bus and the sinks outlive any one [`super::Player`]: a player that
//! stopped is replaced under the same bus, which announces the replacement as a
//! fresh `Hello` in the stream rather than leaving every subscriber holding
//! state from a process that no longer exists.

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::ipc::Channel;
use tokio::sync::mpsc;

use base64::Engine as _;

use crate::types::{AudioThreadEvent, EventEnvelope, NativeSessionSnapshot, WireSpectrum};

use super::RoomClock;

pub struct EventBus {
    state: parking_lot::Mutex<BusState>,
    tx: mpsc::UnboundedSender<EventEnvelope>,
    /// Mirror of `BusState::epoch` for analysis frames, which take no lock.
    epoch: AtomicU64,
    /// Input, not an event: kept here because a room outlives any one player.
    room_clock: parking_lot::Mutex<Option<RoomClock>>,
}

#[derive(Default)]
struct BusState {
    seq: u64,
    epoch: u64,
    ack: u64,
    boot_id: u64,
    session: NativeSessionSnapshot,
    /// When `session.position` was true.
    position_at: u64,
}

fn unix_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as u64)
}

impl EventBus {
    pub fn new() -> (Arc<Self>, mpsc::UnboundedReceiver<EventEnvelope>) {
        let (tx, rx) = mpsc::unbounded_channel();
        let bus = Self {
            state: parking_lot::Mutex::new(BusState::default()),
            tx,
            epoch: AtomicU64::new(0),
            room_clock: Default::default(),
        };
        (Arc::new(bus), rx)
    }

    pub fn set_room_clock(&self, clock: Option<RoomClock>) {
        *self.room_clock.lock() = clock;
    }

    pub fn room_clock(&self) -> Option<RoomClock> {
        self.room_clock.lock().clone()
    }

    pub fn emit(&self, event: AudioThreadEvent) {
        self.emit_with(Some(event), |_| {});
    }

    /// Emit `event` (if any) with `update` applied to the snapshot in the same
    /// step, for snapshot fields the event itself does not carry.
    pub fn emit_with(
        &self,
        event: Option<AudioThreadEvent>,
        update: impl FnOnce(&mut NativeSessionSnapshot),
    ) {
        let mut state = self.state.lock();
        update(&mut state.session);
        if let Some(event) = event {
            reduce(&mut state.session, &event);
            state.push(&self.tx, event);
        }
    }

    pub fn update(&self, update: impl FnOnce(&mut NativeSessionSnapshot)) {
        self.emit_with(None, update);
    }

    /// Analysis output: unordered (`seq` 0), never part of the snapshot.
    /// `false` once nothing drains the bus.
    pub fn emit_ephemeral(&self, event: AudioThreadEvent) -> bool {
        self.tx
            .send(EventEnvelope {
                seq: 0,
                epoch: self.epoch.load(Ordering::Acquire),
                ack: 0,
                at: 0,
                data: event,
            })
            .is_ok()
    }

    pub fn epoch(&self) -> u64 {
        self.epoch.load(Ordering::Acquire)
    }

    /// Start a timeline and replace its session projection under the same lock
    /// used by `hello`, so a subscriber cannot pair the new epoch with the old
    /// track. The snapshot's position is anchored at this transition.
    pub fn begin_epoch_and_update_snapshot(
        &self,
        epoch: u64,
        update: impl FnOnce(&mut NativeSessionSnapshot),
    ) {
        let mut state = self.state.lock();
        state.epoch = epoch;
        update(&mut state.session);
        state.position_at = unix_millis();
        self.epoch.store(epoch, Ordering::Release);
    }

    /// The player is taking up frontend command `cmd`; events from here on
    /// acknowledge it. Commands arrive in one FIFO, so this only grows within a
    /// page; a reloaded page restarts above the `ack` its `Hello` carried.
    pub fn take_up_command(&self, cmd: u64) {
        if cmd != 0 {
            self.state.lock().ack = cmd;
        }
    }

    pub fn session(&self) -> NativeSessionSnapshot {
        self.state.lock().session.clone()
    }

    /// A `Hello` for a new subscriber, numbered in the stream but not queued:
    /// the caller hands it straight to that subscriber, ahead of anything the
    /// forwarder still holds — all of which has a lower `seq`.
    pub fn hello(&self) -> EventEnvelope {
        self.state.lock().next_hello()
    }

    /// A stopped player was replaced. The new one holds nothing, so the
    /// snapshot starts over and every subscriber hears it in order.
    pub fn restart(&self) {
        let mut state = self.state.lock();
        state.boot_id += 1;
        // The app owns the room independently of an individual audio device.
        state.session = NativeSessionSnapshot {
            room_playlist: state.session.room_playlist.take(),
            multi_room: state.session.multi_room.take(),
            ..Default::default()
        };
        let hello = state.next_hello();
        let _ = self.tx.send(hello);
    }
}

impl BusState {
    fn push(&mut self, tx: &mpsc::UnboundedSender<EventEnvelope>, event: AudioThreadEvent) {
        self.seq += 1;
        let at = unix_millis();
        if matches!(
            event,
            AudioThreadEvent::PlayPosition { .. }
                | AudioThreadEvent::SyncStatus { .. }
                | AudioThreadEvent::TrackChanged { .. }
        ) {
            self.position_at = at;
        }
        let _ = tx.send(EventEnvelope {
            seq: self.seq,
            epoch: self.epoch,
            ack: self.ack,
            at,
            data: event,
        });
    }

    fn next_hello(&mut self) -> EventEnvelope {
        self.seq += 1;
        EventEnvelope {
            seq: self.seq,
            epoch: self.epoch,
            ack: self.ack,
            at: self.position_at,
            data: AudioThreadEvent::Hello {
                boot_id: self.boot_id,
                snapshot: self.session.clone(),
            },
        }
    }
}

/// Snapshot fields an event carries in full. Everything else is written by
/// the emitting site through [`EventBus::emit_with`].
fn reduce(session: &mut NativeSessionSnapshot, event: &AudioThreadEvent) {
    match event {
        AudioThreadEvent::PlayStatus { is_playing } => session.is_playing = *is_playing,
        AudioThreadEvent::PlayPosition { position, .. } => session.position = *position,
        AudioThreadEvent::PlaybackPhaseChanged {
            phase,
            wants_playing,
            error,
            ..
        } => {
            session.phase = *phase;
            session.wants_playing = *wants_playing;
            session.phase_error = error.clone();
        }
        AudioThreadEvent::LoadProgress { position } => session.buffered_position = *position,
        AudioThreadEvent::PersonalFmChanged { session: fm } => session.personal_fm = fm.clone(),
        AudioThreadEvent::ListenTogetherPlaylistChanged { playlist } => {
            if let Some(status) = &session.multi_room
                && !playlist
                    .as_ref()
                    .is_some_and(|p| p.room_id == status.room_id)
            {
                session.multi_room = None;
            }
            session.room_playlist.clone_from(playlist);
        }
        AudioThreadEvent::ListenTogetherMultiChanged { status } => {
            session.multi_room = (!status.closed).then(|| status.clone());
        }
        AudioThreadEvent::AudioOutputChanged(info) => session.output = Some(info.clone()),
        AudioThreadEvent::LoadAudio { quality, .. }
        | AudioThreadEvent::TrackChanged { quality, .. } => {
            session.quality = Some(quality.clone());
        }
        AudioThreadEvent::SyncStatus {
            music_id, quality, ..
        } => {
            session.quality = (!music_id.is_empty()).then(|| quality.clone());
        }
        _ => {}
    }
}

// ── Sinks ────────────────────────────────────────────────────────

/// An in-process consumer of the event stream.
///
/// This is how platform glue that must keep working while the WebView is dead
/// — the OS media session, listen-together keepalive — observes playback
/// without going through JS. Subscribers see every ordered event; analysis
/// frames are not delivered (nothing in-process uses them, and a per-subscriber
/// copy of a multi-kilobyte frame at ~30 Hz is not free).
///
/// Implementations must not block: `on_event` runs on the forwarding task,
/// ahead of every later event. They must not subscribe from inside
/// `on_event` — the registry lock is held across the call.
pub trait PlayerEventSubscriber: Send + Sync {
    fn on_event(&self, event: &AudioThreadEvent);
}

type FrontendChannel = Channel<EventEnvelope>;

/// Where the forwarder delivers: one frontend channel, any number of
/// in-process subscribers.
#[derive(Default)]
pub struct EventSinks {
    channel: parking_lot::Mutex<Option<FrontendChannel>>,
    subscribers: parking_lot::RwLock<Vec<Arc<dyn PlayerEventSubscriber>>>,
}

impl EventSinks {
    /// Make `channel` the frontend sink, starting it with a `Hello`.
    ///
    /// The slot is held across numbering the `Hello`, sending it and installing
    /// the channel: an event numbered after the `Hello` can then only be
    /// forwarded once the new channel is in place, so the page that subscribed
    /// sees every event the `Hello` does not already include. Events numbered
    /// before it may still reach the new channel afterwards; their lower `seq`
    /// says they are covered.
    pub fn attach_channel(&self, bus: &EventBus, channel: FrontendChannel) -> Result<(), String> {
        let mut slot = self.channel.lock();
        channel.send(bus.hello()).map_err(|e| e.to_string())?;
        *slot = Some(channel);
        Ok(())
    }

    pub fn subscribe(&self, subscriber: Arc<dyn PlayerEventSubscriber>) {
        self.subscribers.write().push(subscriber);
    }

    fn deliver(&self, envelope: EventEnvelope) {
        if envelope.seq != 0 {
            for subscriber in self.subscribers.read().iter() {
                subscriber.on_event(&envelope.data);
            }
        }
        let Some(channel) = self.channel.lock().clone() else {
            return;
        };
        if let Err(err) = channel.send(envelope) {
            // The webview is gone. Only clear the slot if nobody replaced it.
            let mut slot = self.channel.lock();
            if slot
                .as_ref()
                .is_some_and(|current| current.id() == channel.id())
            {
                tracing::warn!("frontend audio event channel closed; dropping sink: {err}");
                *slot = None;
            }
        }
    }
}

/// Drain the bus into the sinks, pacing analysis frames.
pub fn spawn_forwarder(mut rx: mpsc::UnboundedReceiver<EventEnvelope>, sinks: Arc<EventSinks>) {
    tauri::async_runtime::spawn(async move {
        // Outlives one burst: a frame held back by the pace goes with a later one.
        let mut analysis = AnalysisPacer::default();
        let mut ordered = Vec::new();
        while let Some(first) = rx.recv().await {
            analysis.collect(first, &mut ordered);
            while let Ok(next) = rx.try_recv() {
                analysis.collect(next, &mut ordered);
            }
            for envelope in ordered.drain(..) {
                sinks.deliver(envelope);
            }
            if let Some(frame) = analysis.take_due(Instant::now()) {
                sinks.deliver(frame);
            }
        }
    });
}

/// How often analysis frames may reach the WebView: ~30 Hz.
///
/// Every forwarded message is one IPC crossing. When WebView2 was last measured
/// (November 2026), a crossing left memory behind that a garbage collection did
/// not return. The frontend eases the spectrum between frames.
const ANALYSIS_FORWARD_INTERVAL: Duration = Duration::from_millis(30);

fn to_wire(spectrum: &[f32]) -> WireSpectrum {
    let peak = spectrum.iter().copied().fold(0.0, f32::max);
    let scale = if peak > 0.0 { 255.0 / peak } else { 0.0 };
    let bytes: Vec<u8> = spectrum
        .iter()
        .map(|value| (value * scale).round() as u8)
        .collect();
    WireSpectrum {
        peak,
        bytes: base64::engine::general_purpose::STANDARD.encode(bytes),
    }
}

/// Keeps only the newest spectrum and low-frequency frame and releases them
/// together, at most once per [`ANALYSIS_FORWARD_INTERVAL`]. A frame is
/// superseded by the next one anyway, so nothing a consumer needs is lost.
#[derive(Default)]
struct AnalysisPacer {
    fft: Option<Vec<f32>>,
    bins: Option<Vec<f32>>,
    epoch: u64,
    last_sent: Option<Instant>,
}

impl AnalysisPacer {
    /// Hold analysis frames back; everything else goes to `ordered` in order.
    fn collect(&mut self, envelope: EventEnvelope, ordered: &mut Vec<EventEnvelope>) {
        match envelope.data {
            AudioThreadEvent::FFTData { data } => {
                self.fft = Some(data);
                self.epoch = envelope.epoch;
            }
            AudioThreadEvent::LowFreqBins { bins } => {
                self.bins = Some(bins);
                self.epoch = envelope.epoch;
            }
            _ => ordered.push(envelope),
        }
    }

    /// The merged frame, if one is waiting and the interval has passed.
    fn take_due(&mut self, now: Instant) -> Option<EventEnvelope> {
        if self.fft.is_none() && self.bins.is_none() {
            return None;
        }
        if self
            .last_sent
            .is_some_and(|last| now.duration_since(last) < ANALYSIS_FORWARD_INTERVAL)
        {
            return None;
        }
        self.last_sent = Some(now);
        Some(EventEnvelope {
            seq: 0,
            epoch: self.epoch,
            ack: 0,
            at: 0,
            data: AudioThreadEvent::AnalysisFrame {
                fft: self.fft.take().map(|spectrum| to_wire(&spectrum)),
                bins: self.bins.take(),
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn drain(rx: &mut mpsc::UnboundedReceiver<EventEnvelope>) -> Vec<EventEnvelope> {
        std::iter::from_fn(|| rx.try_recv().ok()).collect()
    }

    #[test]
    fn room_playlist_and_clear_are_in_the_next_hello_until_the_room_ends() {
        let (bus, mut rx) = EventBus::new();
        for tracks in [
            None,
            Some(vec![serde_json::json!({ "id": 42 })]),
            Some(vec![]),
        ] {
            bus.emit(AudioThreadEvent::ListenTogetherPlaylistChanged {
                playlist: Some(crate::types::NativeRoomPlaylist {
                    room_id: "room".into(),
                    tracks: tracks.clone(),
                }),
            });
            let event = rx.try_recv().unwrap();
            let hello = bus.hello();
            assert!(event.seq < hello.seq);
            let AudioThreadEvent::Hello { snapshot, .. } = hello.data else {
                panic!("missing snapshot")
            };
            assert_eq!(snapshot.room_playlist.unwrap().tracks, tracks);
            let json = serde_json::to_value(event.data).unwrap();
            assert_eq!(json["type"], "listenTogetherPlaylistChanged");
            assert_eq!(json["data"]["playlist"]["roomId"], "room");
            bus.restart();
            let AudioThreadEvent::Hello { snapshot, .. } = rx.try_recv().unwrap().data else {
                panic!("missing restart snapshot")
            };
            assert_eq!(snapshot.room_playlist.unwrap().tracks, tracks);
            assert!(!snapshot.has_track);
        }
        bus.emit(AudioThreadEvent::ListenTogetherPlaylistChanged { playlist: None });
        assert!(bus.session().room_playlist.is_none());
    }

    #[test]
    fn a_recreated_page_gets_only_the_current_rooms_permissions_and_recommendation() {
        let (bus, mut rx) = EventBus::new();
        let status = crate::types::NativeMultiRoomStatus {
            room_id: "multi".into(),
            song_id: Some(42),
            biz_id: Some("901234567890123456".into()),
            can_add: true,
            ..Default::default()
        };
        bus.emit(AudioThreadEvent::ListenTogetherPlaylistChanged {
            playlist: Some(crate::types::NativeRoomPlaylist {
                room_id: "multi".into(),
                tracks: None,
            }),
        });
        bus.emit(AudioThreadEvent::ListenTogetherMultiChanged {
            status: status.clone(),
        });
        let events = drain(&mut rx);
        let wire = serde_json::to_value(&events[1].data).unwrap();
        assert_eq!(wire["type"], "listenTogetherMultiChanged");
        assert_eq!(wire["data"]["status"]["bizId"], "901234567890123456");
        bus.restart();
        let AudioThreadEvent::Hello { snapshot, .. } = bus.hello().data else {
            panic!("missing hello")
        };
        assert_eq!(snapshot.multi_room.as_ref(), Some(&status));
        bus.emit(AudioThreadEvent::ListenTogetherPlaylistChanged { playlist: None });
        assert!(bus.session().multi_room.is_none());
    }

    #[test]
    fn play_status_updates_the_session_snapshot_atomically() {
        let (bus, _rx) = EventBus::new();
        bus.emit(AudioThreadEvent::PlayStatus { is_playing: true });
        assert!(bus.session().is_playing);
        bus.emit(AudioThreadEvent::PlayStatus { is_playing: false });
        assert!(!bus.session().is_playing);
    }

    #[test]
    fn every_ordered_event_carries_the_epoch_and_ack_current_when_it_was_emitted() {
        let (bus, mut rx) = EventBus::new();
        bus.emit(AudioThreadEvent::PlayStatus { is_playing: true });
        bus.take_up_command(7);
        bus.begin_epoch_and_update_snapshot(3, |_| {});
        bus.emit(AudioThreadEvent::PlayStatus { is_playing: false });

        let events = drain(&mut rx);
        assert_eq!(
            events
                .iter()
                .map(|e| (e.seq, e.epoch, e.ack))
                .collect::<Vec<_>>(),
            vec![(1, 0, 0), (2, 3, 7)]
        );
    }

    #[test]
    fn hello_cannot_observe_a_new_epoch_with_the_previous_track_snapshot() {
        let (bus, _rx) = EventBus::new();
        bus.update(|session| {
            session.has_track = true;
            session.music_id = "old-track".into();
            session.identity = Some(crate::types::TrackIdentity::Netease {
                id: "old-track".into(),
            });
            session.position = 42.0;
            session.duration = 200.0;
            session.quality = Some(crate::types::AudioQuality {
                bitrate: 128_000,
                sample_rate: 44_100,
                channels: 2,
                codec: "mp3".into(),
                bits_per_sample: None,
            });
        });

        let update_bus = Arc::clone(&bus);
        let (updating_tx, updating_rx) = std::sync::mpsc::channel();
        let (continue_tx, continue_rx) = std::sync::mpsc::channel();
        let update_thread = std::thread::spawn(move || {
            update_bus.begin_epoch_and_update_snapshot(8, |session| {
                session.has_track = true;
                session.music_id = "new-track".into();
                session.identity = Some(crate::types::TrackIdentity::Netease {
                    id: "new-track".into(),
                });
                session.playlist_index = 3;
                session.position = 7.0;
                session.duration = 180.0;
                session.is_playing = true;
                session.quality = Some(crate::types::AudioQuality {
                    bitrate: 320_000,
                    sample_rate: 48_000,
                    channels: 2,
                    codec: "flac".into(),
                    bits_per_sample: Some(16),
                });
                updating_tx.send(()).unwrap();
                continue_rx.recv().unwrap();
            });
        });
        updating_rx.recv().unwrap();

        // If the update closure were outside the bus lock, this `Hello` would
        // see the new epoch and old track while the closure waits below.
        let state_lock_is_free = bus.state.try_lock().is_some();
        let hello_during_update = if state_lock_is_free {
            Some(bus.hello())
        } else {
            None
        };
        continue_tx.send(()).unwrap();
        update_thread.join().unwrap();

        assert!(hello_during_update.is_none());
        let hello = bus.hello();
        let AudioThreadEvent::Hello { snapshot, .. } = hello.data else {
            panic!("not a hello");
        };
        assert_eq!(hello.epoch, 8);
        assert!(snapshot.has_track);
        assert_eq!(snapshot.music_id, "new-track");
        assert_eq!(
            snapshot.identity,
            Some(crate::types::TrackIdentity::Netease {
                id: "new-track".into(),
            })
        );
        assert_eq!(snapshot.playlist_index, 3);
        assert_eq!(snapshot.position, 7.0);
        assert_eq!(snapshot.duration, 180.0);
        assert!(snapshot.is_playing);
        assert_eq!(
            snapshot.quality,
            Some(crate::types::AudioQuality {
                bitrate: 320_000,
                sample_rate: 48_000,
                channels: 2,
                codec: "flac".into(),
                bits_per_sample: Some(16),
            })
        );
    }

    #[test]
    fn a_hello_covers_exactly_the_events_numbered_before_it() {
        let (bus, mut rx) = EventBus::new();
        bus.emit(AudioThreadEvent::PlayPosition {
            position: 12.0,
            timeline_epoch: 0,
            running: true,
        });
        let hello = bus.hello();
        bus.emit(AudioThreadEvent::PlayPosition {
            position: 13.0,
            timeline_epoch: 0,
            running: true,
        });

        let AudioThreadEvent::Hello { snapshot, .. } = &hello.data else {
            panic!("not a hello: {:?}", hello.data);
        };
        assert_eq!(snapshot.position, 12.0);
        let events = drain(&mut rx);
        assert!(events[0].seq < hello.seq);
        assert!(events[1].seq > hello.seq);
    }

    /// The snapshot's position is a heartbeat old, up to a second: dated as the `Hello` itself, a
    /// page would start that much behind the audio.
    #[test]
    fn a_hello_is_dated_by_its_position_and_not_by_its_sending() {
        let (bus, mut rx) = EventBus::new();
        bus.emit(AudioThreadEvent::PlayPosition {
            position: 12.0,
            timeline_epoch: 0,
            running: true,
        });
        std::thread::sleep(Duration::from_millis(5));
        bus.emit(AudioThreadEvent::PlayStatus { is_playing: true });
        let hello = bus.hello();
        let events = drain(&mut rx);
        assert!(events[0].at > 0);
        assert_eq!(hello.at, events[0].at);
        assert!(events[1].at > hello.at);
    }

    #[test]
    fn a_snapshot_update_lands_with_its_event_in_one_step() {
        let (bus, mut rx) = EventBus::new();
        bus.emit_with(
            Some(AudioThreadEvent::PlayPosition {
                position: 4.0,
                timeline_epoch: 0,
                running: true,
            }),
            |session| session.is_playing = true,
        );
        let session = bus.session();
        assert!(session.is_playing);
        assert_eq!(session.position, 4.0);
        assert_eq!(drain(&mut rx).len(), 1);
    }

    #[test]
    fn the_output_rides_the_snapshot_and_keeps_its_wire_shape() {
        let (bus, mut rx) = EventBus::new();
        let info = crate::types::AudioOutputInfo {
            device_name: "Speakers".into(),
            is_default: true,
            channels: 2,
            sample_rate: 96_000,
            sample_format: "F32".into(),
        };
        bus.emit(AudioThreadEvent::AudioOutputChanged(info.clone()));
        assert_eq!(bus.session().output, Some(info));
        let json = serde_json::to_value(&drain(&mut rx)[0].data).unwrap();
        assert_eq!(json["type"], "audioOutputChanged");
        assert_eq!(json["data"]["deviceName"], "Speakers");
        assert_eq!(json["data"]["sampleRate"], 96_000);
    }

    #[test]
    fn the_stream_quality_rides_the_snapshot() {
        let (bus, _rx) = EventBus::new();
        let quality = crate::types::AudioQuality {
            bitrate: 912_000,
            sample_rate: 44_100,
            channels: 2,
            codec: "flac".into(),
            bits_per_sample: Some(16),
        };
        bus.emit(AudioThreadEvent::LoadAudio {
            music_id: "local:a".into(),
            music_info: Default::default(),
            current_play_index: 0,
            quality: quality.clone(),
            identity: None,
            timeline_epoch: 1,
            load_request_id: Some(1),
        });
        assert_eq!(bus.session().quality, Some(quality));
    }

    #[test]
    fn analysis_frames_are_unordered_and_never_touch_the_snapshot() {
        let (bus, mut rx) = EventBus::new();
        bus.begin_epoch_and_update_snapshot(5, |_| {});
        bus.emit_ephemeral(AudioThreadEvent::FFTData { data: vec![1.0] });
        let events = drain(&mut rx);
        assert_eq!((events[0].seq, events[0].epoch), (0, 5));
        assert_eq!(bus.hello().seq, 1);
    }

    #[test]
    fn a_restart_is_announced_in_order_with_an_empty_snapshot() {
        let (bus, mut rx) = EventBus::new();
        bus.update(|session| session.has_track = true);
        bus.restart();
        let events = drain(&mut rx);
        let AudioThreadEvent::Hello { boot_id, snapshot } = &events[0].data else {
            panic!("not a hello: {:?}", events[0].data);
        };
        assert_eq!(*boot_id, 1);
        assert!(!snapshot.has_track);
    }

    /// The page reads a bar as `byte / 255 * peak` (`transport/tauri.ts`).
    #[test]
    fn a_spectrum_crosses_as_bytes_of_its_own_peak() {
        let wire = to_wire(&[0.0, 300.0, 600.0]);
        assert_eq!(
            serde_json::to_value(&wire).unwrap(),
            serde_json::json!({ "peak": 600.0, "bytes": "AID/" }),
        );
        // Silence has no peak to divide by.
        assert_eq!(to_wire(&[0.0; 3]).bytes, "AAAA");
    }

    #[test]
    fn the_pacer_merges_analysis_frames_and_passes_everything_else_in_order() {
        let mut pacer = AnalysisPacer::default();
        let mut ordered = Vec::new();
        let frame = |data, epoch| EventEnvelope {
            seq: 0,
            epoch,
            ack: 0,
            at: 0,
            data,
        };
        pacer.collect(
            frame(AudioThreadEvent::FFTData { data: vec![1.0] }, 1),
            &mut ordered,
        );
        pacer.collect(
            frame(AudioThreadEvent::PlayStatus { is_playing: true }, 1),
            &mut ordered,
        );
        pacer.collect(
            frame(AudioThreadEvent::LowFreqBins { bins: vec![2.0] }, 2),
            &mut ordered,
        );
        assert_eq!(ordered.len(), 1);

        let t0 = Instant::now();
        let merged = pacer.take_due(t0).expect("a frame is waiting");
        assert_eq!(merged.epoch, 2);
        assert!(matches!(
            merged.data,
            AudioThreadEvent::AnalysisFrame {
                fft: Some(_),
                bins: Some(_)
            }
        ));
        pacer.collect(
            frame(AudioThreadEvent::FFTData { data: vec![3.0] }, 2),
            &mut ordered,
        );
        assert!(pacer.take_due(t0 + ANALYSIS_FORWARD_INTERVAL / 2).is_none());
        assert!(pacer.take_due(t0 + ANALYSIS_FORWARD_INTERVAL).is_some());
    }
}
