# Repository Guidelines

## Agent Notes

Address the project owner as the Operator. This file is the shared guide for all coding agents; `CLAUDE.md` is a symlink to it. It holds only the rules. `LESSONS.md` has a section of the same name for each area below, with the mechanism, the constants, the measurements, and what was tried and reverted.

- Before changing an area, read its `LESSONS.md` section, or `grep -n '<symbol>' LESSONS.md` (each line there is a whole paragraph).
- Record new lessons there. Add a line here only for a rule that is easy to break and that the code does not show, and leave constants in the code.

## Working Rules

1. **Never guess an interface.** Read the source or the docs before calling it.
2. **Clarify an ambiguous requirement first.** Ask, get the answer, then write code.
3. **Never invent the workflow.** Unclear product behaviour is confirmed, not reconstructed.
4. **Reuse before you add.** Look in `src/utils/`, `src/composables/` and `src/components/Common/`, then the feature's own folder.
5. **Never break the architecture for convenience.** The layering is enforced by tests.
6. **Say what you do not know.** Name the gap instead of writing over it.
7. **Map the blast radius before changing logic.** Grep the callers; measure DSP changes.
8. **Test by risk, not by volume.**
9. **Verify before you fix.** Reproduce the problem, do not hypothesise it.
10. **No speculative defensive code.** Handle the boundaries that actually occur.
11. **Comments are short and explain why.**
12. **Do not reinvent the wheel.** Prefer a maintained dependency or what is already in the tree.
13. **Write plainly.** No padding; bold labels a term, it does not make a sentence truer.
14. **Log deliberately.** At a level that matches the event — no silence, no flood.
15. **Never touch git history on your own.** Commit, push, tag and branch wait for an instruction.

## Project Overview

GMPlayer is a Vue 3 + Vite music player for Netease Cloud Music and local files, shipped as a web/PWA build and as a Tauri 2 app for desktop and Android. License: AGPL-3.0.

- **Tauri**: Rust owns playback, the queue order and AutoMix (`src-tauri/crates/audio-backend`), and the OS media session, listen reports and downloads (`src-tauri/src/`). The page mirrors it through one ordered event stream and must keep working when it is frozen or recreated.
- **Web**: the WASM build of the same backend plays, `BufferedSound` carries the song its AutoMix brings in, and the page owns the queue. Shared code is gated on `isTauri()`.
- **Netease API**: on Tauri, requests go through the embedded `ncm-core` (upstream's JS in QuickJS) by default, or a deployed API server if the user picks it; the web build has only the latter. Both must behave the same.
- **Windows**: the main window is the playback master. The mini player, desktop lyrics, taskbar lyrics and tray popup (`src/views/`, `slave-main.ts`) follow through `src/utils/tauri/player/bridge.ts`.

## Project Structure

A pnpm workspace: `src/` is the app, `packages/` (`@gmplayer/*`, TypeScript source, no build step) the code that needs neither a store nor the UI. A package never imports from `src/`. A dependency both use has its version in the `catalog` of `pnpm-workspace.yaml`, so there is one copy of it.

- `packages/lyrics`: parsing and normalizing lyrics, line breaking and timing. `packages/automix`: the web AutoMix's analysis, curves and planning. `packages/audio-protocol`: the messages, tickets and timeline shared with the Rust backend.
- `src/api/`: Netease and feature API modules. `src/store/`: Pinia stores; playback state is coordinated in `musicData.ts`, implemented in `store/music/`. A store calls the playback engine through `store/playbackEngine.ts`, never by importing it.
- `src/components/Player/`: player UI. `src/libs/apple-music-like/`: the AMLL lyric view. `src/views/`: routed pages and slave windows.
- `src/utils/AudioContext/`: playback engine. `player/` starts, controls and follows the playing sound, `sound/` is the `ISound` contract and its implementations, `native/` keeps the Rust backend in step, `analysis/` is the Web Audio chain, `AutoMix/` the web AutoMix.
- `src/utils/tauri/`: window, tray, bridge and native helpers. `src/locale/`: `zh-CN` and `en`.
- `src-tauri/src/`: app and window code. `src-tauri/crates/`: Rust workspace crates.
- `patches/`: pnpm patches for AMLL core and motion-v; re-check them on every upgrade (`LESSONS.md` says how).

## Commands

Use PNPM.

- `pnpm install`, `pnpm dev`, `pnpm build` (to `dist/`), `pnpm preview`.
- `pnpm lint` / `pnpm lint:fix` (oxlint), `pnpm fmt` / `pnpm fmt:check` (oxfmt), both on `src/` and `packages/`.
- `pnpm test` runs every frontend suite, `pnpm test:<suite>` one (listed in `package.json`, defined in `scripts/run-tests.mjs`). One test, after its suite has been bundled by a run: `node --test --test-name-pattern="<name>" .cache/frontend-tests/<suite>.test.cjs`.
- `cd src-tauri && cargo check`; `cargo test -p <crate> [test_name]`, e.g. `-p gmplayer-audio-backend`, `-p gmplayer-automix-analysis`, `-p ncm-core`.
- `pnpm build:wasm`, or `build:wasm:analysis` / `:audio-backend` / `:lyric-segmenter`: rerun after changing that crate.
- `pnpm build:ncm-protocol`: rerun after editing `ncm-core/js/shim` or its build script. The bundle `js/ncm-protocol.js` is committed, and CI runs `pnpm check:ncm-protocol`.
- CI: `.github/workflows/checks.yml` runs the tests, lint and types on every pull request, and compiles the app on Windows and macOS; `build-app.yml` runs the same checks before it builds.
- `pnpm tauri <args>`; Android arm64: `pnpm tauri android build --target aarch64`.

## Environment

PNPM 12+, Node.js, Rust 1.100+, a C/C++ compiler and libclang (FFmpeg decoder, AutoMix stretcher), and `.env` with `VITE_MUSIC_API` pointing to a Netease Cloud Music API endpoint. Optional: `VITE_UNM_API`, `VITE_SITE_TITLE`, `VITE_SITE_DES`. Never commit secrets or private endpoints.

Android also needs an NDK (`NDK_HOME`, or the newest under `$ANDROID_HOME/ndk`), a JDK (`JAVA_HOME`) and libclang. `'stdbool.h' file not found` at `rquickjs-sys` means the bindgen environment is missing. `scripts/tauri.mjs` (`pnpm tauri`) supplies it and mirrors the Android job in `.github/workflows/build-app.yml`; keep the two in step. Do not export those variables in a shell instead: Gradle re-invokes `pnpm tauri` from a daemon that outlives it.

## Coding Style

`.oxfmtrc.jsonc` defines frontend formatting. Use `<script setup>`, PascalCase components, `useXxx` composables, domain-named stores and the `@` alias for `src/`. Do not edit the generated `auto-imports.d.ts` or `components.d.ts`. Rust follows rustfmt style, but do not run `cargo fmt`: the tree is not rustfmt-clean, so it reflows unrelated files. Check an edited file with `rustfmt --edition 2024 --check <file>`.

## Testing & Validation

Frontend changes: the affected `pnpm test:<suite>`, `oxfmt --check` and `oxlint` on what changed, `pnpm build` when practical, and the UI flow by hand in `pnpm dev`. Rust changes: `cargo check`, plus focused `#[test]` coverage for nontrivial logic. Cargo builds can regenerate `src-tauri/gen/schemas/`; leave that out of the change.

## Architecture Notes

### Layering and resource rules

- `sound/types.ts` is the contract: `position`/`volume` are read-only, `seekTo`/`setVolume` write them. Narrow to `BackendSound` with `isBackendSound`, never `instanceof NativeRustSound`.
- `SoundManager` owns the active `ISound`; `activeSound` is the same slot as a read-only ref. There is no `window.$player`.
- What differs between systems lives in platform files, and shared code asks them. A Rust area that differs has a `platform/` folder whose `mod.rs` holds the `cfg`s; a new difference is a new item in every backend. The page asks `utils/app/platform.ts`, and platform styles go in `style/platform/`. `pnpm test:platform-split` keeps the exceptions, each with its reason.
- In `audio-backend/src/player/`, `mod.rs` holds only the `AudioPlayer` struct, construction and `run()`. New logic goes in the module that owns the concern.
- `audio-backend` requires zero abstraction overhead, low latency and minimal resource use. Keep blocking work, allocation, device enumeration and heavy setup out of audio callbacks and hot loops; prefer concrete types, preallocation, block-level processing and explicit bypass paths over dynamic dispatch or per-sample checks. DSP/EQ work included.

### Event ordering and the timeline

- `EventBus::emit` (`player/bus.rs`) is the one ordering point: it numbers the event (`seq`), stamps `epoch`, `ack` and `at`, and writes the session snapshot under one lock. Nothing else writes the snapshot, and there is no polling command or global emit beside the stream.
- Subscribing is a handshake that starts with a `hello` snapshot. For a fresh one, call `transport.resync()` and read the `hello` synchronously in the stream handler, never beside the stream.
- Commands and seeks share one FIFO. Whether an event is older than a command is answered by its `CommandTicket` (`acknowledgedBy`), never by timing.
- An epoch is bumped only where playback restarts from a new source, never for a seek, pause or output rebuild, and never goes back. "Retired" means an older epoch, not a different one. Position guards apply within an epoch and do not run across one.
- Play state is `PlaybackPhase`, derived only in `derive_phase` (`player/status.rs`). A new state is a new `PhaseInputs` field there. On Tauri the page's `adoptBackendPlaybackPhase` is the one writer of `playState`, `isLoadingSong` and `loadingStage` for what the backend decides, and takes intent only from an event that acknowledges the newest play-intent command. `getTransportBlocked` is the one rule for disabling play/pause.
- A backend track change is one event, `TrackChanged`. Every path that starts a track calls `emit_track_changed`, once per epoch and ahead of the events that describe it; those refresh state and announce nothing.
- The page adopts a change in `NativeRustSound.adoptTrack`, from the event or from a resync `hello`. Reconcile on `identity`, never on the index alone, and never require a flag armed in advance.
- `adoptBackendTrack` (`player/adoptTrack.ts`) is the funnel for every backend track change and re-arms AutoMix with `onTrackStarted`. Never call `cancelCrossfade()` there: it reverts the transition destructively.
- Native seek flushes queued PCM and moves the source position. It never calls `DeckMixer::clear_all`/`clear_deck` or bumps the active writer generation; that is for replacing, cancelling or retiring a chain.
- The backend is the authority on play state and time. The page may run its last word on, and may show a command's result early until an event acknowledges the command; it never keeps a value of its own against a newer one, and never stores or sends on a position it read earlier as the time now. A position is told with when it was true (`at`) and whether it runs on (`running`), and then wins, behind the page's clock or ahead of it.
- After a frontend seek or autoresume, delayed older position events must not overwrite the optimistic anchor. A new track's anchor is taken through `BackendClock.beginTrack`, never `accept`.
- Lifecycle gating (`whileActive` in `player/backendSound.ts`) asks whether this is `SoundManager`'s current sound, since a sound outlives its first track. `SoundLoad.songId` is only for load races.
- A duration of zero means unknown; never publish or prefer it.

### Queue, planner and session adoption

- The native queue is a bounded prefill window (`NativeQueuePrefill.ts`), not a mirror of the playlist, and track ends are backend-initiated while it is applied. Keep the fallback timers that restore the JS `end` path. Prefill stays off for web and listen-together.
- Manifests are told relative to the last one and matched by object. Queue rows, like all playlist and song entries (`utils/rawEntry`), are replaced, never edited in place.
- `TrackIdentity` identifies a track across resolvers. `SongData::get_id` is a URL and does not.
- The loaded track wins over what the page claims: `SetPlaylist` without `play_index` replaces the queue contents only, and a manifest's `cursorIdentity` is adopted only when `current_identity` is `None`.
- "Previous" is play history (`Planner::peek_prev`), not a walk back along the order. Pass the direction through to `commit`/`commit_back`.
- Random mode shuffles the queue, and every consumer walks `index ± 1` over one order. On Tauri only `ManifestStore::set_owning_order` decides the permutation and the page mirrors it (`adoptBackendQueueOrder`); on the web the JS shuffle does. `compute_next` never reshuffles on wrap.
- A move made while shuffled also queues `orderEdits` (`queueNativeOrderEdit`). `requestNativeReshuffle` creates an id only for a new user request, and its token is applied only once the mirror succeeded.
- `NativeQueueOrderChanged` is emitted after `SessionControlsChanged`, and adopting it is gated on random mode. Every in-place reorder goes through `applyQueueOrder`, or Player's sync watcher reloads the playing song.
- Code that reacts to backend events without owning a controller registers with `onBackendEvent` (`utils/tauri/audio/backendEvents.ts`).
- Native personal FM is a Rust-owned reservoir (`personal_fm.rs`). While it runs, JS never replaces its manifest or queue, and an empty reservoir waits for its refill.
- `last_session.rs` records what the backend last played, as it changes and never at exit (tmp + rename). The page resumes from it only when the `hello` snapshot is idle and FM is off, and adopts its queue only at `manifestRevision === 0`, queue before track.
- On Tauri the app sends listen reports and the listen-together keepalive from the event stream (`src-tauri/src/ncm/reports.rs`). The listen is `relay_play_state_submit` then `scrobble_v1`, never `scrobble` or hand-built weblog entries.
- A friend multi room runs on the server's clock and a pause is local. The player reads `RoomClock` before it opens the output; never correct a resume from an event. A skip is sent once per `bizId`.
- Every write to the deployed API carries a process-monotonic `timestamp`, or its cache answers it. Rust features reuse `source_resolver::call_ncm`; never add another envelope parser.
- Endpoint contracts live in `src/api/`. A like needs an explicit body `code: 200`. Leaving a room is `listentogether_end` for host and guest, and a failed exit keeps the session.

### Decoding and streamed sources

- Symphonia first, then the static FFmpeg fallback, chosen before a concrete worker is spawned. Metadata and AutoMix analysis use the same fallback. The vendored `ffmpeg-audio` must keep setting `pkt_timebase` before opening the codec.
- A remote track plays while it downloads, so every reader of a downloaded path goes through `source::open`/`open_playback`, never `File::open`.
- Pre-roll silence never consumes a decoded frame.
- Buffering is a state, not a pause: `playback_intent` stays untouched, and every path that unpauses the output or publishes a playing anchor consults `stream_buffering`.
- Accept a `Range` answer only as a `206` whose `Content-Range` starts where asked, and read every body for its declared length. A body that fails part-way is resumed.
- A finished download is kept only when it hashes to the md5 its resolver declared. Cache by that md5, never by URL.
- Never pool `ureq` connections on the resolver or source-download paths: a reused one handed over the previous track's body. `ncm-core`'s reqwest client is separate and does pool.

### Audio output

- Producers wait on full rings (`ProducerWait`), so every control path that can interrupt a push must unpark the producer, and a change to deck state through an atomic must poke the mixer's control channel.
- The probe and open paths build `OutputDeviceKey` identically, and the enumeration fallback never calls `default_output_config()` per device.
- `cpal` is declared per target: `realtime` for desktop, deliberately absent on Android. Do not merge the tables or change `stable_buffer_size` without a concrete platform reason.
- Windows: device work runs on threads this crate owns, after `ensure_audio_apartment()`, never on Tokio's blocking pool, and never calls `CoUninitialize`. Never use CPAL's `DeviceHandle::DefaultOutput`; `platform::default_output_device` resolves the endpoint. The notification client only flips an atomic.
- An output that will not open is reported (`LoadError`, `PlannedStart::OutputUnavailable`), never left pending or blamed on the track.
- Notifications belong to `output/device_watcher/`, endpoints and COM to `output/platform/`. `source/` must not depend on the decoder.
- `automix-analysis` holds pure PCM algorithms: no curves, caches or orchestration. Streamed analysis (`analyze_pcm`) must equal `analyze_mono_samples` exactly; never replace its scratch reads with compressed-source seeks.

### Analysis frames and cross-window sync

- The wire spectrum is a reduced copy; `LowFreqBins` reads the raw buffer. Keep them separate.
- On Tauri, `AnalysisPacer` merges analysis into one paced event, sent only while the big player is open. Never add another per-frame stream to the page: each IPC crossing left renderer memory behind when WebView2 was last measured.
- Other windows sync by anchors (`player/communication.ts`), sent on discontinuities plus a slow heartbeat, and read from the sound as they are stamped (`payloads.ts`), never from the store. Their clocks run by the anchor's `isRunning`; `isPlaying` is for the buttons. Keep the payload wire-compatible, with no per-frame broadcasts.
- Through an AutoMix the other windows show the incoming song (`shownTrack`) from `automixCrossfadeStarted`. A target `TrackChanged` already adopted is not committed again.

### OS media session

- Rust owns the media session in both directions on every platform (`src-tauri/src/media`). Never add a frontend listener for system media actions. On desktop `SetRate` and `SetVolume` are deliberately not handled.
- `crates/now-playing-controls` logs through `tracing`; its `log` feature must stay on, or nothing reaches the log.
- `clear_session` disables the session and never destroys it, and never emits a transport action.
- Android: `MediaSessionController` is process-scoped, `PlaybackService` is demoted and never stopped, and a bitmap handed to the framework is never recycled. Audio-focus policy lives in the controller. Keep the notification icon a monochrome vector.
- Pushes are async, bounded (`APPLY_TIMEOUT`) and coalesced. A new `MediaCommand` variant must teach `coalesce` how it supersedes, and one that touches the transport carries `is_playing`, `is_loading` and `position` together.
- A position and the instant it was true are one value: `anchorPosition()` is the only writer of both, and an old position is never stamped with the publish time. Steady playback pushes no positions, except to MPRIS.

### Session controls: play mode and favourite

- Both have one copy, `AudioPlayer.session_controls`. The page patches it (`SetSessionControls`), the OS sends intents (`SetNextPlayMode`, `ToggleFavourite`), and `SessionControlsChanged` is emitted only on a real change. Adopting it never republishes, and writes `playSongMode` directly.
- The backend derives the heart from its own credential and likelist. Unknown means `false`, Netease ids stay strings, and the page withholds `favourite` while its `likeList` is empty.
- `like` is the string `"true"`/`"false"`, never a JSON boolean: upstream turns `false` into a like. `localTransport.buildQuery` coerces booleans in `params`; it never restrings numbers, which are part of the cache key.

### Netease API (`ncm-core`), caching and playlist writes

- Only the number of requests is worth optimizing; one endpoint call is one HTTP request. Six in flight per host is a politeness ceiling. A `timeout` is never resent.
- Never send `X-Real-IP`/`X-Forwarded-For`.
- A crate declares its own wire features: `ncm-core` declares reqwest's `http2` itself.
- The cache strips cookies from what it stores. `invalidated_by` names every list a write disturbs, and lists the app mutates get no stale window.
- A playlist write reaches every surface through `utils/library/playlistMutations.ts`: patch from what is known, then quietly reconcile the one visible page, never the whole playlist. Report a write only once accepted, and only when something changed.
- A reconcile skips the cache read (`NcmCore::call_fresh`, the `fresh` flag). Use it on reconcile paths only.
- `PlayListView` reloads only on an id change and revalidates quietly in `onActivated`. Anything needing its own debounce cadence keeps its own timer handle.
- `batch` groups by every parameter but the id (`level` and `cookie` above all), and its allowlist names every response array to split.
- Envelopes built in Rust emit `ok`, `status`, `body`, `cookie` in that order, by hand: the cache reads the shape.
- `not a function` from an endpoint is a gap in `js/shim`, not an upstream failure: diff the upstream module under `ncm-core/.cache/api-<version>/`. `axios.js` stays CommonJS, and `node-zlib.js` keeps `zstdCompressSync`.
- Client identity decides whether a listen counts, and `code: 200` proves nothing; only the listen history does. Read the identity paragraphs in `LESSONS.md` before touching `device_id`, `client_sign`, `WEB_ON_ANDROID`/`PC_ON_ANDROID`, `neteaseRemoteIdentity` or `checktoken-v4.js`. Never retry a login's `8810`.
- Prefetch hints must stay droppable: a permit is tried, never awaited, and a hint never builds the isolate. Hint upcoming tracks only, spelled exactly like the real call, and never `song_url_v1`.
- Live tests that count requests take the `COUNTING` guard before building their isolate.

### Downloads and the local library

- Downloads are Rust-owned (`src-tauri/src/download/`) and use the playback NCM transport. Credentials stay in memory, never in `download.json`.
- Android has no default directory: the target is a SAF grant narrowed to a `GMPlayer` child. Do not use `MediaStore`.
- A split download is n part files, never one preallocated file with holes, and its split is stored on the task, never recomputed.
- Tags are written inside `commit_parts`, before the rename, and a tagging failure never fails the download. Translation and romanisation go to `LyricCompanions`, not into the file, and `referenced_lyric_files` must name them.
- A finished download announces itself with `notifyLocalTracksChanged`.
- A SAF grant covers a tree: test coverage (`grant_uri_for`), not equality. `local_source_remove` releases the locator as given.

### Lyrics

- Parsing and normalization of LRC, YRC and TTML live in `packages/lyrics/`, fetching in `src/utils/lyrics/`; AMLL renders the rich views.
- Word segmentation is ours: `utils/lyrics/segmenter.ts` patches `Intl.Segmenter.prototype.segment`, never the constructor, backed by the `lyric-segmenter` WASM in a worker. Check anything order-sensitive on `pnpm build && pnpm preview`, not `pnpm dev`.
- Never release a held segmenter worker (`holdLyricSegmenter`). Anything that segments other strings calls `prepareLyricSegments` first.
- The crate stays free of C dependencies (Vercel has no clang). An unknown word goes in `data/lyric-words.txt` plus a line in `reported_lines_do_not_break_inside_a_word`; `data/cutword-words.txt` is generated.
- In `packages/lyrics`, `lineBreak` mirrors the balancer in the AMLL patch, and `timeline.ts` and `interludeDots.ts` port AMLL's timing. Keep them in step with the patch and with every AMLL upgrade (`pnpm test:lyric-line-break`, `test:lyric-timeline`). Reproduce layout bugs in a headless phone viewport.
- The lyric view (`useLyricClock`) calls `resetScroll()` before a forced `setCurrentTime(t, true)`, and returns to the playing line with `LayoutReason.DiscreteScroll`.
- AMLL's frame loop rests while nothing moves (`useLyricFrames`): whatever the next frame is to show goes through `calcLayout` or the patch's `unsettle()`, or it does not appear.
- Desktop lyrics: text is two opaque colours, never translucent. A row's structure never changes as it lights, rows that do not fit shrink and then fade but are never cut, and the clock never steps back for a small drift.

### Frontend rendering and memory

Blending, frosted glass and WebKit:

- Never move many `backdrop-filter` boxes at once on WebKit. A badge repeated on covers uses `--badge-glass`/`--badge-tint`.
- A `plus-lighter` box with no `transform` or `will-change` of its own goes in the list in `style/platform/webkit.scss`; list rows stay out.
- A fade or move over blending boxes is each box's own CSS transition, never a variable written every frame, and must not replace a `transition` the box already has. Check it in a slowed film.
- On a phone `global.scss` scales every pressed `button` and `[role="button"]`, which isolates the blending text in it: such a box sets `transform: none`.
- A mask that has to follow a scroll stands still in a box moved by `translate` (`ListEdgeFade`); an animated `mask-position` trails a quick scroll. Check it with a real fling, never by setting `scrollTop`.
- Where a mask fades out at a right or bottom edge that an ancestor clips too, the content ends 2px inside the mask, or its last column of pixels shows through (`OverflowMarquee`).
- What is out of sight stops rendering (`covered`, `desktop-parked`, `parked`). Whatever ends such a state on `transitionend` also needs a timer. Under `content-visibility: hidden` nothing may start a transition or animation: it never ends, and frames run for it. No `view()` timelines on WebKit.
- No endless SVG (SMIL) animation off screen, naive's `n-spin` included: a lazy cover's spinner uses `.cover-spinner`.

Updates:

- A `<Motion>` restarts its animation on every update. Bind module constants, or computeds that change only when a value does; never object literals or calls in `:animate`, `:style` or `:initial`.
- What follows a finger goes through `createPoses` (`utils/ui/poses.ts`), and a vertical drag through `utils/ui/verticalDrag.ts`: `transform`, `translate` and `opacity` only, and the rest of the way after the release is the compositor's. Flip the store, `inert` or a mount after `yieldToBrowser()`, never in a gesture's first frame or its release.
- Read high-frequency state in a small leaf component (`SongSlider.vue`), never in a Motion's slot or a layout. Diagnose this with a Performance recording, not a memory dump.
- A per-frame custom property is registered with `inherits: false` and set on the elements that read it, not on an ancestor.
- A page's cover colours are bound where they are read (`usePageAccent`, `shellAccent`), never on `<html>`. Nothing reads style or layout while a page mounts; a `ResizeObserver` answers in the same frame.
- Give a background renderer a loaded `<img>`, never a URL: AMLL's `setAlbum(url)` fails without rejecting. Set it again on `webglcontextrestored`, and do not `pause()` a renderer in static mode.
- A minimized window draws no frames while songs go on changing, and may still call itself visible. A picture that changes with the song and drops the last one only as frames are drawn (a crossfade, AMLL's background) takes its address through `usePerFrame`.
- A cover in a grid is asked for with `cardCoverUrl` and the width it is shown at.
- The big player is created on first open, or when idle in the phone layout: check `music.bigPlayerMounted`. Start-up loads neither AMLL's renderer nor Pixi.
- A kept-alive list reloads only when its address differs from the one it last loaded, or that load failed. A sheet that mounts on opening starts its spring after `yieldToBrowser()`.

Insets and corners:

- The phone shell (≤768px) clears `--app-safe-area-*` itself; the wide shell and the desktop big player add `--app-shell-edge-*`. A control that hides the system bars clears the cutout and corners itself.
- A moving full-screen surface holds `--app-corner-radius` constant from first frame to last. Two exceptions: a held card's lower corners, and the phone's player, whose corners go from the mini bar's square ones to the screen's (Material's container transform), never to a capped radius.
- A card in a sheet uses `var(--sheet-card-radius, var(--radius-md))`.

Mobile pages and back navigation:

- Every phone page is a sheet of its own (`AppLayerHost.vue`), and gestures move only the sheet. Padding goes on `.route-surface-content`, never on the scroller. Find a page's scroller with `utils/ui/pageScroller.ts`, never `.n-scrollbar-container`.
- The page under an edge swipe is the real parent, borrowed from `KeepAlive`, or a main tab shown where it is. Give it and its scroll offset back on every path.
- A page's first `onActivated` may never come, since its code can arrive after the surface is active: what every visit needs is also done in `onMounted`. A parent of tabs sets no title.
- On a phone a main tab stays in the document once shown (`stays` in `pageStack.ts`), hidden by `content-visibility`. `onActivated` and `onDeactivated` never run for it: whatever can be on a tab uses `usePageShown`, and stops there what would go on animating out of sight.
- Never set an inherited property (`inert`, `pointer-events`, `visibility`) on a phone's page to switch it: that restyles all of it. A page out of reach has `data-passive`.
- Whatever opens a detail page from a card, cover or row passes `openPage` its `origin`, `kind` and `identity`, and carries the same `data-navigation-identity`. A source taken out with `takeHome` is given back with `returnHome` on every path. Never fly artwork in from off screen.
- A page opened from a card marks its own cover and title (`data-navigation-cover="page"`, `data-navigation-title="page"`), has `navigationDetail` in its route meta and shows the card's picture.
- Predictive back is one gesture (`useBackPreview.ts`): a surface back can close offers itself there and never closes from a `move`. Preview and back resolve through the same `backTarget()`.
- The page, its back control, the top glass band, the shadow and the scrim move as one `BackSurface`, sized by `BackSurface.sheet`, not the viewport. Fade the band with `--nav-glass-progress`, never `opacity`. What floats over a page hides while `pageHold` is set. Keep `enableOnBackInvokedCallback` in the manifest.

### Desktop windows

- macOS web views run at the display's rate, so keep endless motion on the clock or the compositor. An empty `requestAnimationFrame` loop costs too.
- Windows are created through the Rust presets (`desktop/window/config.rs`, `manager.rs`). `DEFAULT_ADDITIONAL_WINDOW_ARGS` is the only browser-args definition, given verbatim to every window: keep its `--disable-features` entries, and keep hardware acceleration on.
- WebView2 memory (`webview_memory.rs`): call `on_shown` before `show()`, keep the main window out of `IDLE_WHEN_HIDDEN`, and put pre-created windows to sleep from `on_page_load`. No `TrySuspend`, and no periodic reload of long-running windows.
- No global input hook (`rdev` and its like). Locked desktop lyrics poll the mouse only while locked, and under Wayland use an input region.
- Anything persisted only on `RunEvent::Exit` is also flushed by `flush_persisted_state`, which the updater calls between `download()` and `install()`. Never collapse those into `downloadAndInstall`.
- Pointer use releases focus (`utils/ui/pointerFocus.ts`). A programmatic `.focus()` on anything but a field goes through `mayTakeFocus`.

### Android build

- `minSdk` (`gen/android/app/build.gradle.kts`), `minSdkVersion` (`tauri.android.conf.json`) and `ANDROID_API_LEVEL` (`build-app.yml`) stay equal, at 26 or above: AAudio needs it.
- For bindgen, the sysroot comes from the NDK and the resource dir from whichever LLVM provided the loaded libclang (`clang -print-resource-dir`), never a written-down version.

## AutoMix & Crossfade Rules

- States: `idle -> analyzing -> waiting -> crossfading -> finishing -> idle`. `monitorPlayback()` runs per frame and stays synchronous. Crossfade targets keep the LUFS gain adjustment, which still applies to volume changes afterwards.
- Keep analysis-based adjustments conservative; prefer stable equal-power behaviour over aggressive shaping.
- The mix is built twice, so change both together: curves and level in `mixer.rs` and `packages/automix/src/curves.ts`, the emotional planner in `automix/emotion.rs` and `EmotionalArc.ts` beside it. Sections have one implementation, `automix-analysis/src/sections.rs`.
- A transition is continuous in level and tone: eased progress, the outgoing side as `f(1 - t)` and never `1 - f(t)`, and an overlap limiter that keeps running until it has released. Keep `mixer/continuity_tests.rs` passing.
- Tempo moves only within `tempo::RATE_RANGE`, eased, and never moves pitch. Beyond it both decks play at their own speed. Without enough evidence or lead time, keep an ordinary crossfade.
- B starts and is adopted only from rendered markers, never a wall-clock timer. Only the device callback publishes anchors. Cancelling a rendered handoff adopts B before clearing the inactive deck.
- Tempo processors are built on the prepare thread and the echo line on the player thread; the mixer thread never allocates or frees.
- `score_pair_candidate` stays pure and bounded. Before moving a gate or weight, read the `AutoMix beat plan:` log line, run the plan snapshots, and listen with the ignored `render_real_pair` test.
- Bump `ANALYSIS_VERSION` (`player/automix/cache.rs`) when the meaning of `TrackAnalysis` changes.
- With `autoMixEmotionalTransition` off, plans stay exactly as before sections existed (`analyze_legacy_grid_sections`).

## Commit & PR Guidelines

Use Conventional Commit prefixes such as `fix(Android): ...`, `feat(Tauri): ...`, `chore: ...` and `docs(README): ...`, scoped and imperative. PRs include a summary, affected platforms, validation commands, linked issues, and screenshots or recordings for visible UI changes.
