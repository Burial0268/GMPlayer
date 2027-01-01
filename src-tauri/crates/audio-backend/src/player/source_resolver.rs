//! Just-in-time playback source resolution.
//!
//! This is a deliberate *port of the frontend policy*, not a reimplementation
//! of the Netease API. All crypto (weapi/eapi/xeapi, anonymous_token, cookie
//! signing) lives elsewhere: either in the deployed NeteaseCloudMusicApi
//! service, or — when the user selects the in-process transport — in the
//! embedded protocol layer that the frontend is already using, reached here
//! through a callback (see `NcmCallHook`). From this module both look like
//! "ask for `/song/url/v1`, get JSON back".
//!
//! The only thing duplicated is the five-rule fallback policy in
//! `src/utils/AudioContext/resolveSongUrl.ts`:
//!
//! 1. quality level selection
//! 2. VIP pre-check (`fee == 1 || fee == 4`, and not cloud-uploaded) → UNM first
//! 3. trial-clip detection (`jd-musicrep-ts` in the URL) → treat as no URL
//! 4. UNM fallback when NCM yields nothing
//! 5. kuwo.cn → prefer `proxyUrl`
//!
//! The policy half (`plan_resolution`, `classify_ncm_url`, `pick_unm_url`) is
//! pure and unit-tested against the same cases as the TS implementation. Only
//! `resolve_blocking` performs I/O, and it runs on a blocking worker — never on
//! the player loop and never anywhere near an audio callback.
//!
//! Secrets discipline: the cookie is sent as a header, is never logged, and
//! never enters a persisted snapshot or an emitted event.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use crate::types::{NativeManifestEntry, NativeResolverConfig, TrackIdentity};

// ── In-process protocol layer hook ───────────────────────────────
//
// The embedded NCM protocol layer (`ncm-core`) lives in the host application,
// not here: this crate also compiles to `wasm32-unknown-unknown` for the web
// build, where a QuickJS isolate has no place. So the dependency is inverted —
// the app installs a callback and this module uses it when present.
//
// Signature mirrors `NcmCore::call`: `(endpoint, query_json) -> envelope_json`.

pub type NcmCallHook = Arc<dyn Fn(&str, &str) -> Result<String, String> + Send + Sync>;

static NCM_HOOK: OnceLock<NcmCallHook> = OnceLock::new();

/// Install the in-process protocol layer. Idempotent by construction — the
/// first installation wins and later ones are ignored, which is what we want
/// for something wired once at startup.
///
/// Returns whether this call was the one that installed it.
pub fn install_ncm_call_hook(hook: NcmCallHook) -> bool {
    NCM_HOOK.set(hook).is_ok()
}

/// Whether an in-process protocol layer is available.
pub fn has_ncm_call_hook() -> bool {
    NCM_HOOK.get().is_some()
}

/// The installed protocol layer, for other backend modules that need to reach
/// Netease without a live WebView (see `metadata_fetch`).
pub(super) fn ncm_call_hook() -> Option<&'static NcmCallHook> {
    NCM_HOOK.get()
}

/// Assumed lifetime of a resolved Netease CDN URL. Their links are typically
/// valid for ~20 minutes; we treat them as good for 10 with a safety margin so
/// a one-ahead source prepared now is still playable when the current track
/// ends. Expiry is advisory — a 403 at play time re-resolves regardless.
const ASSUMED_URL_TTL: Duration = Duration::from_secs(600);

/// Network budget per attempt. Kept tight: a hung resolve must not stall the
/// hand-off to the next track past the point where the current one ends.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const READ_TIMEOUT: Duration = Duration::from_secs(15);

/// Where a resolved URL came from. Mirrors the TS `source` field.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceOrigin {
    Ncm,
    Unm,
    LocalFile,
}

#[derive(Debug, Clone)]
pub struct ResolvedSource {
    pub identity: TrackIdentity,
    pub uri: String,
    pub origin: SourceOrigin,
    /// The content hash the resolver declared for `uri` (`song_url_v1`'s `md5`), which keys the
    /// audio cache. `None` for anything that declares none.
    pub md5: Option<String>,
    resolved_at: Instant,
    ttl: Option<Duration>,
}

impl ResolvedSource {
    pub fn local(identity: TrackIdentity, path: String) -> Self {
        Self {
            identity,
            uri: path,
            origin: SourceOrigin::LocalFile,
            md5: None,
            resolved_at: Instant::now(),
            // A path on disk does not expire.
            ttl: None,
        }
    }

    pub fn remote(identity: TrackIdentity, uri: String, origin: SourceOrigin) -> Self {
        Self {
            identity,
            uri,
            origin,
            md5: None,
            resolved_at: Instant::now(),
            ttl: Some(ASSUMED_URL_TTL),
        }
    }

    pub fn with_md5(mut self, md5: Option<String>) -> Self {
        self.md5 = md5;
        self
    }

    /// Whether this source is past its assumed lifetime and should be
    /// re-resolved before use.
    pub fn is_stale(&self) -> bool {
        match self.ttl {
            Some(ttl) => self.resolved_at.elapsed() >= ttl,
            None => false,
        }
    }
}

/// Classification of a resolve failure, used by the planner's bounded
/// skip/retry policy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResolveErrorKind {
    /// Network/5xx/timeout — worth one retry.
    Transient,
    /// 401/403 — credentials rejected.
    Auth,
    /// Resolved to nothing playable (region-locked, taken down, trial only).
    Unavailable,
    /// Local file is gone.
    LocalMissing,
    /// Resolver is not configured (no API base URL).
    NotConfigured,
}

#[derive(Debug, Clone)]
pub struct ResolveError {
    pub kind: ResolveErrorKind,
    /// Already redacted — safe to log and to send to the frontend.
    pub message: String,
}

impl ResolveError {
    fn new(kind: ResolveErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }

    pub fn is_retryable(&self) -> bool {
        self.kind == ResolveErrorKind::Transient
    }
}

impl std::fmt::Display for ResolveError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}: {}", self.kind, self.message)
    }
}

// ── Pure policy ──────────────────────────────────────────────────

/// What the resolver should try, in order. Mirrors the branch structure of
/// `resolveSongUrl` so the two stay comparable.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResolutionPlan {
    /// Local path: nothing to fetch.
    LocalPath,
    /// Normal path — NCM first, UNM as fallback when enabled.
    NcmThenUnm { unm_enabled: bool },
    /// VIP/paid pre-check hit: skip NCM entirely and go straight to UNM.
    UnmOnly,
}

/// Decide the resolution strategy for `entry`. Pure — no I/O, no allocation
/// beyond the returned enum.
pub fn plan_resolution(
    entry: &NativeManifestEntry,
    config: &NativeResolverConfig,
) -> ResolutionPlan {
    if matches!(entry.identity, TrackIdentity::Local { .. }) {
        return ResolutionPlan::LocalPath;
    }

    let unm_enabled = config.unm_enabled
        && config
            .unm_base_url
            .as_deref()
            .is_some_and(|base| !base.trim().is_empty());

    // VIP pre-check: fee=1 (VIP) or fee=4 (paid album), and not a
    // cloud-uploaded track (`pc` present bypasses the check).
    let vip_locked = matches!(entry.fee, Some(1) | Some(4)) && !entry.has_pc;
    if unm_enabled && vip_locked {
        return ResolutionPlan::UnmOnly;
    }

    ResolutionPlan::NcmThenUnm { unm_enabled }
}

/// Normalize and validate a URL returned by `/song/url/v1`. Returns `None`
/// when the response carries nothing playable — including the trial-clip case,
/// which reports a real URL that is only a preview.
pub fn classify_ncm_url(raw: Option<&str>) -> Option<String> {
    let raw = raw?.trim();
    if raw.is_empty() {
        return None;
    }
    let upgraded = upgrade_to_https(raw);
    // Trial/preview clip — the frontend nullifies these so UNM can take over.
    if upgraded.contains("jd-musicrep-ts") {
        return None;
    }
    Some(upgraded)
}

/// Apply the kuwo proxy rule to a UNM response.
pub fn pick_unm_url(url: Option<&str>, proxy_url: Option<&str>) -> Option<String> {
    let url = url?.trim();
    if url.is_empty() {
        return None;
    }
    let upgraded = upgrade_to_https(url);
    if upgraded.to_ascii_lowercase().contains("kuwo.cn") {
        if let Some(proxy) = proxy_url.map(str::trim).filter(|p| !p.is_empty()) {
            return Some(proxy.to_string());
        }
    }
    Some(upgraded)
}

fn upgrade_to_https(url: &str) -> String {
    match url.strip_prefix("http://") {
        Some(rest) => format!("https://{rest}"),
        None => url.to_string(),
    }
}

/// Join an API base with a path, tolerating a trailing slash on the base
/// (`VITE_MUSIC_API` carries one).
pub fn join_url(base: &str, path: &str) -> String {
    let base = base.trim().trim_end_matches('/');
    let path = path.trim_start_matches('/');
    format!("{base}/{path}")
}

/// Strip anything credential-shaped out of a string before it is logged or
/// emitted. Defence in depth: callers should not be putting cookies in error
/// text in the first place.
pub fn redact(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for part in text.split_whitespace() {
        let lower = part.to_ascii_lowercase();
        if lower.contains("music_u")
            || lower.contains("cookie")
            || lower.contains("csrf")
            || lower.contains("token")
        {
            out.push_str("[redacted]");
        } else {
            out.push_str(part);
        }
        out.push(' ');
    }
    out.trim_end().to_string()
}

// ── I/O ──────────────────────────────────────────────────────────

/// Resolve `entry` to a playable source. Blocking; call from
/// `spawn_blocking`, never from the player loop.
pub fn resolve_blocking(
    entry: &NativeManifestEntry,
    config: &NativeResolverConfig,
) -> Result<ResolvedSource, ResolveError> {
    match plan_resolution(entry, config) {
        ResolutionPlan::LocalPath => {
            let TrackIdentity::Local { path } = &entry.identity else {
                return Err(ResolveError::new(
                    ResolveErrorKind::Unavailable,
                    "local plan for a non-local identity",
                ));
            };
            if !crate::source::local_exists(path) {
                return Err(ResolveError::new(
                    ResolveErrorKind::LocalMissing,
                    "local file no longer exists",
                ));
            }
            Ok(ResolvedSource::local(entry.identity.clone(), path.clone()))
        }
        ResolutionPlan::UnmOnly => resolve_via_unm(entry, config).map_err(|mut err| {
            err.message = format!("UNM: {}", err.message);
            err
        }),
        ResolutionPlan::NcmThenUnm { unm_enabled } => {
            let ncm_result = resolve_via_ncm(entry, config);
            match ncm_result {
                Ok(source) => Ok(source),
                Err(err) => {
                    // Auth failures are not something UNM can fix, but an
                    // unavailable/trial track is exactly what it is for.
                    if unm_enabled && err.kind != ResolveErrorKind::NotConfigured {
                        resolve_via_unm(entry, config).map_err(|unm_err| {
                            // Report the more actionable kind, but both reasons:
                            // otherwise a UNM timeout hides why NCM fell through.
                            let message = format!("NCM: {}; UNM: {}", err.message, unm_err.message);
                            let kind = if err.kind == ResolveErrorKind::Auth {
                                err.kind
                            } else {
                                unm_err.kind
                            };
                            ResolveError::new(kind, message)
                        })
                    } else {
                        Err(err)
                    }
                }
            }
        }
    }
}

/// HTTP agent for resolver traffic, built per call.
///
/// A shared `ureq::Agent` — i.e. a live connection pool — was tried here and on
/// the download path in `decoder`, to save a DNS+TCP+TLS handshake per resolve.
/// It came back as tracks decoding to the *previous* track's length plus their
/// own: the signature of a pooled connection handing over a body that was not
/// fully drained, and for an MP3 with no Xing header symphonia estimates
/// duration from file size, so a concatenated body reads as a longer song
/// instead of failing. Both were reverted together; do not reintroduce one
/// without the other, and not without first proving the drain behaviour.
///
/// The pooling that *did* stay is `ncm-core`'s reqwest client, which is a
/// different stack, was already pooling before, and only had its idle window
/// widened.
pub(super) fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(CONNECT_TIMEOUT)
        .timeout_read(READ_TIMEOUT)
        .build()
}

fn resolve_via_ncm(
    entry: &NativeManifestEntry,
    config: &NativeResolverConfig,
) -> Result<ResolvedSource, ResolveError> {
    let Some(song_id) = entry.identity.netease_id() else {
        return Err(ResolveError::new(
            ResolveErrorKind::Unavailable,
            "identity is not a netease track",
        ));
    };
    let level = config.level.as_deref().unwrap_or("exhigh");

    // Honour the same transport the frontend picked. Playback resolving through
    // the deployed API while the UI talks in-process (or the reverse) would
    // mean two different sessions, two different source IPs, and one of them
    // silently not benefiting from the change.
    let parsed = call_ncm(
        config,
        "song_url_v1",
        serde_json::json!({ "id": song_id, "level": level }),
    )?;

    let first = parsed.get("data").and_then(|data| data.get(0));
    let raw_url = first
        .and_then(|first| first.get("url"))
        .and_then(|url| url.as_str());
    let md5 = first
        .and_then(|first| first.get("md5"))
        .and_then(|md5| md5.as_str())
        .map(str::to_string);

    match classify_ncm_url(raw_url) {
        Some(url) => Ok(
            ResolvedSource::remote(entry.identity.clone(), url, SourceOrigin::Ncm).with_md5(md5),
        ),
        None => Err(ResolveError::new(
            ResolveErrorKind::Unavailable,
            "NCM returned no playable URL",
        )),
    }
}

fn resolve_via_unm(
    entry: &NativeManifestEntry,
    config: &NativeResolverConfig,
) -> Result<ResolvedSource, ResolveError> {
    if !config.unm_enabled {
        return Err(ResolveError::new(
            ResolveErrorKind::NotConfigured,
            "UNM fallback is disabled",
        ));
    }
    let Some(base) = config
        .unm_base_url
        .as_deref()
        .map(str::trim)
        .filter(|base| !base.is_empty())
    else {
        return Err(ResolveError::new(
            ResolveErrorKind::NotConfigured,
            "no UNM base URL configured",
        ));
    };
    let Some(song_id) = entry.identity.netease_id() else {
        return Err(ResolveError::new(
            ResolveErrorKind::Unavailable,
            "identity is not a netease track",
        ));
    };

    let url = join_url(base, "match");
    let request = agent()
        .get(&url)
        .query("id", song_id)
        .query("server", "qq,pyncmd");

    let body = read_response(request, false)?;
    let parsed: serde_json::Value = serde_json::from_str(&body)
        .map_err(|_| ResolveError::new(ResolveErrorKind::Transient, "malformed UNM JSON"))?;

    let code_ok = parsed
        .get("code")
        .and_then(|code| code.as_i64())
        .is_some_and(|code| code == 200);
    if !code_ok {
        return Err(ResolveError::new(
            ResolveErrorKind::Unavailable,
            "UNM reported no match",
        ));
    }

    let data = parsed.get("data");
    let candidate = data.and_then(|d| d.get("url")).and_then(|u| u.as_str());
    let proxy = data
        .and_then(|d| d.get("proxyUrl"))
        .and_then(|u| u.as_str());

    match pick_unm_url(candidate, proxy) {
        Some(url) => Ok(ResolvedSource::remote(
            entry.identity.clone(),
            url,
            SourceOrigin::Unm,
        )),
        None => Err(ResolveError::new(
            ResolveErrorKind::Unavailable,
            "UNM returned no playable URL",
        )),
    }
}

/// A request to the deployed API, as the client the frontend named
/// (`ncm_remote_identity`). The server takes `ua` and `crypto` from the query
/// and the cookie from the header; unlike a browser, this can set the header,
/// so the cookie stays out of the URL.
pub(super) fn deployed(request: ureq::Request, config: &NativeResolverConfig) -> ureq::Request {
    let request = request.set("X-Requested-With", "XMLHttpRequest");
    let Some(identity) = &config.ncm_remote_identity else {
        return match trimmed(config.cookie.as_deref()) {
            Some(cookie) => request.set("Cookie", cookie),
            None => request,
        };
    };
    request
        .query("ua", &identity.ua)
        .query("crypto", &identity.crypto)
        .set("Cookie", &identity.cookie)
}

/// One NCM endpoint on the transport the page chose. Blocking; never on the audio loop.
pub fn call_ncm(
    config: &NativeResolverConfig,
    endpoint: &str,
    query: serde_json::Value,
) -> Result<serde_json::Value, ResolveError> {
    call_ncm_with_hook(config, endpoint, query, ncm_call_hook())
}

fn call_ncm_with_hook(
    config: &NativeResolverConfig,
    endpoint: &str,
    mut query: serde_json::Value,
    hook: Option<&NcmCallHook>,
) -> Result<serde_json::Value, ResolveError> {
    if let (true, Some(hook)) = (config.use_local_ncm, hook) {
        if let Some(cookie) = trimmed(config.cookie.as_deref()) {
            query["cookie"] = cookie.into();
        }
        let envelope = hook(local_protocol_endpoint(endpoint), &query.to_string())
            .map_err(|err| ResolveError::new(ResolveErrorKind::Transient, redact(&err)))?;
        let mut envelope: serde_json::Value = serde_json::from_str(&envelope).map_err(|_| {
            ResolveError::new(ResolveErrorKind::Transient, "malformed NCM envelope")
        })?;
        // Upstream promotes room expiry to an HTTP rejection. Keep its
        // explicit business code distinct from timeouts and auth failures.
        if envelope["ok"].as_bool() != Some(true)
            && !(is_multi_room_read(endpoint, &query)
                && envelope["status"] == 488
                && envelope["body"]["code"] == 488)
        {
            let status = envelope["status"].as_u64().unwrap_or(0);
            return Err(ResolveError::new(
                if matches!(status, 301 | 401 | 403) {
                    ResolveErrorKind::Auth
                } else {
                    ResolveErrorKind::Transient
                },
                format!("in-process NCM call returned status {status}"),
            ));
        }
        return envelope
            .get_mut("body")
            .map(serde_json::Value::take)
            .ok_or_else(|| {
                ResolveError::new(ResolveErrorKind::Transient, "NCM envelope has no body")
            });
    }
    call_deployed_body(config, endpoint, &query)
}

fn is_multi_room_read(endpoint: &str, query: &serde_json::Value) -> bool {
    endpoint == "api"
        && matches!(
            query["uri"].as_str(),
            Some(
                "/api/listen/together/multi/match/heartbeat"
                    | "/api/listen/together/multi/match/status/get"
            )
        )
}

/// The deployed API keeps these route names, while the embedded upstream
/// package exposes the same modules under its `radio_` names.
fn local_protocol_endpoint(endpoint: &str) -> &str {
    match endpoint {
        "personal_fm" => "radio_fm_personal",
        "fm_trash" => "radio_fm_trash",
        _ => endpoint,
    }
}

// A millisecond clock alone can repeat under rapid writes; each URL must be unique.
static LAST_REQUEST_TIMESTAMP: AtomicU64 = AtomicU64::new(0);
const REQUEST_TIMESTAMP_STRIDE: u64 = 2048;
const REQUEST_TIMESTAMP_NAMESPACE: u64 = REQUEST_TIMESTAMP_STRIDE - 1;

fn next_native_timestamp_after(last: u64, now_ms: u64) -> u64 {
    let native_floor = now_ms
        .saturating_mul(REQUEST_TIMESTAMP_STRIDE)
        .saturating_add(REQUEST_TIMESTAMP_NAMESPACE);
    last.max(native_floor.saturating_sub(REQUEST_TIMESTAMP_STRIDE))
        .saturating_add(REQUEST_TIMESTAMP_STRIDE)
}

fn request_timestamp() -> u64 {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    request_timestamp_at(now)
}

fn request_timestamp_at(now_ms: u64) -> u64 {
    // The renderer has a separate counter and also calls these routes while it
    // is awake. Reserve the final residue for native requests so their cache
    // busting URLs cannot collide with a renderer request from the same ms.
    loop {
        let last = LAST_REQUEST_TIMESTAMP.load(Ordering::Relaxed);
        let next = next_native_timestamp_after(last, now_ms);
        if LAST_REQUEST_TIMESTAMP
            .compare_exchange_weak(last, next, Ordering::Relaxed, Ordering::Relaxed)
            .is_ok()
        {
            return next;
        }
    }
}

fn endpoint_route(endpoint: &str) -> String {
    match endpoint {
        "personal_fm" | "fm_trash" | "daily_signin" => endpoint.to_string(),
        _ => endpoint.replace('_', "/"),
    }
}

/// One endpoint of the deployed API (upstream's route: the name with `/` for `_`), answering
/// its body. For in-process glue on the `remote` transport. The `timestamp` is not optional:
/// the server caches every answer for two minutes keyed on URL and cookies alone, method and
/// body aside, so a repeated write would otherwise be answered without reaching Netease.
pub fn call_deployed(
    config: &NativeResolverConfig,
    endpoint: &str,
    query: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    call_deployed_body(config, endpoint, query).map_err(|err| err.to_string())
}

fn call_deployed_body(
    config: &NativeResolverConfig,
    endpoint: &str,
    query: &serde_json::Value,
) -> Result<serde_json::Value, ResolveError> {
    let base = trimmed(config.ncm_base_url.as_deref()).ok_or_else(|| {
        ResolveError::new(ResolveErrorKind::NotConfigured, "no NCM API configured")
    })?;
    let mut request = agent()
        .get(&join_url(base, &endpoint_route(endpoint)))
        .query("timestamp", &request_timestamp().to_string());
    for (key, value) in query.as_object().into_iter().flatten() {
        // deployed() already supplies the client's crypto. Repeating it turns
        // the generic API's option into an array on the upstream server.
        if key == "crypto" && config.ncm_remote_identity.is_some() {
            continue;
        }
        if value.is_null() {
            continue;
        }
        let value = value
            .as_str()
            .map_or_else(|| value.to_string(), str::to_string);
        request = request.query(key, &value);
    }
    let mut request = deployed(request, config);
    if endpoint == "scrobble_v1" {
        if let Some(cookie) = config
            .ncm_remote_identity
            .as_ref()
            .and_then(|id| id.ncbl_cookie.as_deref())
        {
            request = request.set("Cookie", cookie);
        }
    }
    let text = read_response(request, is_multi_room_read(endpoint, query))?;
    serde_json::from_str(&text)
        .map_err(|_| ResolveError::new(ResolveErrorKind::Transient, "malformed NCM response body"))
}

fn read_response(request: ureq::Request, allow_room_expiry: bool) -> Result<String, ResolveError> {
    let result = match request.call() {
        Err(ureq::Error::Status(488, response)) if allow_room_expiry => Ok(response),
        result => result,
    };
    match result {
        Ok(response) => response.into_string().map_err(|_| {
            ResolveError::new(ResolveErrorKind::Transient, "failed to read response body")
        }),
        Err(ureq::Error::Status(status, _)) => {
            let kind = match status {
                401 | 403 => ResolveErrorKind::Auth,
                404 | 410 => ResolveErrorKind::Unavailable,
                _ => ResolveErrorKind::Transient,
            };
            Err(ResolveError::new(kind, format!("HTTP {status}")))
        }
        // `ureq::Error::Transport` carries the URL, which for a signed CDN link
        // can embed a token — name only its kind.
        Err(ureq::Error::Transport(transport)) => Err(ResolveError::new(
            ResolveErrorKind::Transient,
            format!("transport error ({})", transport_kind(&transport)),
        )),
    }
}

/// `Debug` of the ureq kind, except that a read or connect timeout says so:
/// ureq files both under `Io`, which is what a slow UNM match looks like.
fn transport_kind(transport: &ureq::Transport) -> String {
    let timed_out = std::error::Error::source(transport)
        .and_then(|source| source.downcast_ref::<std::io::Error>())
        .is_some_and(|io| {
            matches!(
                io.kind(),
                std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
            )
        });
    if timed_out {
        "timeout".to_owned()
    } else {
        format!("{:?}", transport.kind())
    }
}

// ── Account writes ───────────────────────────────────────────────

/// Add or remove the track from 我喜欢的音乐 (`/like`).
///
/// Lives here rather than in the frontend because the notification's heart has
/// to work with no WebView alive — the same reason the transport buttons are
/// wired into Rust. It reuses the resolver's transport choice for the reason
/// spelled out in `resolve_via_ncm`: playing through one session and writing
/// through another means two source IPs for one user action, and Netease's risk
/// control is entitled to notice.
///
/// Blocking: call it from `spawn_blocking`.
pub(super) fn set_favourite(
    song_id: &str,
    like: bool,
    config: &NativeResolverConfig,
) -> Result<(), String> {
    let body = call_ncm(config, "like", favourite_query(song_id, like))
        .map_err(|err| redact(&err.message))?;
    validate_favourite_body(&body)
}

fn validate_favourite_body(body: &serde_json::Value) -> Result<(), String> {
    // Only an explicit upstream verdict confirms an account write.
    match body.get("code").and_then(|code| code.as_i64()) {
        Some(200) => Ok(()),
        // 301 is "not logged in", which is the one worth naming: it is what the
        // user sees when their cookie expired while the app sat in the tray.
        Some(301) => Err("not logged in".into()),
        Some(code) => Err(format!("netease returned code {code}")),
        None => Err("like response has no valid code".into()),
    }
}

/// Query for the `like` endpoint.
///
/// `like` is spelled as a **string**, never as a JSON boolean, and that is
/// load-bearing. The endpoint module normalises it with `query.like != "false"`,
/// and JavaScript's `!=` coerces both sides to numbers — `Number(false)` is `0`,
/// `Number("false")` is `NaN`, so `false != "false"` is *true*. A boolean unlike
/// therefore reaches Netease as a **like**: the account keeps the track, the
/// response is a perfectly ordinary `code: 200`, and nothing on this side can
/// tell that the write did the opposite of what was asked. The symptom is a
/// heart that empties optimistically and is filled again by the next likelist
/// fetch — i.e. a button that appears to do nothing.
///
/// The deployed API is reached over a query string, where `"true"`/`"false"` is
/// the only representation there is, which is why this only ever bit the
/// in-process transport — the default one.
fn favourite_query(song_id: &str, like: bool) -> serde_json::Value {
    serde_json::json!({
        "id": song_id,
        "like": if like { "true" } else { "false" },
    })
}

/// Fetch a new recommendation batch; never a cacheable metadata lookup.
pub(super) fn fetch_personal_fm(
    config: &NativeResolverConfig,
) -> Result<Vec<serde_json::Value>, ResolveError> {
    let body = personal_fm_body("personal_fm", None, config)?;
    body.get("data")
        .and_then(|v| v.as_array())
        .cloned()
        .ok_or_else(|| {
            ResolveError::new(ResolveErrorKind::Transient, "FM response has no data array")
        })
}

pub(super) fn trash_personal_fm(
    id: &str,
    config: &NativeResolverConfig,
) -> Result<(), ResolveError> {
    personal_fm_body("fm_trash", Some(id), config).map(|_| ())
}

fn personal_fm_body(
    endpoint: &str,
    id: Option<&str>,
    config: &NativeResolverConfig,
) -> Result<serde_json::Value, ResolveError> {
    let mut query = serde_json::json!({});
    if let Some(id) = id {
        query["id"] = id.into();
    }
    validate_fm_body(call_ncm(config, endpoint, query)?)
}

fn validate_fm_body(body: serde_json::Value) -> Result<serde_json::Value, ResolveError> {
    match body.get("code").and_then(|v| v.as_u64()) {
        Some(200) => Ok(body),
        code => Err(ResolveError::new(
            if matches!(code, Some(301 | 401 | 403)) {
                ResolveErrorKind::Auth
            } else {
                ResolveErrorKind::Transient
            },
            format!("FM request rejected: code={code:?}"),
        )),
    }
}

/// Non-empty, whitespace-trimmed view of an optional config string.
fn trimmed(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|text| !text.is_empty())
}

/// Fetch the signed-in account's liked track ids (`/likelist`).
///
/// The backend needs this to answer "is the playing track liked" on its own. The
/// notification's heart is drawn while the WebView is dead — the only time the
/// notification is the user's only UI — so a state that only the frontend can
/// supply is a state that is missing exactly when it matters.
///
/// Blocking: call it from `spawn_blocking`.
pub(super) fn fetch_likelist(config: &NativeResolverConfig) -> Result<Vec<String>, String> {
    let Some(uid) = trimmed(config.user_id.as_deref()) else {
        // Signed out. Not an error — there is simply no list.
        return Ok(Vec::new());
    };

    let body = call_ncm(config, "likelist", serde_json::json!({ "uid": uid }))
        .map_err(|err| redact(&err.message))?;
    let ids = body
        .get("ids")
        .and_then(|ids| ids.as_array())
        .ok_or_else(|| "likelist response has no ids".to_string())?;

    // Ids arrive as JSON numbers; keep them as strings so they compare directly
    // against `TrackIdentity::netease_id` without a lossy round trip through f64.
    Ok(ids
        .iter()
        .filter_map(|id| {
            id.as_i64()
                .map(|n| n.to_string())
                .or_else(|| id.as_str().map(str::to_string))
        })
        .collect())
}

/// Whether a `/likelist` body claims `id` is liked.
///
/// Split out so the shape handling is testable without a network. Ids are kept
/// as strings deliberately: `TrackIdentity::netease_id` is a string, and routing
/// a Netease id through `f64` would silently corrupt anything past 2^53.
#[cfg(test)]
fn likelist_contains(body: &str, id: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|parsed| parsed.get("ids").and_then(|ids| ids.as_array()).cloned())
        .is_some_and(|ids| {
            ids.iter().any(|entry| {
                entry
                    .as_i64()
                    .map(|n| n.to_string())
                    .or_else(|| entry.as_str().map(str::to_string))
                    .is_some_and(|entry| entry == id)
            })
        })
}

#[cfg(test)]
pub(super) use tests::serve_ncm;

#[cfg(test)]
mod tests {
    use super::*;

    fn netease_entry(fee: Option<i64>, has_pc: bool) -> NativeManifestEntry {
        NativeManifestEntry {
            identity: TrackIdentity::Netease { id: "123".into() },
            playlist_index: 0,
            title: None,
            artist: None,
            album: None,
            artwork_url: None,
            duration_ms: None,
            fee,
            has_pc,
            source_id: None,
        }
    }

    fn config(unm_enabled: bool) -> NativeResolverConfig {
        NativeResolverConfig {
            ncm_base_url: Some("https://ncm.example.com/".into()),
            unm_base_url: Some("https://unm.example.com/".into()),
            unm_enabled,
            cookie: Some("MUSIC_U=secret".into()),
            user_id: Some("42".into()),
            level: Some("exhigh".into()),
            // The policy tests cover transport-independent behaviour; the
            // remote path is the one with a base URL to point at.
            use_local_ncm: false,
            ncm_remote_identity: None,
        }
    }

    #[test]
    fn deployed_cache_timestamps_are_monotonic_and_separate_from_renderer_values() {
        let now_ms = 1_800_000_000_000;
        let first = next_native_timestamp_after(0, now_ms);
        let second = next_native_timestamp_after(first, now_ms);
        assert_eq!(
            first % REQUEST_TIMESTAMP_STRIDE,
            REQUEST_TIMESTAMP_NAMESPACE
        );
        assert_eq!(second - first, REQUEST_TIMESTAMP_STRIDE);

        for renderer_ms in [now_ms, now_ms + 1] {
            for renderer_namespace in (0..REQUEST_TIMESTAMP_STRIDE - 1).step_by(2) {
                let renderer = renderer_ms * REQUEST_TIMESTAMP_STRIDE + renderer_namespace;
                assert_ne!(renderer, first);
                assert_ne!(renderer, second);
            }
        }
    }

    // ── Deployed API identity ────────────────────────────────────

    /// The named client reaches the server: `ua` and `crypto` in the query,
    /// where the server reads them, and the cookie in the header, never the URL.
    /// Without one the request keeps the session cookie and the server's defaults.
    #[test]
    fn a_deployed_request_carries_the_named_client() {
        let mut cfg = config(false);
        let bare = deployed(agent().get("https://ncm.example.com/like"), &cfg);
        assert_eq!(bare.header("Cookie"), Some("MUSIC_U=secret"));
        assert!(bare.request_url().unwrap().query_pairs().is_empty());

        cfg.ncm_remote_identity = Some(crate::types::NcmRemoteIdentity {
            cookie: "MUSIC_U=secret; os=pc".into(),
            ua: "NeteaseMusicDesktop/3.1.35".into(),
            crypto: "eapi".into(),
            ncbl_cookie: None,
        });
        let named = deployed(agent().get("https://ncm.example.com/like"), &cfg);
        assert_eq!(named.header("Cookie"), Some("MUSIC_U=secret; os=pc"));
        assert_eq!(named.header("X-Requested-With"), Some("XMLHttpRequest"));
        let url = named.request_url().unwrap();
        assert_eq!(
            url.query_pairs(),
            vec![("ua", "NeteaseMusicDesktop/3.1.35"), ("crypto", "eapi")]
        );
        assert!(!url.as_url().as_str().contains("MUSIC_U"));
    }

    #[test]
    fn a_deployed_report_uses_the_endpoint_route_and_bypasses_the_server_cache() {
        use std::io::{BufRead, BufReader, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut cfg = config(false);
        cfg.ncm_base_url = Some(format!("http://{}", listener.local_addr().unwrap()));
        cfg.ncm_remote_identity = Some(crate::types::NcmRemoteIdentity {
            cookie: "MUSIC_U=secret; os=pc; appver=3.1.35.205293".into(),
            ua: "NeteaseMusicDesktop/3.1.35".into(),
            crypto: "eapi".into(),
            ncbl_cookie: Some("MUSIC_U=secret; os=pc; appver=3.1.35; versioncode=205293".into()),
        });
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut reader = BufReader::new(&stream);
            let mut headers = String::new();
            loop {
                let mut line = String::new();
                assert!(reader.read_line(&mut line).unwrap() > 0);
                headers.push_str(&line);
                if line == "\r\n" {
                    break;
                }
            }
            let body = r#"{"code":200}"#;
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
            headers
        });
        let body = call_deployed(
            &cfg,
            "scrobble_v1",
            &serde_json::json!({ "id": 42, "time": 215, "total": 215, "level": null }),
        )
        .unwrap();
        assert_eq!(body["code"], 200);
        let headers = server.join().unwrap();
        let target = headers
            .lines()
            .next()
            .unwrap()
            .split_whitespace()
            .nth(1)
            .unwrap();
        let url = agent()
            .get(&format!("http://localhost{target}"))
            .request_url()
            .unwrap();
        assert_eq!(url.as_url().path(), "/scrobble/v1");
        let query: std::collections::HashMap<_, _> = url.query_pairs().into_iter().collect();
        assert!(query["timestamp"].parse::<u128>().unwrap() > 0);
        assert_eq!(query["id"], "42");
        assert_eq!(query["time"], "215");
        assert_eq!(query["total"], "215");
        assert!(!query.contains_key("level"));
        assert_eq!(query["ua"], "NeteaseMusicDesktop/3.1.35");
        assert_eq!(query["crypto"], "eapi");
        assert!(!target.contains("MUSIC_U"));
        assert!(
            headers
                .to_ascii_lowercase()
                .contains("cookie: music_u=secret; os=pc; appver=3.1.35; versioncode=205293\r\n")
        );
    }

    pub(crate) fn serve_ncm(
        count: usize,
        respond: impl FnMut(&str) -> String + Send + 'static,
    ) -> (NativeResolverConfig, std::thread::JoinHandle<Vec<String>>) {
        serve_ncm_status(count, 200, respond)
    }

    fn serve_ncm_status(
        count: usize,
        status: u16,
        mut respond: impl FnMut(&str) -> String + Send + 'static,
    ) -> (NativeResolverConfig, std::thread::JoinHandle<Vec<String>>) {
        use std::io::{BufRead, BufReader, Write};
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut cfg = config(false);
        cfg.ncm_base_url = Some(format!("http://{}", listener.local_addr().unwrap()));
        let server = std::thread::spawn(move || {
            let mut targets = Vec::new();
            for _ in 0..count {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut reader = BufReader::new(&stream);
                let mut first = String::new();
                reader.read_line(&mut first).unwrap();
                let target = first.split_whitespace().nth(1).unwrap().to_string();
                loop {
                    let mut line = String::new();
                    assert!(reader.read_line(&mut line).unwrap() > 0);
                    if line == "\r\n" {
                        break;
                    }
                }
                let body = respond(&target);
                write!(
                    stream,
                    "HTTP/1.1 {status} Reply\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
                targets.push(target);
            }
            targets
        });
        (cfg, server)
    }

    #[test]
    fn consecutive_room_reads_bypass_the_deployed_cache_and_keep_the_room_id() {
        let (cfg, server) = serve_ncm(2, |_| {
            r#"{"code":200,"data":{"playCommand":{"targetSongId":"42"},"playlist":{"displayList":{"result":[42]}}}}"#.into()
        });
        for _ in 0..2 {
            let body = call_ncm(
                &cfg,
                "listentogether_sync_playlist_get",
                serde_json::json!({"roomId": "room+42"}),
            )
            .unwrap();
            assert_eq!(body["data"]["playCommand"]["targetSongId"], "42");
        }
        let requests = server.join().unwrap();
        assert_ne!(requests[0], requests[1]);
        for path in requests {
            assert!(path.starts_with("/listentogether/sync/playlist/get?"));
            assert!(
                path.contains("roomId=room%2B42") && path.contains("timestamp="),
                "{path}"
            );
        }
    }

    #[test]
    fn multi_room_reads_preserve_room_expiry_as_a_business_reply() {
        let mut cfg = config(false);
        cfg.use_local_ncm = true;
        let expired: NcmCallHook =
            Arc::new(|_, _| Ok(r#"{"ok":false,"status":488,"body":{"code":488}}"#.into()));
        let query = serde_json::json!({
            "crypto":"eapi", "uri":"/api/listen/together/multi/match/heartbeat",
            "data":{"roomId":"room+42"}
        });
        let body = call_ncm_with_hook(&cfg, "api", query.clone(), Some(&expired)).unwrap();
        assert_eq!(body["code"], 488);
        assert!(call_ncm_with_hook(&cfg, "like", query.clone(), Some(&expired)).is_err());
        let (mut cfg, server) = serve_ncm_status(1, 488, |_| r#"{"code":488}"#.into());
        cfg.ncm_remote_identity = Some(crate::types::NcmRemoteIdentity {
            cookie: "os=pc".into(),
            ua: "NeteaseMusicDesktop/3.1.35".into(),
            crypto: "eapi".into(),
            ncbl_cookie: None,
        });
        assert_eq!(call_ncm(&cfg, "api", query).unwrap()["code"], 488);
        let request = &server.join().unwrap()[0];
        assert!(request.starts_with("/api?timestamp="), "{request}");
        assert!(request.contains("data=%7B%22roomId%22%3A%22room%2B42%22%7D"), "{request}");
        assert_eq!(request.matches("crypto=eapi").count(), 1, "{request}");
    }

    #[test]
    fn an_account_write_needs_an_explicit_success_body() {
        let bodies = [
            "<html>gateway error</html>",
            "{}",
            r#"{"data":{"code":301}}"#,
            r#"{"code":301}"#,
            r#"{"code":500}"#,
            r#"{"code":200}"#,
        ];
        let mut answers = bodies.into_iter();
        let (cfg, server) = serve_ncm(bodies.len(), move |_| answers.next().unwrap().into());
        let outcomes: Vec<_> = bodies
            .iter()
            .map(|_| set_favourite("42", true, &cfg))
            .collect();
        server.join().unwrap();
        for outcome in &outcomes[..outcomes.len() - 1] {
            assert!(outcome.is_err(), "{outcome:?}");
        }
        assert!(outcomes.last().unwrap().is_ok());
    }

    #[test]
    fn likes_and_likelists_never_reuse_a_deployed_response_cache_key() {
        let mut cache = std::collections::HashMap::new();
        let mut liked = false;
        let (cfg, server) = serve_ncm(7, move |target| {
            if let Some(body) = cache.get(target) {
                return String::clone(body);
            }
            let body = if target.starts_with("/like?") {
                liked = target.contains("like=true");
                serde_json::json!({"code":200})
            } else {
                assert!(target.starts_with("/likelist?"));
                serde_json::json!({"code":200,"ids":if liked { vec![42] } else { vec![] }})
            }
            .to_string();
            cache.insert(target.to_string(), body.clone());
            body
        });
        assert!(fetch_likelist(&cfg).unwrap().is_empty());
        for liked in [true, false, true] {
            set_favourite("42", liked, &cfg).unwrap();
            assert_eq!(
                fetch_likelist(&cfg).unwrap().contains(&"42".to_string()),
                liked
            );
        }
        let targets = server.join().unwrap();
        assert_eq!(
            targets
                .iter()
                .collect::<std::collections::HashSet<_>>()
                .len(),
            7
        );
        assert!(targets.iter().all(|target| target.contains("timestamp=")));
    }

    #[test]
    fn the_shared_call_uses_only_the_selected_transport() {
        let hook: NcmCallHook = Arc::new(|endpoint, query| {
            assert_eq!(endpoint, "song_detail");
            let query: serde_json::Value = serde_json::from_str(query).unwrap();
            assert_eq!(query["ids"], "42");
            assert_eq!(query["cookie"], "MUSIC_U=secret");
            Ok(r#"{"ok":true,"status":200,"body":{"code":200,"from":"local"}}"#.into())
        });
        let mut local = config(false);
        local.use_local_ncm = true;
        local.ncm_base_url = None;
        let body = call_ncm_with_hook(
            &local,
            "song_detail",
            serde_json::json!({"ids":"42"}),
            Some(&hook),
        )
        .unwrap();
        assert_eq!(body["from"], "local");
        let (remote, server) = serve_ncm(1, |_| r#"{"code":200,"from":"remote"}"#.into());
        let body = call_ncm_with_hook(
            &remote,
            "song_detail",
            serde_json::json!({"ids":"42"}),
            Some(&hook),
        )
        .unwrap();
        assert_eq!(body["from"], "remote");
        assert!(server.join().unwrap()[0].starts_with("/song/detail?"));
    }

    #[test]
    fn native_fm_routes_map_to_embedded_protocol_endpoint_names() {
        for (route, protocol_name, query) in [
            ("personal_fm", "radio_fm_personal", serde_json::json!({})),
            (
                "fm_trash",
                "radio_fm_trash",
                serde_json::json!({"id":"123"}),
            ),
        ] {
            let expected_name = protocol_name.to_owned();
            let expected_query = query.clone();
            let hook: NcmCallHook = Arc::new(move |endpoint, query| {
                assert_eq!(endpoint, expected_name);
                let query: serde_json::Value = serde_json::from_str(query).unwrap();
                for (key, value) in expected_query.as_object().unwrap() {
                    assert_eq!(&query[key], value);
                }
                assert_eq!(query["cookie"], "MUSIC_U=secret");
                Ok(r#"{"ok":true,"status":200,"body":{"code":200}}"#.into())
            });
            let mut cfg = config(false);
            cfg.use_local_ncm = true;

            call_ncm_with_hook(&cfg, route, query, Some(&hook)).unwrap();
        }
    }

    #[test]
    fn shared_calls_preserve_auth_errors_and_special_upstream_routes() {
        let hook: NcmCallHook =
            Arc::new(|_, _| Ok(r#"{"ok":false,"status":301,"body":{"code":301}}"#.into()));
        let mut cfg = config(false);
        cfg.use_local_ncm = true;
        let err = call_ncm_with_hook(&cfg, "like", serde_json::json!({}), Some(&hook)).unwrap_err();
        assert_eq!(err.kind, ResolveErrorKind::Auth);
        for endpoint in ["personal_fm", "fm_trash", "daily_signin"] {
            assert_eq!(endpoint_route(endpoint), endpoint);
        }
        assert_eq!(endpoint_route("song_url_v1"), "song/url/v1");
        assert_eq!(endpoint_route("listentogether_end"), "listentogether/end");
    }

    // ── Like list ────────────────────────────────────────────────

    /// Netease ids exceed 2^53, so the parse must never route them through a
    /// float. `serde_json` would happily hand back `1.9e18` for an `as_f64`, and
    /// the id would come back off by a few — matching nothing, so the heart would
    /// read empty for exactly the tracks with the largest ids.
    #[test]
    fn likelist_ids_survive_being_larger_than_a_float_can_hold() {
        let big = "1234567890123456789";
        let body = format!(r#"{{"ids":[{big},2001]}}"#);
        assert!(likelist_contains(&body, big));
        assert!(likelist_contains(&body, "2001"));
        assert!(!likelist_contains(&body, "1234567890123456788"));
    }

    /// The deployed API and the in-process layer have both been seen to answer
    /// with string ids; a heart must not depend on which.
    #[test]
    fn likelist_accepts_string_ids() {
        assert!(likelist_contains(r#"{"ids":["17","18"]}"#, "17"));
        assert!(!likelist_contains(r#"{"ids":["17"]}"#, "19"));
    }

    /// A malformed or empty answer means "not liked", never a crash and never a
    /// filled heart — one tap on a wrongly-filled heart *unlikes* a real track.
    #[test]
    fn a_broken_likelist_is_not_a_like() {
        for body in ["", "{", "null", "[]", r#"{"code":301}"#, r#"{"ids":null}"#] {
            assert!(
                !likelist_contains(body, "1"),
                "body {body:?} must not claim a like"
            );
        }
    }

    // ── Like / unlike ────────────────────────────────────────────

    /// `like` must reach the endpoint module as a string.
    ///
    /// The module normalises it with `query.like != "false"`, which coerces
    /// through numbers: `Number(false)` is `0` and `Number("false")` is `NaN`, so
    /// the boolean `false` compares *unequal* to `"false"` and an unlike is
    /// rewritten into a like. Netease then answers `200`, so the only visible
    /// symptom is a heart that comes back filled — the press looked dead.
    #[test]
    fn an_unlike_is_spelled_the_way_the_endpoint_reads_it() {
        let parsed = favourite_query("1234", false);
        assert_eq!(parsed["like"], serde_json::json!("false"));
        assert_eq!(parsed["id"], serde_json::json!("1234"));
        assert!(
            parsed.get("cookie").is_none(),
            "credentials belong to the transport"
        );

        let parsed = favourite_query("1234", true);
        assert_eq!(parsed["like"], serde_json::json!("true"));
        // A blank cookie is omitted rather than sent empty: the endpoint reads it
        // as an object, and an empty one is not the same as none.
        assert!(parsed.get("cookie").is_none());
    }

    /// Whitespace-only credentials are not credentials.
    #[test]
    fn a_blank_cookie_is_not_attached() {
        let mut cfg = config(false);
        cfg.use_local_ncm = true;
        cfg.cookie = Some("   ".into());
        let hook: NcmCallHook = Arc::new(|_, query| {
            let parsed: serde_json::Value = serde_json::from_str(query).unwrap();
            assert!(parsed.get("cookie").is_none());
            Ok(r#"{"ok":true,"status":200,"body":{"code":200}}"#.into())
        });
        call_ncm_with_hook(&cfg, "like", favourite_query("1", true), Some(&hook)).unwrap();
    }

    // ── Rule 2: VIP pre-check ────────────────────────────────────

    #[test]
    fn vip_and_paid_album_go_straight_to_unm() {
        for fee in [1, 4] {
            assert_eq!(
                plan_resolution(&netease_entry(Some(fee), false), &config(true)),
                ResolutionPlan::UnmOnly,
                "fee={fee} must skip NCM"
            );
        }
    }

    #[test]
    fn cloud_uploaded_tracks_bypass_the_vip_precheck() {
        assert_eq!(
            plan_resolution(&netease_entry(Some(1), true), &config(true)),
            ResolutionPlan::NcmThenUnm { unm_enabled: true },
            "a `pc` track is playable through NCM even when fee=1"
        );
    }

    #[test]
    fn free_tracks_use_the_normal_path() {
        assert_eq!(
            plan_resolution(&netease_entry(Some(0), false), &config(true)),
            ResolutionPlan::NcmThenUnm { unm_enabled: true }
        );
        assert_eq!(
            plan_resolution(&netease_entry(None, false), &config(true)),
            ResolutionPlan::NcmThenUnm { unm_enabled: true }
        );
    }

    #[test]
    fn vip_precheck_is_skipped_when_unm_is_unavailable() {
        // Disabled by setting...
        assert_eq!(
            plan_resolution(&netease_entry(Some(1), false), &config(false)),
            ResolutionPlan::NcmThenUnm { unm_enabled: false },
            "without UNM there is nothing to pre-empt NCM with"
        );

        // ...and by having no endpoint at all.
        let mut cfg = config(true);
        cfg.unm_base_url = Some("   ".into());
        assert_eq!(
            plan_resolution(&netease_entry(Some(1), false), &cfg),
            ResolutionPlan::NcmThenUnm { unm_enabled: false }
        );
    }

    #[test]
    fn local_identities_never_hit_the_network() {
        let entry = NativeManifestEntry {
            identity: TrackIdentity::Local {
                path: "/music/a.flac".into(),
            },
            playlist_index: 3,
            title: None,
            artist: None,
            album: None,
            artwork_url: None,
            duration_ms: None,
            fee: Some(1),
            has_pc: false,
            source_id: None,
        };
        assert_eq!(
            plan_resolution(&entry, &config(true)),
            ResolutionPlan::LocalPath
        );
    }

    // ── Rule 3: trial-clip detection ─────────────────────────────

    #[test]
    fn trial_clips_are_treated_as_no_url() {
        assert_eq!(
            classify_ncm_url(Some("https://m8.music.126.net/jd-musicrep-ts/abc.mp3")),
            None,
            "a preview clip must fall through to UNM"
        );
    }

    #[test]
    fn ncm_urls_are_upgraded_to_https() {
        assert_eq!(
            classify_ncm_url(Some("http://m8.music.126.net/x/abc.mp3")).as_deref(),
            Some("https://m8.music.126.net/x/abc.mp3")
        );
    }

    #[test]
    fn empty_and_missing_ncm_urls_are_rejected() {
        assert_eq!(classify_ncm_url(None), None);
        assert_eq!(classify_ncm_url(Some("")), None);
        assert_eq!(classify_ncm_url(Some("   ")), None);
    }

    #[test]
    fn https_urls_are_left_alone() {
        assert_eq!(
            classify_ncm_url(Some("https://cdn.example.com/a.flac")).as_deref(),
            Some("https://cdn.example.com/a.flac")
        );
    }

    // ── Rule 5: kuwo proxy ───────────────────────────────────────

    #[test]
    fn kuwo_urls_prefer_the_proxy() {
        assert_eq!(
            pick_unm_url(
                Some("http://sycdn.kuwo.cn/song.mp3"),
                Some("https://proxy.example.com/song.mp3")
            )
            .as_deref(),
            Some("https://proxy.example.com/song.mp3")
        );
    }

    #[test]
    fn kuwo_without_a_proxy_still_returns_the_direct_url() {
        assert_eq!(
            pick_unm_url(Some("http://sycdn.kuwo.cn/song.mp3"), None).as_deref(),
            Some("https://sycdn.kuwo.cn/song.mp3")
        );
        assert_eq!(
            pick_unm_url(Some("http://sycdn.kuwo.cn/song.mp3"), Some("  ")).as_deref(),
            Some("https://sycdn.kuwo.cn/song.mp3"),
            "a blank proxy must not win over the real URL"
        );
    }

    #[test]
    fn non_kuwo_urls_ignore_the_proxy() {
        assert_eq!(
            pick_unm_url(
                Some("https://cdn.qq.com/song.mp3"),
                Some("https://proxy.example.com/song.mp3")
            )
            .as_deref(),
            Some("https://cdn.qq.com/song.mp3")
        );
    }

    #[test]
    fn unm_url_matching_is_case_insensitive() {
        assert_eq!(
            pick_unm_url(
                Some("https://SYCDN.KUWO.CN/song.mp3"),
                Some("https://proxy.example.com/song.mp3")
            )
            .as_deref(),
            Some("https://proxy.example.com/song.mp3")
        );
    }

    // ── URL joining ──────────────────────────────────────────────

    #[test]
    fn join_url_tolerates_trailing_and_leading_slashes() {
        for base in [
            "https://api.example.com",
            "https://api.example.com/",
            "  https://api.example.com/  ",
        ] {
            assert_eq!(
                join_url(base, "song/url/v1"),
                "https://api.example.com/song/url/v1",
                "base={base:?}"
            );
        }
        assert_eq!(
            join_url("https://api.example.com/", "/match"),
            "https://api.example.com/match"
        );
    }

    // ── Expiry ───────────────────────────────────────────────────

    #[test]
    fn local_sources_never_go_stale() {
        let source = ResolvedSource::local(
            TrackIdentity::Local {
                path: "/a.flac".into(),
            },
            "/a.flac".into(),
        );
        assert!(!source.is_stale());
    }

    #[test]
    fn fresh_remote_sources_are_not_stale() {
        let source = ResolvedSource::remote(
            TrackIdentity::Netease { id: "1".into() },
            "https://cdn/x".into(),
            SourceOrigin::Ncm,
        );
        assert!(!source.is_stale());
    }

    // ── Secrets ──────────────────────────────────────────────────

    #[test]
    fn redact_removes_credential_shaped_tokens() {
        let redacted = redact("failed for MUSIC_U=abc123 with csrf=zzz");
        assert!(!redacted.contains("abc123"), "cookie value leaked");
        assert!(!redacted.contains("zzz"), "csrf value leaked");
        assert!(redacted.contains("[redacted]"));
    }

    #[test]
    fn resolver_config_usability_requires_a_base_url() {
        assert!(config(true).is_usable());

        let mut cfg = config(true);
        cfg.ncm_base_url = None;
        assert!(!cfg.is_usable());

        cfg.ncm_base_url = Some("  ".into());
        assert!(!cfg.is_usable());
    }

    #[test]
    fn error_retryability_matches_classification() {
        assert!(ResolveError::new(ResolveErrorKind::Transient, "x").is_retryable());
        for kind in [
            ResolveErrorKind::Auth,
            ResolveErrorKind::Unavailable,
            ResolveErrorKind::LocalMissing,
            ResolveErrorKind::NotConfigured,
        ] {
            assert!(
                !ResolveError::new(kind, "x").is_retryable(),
                "{kind:?} must not be retried"
            );
        }
    }
}
