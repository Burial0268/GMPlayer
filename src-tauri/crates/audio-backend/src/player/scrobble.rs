//! Listen reporting (听歌打卡).
//!
//! Owned here because the backend is what advances tracks. It used to be a
//! timer in the page (`scheduleScrobble`), so on Android only the tracks a live
//! page happened to adopt were reported: the WebView is frozen while the planner
//! hops, and by the time it thaws the timer's "is this still the track" check
//! rejects everything in between. The web/WASM build keeps the page's copy;
//! the page skips its own whenever this backend plays.
//!
//! A port, not a redesign: the same two reports in the same order, the same
//! transport choice as `/like` (`source_resolver::set_favourite`), and the same
//! client per path — embedded on Android `scrobble` (the protocol layer sends it
//! as the client whose login minted the session), otherwise two `weblog`
//! entries (embedded on desktop with the install's PC identity, deployed as the
//! PC client through `deployed`). A `code: 200` proves nothing; only the
//! account's listen history does.

use std::hash::{BuildHasher, Hasher};

use serde_json::{json, Value};
use tracing::{info, warn};

use super::source_resolver::{self, agent, deployed, join_url, redact};
use super::{AudioPlayer, PlaybackIntent};
use crate::types::{NativePlaybackMode, NativeResolverConfig, TrackIdentity};

/// Ticks (1 s each) of actual playback before a track counts — the page's
/// `SCROBBLE_DELAY_MS`, so a track skipped straight past is not a listen.
const PLAYED_TICKS: u32 = 3;
const SESSION_CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const WEBLOG_DOMAIN: &str = "https://clientlog.music.163.com";

/// A track start waiting to be reported. Keyed by timeline epoch: each start —
/// a repeat included — is one listen, while a seek or a pause continues it.
pub(super) struct PendingScrobble {
    epoch: u64,
    played_ticks: u32,
}

impl PendingScrobble {
    pub(super) fn armed(epoch: u64) -> Self {
        Self {
            epoch,
            played_ticks: 0,
        }
    }

    /// One tick. True exactly once: when the armed track has played long enough.
    fn tick(&mut self, epoch: u64, playing: bool) -> bool {
        if epoch != self.epoch || !playing {
            return false;
        }
        self.played_ticks += 1;
        self.played_ticks == PLAYED_TICKS
    }
}

struct Report {
    song_id: u64,
    source_id: u64,
    total_secs: u64,
    progress_secs: u64,
    play_mode: &'static str,
    session_id: String,
}

impl AudioPlayer {
    /// Called from the 1 s tick.
    pub(super) fn tick_scrobble(&mut self) {
        let epoch = self.clock.lock().epoch();
        let playing = self.playback_intent == PlaybackIntent::Playing && !self.stream_buffering;
        let Some(pending) = self.pending_scrobble.as_mut() else {
            return;
        };
        if !pending.tick(epoch, playing) {
            return;
        }
        self.pending_scrobble = None;
        self.send_scrobble();
    }

    fn send_scrobble(&self) {
        let config = &self.resolver_config;
        // A report goes to the *account*: signed out, or a local file (no
        // Netease id), there is nothing to report to.
        let signed_in = [config.cookie.as_deref(), config.user_id.as_deref()]
            .iter()
            .all(|value| value.is_some_and(|v| !v.trim().is_empty()));
        let Some(song_id) = self
            .current_identity
            .as_ref()
            .and_then(TrackIdentity::netease_id)
            .and_then(|id| id.parse::<u64>().ok())
            .filter(|id| *id > 0)
        else {
            return;
        };
        if !signed_in {
            return;
        }
        let source_id = self
            .current_identity
            .as_ref()
            .and_then(|identity| self.manifest.position_of_key(&identity.key()))
            .and_then(|position| self.manifest.entry_at(position))
            .and_then(|entry| entry.source_id.as_deref())
            .and_then(|id| id.trim().parse::<u64>().ok())
            .unwrap_or(0);
        let (total, progress) = {
            let clock = self.clock.lock();
            (clock.duration(), clock.position())
        };
        let report = Report {
            song_id,
            source_id,
            total_secs: total.max(0.0).round() as u64,
            progress_secs: progress.max(0.0).round() as u64,
            play_mode: relay_play_mode(self.session_controls.play_mode),
            session_id: session_id(),
        };
        let config = config.clone();
        // Fire and forget: a stalled network must never hold up the player loop.
        drop(tokio::task::spawn_blocking(move || send_blocking(&report, &config)));
    }
}

fn relay_play_mode(mode: NativePlaybackMode) -> &'static str {
    match mode {
        NativePlaybackMode::Random => "shuffle",
        NativePlaybackMode::Single => "single_loop",
        NativePlaybackMode::Normal => "list_loop",
    }
}

/// `createNeteasePlaybackSessionId`: twelve characters, one id per report.
fn session_id() -> String {
    // `RandomState` is keyed from the OS once and stepped per instance, which is
    // all an opaque per-listen id needs; no RNG crate for twelve characters.
    let mut bits = std::collections::hash_map::RandomState::new()
        .build_hasher()
        .finish();
    (0..12)
        .map(|_| {
            let c = SESSION_CHARS[(bits % SESSION_CHARS.len() as u64) as usize];
            bits /= SESSION_CHARS.len() as u64;
            c as char
        })
        .collect()
}

/// The `logs` of the two `weblog` entries `/scrobble` sends, byte for byte as the page's
/// `JSON.stringify` wrote them. Not `json!`: this crate's `serde_json` sorts keys, which made the
/// port's one difference on the wire. Every value is an integer, so nothing needs escaping.
fn weblog_logs(report: &Report) -> [String; 2] {
    let Report {
        song_id: id,
        source_id: source,
        total_secs: time,
        ..
    } = report;
    let site = format!(r#""mainsite":"1","mainsiteWeb":"1","content":"id={source}""#);
    [
        format!(r#"[{{"action":"startplay","json":{{"id":{id},"type":"song",{site}}}}}]"#),
        format!(
            r#"[{{"action":"play","json":{{"download":0,"end":"playend","id":{id},"sourceId":{source},"time":{time},"type":"song","wifi":0,"source":"list",{site}}}}}]"#
        ),
    ]
}

fn weblog_body(logs: String) -> Value {
    json!({ "crypto": "eapi", "domain": WEBLOG_DOMAIN, "data": { "logs": logs } })
}

fn send_blocking(report: &Report, config: &NativeResolverConfig) {
    let id = report.song_id;
    let state = json!({
        "id": id,
        "sessionId": report.session_id,
        "progress": report.progress_secs,
        "playMode": report.play_mode,
        "type": "song",
    });
    match call(config, "relay_play_state_submit", Method::Get, state) {
        Ok(body) if code(&body) == Some(200) => {}
        Ok(body) => warn!("[scrobble] play state for {id} rejected: {}", excerpt(&body)),
        Err(err) => warn!("[scrobble] play state for {id} failed: {err}"),
    }

    // Weblog takes a zero-length play without complaint and counts nothing.
    if report.total_secs == 0 {
        warn!("[scrobble] {id} skipped: duration unknown");
        return;
    }
    let embedded = embedded(config);
    let answers = if embedded && cfg!(target_os = "android") {
        let query = json!({ "id": id, "sourceid": report.source_id, "time": report.total_secs });
        // `/scrobble` itself always answers 200; only each weblog answer says anything.
        call(config, "scrobble", Method::Get, query).map(|body| {
            let details = &body["details"];
            [details["startplay"].clone(), details["play"].clone()]
        })
    } else {
        let [start, play] = weblog_logs(report);
        call(config, "weblog", Method::Post, weblog_body(start)).and_then(|startplay| {
            call(config, "weblog", Method::Post, weblog_body(play)).map(|play| [startplay, play])
        })
    };
    match answers {
        Ok(answers) if answers.iter().all(|body| code(body) == Some(200)) => {
            info!("[scrobble] {id} reported ({}s)", report.total_secs);
        }
        Ok(answers) => warn!(
            "[scrobble] {id} rejected: {} / {}",
            excerpt(&answers[0]),
            excerpt(&answers[1])
        ),
        Err(err) => warn!("[scrobble] {id} failed: {err}"),
    }
}

fn code(body: &Value) -> Option<i64> {
    body.get("code").and_then(Value::as_i64)
}

/// Netease bodies carry no credential, but cap what a rejection writes to the log.
fn excerpt(body: &Value) -> String {
    redact(&body.to_string().chars().take(300).collect::<String>())
}

fn embedded(config: &NativeResolverConfig) -> bool {
    config.use_local_ncm && source_resolver::ncm_call_hook().is_some()
}

enum Method {
    Get,
    Post,
}

/// One endpoint call on the transport the page uses, answering the body.
/// `query` is the endpoint's parameter bag; the cookie is added here.
fn call(
    config: &NativeResolverConfig,
    endpoint: &str,
    method: Method,
    mut query: Value,
) -> Result<Value, String> {
    let cookie = config.cookie.as_deref().map(str::trim).unwrap_or_default();
    if let (true, Some(hook)) = (config.use_local_ncm, source_resolver::ncm_call_hook()) {
        query["cookie"] = cookie.into();
        let envelope = hook(endpoint, &query.to_string()).map_err(|err| redact(&err))?;
        let mut envelope: Value =
            serde_json::from_str(&envelope).map_err(|_| "malformed NCM envelope".to_string())?;
        if envelope["ok"].as_bool() != Some(true) {
            return Err(format!("status {}", envelope["status"].as_u64().unwrap_or(0)));
        }
        return Ok(envelope["body"].take());
    }

    let base = config
        .ncm_base_url
        .as_deref()
        .map(str::trim)
        .filter(|base| !base.is_empty())
        .ok_or("no NCM API configured")?;
    // `/relay/play/state/submit` for `relay_play_state_submit`, as `urlToEndpoint` reads it.
    let url = join_url(base, &endpoint.replace('_', "/"));
    let response = match method {
        Method::Get => {
            let mut request = agent().get(&url);
            let timestamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis()
                .to_string();
            request = request.query("timestamp", &timestamp);
            for (key, value) in query.as_object().into_iter().flatten() {
                let value = value.as_str().map_or_else(|| value.to_string(), str::to_string);
                request = request.query(key, &value);
            }
            deployed(request, config).call()
        }
        Method::Post => deployed(agent().post(&url), config).send_json(query),
    };
    // Never the URL: it rides a cookie on the deployed path.
    let text = response
        .map_err(|err| match err {
            ureq::Error::Status(status, _) => format!("HTTP {status}"),
            ureq::Error::Transport(_) => "transport error".to_string(),
        })?
        .into_string()
        .map_err(|_| "failed to read response body".to_string())?;
    serde_json::from_str(&text).map_err(|_| "malformed response body".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_track_counts_after_three_played_ticks_and_only_once() {
        let mut pending = PendingScrobble::armed(7);
        assert!(!pending.tick(7, true));
        assert!(!pending.tick(7, false), "a paused tick is not playback");
        assert!(!pending.tick(7, true));
        assert!(pending.tick(7, true));
        assert!(!pending.tick(7, true), "reported once per start");
    }

    #[test]
    fn another_timeline_never_counts() {
        let mut pending = PendingScrobble::armed(7);
        for _ in 0..5 {
            assert!(!pending.tick(8, true));
        }
    }

    #[test]
    fn session_ids_are_twelve_upper_alphanumerics_and_differ() {
        let a = session_id();
        assert_eq!(a.len(), 12);
        assert!(a.bytes().all(|c| SESSION_CHARS.contains(&c)));
        assert_ne!(a, session_id());
    }

    #[test]
    fn weblog_entries_are_the_pages_bytes() {
        let report = Report {
            song_id: 42,
            source_id: 9,
            total_secs: 215,
            progress_secs: 3,
            play_mode: "list_loop",
            session_id: String::new(),
        };
        // What `scrobbleWeblog` in src/api/song.ts stringifies for the same values; the eapi
        // payload is these bytes, so key order is part of the report.
        let [start, play] = weblog_logs(&report);
        assert_eq!(
            start,
            r#"[{"action":"startplay","json":{"id":42,"type":"song","mainsite":"1","mainsiteWeb":"1","content":"id=9"}}]"#
        );
        assert_eq!(
            play,
            r#"[{"action":"play","json":{"download":0,"end":"playend","id":42,"sourceId":9,"time":215,"type":"song","wifi":0,"source":"list","mainsite":"1","mainsiteWeb":"1","content":"id=9"}}]"#
        );
        let body = weblog_body(play);
        assert_eq!(body["crypto"], "eapi");
        assert_eq!(body["domain"], WEBLOG_DOMAIN);
    }
}
