//! Cut an endpoint's answer down to what the UI actually reads, in Rust, before
//! it crosses IPC.
//!
//! Two endpoints in this app answer in megabytes, and both are consumed by the
//! same list rows. Measured from real cached envelopes:
//!
//! | endpoint | as it comes | projected | `JSON.parse` |
//! |---|---|---|---|
//! | `playlist_detail`, 879 tracks | 2,449,577 chars | 520,610 (21.3%) | 39.3 → 9.6 ms |
//! | `song_detail`, 100 ids | 216,329 chars | 37,282 (17.2%) | 1.17 → 0.25 ms |
//!
//! `song_detail` is asked 1000 ids at a time (`HYDRATE_CHUNK`), so per hydrate
//! chunk that is **2.06 MB → 0.36 MB**. Where it goes is the whole point: the
//! response reaches the WebView as raw bytes over the IPC custom protocol, and
//! the `JSON.parse` that follows is the one step in the entire path — network,
//! isolate, transport, IPC — that runs on the thread drawing the UI.
//!
//! Two thirds of what is dropped is not even fields-we-ignore, it is
//! `body.privileges`: 40% of a `playlist_detail` answer and 43% of a
//! `song_detail` one, read by exactly one call site in the app (the download
//! modal's quality list), which keeps using the unprojected path.
//!
//! This is deliberately *not* streaming. An eapi body has to be whole before it
//! decrypts at all (`body.toString('hex')` over the entire buffer), every
//! endpoint module is handed a materialised object which `normalize()`
//! stringifies once, and a Tauri command has exactly one response — the only
//! streaming primitive is `Channel`, which past 1 KB of raw bytes costs an `eval`
//! plus a second `invoke` per chunk. Sending less beats sending the same amount
//! in pieces.
//!
//! ## Opened, not parsed
//!
//! Most of the answer is thrown away, and what is kept goes out spelled as it came.
//! So only the levels being cut are opened ([`Node`]) and every value below them
//! stays a slice of the envelope. Building a `serde_json::Value` of the whole
//! answer first took 17 MB and 195,000 allocations for one hydrate chunk.
//!
//! ## Opt-in, and a view rather than a replacement
//!
//! [`crate::ncm::ncm_request_projected`] runs the *same* `NcmCore::call` as
//! `ncm_request`, so the cache, `batch` and `inflight` all behave identically and
//! the entry they store is the **full** envelope. Projection happens after, per
//! call. So a caller that needs `privileges` simply keeps using `ncm_request` and
//! is answered from the same cached bytes.
//!
//! ## Shape compatibility
//!
//! Output keeps upstream's field *names*, so the frontend does not fork: tracks
//! are still spelled the way `transformSongData` reads them, and
//! `playlist.trackIds` is still `trackIds`, flattened to bare ids — which
//! `extractManifestIds` accepts alongside the original `[{id, …}]` form. It has
//! to accept both: the `remote` transport and Web never reach this code.
//!
//! Anything unexpected — a non-`ok` envelope, a missing `playlist` — returns
//! `None` so the caller forwards the original bytes untouched. Same rule as
//! `batch::Merged::slice_for`: a shape we did not predict is handed over as it
//! came, so in-band codes like 301 survive.

use std::collections::BTreeMap;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::value::RawValue;

/// The track fields `src/utils/ncm/transformSongData.ts` reads.
///
/// `ar` and `al` are kept **verbatim** rather than trimmed to `{id, name}`:
/// `ensureAlbumPicUrl` falls back to `al.pic_str` / `al.pic` when `picUrl` is
/// absent, so pruning inside `al` would silently cost covers on exactly the
/// tracks that need the fallback. Both objects are small (an artist is ~50
/// chars) and keeping them whole is worth ~4 points of the projected size.
pub(super) const TRACK_FIELDS: [&str; 9] =
    ["id", "name", "ar", "al", "alia", "dt", "fee", "pc", "mv"];

/// A value of the answer: upstream's own text until something in it is cut.
#[derive(Serialize)]
#[serde(untagged)]
enum Node<'a> {
    Text(&'a RawValue),
    List(Vec<Node<'a>>),
    Object(Fields<'a>),
}

/// A key spelled with an escape cannot be borrowed and fails the parse, which
/// forwards the answer untouched. Upstream has none.
type Fields<'a> = BTreeMap<&'a str, Node<'a>>;

impl<'de: 'a, 'a> Deserialize<'de> for Node<'a> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        Deserialize::deserialize(deserializer).map(Node::Text)
    }
}

impl<'a> Node<'a> {
    /// Parse one level of a value still in its own text.
    fn open<T: Deserialize<'a>>(&self) -> Option<T> {
        match self {
            Node::Text(raw) => serde_json::from_str(raw.get()).ok(),
            _ => None,
        }
    }
}

#[derive(Deserialize)]
struct Envelope<'a> {
    ok: bool,
    #[serde(borrow)]
    status: &'a RawValue,
    #[serde(borrow)]
    body: Fields<'a>,
    #[serde(borrow)]
    cookie: &'a RawValue,
}

/// Project an envelope, or `None` if the endpoint has no projection or the answer is not a
/// shape this understands.
pub(crate) fn project(endpoint: &str, envelope: &str) -> Option<Vec<u8>> {
    // The frontend sends the endpoint name, so this is the guard.
    let cut: fn(&mut Fields) -> Option<()> = match endpoint {
        "playlist_detail" => cut_playlist,
        "song_detail" => cut_songs,
        _ => return None,
    };
    let mut envelope: Envelope = serde_json::from_str(envelope).ok()?;
    // A failed call is forwarded verbatim: the frontend acts on `ok: false` and
    // on the status behind it, and there is nothing here worth shrinking.
    if !envelope.ok {
        return None;
    }

    cut(&mut envelope.body)?;

    // Hand-formatted for the key order `ok, status, body, cookie`. Nothing
    // downstream of here parses the envelope by shape, but the order is the
    // house rule for anything that builds one in Rust, and one path that does
    // care is one too many to risk.
    let mut out = format!(r#"{{"ok":true,"status":{},"body":"#, envelope.status).into_bytes();
    serde_json::to_writer(&mut out, &envelope.body).ok()?;
    out.extend_from_slice(br#","cookie":"#);
    out.extend_from_slice(envelope.cookie.get().as_bytes());
    out.push(b'}');
    Some(out)
}

/// `{ playlist: { trackIds, tracks, … }, privileges, … }`.
fn cut_playlist(body: &mut Fields) -> Option<()> {
    let mut playlist: Fields = body.get("playlist")?.open()?;
    // 40% of the payload, and not one field of it is read here: the row's `fee`
    // and `pc` come from the track object itself.
    body.remove("privileges");
    if let Some(ids) = playlist.get("trackIds").and_then(flat_track_ids) {
        playlist.insert("trackIds", ids);
    }
    if let Some(tracks) = playlist.get("tracks") {
        let tracks = trim_songs(tracks)?;
        playlist.insert("tracks", tracks);
    }
    body.insert("playlist", Node::Object(playlist));
    Some(())
}

/// `{ songs, privileges }`.
fn cut_songs(body: &mut Fields) -> Option<()> {
    let songs = trim_songs(body.get("songs")?)?;
    body.insert("songs", songs);
    // Read only by `DataModal/DownloadSong.vue` (`privileges[0].downloadMaxbr`),
    // which asks for one id at a time through the unprojected path.
    body.remove("privileges");
    Some(())
}

/// `[{id, v, t, at, alg, uid, rcmdReason, …}]` → `[id, …]`.
///
/// All or nothing: if a single entry has no `id` the array is left alone, since
/// a silently short manifest is a wrong playlist length, wrong scroll height and
/// a hydrate cursor that never reaches the end.
fn flat_track_ids<'a>(track_ids: &Node<'a>) -> Option<Node<'a>> {
    #[derive(Deserialize)]
    struct Entry<'a> {
        #[serde(borrow)]
        id: Node<'a>,
    }
    let entries: Vec<Entry> = track_ids.open()?;
    let ids = entries.into_iter().map(|entry| entry.id);
    Some(Node::List(ids.collect()))
}

/// Keep [`TRACK_FIELDS`], drop the other ~45.
fn trim_songs<'a>(songs: &Node<'a>) -> Option<Node<'a>> {
    let songs: Vec<Node> = songs.open()?;
    let trimmed = songs.into_iter().map(|song| {
        let mut fields: Fields = song.open()?;
        fields.retain(|name, _| TRACK_FIELDS.contains(name));
        // `DataLists` renders `row.item.alia[0]` unguarded, so an absent `alia`
        // is a TypeError rather than a missing subtitle. Upstream always sends
        // one; costs nothing to be sure of it.
        fields.entry("alia").or_insert(Node::List(Vec::new()));
        Some(Node::Object(fields))
    });
    trimmed.collect::<Option<_>>().map(Node::List)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn song(id: u32) -> Value {
        serde_json::json!({
            "id": id,
            "name": "song",
            "ar": [{ "id": 9, "name": "artist", "tns": [] }],
            "al": { "id": 3, "name": "album", "pic_str": "1234" },
            "alia": ["also known as"],
            "dt": 210000,
            "fee": 8,
            "pc": null,
            "mv": 0,
            "h": { "br": 320000, "size": 8400000 },
            "privilege": { "id": id, "st": 0 },
            "publishTime": 0
        })
    }

    /// An envelope shaped like the real one, small enough to assert on.
    fn playlist_envelope() -> String {
        serde_json::json!({
            "ok": true,
            "status": 200,
            "body": {
                "code": 200,
                "privileges": [{ "id": 1, "fee": 8, "payed": 0, "st": 0 }],
                "playlist": {
                    "id": 42,
                    "name": "list",
                    "trackCount": 2,
                    "creator": { "nickname": "someone", "userId": 7 },
                    "trackIds": [
                        { "id": 1, "v": 8, "alg": null, "rcmdReason": "" },
                        { "id": 2, "v": 3, "alg": null, "rcmdReason": "" }
                    ],
                    "tracks": [song(1)]
                }
            },
            "cookie": ["MUSIC_U=redacted"]
        })
        .to_string()
    }

    fn song_envelope() -> String {
        serde_json::json!({
            "ok": true,
            "status": 200,
            "body": {
                "code": 200,
                "songs": [song(1), song(2)],
                "privileges": [{ "id": 1, "downloadMaxbr": 999000 }, { "id": 2 }]
            },
            "cookie": []
        })
        .to_string()
    }

    fn assert_is_a_row(track: &Value) {
        let kept: Vec<&String> = track.as_object().unwrap().keys().collect();
        assert_eq!(kept.len(), TRACK_FIELDS.len(), "kept exactly the whitelist");
        for field in TRACK_FIELDS {
            assert!(track.get(field).is_some(), "{field} is read by the frontend");
        }
        // `al` and `ar` whole, because `ensureAlbumPicUrl` needs `pic_str`.
        assert_eq!(track["al"]["pic_str"], "1234");
        assert_eq!(track["ar"][0]["name"], "artist");
    }

    #[test]
    fn playlist_detail_keeps_the_header_the_manifest_and_the_rows() {
        let out = project("playlist_detail", &playlist_envelope()).expect("known shape");
        let value: Value = serde_json::from_slice(&out).unwrap();
        let body = &value["body"];

        assert!(body.get("privileges").is_none(), "privileges is dead weight");
        assert_eq!(body["code"], 200, "the small body fields survive");

        let playlist = &body["playlist"];
        assert_eq!(playlist["trackIds"], serde_json::json!([1, 2]));
        assert_eq!(playlist["creator"]["nickname"], "someone");
        assert_eq!(playlist["trackCount"], 2);
        assert_is_a_row(&playlist["tracks"][0]);
    }

    #[test]
    fn song_detail_keeps_the_rows_and_drops_the_privileges() {
        let out = project("song_detail", &song_envelope()).expect("known shape");
        let value: Value = serde_json::from_slice(&out).unwrap();
        let body = &value["body"];

        assert!(
            body.get("privileges").is_none(),
            "only DownloadSong reads these, and it does not come through here"
        );
        assert_eq!(body["songs"].as_array().unwrap().len(), 2);
        assert_is_a_row(&body["songs"][0]);
        assert_eq!(body["songs"][1]["id"], 2, "order is the caller's identity");
    }

    #[test]
    fn only_the_projectable_endpoints_project() {
        for endpoint in ["lyric_new", "song_url_v1", "user_playlist", ""] {
            assert!(project(endpoint, &song_envelope()).is_none(), "{endpoint}");
        }
    }

    /// `cache::is_storable` reads an envelope's shape rather than parsing it, so
    /// anything that builds one by hand has to put `ok` first.
    #[test]
    fn the_envelope_keeps_its_key_order() {
        let out = project("playlist_detail", &playlist_envelope()).unwrap();
        let out = String::from_utf8(out).unwrap();
        assert!(out.starts_with(r#"{"ok":true,"status":200,"body":"#), "{out}");
        assert!(out.ends_with(r#","cookie":["MUSIC_U=redacted"]}"#), "{out}");
    }

    /// A non-200 upstream answer is a successful call the caller has to see in
    /// full — 301 "not logged in" is read out of it.
    #[test]
    fn a_failed_call_is_forwarded_untouched() {
        let failed = r#"{"ok":false,"status":301,"body":{"code":301},"cookie":[]}"#;
        assert!(project("playlist_detail", failed).is_none());
        assert!(project("song_detail", failed).is_none());
    }

    #[test]
    fn an_unexpected_shape_is_forwarded_untouched() {
        let empty = r#"{"ok":true,"status":200,"body":{},"cookie":[]}"#;
        assert!(project("playlist_detail", empty).is_none());
        assert!(project("song_detail", empty).is_none());
        assert!(project("song_detail", "not json at all").is_none());
        let odd_row = r#"{"ok":true,"status":200,"body":{"songs":[{"id":1},2]},"cookie":[]}"#;
        assert!(project("song_detail", odd_row).is_none());
    }

    /// Dropping one id would shorten the manifest, which is a wrong track count,
    /// a wrong scroll height and a hydrate cursor that never reaches the end.
    #[test]
    fn a_manifest_entry_without_an_id_leaves_the_manifest_raw() {
        let mut value: Value = serde_json::from_str(&playlist_envelope()).unwrap();
        value["body"]["playlist"]["trackIds"][1] = serde_json::json!({ "v": 3 });
        let out = project("playlist_detail", &value.to_string()).unwrap();
        let projected: Value = serde_json::from_slice(&out).unwrap();
        assert_eq!(
            projected["body"]["playlist"]["trackIds"][0]["id"], 1,
            "left as [{{id, …}}] so the frontend's other branch handles it"
        );
    }

    #[test]
    fn a_track_without_alia_still_gets_an_array() {
        let mut value: Value = serde_json::from_str(&song_envelope()).unwrap();
        value["body"]["songs"][0]
            .as_object_mut()
            .unwrap()
            .remove("alia");
        let out = project("song_detail", &value.to_string()).unwrap();
        let projected: Value = serde_json::from_slice(&out).unwrap();
        assert_eq!(projected["body"]["songs"][0]["alia"], serde_json::json!([]));
    }
}
