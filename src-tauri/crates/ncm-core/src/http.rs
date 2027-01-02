//! HTTP transport for the protocol layer.
//!
//! Async on purpose. The JS side issues one request per endpoint call, and a
//! page load fans out a dozen of those; with a blocking client a single isolate
//! can only have one request in flight, so those calls serialize and the whole
//! point of removing the proxy hop is lost. Awaiting instead lets the isolate
//! run other jobs while a response is outstanding.
//!
//! `reqwest` rather than a standalone client because hyper/reqwest is already
//! linked into the app through `tauri-plugin-http` and `tauri` itself — this
//! adds no new stack.
//!
//! ## The standard API transport is HTTP/2, and used to be so by accident
//!
//! Both Netease hosts negotiate `h2`. That contradicts what this module used to
//! say, and the way it was wrong is worth keeping: this crate did not declare
//! reqwest's `http2` feature, so its client never offered `h2` in ALPN and was
//! handed back the only thing it asked for. `tauri-plugin-http` *does* declare
//! that feature on the same reqwest version, and Cargo unifies features across
//! a build — so the shipped app has been on HTTP/2 while `cargo test -p
//! ncm-core`, which builds this crate alone, measured HTTP/1.1. Every constant
//! below was tuned against a transport the app does not use.
//!
//! The feature is now declared here, so the two agree — and note the tree
//! carries *two* reqwests (0.12 here and under `tauri-plugin-http`, 0.13 under
//! `tauri-plugin-updater`). Different majors do not unify, so the inherited
//! `http2` was one dependency bump away from silently reverting this crate to
//! HTTP/1.1 with no build error and no failing test.
//! `tests/live_transport.rs` holds the measurements and asserts the negotiated
//! version, so it is a property of the wire rather than of the build graph.
//! The raw `node:http` adapter has a small HTTP/1.1 writer for upstream's
//! checktoken registration helper. It keeps header spelling/order, does not
//! advertise compression, and closes the socket after its single attempt.
//! That path does not change the standard API transport.
//!
//! The lesson worth more than the fix: a measurement that contradicts a
//! documented capability is far more likely to be measuring the *client*.
//! `openssl s_client -alpn h2,http/1.1 -connect music.163.com:443` answers it
//! in one line, independently of anything Rust is doing, and confirms `h2` on
//! both hosts.
//!
//! **Declaring the feature is the fix; h2 being faster is not the reason.** On
//! the path this was measured from, h1 was in fact the quicker of the two for a
//! burst — cold *and* warm (`tests/live_transport::burst_cost_cold_and_warm`,
//! 12 concurrent: 36 ms h1 vs 47 ms h2 warm on `music.163.com`, 49 vs 62 on
//! `interface3`). Cold that is expected, since twelve h1 connections handshake
//! concurrently and get an `initcwnd` each where h2 queues them behind one
//! handshake and one congestion window. Warm it is not, and the honest reading
//! is that these numbers are the local path's — a VPN or TUN-mode proxy relays
//! ALPN unchanged but owns every millisecond — so they are not evidence for
//! either protocol. What the change rests on instead:
//!
//! * **Reproducibility.** A crate whose wire protocol depends on what a sibling
//!   crate happens to enable cannot be measured, and every constant below was
//!   tuned against a transport the app does not run.
//! * **Connection reuse stopped being a compromise**, which is the real win, and
//!   it is a same-path *relative* comparison rather than an absolute — see
//!   [`POOL_IDLE_TIMEOUT`].
//! * **A dead connection got more expensive**, which is the real cost — see
//!   [`H2_KEEP_ALIVE_INTERVAL`].
//!
//! HTTP/3 is not on offer, despite a header that reads like it is.
//! `interface3.music.163.com` intermittently answers
//! `alt-svc: quic=":443"; ma=2592000; v="44,43,39"` — that is *gQUIC*, Google's
//! pre-standard QUIC, frozen around 2018, and not something an RFC 9114 client
//! can speak; a real offer would name `h3`. It is intermittent because these are
//! anycast CDN edges and they are not configured alike: repeated runs get the
//! header on one request and nothing on the next.
//! `tests/live_transport::no_http3_is_advertised` keys on `h3` for exactly that
//! reason — absence proves nothing here, so it is written as a tripwire for the
//! one reading that would change a decision rather than as a measurement.
//!
//! The failure that the timeout shape exists to prevent: a request written into
//! a socket the peer has silently dropped produces neither a response nor an
//! error. It hangs. Without a per-attempt ceiling it hangs for the entire call
//! budget and then surfaces as `transport error (timeout)`, which upstream
//! `util/request.js` reports as a 502 — a failure the user sees, invented
//! entirely on this side of the socket.
//!
//! ## Bursts
//!
//! Fanning a dozen calls out at once is also how a client gets rate limited,
//! and Netease's answer to a burst is usually a refused or reset connection
//! rather than a 429 — which surfaces as `transport error (…)`, becomes a
//! rejected axios promise, and is finally reported by upstream
//! `util/request.js` as `{ status: 502, code: 502 }`. That 502 is ours, not
//! theirs. [`crate::throttle`] shapes the outbound traffic so the burst stays
//! inside what the service tolerates, and the retry loop below resends only the
//! failures that provably never reached an origin.

use std::{
    sync::{Arc, OnceLock},
    time::{Duration, Instant},
};

use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio_rustls::{TlsConnector, rustls};

use crate::throttle::{Governor, host_key};

/// Default *total* budget for a call, retries included.
///
/// Netease answers in tens of milliseconds, so anything past a second or two is
/// not a slow request — it is a request that will never be answered, and the
/// usual cause is a pooled socket the peer has silently dropped. The budget is
/// therefore what bounds that damage: it was 20 s, which meant one stale
/// connection cost twenty seconds and then surfaced as
/// `transport error (timeout)` → an in-band 502 the caller reports as a failure.
///
/// Sized to stay under `ncm::CALL_TIMEOUT` (25 s at the IPC boundary) so a slow
/// network still reports its real error rather than the isolate looking wedged,
/// while being tight enough that a hung attempt is abandoned in seconds. The
/// retry loop spends *this* budget rather than adding to it.
const DEFAULT_TIMEOUT: Duration = Duration::from_secs(10);

/// Ceiling on a single attempt.
///
/// Separate from the total budget, and the reason a stale connection is now
/// survivable rather than fatal. A request written into a socket the peer has
/// forgotten produces no response and no error — it simply hangs — so the only
/// way to notice is to stop waiting. At a p50 of ~80 ms, an attempt still
/// unanswered after this is not slow, it is lost.
///
/// The retry that follows gets a different connection: the failed one is
/// discarded rather than returned to the pool, so the resend is not a second
/// gamble on the same dead socket.
const ATTEMPT_TIMEOUT: Duration = Duration::from_secs(4);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

/// How long a connection may sit unused before the pool drops it.
///
/// **Redone on h2, and the disagreement between the two hosts turned out to be
/// an h1 artifact.** The committed table below was measured on HTTP/1.1 — this
/// crate never declared reqwest's `http2` feature, so it never offered `h2` in
/// ALPN — and found `interface3.music.163.com` closing idle connections far
/// sooner than `music.163.com`:
///
/// | idle | `music.163.com` pooled / fresh (h1) | `interface3` pooled / fresh (h1) |
/// |------|-------------------------------|-----------------------------|
/// | 0 ms | **21 / 46 ms** | 100 / 217 ms |
/// | 3 s | **30 / 266 ms** | 132 / 195 ms |
/// | 8 s | **19 / 56 ms** | **523** / 203 ms |
/// | 12 s | **20 / 410 ms** | 296 / 202 ms |
///
/// That was correct for h1, where nginx's own keepalive timeout — typically
/// single-digit seconds — is what closed the connection. It is not a property
/// of the *host*, only of the protocol it was asked over. Rerun on h2
/// (`tests/live_transport::pooled_versus_fresh_across_idle_gaps`), both hosts
/// behave alike and reuse stays worthwhile out to a minute. Three runs, because
/// one was not enough last time — `+ping` is [`H2_KEEP_ALIVE_INTERVAL`]:
///
/// | idle | `music.163.com` pooled/+ping/fresh | `interface3` pooled/+ping/fresh |
/// |------|-------------------------------|-----------------------------|
/// | 0 s | 145/25/68 · 19/25/57 · 22/25/69 | 42/37/97 · 39/45/105 · 41/47/155 |
/// | 3 s | — · 26/31/83 · 27/24/66 | — · 36/48/**337** · 35/37/189 |
/// | 8 s | 47/25/82 · 28/20/68 · 29/18/69 | 37/34/**456** · 36/38/**586** · 43/40/116 |
/// | 12 s | — · 27/29/107 · 27/24/**520** | — · **122**/31/115 · 45/46/147 |
/// | 30 s | 31/26/79 · 22/29/**461** · 26/20/**440** | 141/33/162 · 35/36/**498** · 38/42/**449** |
/// | 60 s | 160/175/226 · 21/22/389 · 35/19/114 | 97/83/**504** · 41/54/247 · 49/37/**530** |
///
/// The robust part — and the only part worth setting a constant from, since
/// these are same-path relative comparisons rather than absolute latencies — is
/// the *fresh* column: a new connection costs 2–15× a reused one and tends to
/// worsen as the gap grows, on both hosts, in every run. Reuse at 60 s is still
/// clearly right, so the timeout is set well past it.
///
/// Whether the `+ping` column earns its keep is the genuinely marginal call,
/// and three runs disagree about how much. Pooled-without-ping is fine *most*
/// of the time and occasionally is not — the bolded 122 ms and 145 ms are a
/// reuse attempt discovering a connection that died during the gap, which is
/// exactly the failure [`TCP_KEEPALIVE`] catches at the TCP layer but cannot
/// see at the h2 layer (an intermediary can drop an HTTP/2 session while the
/// socket under it still answers ACKs). The third run showed no pooled spike at
/// all, so this is a tail that does not appear on every path. Ping never spiked
/// in any run. It is kept as insurance rather than as a speedup: its median
/// cost is nil and the cost of not having it is paid by a user waiting on a
/// track.
const POOL_IDLE_TIMEOUT: Duration = Duration::from_secs(300);

/// Bounds what the pool retains. Kept in step with `throttle::MAX_IN_FLIGHT`,
/// which is the concurrency a healthy host gets: a request beyond it would open
/// a connection this pool then immediately drops.
const POOL_MAX_IDLE_PER_HOST: usize = 6;

/// TCP-layer keepalive probes on pooled connections.
///
/// Necessary but not sufficient on h2: it detects a peer that has vanished —
/// the cellular NAT or stateful firewall case, where a *silent* drop leaves a
/// socket that looks alive and swallows whatever is written to it — but an h2
/// session can be torn down by something in front of the peer (a load
/// balancer, a reverse proxy resetting an idle stream) while the TCP
/// connection under it answers ACKs normally. That gap is what
/// [`H2_KEEP_ALIVE_INTERVAL`] closes; the two operate at different layers and
/// neither substitutes for the other.
///
/// Probing every few seconds means the OS discovers a truly dead peer while the
/// connection is still idle, so the pool has already discarded it by the time a
/// request wants one. Short enough to beat the pool timeout to the problem,
/// long enough not to keep a phone's radio busy.
const TCP_KEEPALIVE: Duration = Duration::from_secs(10);

/// h2 PING keepalive interval, sent while a connection is idle.
///
/// This is the setting [`POOL_IDLE_TIMEOUT`]'s long form is safe *because of*:
/// a PING at the HTTP/2 layer both proves the multiplexed session itself is
/// alive (not just the TCP socket under it — see [`TCP_KEEPALIVE`]) and resets
/// any idle timer the origin's edge is running, so an h2 connection that is
/// being pinged does not get closed for looking idle.
///
/// Measured with `H2_KEEP_ALIVE_TIMEOUT` below, across three runs of the
/// [`POOL_IDLE_TIMEOUT`] table: pinged reuse stayed between 18 and 54 ms at
/// every idle gap on both hosts and never once spiked, where unpinged reuse hit
/// 122 ms and 145 ms in one run (and nothing unusual in another). That is a
/// tail difference and not a median one — pinging is not faster, it is *less
/// occasionally slow* — which is the whole argument for it, since the
/// occasional slow one is a user waiting on a track.
///
/// `while_idle(true)` is required: the default only pings while a request is
/// outstanding, which is exactly when a ping is least needed.
const H2_KEEP_ALIVE_INTERVAL: Duration = Duration::from_secs(20);

/// How long a PING may go unanswered before the connection is considered dead
/// and dropped from the pool. Bounded well under [`POOL_IDLE_TIMEOUT`] so a
/// truly dead connection is discovered and evicted long before its slot would
/// otherwise expire on its own.
const H2_KEEP_ALIVE_TIMEOUT: Duration = Duration::from_secs(10);

/// Refuse absurd response bodies rather than letting a malformed or hostile
/// response drive an unbounded allocation.
const MAX_BODY: usize = 32 * 1024 * 1024;
const MAX_RESPONSE_HEADERS: usize = 64 * 1024;
const MAX_RESPONSE_HEADER_COUNT: usize = 128;

/// Total attempts for one call, first try included.
///
/// Two resends, because the failure this exists for is a burst being shed:
/// either the pacing gap the first failure installs is enough to get through,
/// or the service is not merely busy and a third attempt is just more load.
const MAX_ATTEMPTS: u32 = 3;

/// A retry is only worth starting if this much of the budget survives it.
/// Resending into two hundred milliseconds produces a timeout instead of an
/// answer, and replaces a truthful error with a misleading one.
const MIN_RETRY_BUDGET: Duration = Duration::from_secs(2);

pub struct HttpResponse {
    pub status: u16,
    pub status_text: String,
    /// Lowercased header names. `set-cookie` keeps every value; the protocol
    /// layer maps over it as an array.
    pub headers: Vec<(String, Vec<String>)>,
    pub body: Vec<u8>,
}

#[derive(Debug)]
pub struct HttpError(String);

impl std::fmt::Display for HttpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

trait AsyncHttpStream: AsyncRead + AsyncWrite {}

impl<T: AsyncRead + AsyncWrite> AsyncHttpStream for T {}

fn registration_tls_config() -> &'static Arc<rustls::ClientConfig> {
    static CONFIG: OnceLock<Arc<rustls::ClientConfig>> = OnceLock::new();
    CONFIG.get_or_init(|| {
        let roots =
            rustls::RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let mut config = rustls::ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .expect("ring provides supported TLS versions")
            .with_root_certificates(roots)
            .with_no_client_auth();
        config.alpn_protocols = vec![b"http/1.1".to_vec()];
        Arc::new(config)
    })
}

async fn send_http1_once(
    url: &reqwest::Url,
    method: &str,
    headers: &[(String, String)],
    body: Option<&[u8]>,
) -> Result<HttpResponse, HttpError> {
    let host = url
        .host_str()
        .ok_or_else(|| HttpError("malformed HTTP/1.1 request URL".into()))?;
    let port = url
        .port_or_known_default()
        .ok_or_else(|| HttpError("unsupported HTTP/1.1 request URL".into()))?;
    let tcp = TcpStream::connect((host, port))
        .await
        .map_err(|_| HttpError(format!("transport error (connect) via {host}")))?;
    let mut stream: Box<dyn AsyncHttpStream + Unpin + Send> = match url.scheme() {
        "http" => Box::new(tcp),
        "https" => {
            let server_name = rustls::pki_types::ServerName::try_from(host.to_owned())
                .map_err(|_| HttpError(format!("transport error (tls) via {host}")))?;
            let connector = TlsConnector::from(Arc::clone(registration_tls_config()));
            Box::new(
                connector
                    .connect(server_name, tcp)
                    .await
                    .map_err(|_| HttpError(format!("transport error (tls) via {host}")))?,
            )
        }
        _ => return Err(HttpError("unsupported HTTP/1.1 request protocol".into())),
    };

    let mut request = Vec::with_capacity(
        method.len()
            + url.path().len()
            + url.query().map_or(0, |query| query.len() + 1)
            + headers
                .iter()
                .map(|(name, value)| name.len() + value.len() + 4)
                .sum::<usize>()
            + body.map_or(0, <[u8]>::len)
            + 64,
    );
    let path = match url.query() {
        Some(query) => format!("{}?{query}", url.path()),
        None => url.path().to_owned(),
    };
    request.extend_from_slice(method.as_bytes());
    request.push(b' ');
    request.extend_from_slice(if path.is_empty() {
        b"/"
    } else {
        path.as_bytes()
    });
    request.extend_from_slice(b" HTTP/1.1\r\n");
    for (name, value) in headers {
        if name.is_empty()
            || !name.bytes().all(is_http_token)
            || value
                .bytes()
                .any(|byte| byte == b'\r' || byte == b'\n' || (byte < b' ' && byte != b'\t'))
        {
            return Err(HttpError("invalid HTTP/1.1 request header".into()));
        }
        request.extend_from_slice(name.as_bytes());
        request.extend_from_slice(b": ");
        request.extend_from_slice(value.as_bytes());
        request.extend_from_slice(b"\r\n");
    }
    request.extend_from_slice(b"\r\n");
    if let Some(body) = body {
        request.extend_from_slice(body);
    }
    stream
        .write_all(&request)
        .await
        .map_err(|_| HttpError(format!("transport error (write) via {host}")))?;
    stream
        .flush()
        .await
        .map_err(|_| HttpError(format!("transport error (write) via {host}")))?;

    read_http1_response(&mut *stream, method).await
}

fn is_http_token(byte: u8) -> bool {
    byte.is_ascii_alphanumeric()
        || matches!(
            byte,
            b'!' | b'#'
                | b'$'
                | b'%'
                | b'&'
                | b'\''
                | b'*'
                | b'+'
                | b'-'
                | b'.'
                | b'^'
                | b'_'
                | b'`'
                | b'|'
                | b'~'
        )
}

async fn read_more<S: AsyncRead + Unpin + ?Sized>(
    stream: &mut S,
    bytes: &mut Vec<u8>,
) -> Result<bool, HttpError> {
    let mut chunk = [0; 8192];
    let count = stream
        .read(&mut chunk)
        .await
        .map_err(|_| HttpError("transport error (read) via registration host".into()))?;
    if count == 0 {
        return Ok(false);
    }
    bytes.extend_from_slice(&chunk[..count]);
    Ok(true)
}

async fn read_http1_response<S: AsyncRead + Unpin + ?Sized>(
    stream: &mut S,
    method: &str,
) -> Result<HttpResponse, HttpError> {
    let mut wire = Vec::with_capacity(8192);
    loop {
        let parsed = {
            let mut slots = [httparse::EMPTY_HEADER; MAX_RESPONSE_HEADER_COUNT];
            let mut response = httparse::Response::new(&mut slots);
            match response.parse(&wire) {
                Ok(httparse::Status::Complete(header_end)) => {
                    let status = response
                        .code
                        .ok_or_else(|| HttpError("malformed HTTP/1.1 response status".into()))?;
                    let status_text = response.reason.unwrap_or_default().to_owned();
                    let mut headers: Vec<(String, Vec<String>)> = Vec::new();
                    for header in response.headers {
                        let name = header.name.to_ascii_lowercase();
                        let value = String::from_utf8_lossy(header.value).into_owned();
                        if let Some((_, values)) = headers.iter_mut().find(|(key, _)| *key == name)
                        {
                            values.push(value);
                        } else {
                            headers.push((name, vec![value]));
                        }
                    }
                    Some((header_end, status, status_text, headers))
                }
                Ok(httparse::Status::Partial) => None,
                Err(_) => return Err(HttpError("malformed HTTP/1.1 response headers".into())),
            }
        };
        if let Some((header_end, status, status_text, headers)) = parsed {
            if header_end > MAX_RESPONSE_HEADERS {
                return Err(HttpError(
                    "HTTP/1.1 response headers exceeded the size limit".into(),
                ));
            }
            if (100..200).contains(&status) && status != 101 {
                wire.drain(..header_end);
                continue;
            }

            let mut body = wire.split_off(header_end);
            if method.eq_ignore_ascii_case("HEAD")
                || (100..200).contains(&status)
                || status == 204
                || status == 304
            {
                body.clear();
            } else if let Some(transfer_encoding) = header_value(&headers, "transfer-encoding") {
                if transfer_encoding
                    .split(',')
                    .any(|encoding| encoding.trim().eq_ignore_ascii_case("chunked"))
                {
                    loop {
                        if let Some((decoded, _consumed)) = decode_chunked(&body)? {
                            body = decoded;
                            break;
                        }
                        if body.len() > MAX_BODY + MAX_RESPONSE_HEADERS {
                            return Err(HttpError(
                                "HTTP/1.1 response body exceeded the size limit".into(),
                            ));
                        }
                        if !read_more(stream, &mut body).await? {
                            return Err(HttpError(
                                "incomplete chunked HTTP/1.1 response body".into(),
                            ));
                        }
                    }
                } else {
                    return read_to_eof(stream, body, status, status_text, headers).await;
                }
            } else if let Some(length) = parse_content_length(&headers)? {
                if length > MAX_BODY {
                    return Err(HttpError(
                        "HTTP/1.1 response body exceeded the size limit".into(),
                    ));
                }
                while body.len() < length {
                    if !read_more(stream, &mut body).await? {
                        return Err(HttpError("incomplete HTTP/1.1 response body".into()));
                    }
                    if body.len() > MAX_BODY {
                        return Err(HttpError(
                            "HTTP/1.1 response body exceeded the size limit".into(),
                        ));
                    }
                }
                body.truncate(length);
            } else {
                return read_to_eof(stream, body, status, status_text, headers).await;
            }

            return Ok(HttpResponse {
                status,
                status_text,
                headers,
                body,
            });
        }

        if wire.len() >= MAX_RESPONSE_HEADERS {
            return Err(HttpError(
                "HTTP/1.1 response headers exceeded the size limit".into(),
            ));
        }
        if !read_more(stream, &mut wire).await? {
            return Err(HttpError("incomplete HTTP/1.1 response headers".into()));
        }
    }
}

fn header_value<'a>(headers: &'a [(String, Vec<String>)], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(header_name, _)| header_name.eq_ignore_ascii_case(name))
        .and_then(|(_, values)| values.first())
        .map(String::as_str)
}

fn parse_content_length(headers: &[(String, Vec<String>)]) -> Result<Option<usize>, HttpError> {
    let Some((_, values)) = headers
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
    else {
        return Ok(None);
    };
    let mut parsed = None;
    for value in values {
        let length = value
            .trim()
            .parse::<usize>()
            .map_err(|_| HttpError("invalid HTTP/1.1 content-length".into()))?;
        if parsed.is_some_and(|previous| previous != length) {
            return Err(HttpError(
                "conflicting HTTP/1.1 content-length headers".into(),
            ));
        }
        parsed = Some(length);
    }
    Ok(parsed)
}

fn decode_chunked(bytes: &[u8]) -> Result<Option<(Vec<u8>, usize)>, HttpError> {
    let mut decoded = Vec::new();
    let mut cursor = 0;
    loop {
        let Some(line_end) = bytes[cursor..]
            .windows(2)
            .position(|window| window == b"\r\n")
            .map(|offset| cursor + offset)
        else {
            return Ok(None);
        };
        let size_text = std::str::from_utf8(&bytes[cursor..line_end])
            .map_err(|_| HttpError("invalid HTTP/1.1 chunk size".into()))?
            .split(';')
            .next()
            .unwrap_or_default()
            .trim();
        let size = usize::from_str_radix(size_text, 16)
            .map_err(|_| HttpError("invalid HTTP/1.1 chunk size".into()))?;
        cursor = line_end + 2;
        if size == 0 {
            if bytes.get(cursor..cursor + 2) == Some(b"\r\n") {
                return Ok(Some((decoded, cursor + 2)));
            }
            let Some(trailer_end) = bytes[cursor..]
                .windows(4)
                .position(|window| window == b"\r\n\r\n")
                .map(|offset| cursor + offset)
            else {
                return Ok(None);
            };
            return Ok(Some((decoded, trailer_end + 4)));
        }
        if decoded.len().saturating_add(size) > MAX_BODY {
            return Err(HttpError(
                "HTTP/1.1 response body exceeded the size limit".into(),
            ));
        }
        let Some(chunk_end) = cursor.checked_add(size) else {
            return Err(HttpError("invalid HTTP/1.1 chunk size".into()));
        };
        if bytes.len() < chunk_end + 2 {
            return Ok(None);
        }
        if &bytes[chunk_end..chunk_end + 2] != b"\r\n" {
            return Err(HttpError("malformed HTTP/1.1 chunk framing".into()));
        }
        decoded.extend_from_slice(&bytes[cursor..chunk_end]);
        cursor = chunk_end + 2;
    }
}

async fn read_to_eof<S: AsyncRead + Unpin + ?Sized>(
    stream: &mut S,
    mut body: Vec<u8>,
    status: u16,
    status_text: String,
    headers: Vec<(String, Vec<String>)>,
) -> Result<HttpResponse, HttpError> {
    loop {
        if body.len() > MAX_BODY {
            return Err(HttpError(
                "HTTP/1.1 response body exceeded the size limit".into(),
            ));
        }
        if !read_more(stream, &mut body).await? {
            return Ok(HttpResponse {
                status,
                status_text,
                headers,
                body,
            });
        }
    }
}

/// What a transport failure was, and whether resending is safe.
///
/// The distinction is not about how likely the resend is to succeed — it is
/// about whether the origin can already have acted on the request. Most of the
/// protocol layer is POST, including endpoints that are read-only in every
/// sense but the verb, so the HTTP layer cannot tell a lookup from a `scrobble`
/// and must assume the worst wherever a response was already being produced.
struct Failure {
    kind: &'static str,
    resend: bool,
}

fn classify(e: &reqwest::Error) -> Failure {
    // Connect first: a connect *timeout* is both, and it is the one timeout
    // that is provably safe to resend because nothing was ever written.
    if e.is_connect() {
        return Failure {
            kind: "connect",
            resend: true,
        };
    }
    if e.is_timeout() {
        // The request is on the wire and unanswered. Resending it would be a
        // second `like`, a second `scrobble`, a second comment — and this layer
        // cannot tell those from a lookup, because nearly everything upstream is
        // a POST. Bounded by `ATTEMPT_TIMEOUT` rather than retried: the caller
        // gets a truthful error in seconds instead of a duplicated side effect.
        return Failure {
            kind: "timeout",
            resend: false,
        };
    }
    if e.is_body() || e.is_decode() {
        // The response had already started; the origin ran the call.
        return Failure {
            kind: "body",
            resend: false,
        };
    }
    if e.is_request() {
        // Everything hyper reports while sending and before a response line:
        // in practice a reset. hyper-util already resent this once by itself if
        // the connection came from the pool (`retry_canceled_requests`), so
        // what reaches here is a *fresh* connection the peer closed on us —
        // which is what being shed by an edge looks like.
        return Failure {
            kind: "reset",
            resend: true,
        };
    }
    Failure {
        kind: "transport",
        resend: false,
    }
}

/// How a completed response bears on the host's health.
enum Pressure {
    /// Explicit "not now". The request was refused rather than processed, so
    /// resending it is safe.
    Refused,
    /// The edge is unwell. Slow down, but do not resend: a 502 can equally mean
    /// the origin ran the call and only the answer was lost.
    Strained,
    None,
}

fn pressure(status: reqwest::StatusCode) -> Pressure {
    match status.as_u16() {
        429 | 503 => Pressure::Refused,
        500 | 502 | 504 => Pressure::Strained,
        _ => Pressure::None,
    }
}

/// `Retry-After`, when it is stated in seconds.
///
/// The HTTP-date form is deliberately not parsed: it needs a date parser for a
/// spelling no Netease endpoint uses, and falling back to the computed gap is
/// the same order of magnitude anyway.
fn retry_after(headers: &reqwest::header::HeaderMap) -> Option<Duration> {
    let raw = headers.get(reqwest::header::RETRY_AFTER)?.to_str().ok()?;
    raw.trim().parse::<u64>().ok().map(Duration::from_secs)
}

fn collect_headers(resp: &reqwest::Response) -> Vec<(String, Vec<String>)> {
    let mut out: Vec<(String, Vec<String>)> = Vec::new();
    for name in resp.headers().keys() {
        let values: Vec<String> = resp
            .headers()
            .get_all(name)
            .iter()
            .filter_map(|v| v.to_str().ok().map(str::to_string))
            .collect();
        out.push((name.as_str().to_ascii_lowercase(), values));
    }
    out
}

pub struct HttpClient {
    client: reqwest::Client,
    governor: Governor,
}

impl Default for HttpClient {
    fn default() -> Self {
        Self::new()
    }
}

impl HttpClient {
    /// Whether the client is currently being paced by any host.
    ///
    /// See [`Governor::is_strained`]. Read by [`crate::NcmCore::prefetch`] to
    /// drop speculative work rather than add to a burst that is already being
    /// refused.
    pub(crate) fn is_strained(&self) -> bool {
        self.governor.is_strained()
    }

    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            // No client-wide `timeout`: the budget is per call and is spent
            // across attempts, so each attempt sets its own from what is left.
            // A default here would silently give every retry a fresh 20s.
            .pool_idle_timeout(POOL_IDLE_TIMEOUT)
            .tcp_keepalive(TCP_KEEPALIVE)
            .pool_max_idle_per_host(POOL_MAX_IDLE_PER_HOST)
            // What makes the widened `POOL_IDLE_TIMEOUT` safe on h2: see
            // `H2_KEEP_ALIVE_INTERVAL`. `while_idle(true)` is required — the
            // default only pings while a request is outstanding, which is
            // exactly when a ping is least needed.
            .http2_keep_alive_interval(H2_KEEP_ALIVE_INTERVAL)
            .http2_keep_alive_timeout(H2_KEEP_ALIVE_TIMEOUT)
            .http2_keep_alive_while_idle(true)
            // Deliberately *not* `http2_adaptive_window`. h2's default
            // per-stream receive window is 64 KiB, which ceilings a single
            // stream at `window / RTT` — a real trap for large bodies, and the
            // reason to check rather than assume. Measured
            // (`tests/live_transport::large_bodies_are_not_starved_by_the_
            // default_window`) at a 43 ms path RTT, so a ~1.5 MB/s ceiling: the
            // largest CDN asset reachable unsigned (146 KiB) ran at 3.5–5.5x
            // that ceiling across runs, so flow control is not what limits
            // these bodies.
            //
            // Adaptive was never *faster* in any run, and once was much slower
            // (40 ms vs 28 ms; another run had it 22 vs 20, i.e. noise). BDP
            // estimation has to slow-start before it can widen anything, and
            // every body here finishes before that pays off. Absolute times
            // vary with the path — the durable part is the ordering, not the
            // milliseconds.
            //
            // The sizes are the point: this layer's largest response is a few
            // hundred KB, not megabytes (asserted by
            // `the_largest_real_response_is_not_window_starved`), because
            // `playlist_track_all` chunks its `song_detail` fan-out. Revisit
            // only if a response is measured pinned near the ceiling.
            //
            // Netease answers 302 on some endpoints and the protocol layer
            // wants to see them, exactly as they surfaced through the deployed
            // server.
            .redirect(reqwest::redirect::Policy::none())
            // No cookie jar, which is reqwest's default and is deliberate here:
            // the protocol layer sets every header the Netease client sends,
            // including its own cookie handling, and an implicit jar would
            // inject cookies the signed request did not account for. The
            // `cookies` feature is intentionally not enabled.
            .build()
            // Only fails if the TLS backend cannot initialize, which is not
            // something the caller can do anything about.
            .unwrap_or_else(|e| panic!("could not build the HTTP client: {e}"));
        Self {
            client,
            governor: Governor::new(),
        }
    }

    pub async fn request(
        &self,
        method: &str,
        url: &str,
        headers: &[(String, String)],
        body: Option<Vec<u8>>,
        timeout: Option<Duration>,
    ) -> Result<HttpResponse, HttpError> {
        self.request_inner(method, url, headers, body, timeout, false)
            .await
    }

    /// Send one direct Node `http` / `https` request over an unpooled
    /// HTTP/1.1 connection. Node's `request()` does not retry failed writes.
    pub(crate) async fn request_http1_once(
        &self,
        method: &str,
        url: &str,
        headers: &[(String, String)],
        body: Option<Vec<u8>>,
        timeout: Option<Duration>,
    ) -> Result<HttpResponse, HttpError> {
        self.request_inner(method, url, headers, body, timeout, true)
            .await
    }

    async fn request_inner(
        &self,
        method: &str,
        url: &str,
        headers: &[(String, String)],
        body: Option<Vec<u8>>,
        timeout: Option<Duration>,
        http1_once: bool,
    ) -> Result<HttpResponse, HttpError> {
        let method = reqwest::Method::from_bytes(method.as_bytes())
            .map_err(|_| HttpError("unsupported HTTP method".into()))?;
        // Parsed once rather than per attempt, and needed anyway to key the
        // per-host gate.
        let url =
            reqwest::Url::parse(url).map_err(|_| HttpError("malformed request URL".into()))?;
        let host = host_key(&url);
        let gate = self.governor.host(&host);

        let deadline = Instant::now() + timeout.unwrap_or(DEFAULT_TIMEOUT);
        let mut attempt: u32 = 1;

        loop {
            // Held for the whole attempt: dropping it early would hand the slot
            // on while this request is still on the wire. Released on every
            // exit from this iteration, `continue` included.
            //
            // A `None` means the host's queue is already longer than what is
            // left of the budget. Reporting that now beats sleeping through the
            // remainder and reporting a timeout that never reached the wire.
            let queued = Instant::now();
            let waiting = deadline.saturating_duration_since(queued);
            let Some(_slot) = gate.admit(waiting).await else {
                return Err(HttpError(format!(
                    "throttled at the client: {host} is being paced and this call's budget \
                     is shorter than the queue"
                )));
            };
            // Split out because these two are answerable to different things: a
            // gate wait is our own pacing and should be zero on a healthy host,
            // while the round trip is the network and is the floor. Confusing
            // them sends you optimizing the wrong half.
            let gated = queued.elapsed();
            let sent = Instant::now();

            let budget = deadline.saturating_duration_since(Instant::now());
            if budget.is_zero() {
                return Err(HttpError(describe("timeout", &host, attempt)));
            }
            // Each attempt is bounded by the smaller of what is left and
            // `ATTEMPT_TIMEOUT`, so one hung connection cannot eat the whole
            // budget and leave nothing for a retry to run in.
            let attempt_budget = if http1_once {
                budget
            } else {
                budget.min(ATTEMPT_TIMEOUT)
            };

            if http1_once {
                let response = match tokio::time::timeout(
                    attempt_budget,
                    send_http1_once(&url, method.as_str(), headers, body.as_deref()),
                )
                .await
                {
                    Ok(Ok(response)) => response,
                    Ok(Err(error)) => {
                        let backoff = gate.penalise(None);
                        log::warn!(
                            target: "ncm-core",
                            "{host}: direct HTTP/1.1 request failed; {} in flight, {}ms apart; {error}",
                            backoff.in_flight,
                            backoff.spacing.as_millis()
                        );
                        return Err(error);
                    }
                    Err(_) => {
                        let backoff = gate.penalise(None);
                        log::warn!(
                            target: "ncm-core",
                            "{host}: direct HTTP/1.1 request timed out; {} in flight, {}ms apart",
                            backoff.in_flight,
                            backoff.spacing.as_millis()
                        );
                        return Err(HttpError(describe("timeout", &host, attempt)));
                    }
                };
                if let Ok(status) = reqwest::StatusCode::from_u16(response.status) {
                    match pressure(status) {
                        Pressure::Refused | Pressure::Strained => {
                            gate.penalise(None);
                        }
                        Pressure::None => {}
                    }
                }
                return Ok(response);
            }

            let mut req = self
                .client
                .request(method.clone(), url.clone())
                .timeout(attempt_budget);
            for (k, v) in headers {
                req = req.header(k.as_str(), v.as_str());
            }
            if let Some(b) = &body {
                // Cloned because an attempt consumes it. Request bodies here
                // are encrypted parameter envelopes — hundreds of bytes — and
                // the one endpoint that would upload a file is stubbed out of
                // the bundle.
                req = req.body(b.clone());
            }

            // A 4xx/5xx is a response, not a transport failure: the protocol
            // layer parses those bodies (Netease reports `code` in-band and the
            // caller maps 301/302 to real states). Only transport errors are
            // `Err`.
            let resp = match req.send().await {
                Ok(resp) => resp,
                Err(e) => {
                    // Every transport failure is a health signal even when it
                    // is not a resendable one: whatever it was, this host is
                    // not answering cleanly right now.
                    let failure = classify(&e);
                    let backoff = gate.penalise(None);
                    log::warn!(
                        target: "ncm-core",
                        "{host}: {} (attempt {attempt}/{MAX_ATTEMPTS}); {} in flight, {}ms apart; {}",
                        failure.kind,
                        backoff.in_flight,
                        backoff.spacing.as_millis(),
                        cause(&e)
                    );
                    let left = deadline.saturating_duration_since(Instant::now());
                    if !http1_once && failure.resend && may_retry(attempt, left, backoff.spacing) {
                        attempt += 1;
                        continue;
                    }
                    // The URL can carry a signed CDN token or query
                    // credentials, so report the host and the kind of failure
                    // without echoing the request.
                    return Err(HttpError(describe(failure.kind, &host, attempt)));
                }
            };

            let status = resp.status();
            let net = sent.elapsed();
            let pressure = pressure(status);
            match pressure {
                Pressure::Refused => {
                    let backoff = gate.penalise(retry_after(resp.headers()));
                    log::warn!(
                        target: "ncm-core",
                        "{host}: refused with {} (attempt {attempt}/{MAX_ATTEMPTS}); {} in flight, {}ms apart",
                        status.as_u16(),
                        backoff.in_flight,
                        backoff.spacing.as_millis()
                    );
                    let left = deadline.saturating_duration_since(Instant::now());
                    if !http1_once && may_retry(attempt, left, backoff.spacing) {
                        attempt += 1;
                        continue;
                    }
                }
                Pressure::Strained => {
                    let backoff = gate.penalise(None);
                    log::warn!(
                        target: "ncm-core",
                        "{host}: answered {}; {} in flight, {}ms apart",
                        status.as_u16(),
                        backoff.in_flight,
                        backoff.spacing.as_millis()
                    );
                }
                Pressure::None => {}
            }

            let status_text = status.canonical_reason().unwrap_or_default().to_string();
            let response_headers = collect_headers(&resp);

            // Check the advertised length first so an oversized body is refused
            // before it is buffered, then bound the actual read as well — the
            // header is a hint, not a guarantee.
            if resp.content_length().is_some_and(|n| n > MAX_BODY as u64) {
                return Err(HttpError("response body exceeded the size limit".into()));
            }
            let body = match resp.bytes().await {
                Ok(b) => b,
                Err(_) => {
                    // A body that dies mid-stream is the same signal as a reset
                    // connection. It is simply too late to resend: the origin
                    // has already run the call.
                    gate.penalise(None);
                    return Err(HttpError(describe("body", &host, attempt)));
                }
            };
            if body.len() > MAX_BODY {
                return Err(HttpError("response body exceeded the size limit".into()));
            }

            // Only a clean exchange decays the pacing gap — a 429 we ran out of
            // attempts on is still a 429.
            if matches!(pressure, Pressure::None) {
                gate.relax();
            }

            // The one line that says where a slow call went. `gated` is our own
            // pacing and should be zero; `net` is the round trip and is the
            // floor. A `net` far above the usual means the connection was cold —
            // which is the difference between ~80 ms and ~190 ms and is why the
            // pool timeouts are sized the way they are.
            log::debug!(
                target: "ncm-core::timing",
                "{host}{} {} in {}ms (gated {}ms, net {}ms, {} B{})",
                url.path(),
                status.as_u16(),
                queued.elapsed().as_millis(),
                gated.as_millis(),
                net.as_millis(),
                body.len(),
                if attempt > 1 { format!(", attempt {attempt}") } else { String::new() },
            );

            return Ok(HttpResponse {
                status: status.as_u16(),
                status_text,
                headers: response_headers,
                body: body.into(),
            });
        }
    }
}

/// The error's source chain, without reqwest's own top line (which carries
/// the URL). `connect` alone cannot tell a DNS block from a refused port or a
/// rejected certificate, and those are fixed in different places.
fn cause(e: &reqwest::Error) -> String {
    let mut out = String::new();
    let mut source = std::error::Error::source(e);
    while let Some(err) = source {
        if !out.is_empty() {
            out.push_str(": ");
        }
        out.push_str(&err.to_string());
        source = err.source();
    }
    out
}

fn may_retry(attempt: u32, remaining: Duration, spacing: Duration) -> bool {
    // `spacing` is added because the next attempt waits it out in `admit`
    // before it sends anything.
    attempt < MAX_ATTEMPTS && remaining >= spacing + MIN_RETRY_BUDGET
}

fn describe(kind: &str, host: &str, attempt: u32) -> String {
    if attempt > 1 {
        format!("transport error ({kind}) via {host} after {attempt} attempts")
    } else {
        format!("transport error ({kind}) via {host}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn direct_node_http_requests_preserve_header_order_and_accept_defaults() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let mut requests = Vec::with_capacity(2);
            for _ in 0..2 {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut request = Vec::new();
                let mut chunk = [0; 1024];
                let (body_start, body_length) = loop {
                    let read = socket.read(&mut chunk).await.unwrap();
                    assert_ne!(read, 0, "request ended before its body");
                    request.extend_from_slice(&chunk[..read]);
                    let Some(header_end) =
                        request.windows(4).position(|window| window == b"\r\n\r\n")
                    else {
                        continue;
                    };
                    let header_text = String::from_utf8_lossy(&request[..header_end]);
                    let length = header_text
                        .lines()
                        .filter_map(|line| line.split_once(':'))
                        .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
                        .map(|(_, value)| value.trim().parse::<usize>().unwrap())
                        .unwrap_or(0);
                    let body_start = header_end + 4;
                    if request.len() >= body_start + length {
                        break (body_start, length);
                    }
                };
                assert_eq!(&request[body_start..body_start + body_length], b"d=x");
                socket
                    .write_all(
                        b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}",
                    )
                    .await
                    .unwrap();
                requests.push(String::from_utf8(request).unwrap());
            }
            requests
        });

        let client = HttpClient::new();
        let web_response = client
            .request_http1_once(
                "POST",
                &format!("http://{address}/checktoken"),
                &[
                    (
                        "Content-Type".into(),
                        "application/x-www-form-urlencoded".into(),
                    ),
                    ("User-Agent".into(), "okhttp/3.12.13".into()),
                    ("sec-ch-ua".into(), "\"Chromium\";v=\"149\"".into()),
                    ("Accept".into(), "*/*".into()),
                    ("Content-Length".into(), "3".into()),
                    ("Host".into(), address.to_string()),
                    ("Connection".into(), "close".into()),
                ],
                Some(b"d=x".to_vec()),
                Some(Duration::from_secs(3)),
            )
            .await
            .unwrap();
        let android_response = client
            .request_http1_once(
                "POST",
                &format!("http://{address}/checktoken"),
                &[
                    (
                        "Content-Type".into(),
                        "application/x-www-form-urlencoded".into(),
                    ),
                    ("User-Agent".into(), "okhttp/3.12.13".into()),
                    ("Content-Length".into(), "3".into()),
                    ("Host".into(), address.to_string()),
                    ("Connection".into(), "close".into()),
                ],
                Some(b"d=x".to_vec()),
                Some(Duration::from_secs(3)),
            )
            .await
            .unwrap();
        for response in [web_response, android_response] {
            assert_eq!(response.status, 200);
            assert_eq!(response.body.as_slice(), b"{}");
        }
        let requests = server.await.unwrap();
        let [web_request, android_request] = requests.as_slice() else {
            panic!("expected the web and Android requests: {requests:?}");
        };
        for request in &requests {
            assert!(
                request.starts_with("POST /checktoken HTTP/1.1\r\n"),
                "{request}"
            );
        }
        let web_header_names: Vec<_> = web_request
            .split("\r\n")
            .skip(1)
            .take_while(|line| !line.is_empty())
            .map(|line| line.split_once(':').unwrap().0)
            .collect();
        assert_eq!(
            web_header_names,
            [
                "Content-Type",
                "User-Agent",
                "sec-ch-ua",
                "Accept",
                "Content-Length",
                "Host",
                "Connection",
            ]
        );
        assert!(!web_request
            .to_ascii_lowercase()
            .contains("accept-encoding:"));
        assert!(web_request.contains("sec-ch-ua: \"Chromium\";v=\"149\"\r\n"));
        assert!(web_request.contains("Accept: */*\r\n"));
        assert!(web_request.to_ascii_lowercase().ends_with("\r\n\r\nd=x"));

        let android_header_names: Vec<_> = android_request
            .split("\r\n")
            .skip(1)
            .take_while(|line| !line.is_empty())
            .map(|line| line.split_once(':').unwrap().0)
            .collect();
        assert_eq!(
            android_header_names,
            [
                "Content-Type",
                "User-Agent",
                "Content-Length",
                "Host",
                "Connection"
            ]
        );
        assert!(!android_request.to_ascii_lowercase().contains("accept:"));
        assert!(!android_request.to_ascii_lowercase().contains("accept-encoding:"));
        assert!(android_request.ends_with("\r\n\r\nd=x"));
    }

    #[test]
    fn chunked_http11_responses_are_decoded_with_trailers() {
        let wire = b"4;name=value\r\nWiki\r\n5\r\npedia\r\n0\r\nX-Receipt: ok\r\n\r\n";
        let (body, consumed) = decode_chunked(wire).unwrap().unwrap();
        assert_eq!(body, b"Wikipedia");
        assert_eq!(consumed, wire.len());
    }

    #[test]
    fn chunked_http11_responses_wait_for_incomplete_chunks() {
        assert_eq!(decode_chunked(b"4\r\nWi").unwrap(), None);
    }

    #[tokio::test]
    async fn direct_http11_reader_handles_interim_and_chunked_responses() {
        let (mut client, mut server) = tokio::io::duplex(1024);
        let writer = tokio::spawn(async move {
            server
                .write_all(
                    b"HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nWiki\r\n0\r\nX-Receipt: ok\r\n\r\n",
                )
                .await
                .unwrap();
        });

        let response = read_http1_response(&mut client, "POST").await.unwrap();
        writer.await.unwrap();
        assert_eq!(response.status, 200);
        assert_eq!(response.status_text, "OK");
        assert_eq!(response.body, b"Wiki");
    }

    #[test]
    fn registration_tls_config_offers_only_http11() {
        assert_eq!(
            registration_tls_config().alpn_protocols,
            [b"http/1.1".to_vec()]
        );
    }

    #[tokio::test]
    async fn direct_node_http_requests_do_not_retry_refused_responses() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = Vec::new();
            let mut chunk = [0; 1024];
            loop {
                let read = socket.read(&mut chunk).await.unwrap();
                assert_ne!(read, 0, "request ended before its headers");
                request.extend_from_slice(&chunk[..read]);
                if request.windows(4).any(|window| window == b"\r\n\r\n") {
                    break;
                }
            }
            socket
                .write_all(
                    b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                )
                .await
                .unwrap();
            let second = tokio::time::timeout(Duration::from_millis(100), listener.accept()).await;
            assert!(second.is_err(), "direct Node HTTP request was retried");
        });

        let response = HttpClient::new()
            .request_http1_once(
                "GET",
                &format!("http://{address}/checktoken"),
                &[("Connection".into(), "close".into())],
                None,
                Some(Duration::from_secs(3)),
            )
            .await
            .unwrap();
        assert_eq!(response.status, 503);
        server.await.unwrap();
    }

    #[tokio::test]
    async fn a_connect_failure_names_its_cause_but_not_the_url() {
        let e = reqwest::Client::new()
            .get("http://127.0.0.1:1/secret-token")
            .send()
            .await
            .expect_err("port 1 is closed");
        assert!(e.is_connect());
        let cause = cause(&e);
        // The OS message is localized on Windows ("由于目标计算机积极拒绝… (os error 10061)"),
        // while hyper's wrapper always names the connect layer and an OS error or English reason.
        let lower = cause.to_lowercase();
        assert!(
            lower.contains("refused") || lower.contains("os error") || lower.contains("connect"),
            "{cause}"
        );
        assert!(!cause.contains("secret-token"), "{cause}");
    }

    #[test]
    fn retries_stop_at_the_attempt_ceiling() {
        let plenty = Duration::from_secs(19);
        assert!(may_retry(1, plenty, Duration::ZERO));
        assert!(may_retry(2, plenty, Duration::ZERO));
        assert!(!may_retry(MAX_ATTEMPTS, plenty, Duration::ZERO));
    }

    /// The budget has to hold more than one attempt, or a single hung connection
    /// eats the whole call and the retry that would have rescued it never runs.
    /// This is the shape that turns a dead pooled socket into a user-visible 502.
    #[test]
    fn the_budget_holds_more_than_one_hung_attempt() {
        assert!(
            ATTEMPT_TIMEOUT < DEFAULT_TIMEOUT,
            "an attempt must not be able to consume the entire budget"
        );
        assert!(
            ATTEMPT_TIMEOUT + MIN_RETRY_BUDGET <= DEFAULT_TIMEOUT,
            "a hung first attempt must leave enough budget for a retry to be worth starting"
        );
        // And the whole thing has to finish inside the IPC ceiling
        // (`ncm::CALL_TIMEOUT`, 25s), or the frontend reports the isolate as
        // wedged instead of the network as slow.
        assert!(DEFAULT_TIMEOUT < Duration::from_secs(25));
    }

    /// Netease answers in tens of milliseconds, so the attempt ceiling exists to
    /// notice a request that will never be answered — not to cut off a slow one.
    #[test]
    fn the_attempt_ceiling_is_far_above_a_real_response() {
        // Two orders of magnitude above the measured p50 of ~80 ms.
        assert!(ATTEMPT_TIMEOUT >= Duration::from_secs(2));
        // ...and low enough that a hang is noticed while the user is still
        // waiting rather than after they have given up.
        assert!(ATTEMPT_TIMEOUT <= Duration::from_secs(5));
    }

    #[test]
    fn retries_stop_when_the_budget_cannot_hold_one() {
        // The gap the failure installed is spent before the resend, so it
        // counts against what is left.
        assert!(may_retry(1, Duration::from_secs(3), Duration::from_millis(150)));
        assert!(!may_retry(1, Duration::from_secs(2), Duration::from_millis(150)));
        assert!(!may_retry(1, Duration::from_millis(500), Duration::ZERO));
    }

    #[test]
    fn backpressure_statuses_are_classified() {
        let refused = |c: u16| matches!(pressure(reqwest::StatusCode::from_u16(c).unwrap()), Pressure::Refused);
        let strained = |c: u16| matches!(pressure(reqwest::StatusCode::from_u16(c).unwrap()), Pressure::Strained);

        assert!(refused(429));
        assert!(refused(503));
        assert!(strained(502));
        assert!(strained(504));
        // In-band Netease codes ride on 200s, and 301 is "not logged in" —
        // neither is a reason to slow down.
        assert!(!refused(200) && !strained(200));
        assert!(!refused(301) && !strained(301));
        assert!(!refused(400) && !strained(400));
    }

    #[test]
    fn retry_after_reads_seconds_only() {
        let mut headers = reqwest::header::HeaderMap::new();
        assert_eq!(retry_after(&headers), None);

        headers.insert(reqwest::header::RETRY_AFTER, "3".parse().unwrap());
        assert_eq!(retry_after(&headers), Some(Duration::from_secs(3)));

        headers.insert(
            reqwest::header::RETRY_AFTER,
            "Wed, 21 Oct 2015 07:28:00 GMT".parse().unwrap(),
        );
        assert_eq!(retry_after(&headers), None);
    }

    #[test]
    fn failure_messages_name_the_host_but_not_the_request() {
        assert_eq!(
            describe("reset", "interface.music.163.com", 1),
            "transport error (reset) via interface.music.163.com"
        );
        assert_eq!(
            describe("connect", "music.163.com", 3),
            "transport error (connect) via music.163.com after 3 attempts"
        );
    }
}
