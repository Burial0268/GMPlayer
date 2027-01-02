/// The parts of the WebView2 command line that are identical in every build.
///
/// Kept as a macro so the debug-only remote debugging port can be appended at
/// compile time without duplicating the list.
macro_rules! window_args {
    () => {
        concat!(
            // Rendering. The player animates continuously (lyrics, spectrum,
            // cover blur), so hardware acceleration stays on: `--disable-gpu`
            // is only a sensible memory trade for static UI.
            "--enable-gpu-rasterization --enable-zero-copy --ignore-gpu-blocklist --use-gl=angle ",
            "--enable-threaded-compositing --num-raster-threads=4 ",
            "--autoplay-policy=no-user-gesture-required ",
            "--disable-speech-api --disable-notifications ",
            "--disable-sync ",
            "--no-first-run --no-pings ",
            // One merged `--enable-features` list; a second occurrence would
            // replace this one instead of extending it.
            "--enable-features=",
            "msWebView2CancelInitialNavigation,msWebView2CodeCache ",
            // One merged `--disable-features` list; a second occurrence would
            // replace this one instead of extending it.
            "--disable-features=",
            "VaapiVideoDecoder,UseChromeOSDirectVideoDecoder,",
            // wry's defaults. Passing `additional_browser_args` replaces them
            // wholesale, so they have to be repeated or they come back on.
            "msWebOOUI,msPdfOOUI,msSmartScreenProtection,",
            // Edge consumer services the player never uses. Each one is a
            // resident chunk of the browser process.
            "msEdgeAutofill,msEdgeShopping,msEdgeWallet,msUseSpellCheckCorrectionsCard,msSingleSignOnOSForPrimaryAccountIsShared,",
            "msSingleSignOnForInPrivateWebView2,",
            // Browser retention experiment; Microsoft documents it as
            // unsupported in WebView2.
            "msFloatyMode,SpeculationRulesPrefetch,",
            "AutofillServerCommunication,AutofillEnableAccountWalletStorage,Translate,",
            "MediaRouter,MediaSessionService,HardwareMediaKeyHandling,",
            // A warm spare renderer process kept alive at all times to make the
            // *next* window open faster. This app opens windows rarely, so the
            // spare is a whole process of resident memory for a win we never
            // collect.
            "SpareRendererForSitePerProcess ",
            // Cap V8's young generation per renderer: smaller heaps, more
            // frequent but individually cheaper minor GCs. 8 MB is Microsoft's
            // documented example value.
            "--js-flags=--scavenger_max_new_space_capacity_mb=8,",
            // Collect once the heap is half again what the last major GC left.
            // V8 otherwise waits for up to four times that, and all of what a
            // moving page leaves in Blink's heap waits with it: 250 MB grew to
            // 800 with the big player open. No `--optimize-for-size` beside it:
            // each of those collections then compacts Blink's heap as well, and
            // the lyrics hitch for 24 to 41 ms about once a second.
            "--heap_growing_percent=50 ",
            // Bound the HTTP cache (covers, API responses); the default
            // heuristic sizes it from free disk space and grows well past this.
            "--disk-cache-size=67108864",
        )
    };
}

/// Browser command line shared by every WebView2 window in the app.
///
/// One user data folder means one WebView2 environment, and WebView2 requires
/// the same arguments for every web view in it: a window created with others can
/// fail to open once the main profile is initialized. So this is the single
/// definition, a window config cannot replace it, and the taskbar lyric plugin is
/// handed the same string.
#[cfg(debug_assertions)]
pub const DEFAULT_ADDITIONAL_WINDOW_ARGS: &str =
    concat!(window_args!(), " --remote-debugging-port=9222");

/// Browser command line shared by every WebView2 window in the app.
///
/// See the debug variant above for the rationale behind each group of flags.
#[cfg(not(debug_assertions))]
pub const DEFAULT_ADDITIONAL_WINDOW_ARGS: &str = window_args!();

#[cfg(test)]
mod tests {
    use super::DEFAULT_ADDITIONAL_WINDOW_ARGS as ARGS;

    /// The command line is assembled from string fragments, so a dropped
    /// trailing space silently glues two switches into one unknown switch.
    #[test]
    fn browser_args_are_well_formed() {
        assert!(!ARGS.contains("  "), "double space in {ARGS}");
        assert!(!ARGS.starts_with(' ') && !ARGS.ends_with(' '));
        for arg in ARGS.split(' ') {
            assert!(
                arg.starts_with("--"),
                "malformed argument '{arg}' in {ARGS}"
            );
            assert!(
                arg.starts_with("--js-flags=") || !arg[2..].contains("--"),
                "two switches glued together in '{arg}'"
            );
        }
    }

    /// As below, a second `--js-flags` would replace the first.
    #[test]
    fn js_flags_are_a_single_list() {
        let lists: Vec<&str> = ARGS
            .split(' ')
            .filter_map(|arg| arg.strip_prefix("--js-flags="))
            .collect();
        assert_eq!(
            lists,
            ["--scavenger_max_new_space_capacity_mb=8,--heap_growing_percent=50"]
        );
    }

    /// Chromium keeps only the last occurrence of a switch, so every feature to
    /// disable has to live in one list.
    #[test]
    fn disabled_features_are_a_single_list() {
        let lists: Vec<&str> = ARGS
            .split(' ')
            .filter_map(|arg| arg.strip_prefix("--disable-features="))
            .collect();
        assert_eq!(lists.len(), 1, "expected exactly one --disable-features");
        // wry passes these by default and `additional_browser_args` replaces
        // its defaults rather than extending them.
        for wry_default in ["msWebOOUI", "msPdfOOUI", "msSmartScreenProtection"] {
            assert!(
                lists[0].split(',').any(|feature| feature == wry_default),
                "wry default '{wry_default}' was dropped"
            );
        }
    }
}
