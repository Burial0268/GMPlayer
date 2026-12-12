//! Which read endpoints still answer when forced onto xeapi (the Android client's transport)?
//! Anonymous and read-only. `cargo test -p ncm-core --release --test live_xeapi_probe -- --ignored --nocapture`

use ncm_core::NcmCore;

const PROBES: &[(&str, &str)] = &[
    ("song_detail", r#"{"ids":"347230"}"#),
    ("lyric_new", r#"{"id":"347230"}"#),
    ("simi_song", r#"{"id":"347230"}"#),
    ("playlist_detail", r#"{"id":"3778678"}"#),
    ("playlist_track_all", r#"{"id":"3778678","limit":"5"}"#),
    ("album", r#"{"id":"32311"}"#),
    ("artist_detail", r#"{"id":"6452"}"#),
    ("artist_album", r#"{"id":"6452","limit":"5"}"#),
    ("top_playlist", r#"{"limit":"5"}"#),
    ("top_playlist_highquality", r#"{"limit":"5"}"#),
    ("top_artists", r#"{"limit":"5"}"#),
    ("toplist", "{}"),
    ("personalized", r#"{"limit":"5"}"#),
    ("search_suggest", r#"{"keywords":"jay"}"#),
    ("search_hot_detail", "{}"),
    ("cloudsearch", r#"{"keywords":"jay","limit":"5"}"#),
    ("comment_music", r#"{"id":"347230","limit":"5"}"#),
    ("mv_detail", r#"{"mvid":"5436712"}"#),
    ("simi_playlist", r#"{"id":"347230"}"#),
    ("login_qr_key", "{}"),
    ("song_url_v1", r#"{"id":"347230","level":"standard"}"#),
    ("song_url_v1", r#"{"id":"347230","level":"lossless"}"#),
];

/// The PC client, with the cookie's appver matching the UA's client version.
const PC_UA: &str = "Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36 Chrome/91.0.4472.164 NeteaseMusicDesktop/3.1.29.205117";
const PC_COOKIE: &str = "os=pc; appver=3.1.29.205117; osver=Microsoft-Windows-10-Professional-build-19045-64bit; channel=netease";

fn summary(out: &str) -> String {
    let v: serde_json::Value = serde_json::from_str(out).unwrap_or_default();
    let body = &v["body"];
    let code = body["code"].clone();
    let msg = body["message"].as_str().or(body["msg"].as_str()).unwrap_or("");
    let url = body["data"][0]["url"].as_str().map(|u| if u.is_empty() { " url=empty" } else { " url=yes" }).unwrap_or("");
    format!("ok={} code={}{} {}", v["ok"], code, url, &msg.chars().take(24).collect::<String>())
}

#[tokio::test]
#[ignore = "hits music.163.com"]
async fn which_endpoints_answer_over_xeapi() {
    let core = NcmCore::new(None).await.expect("isolate");
    for (endpoint, query) in PROBES {
        let mut forced: serde_json::Value = serde_json::from_str(query).unwrap();
        forced["crypto"] = "xeapi".into();
        // `fresh` so the forced call is not answered from the default call's cache entry.
        let mut pc: serde_json::Value = serde_json::from_str(query).unwrap();
        pc["crypto"] = "eapi".into();
        pc["ua"] = PC_UA.into();
        pc["cookie"] = PC_COOKIE.into();
        let own = core.call_fresh(endpoint, query).await.map(|o| summary(&o)).unwrap_or_else(|e| e.to_string());
        let xe = core.call_fresh(endpoint, &forced.to_string()).await.map(|o| summary(&o)).unwrap_or_else(|e| e.to_string());
        let pc = core.call_fresh(endpoint, &pc.to_string()).await.map(|o| summary(&o)).unwrap_or_else(|e| e.to_string());
        println!("{endpoint:26} own: {own:44} | xeapi: {xe:44} | pc-eapi: {pc}");
    }
}

#[tokio::test]
#[ignore = "hits music.163.com"]
async fn the_anonymous_handshake_over_each_identity() {
    let core = NcmCore::new(None).await.expect("isolate");
    let android = r#"{"crypto":"xeapi","cookie":"os=android; appver=9.5.61.260802021928; osver=12; versioncode=9005061; mobilename=HBN-AL00"}"#;
    let pc = serde_json::json!({ "crypto": "eapi", "ua": PC_UA, "cookie": PC_COOKIE }).to_string();
    for (name, query) in [("xeapi android", android.to_string()), ("eapi pc", pc)] {
        let out = core.call_fresh("register_anonimous", &query).await.unwrap();
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        let token = v["body"]["cookie"].as_str().is_some_and(|c| c.contains("MUSIC_A="));
        println!("{name:14} code={} MUSIC_A={token} msg={}", v["body"]["code"], v["body"]["message"].as_str().or(v["body"]["msg"].as_str()).unwrap_or(""));
    }
}

/// Does the persisted store end up holding a real NMTID, and do PC reads pass once it does?
#[tokio::test]
#[ignore = "hits music.163.com"]
async fn a_persisted_nmtid_carries_pc_reads() {
    let dir = std::env::temp_dir().join(format!("ncm-probe-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    for launch in 1..=2 {
        let core = NcmCore::new(Some(dir.clone())).await.expect("isolate");
        let mut refused = 0;
        for (endpoint, query) in PROBES {
            let out = core.call_fresh(endpoint, query).await.unwrap();
            if out.contains(r#""code":-462"#) {
                refused += 1;
            }
        }
        let nmtid = std::fs::read_to_string(dir.join("nmtid")).unwrap_or_default();
        println!("launch {launch}: -462 on {refused}/{} reads; stored NMTID {}", PROBES.len(), if nmtid.is_empty() { "none".into() } else { format!("{}… ({} chars)", &nmtid[..3.min(nmtid.len())], nmtid.len()) });
    }
    let _ = std::fs::remove_dir_all(&dir);
}

/// A page load's worth of calls at once, per transport: does a concurrent burst over xeapi
/// time out where the same burst over eapi does not?
#[tokio::test(flavor = "multi_thread")]
#[ignore = "hits music.163.com"]
async fn a_concurrent_burst_over_each_transport() {
    let core = std::sync::Arc::new(NcmCore::new(None).await.expect("isolate"));
    for crypto in ["xeapi", "eapi", "xeapi"] {
        let started = std::time::Instant::now();
        let mut set = tokio::task::JoinSet::new();
        for (endpoint, query) in PROBES.iter().take(12) {
            let mut q: serde_json::Value = serde_json::from_str(query).unwrap();
            q["crypto"] = crypto.into();
            let core = core.clone();
            let endpoint = endpoint.to_string();
            set.spawn(async move {
                let t = std::time::Instant::now();
                let out = core.call_fresh(&endpoint, &q.to_string()).await.unwrap_or_default();
                (endpoint, t.elapsed().as_millis(), out.contains("timeout"), out.contains(r#""ok":true"#))
            });
        }
        let mut results = Vec::new();
        while let Some(r) = set.join_next().await {
            results.push(r.unwrap());
        }
        let timeouts = results.iter().filter(|r| r.2).count();
        let ok = results.iter().filter(|r| r.3).count();
        let slowest = results.iter().map(|r| r.1).max().unwrap_or(0);
        println!("{crypto:6} burst of {}: ok {ok}, timeouts {timeouts}, slowest {slowest}ms, wall {}ms", results.len(), started.elapsed().as_millis());
    }
}
