export class DecodedAudioJs {
    static __wrap(ptr) {
        const obj = Object.create(DecodedAudioJs.prototype);
        obj.__wbg_ptr = ptr;
        DecodedAudioJsFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        DecodedAudioJsFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_decodedaudiojs_free(ptr, 0);
    }
    /**
     * @returns {number}
     */
    channels() {
        const ret = wasm.decodedaudiojs_channels(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    duration() {
        const ret = wasm.decodedaudiojs_duration(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    sampleRate() {
        const ret = wasm.decodedaudiojs_sampleRate(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {Float32Array}
     */
    samples() {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.decodedaudiojs_samples(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v1 = getArrayF32FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export(r0, r1 * 4, 4);
            return v1;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * Move PCM into JavaScript without first cloning the complete track in
     * WASM memory. `samples()` remains available for compatibility.
     * @returns {Float32Array}
     */
    takeSamples() {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.decodedaudiojs_takeSamples(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v1 = getArrayF32FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export(r0, r1 * 4, 4);
            return v1;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
}
if (Symbol.dispose) DecodedAudioJs.prototype[Symbol.dispose] = DecodedAudioJs.prototype.free;

/**
 * Return type for `getLFOptions` (plain data object visible in JS).
 */
export class LFOptionsJs {
    static __wrap(ptr) {
        const obj = Object.create(LFOptionsJs.prototype);
        obj.__wbg_ptr = ptr;
        LFOptionsJsFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        LFOptionsJsFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_lfoptionsjs_free(ptr, 0);
    }
    /**
     * @returns {number}
     */
    get bin_count() {
        const ret = wasm.__wbg_get_lfoptionsjs_bin_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @returns {number}
     */
    get gradient_threshold() {
        const ret = wasm.__wbg_get_lfoptionsjs_gradient_threshold(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    get window_size() {
        const ret = wasm.__wbg_get_lfoptionsjs_window_size(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * @param {number} arg0
     */
    set bin_count(arg0) {
        wasm.__wbg_set_lfoptionsjs_bin_count(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set gradient_threshold(arg0) {
        wasm.__wbg_set_lfoptionsjs_gradient_threshold(this.__wbg_ptr, arg0);
    }
    /**
     * @param {number} arg0
     */
    set window_size(arg0) {
        wasm.__wbg_set_lfoptionsjs_window_size(this.__wbg_ptr, arg0);
    }
}
if (Symbol.dispose) LFOptionsJs.prototype[Symbol.dispose] = LFOptionsJs.prototype.free;

/**
 * AutoMix song sections for the Web path — the same analysis the native
 * backend runs. Fed in chunks so a whole track is never copied into linear
 * memory, which only ever grows.
 */
export class SongStructureAnalyzer {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        SongStructureAnalyzerFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_songstructureanalyzer_free(ptr, 0);
    }
    /**
     * Consumes the analyzer. `content_end` excludes trailing silence; a
     * `bpm` of 0 means unknown. Returns `SectionAnalysis` JSON, or `null`
     * when the track has no structure worth planning around.
     * @param {number} duration
     * @param {number} content_end
     * @param {number} bpm
     * @param {number} bpm_confidence
     * @returns {string}
     */
    finishJson(duration, content_end, bpm, bpm_confidence) {
        let deferred5_0;
        let deferred5_1;
        try {
            const val1 = +duration;
            const val2 = +content_end;
            const val3 = +bpm;
            const val4 = +bpm_confidence;
            let ptr, retptr;
            try {
                ptr = this.__destroy_into_raw();
                retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            } catch (e) {
                if (ptr) wasm.__wbg_songstructureanalyzer_free(ptr, 1);
                throw e;
            }
            wasm.songstructureanalyzer_finishJson(retptr, ptr, val1, val2, val3, val4);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred5_0 = r0;
            deferred5_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export(deferred5_0, deferred5_1, 1);
        }
    }
    /**
     * @param {number} sample_rate
     */
    constructor(sample_rate) {
        const ret = wasm.songstructureanalyzer_new(sample_rate);
        this.__wbg_ptr = ret;
        SongStructureAnalyzerFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * @param {Float32Array | number[]} samples
     */
    push(samples) {
        const ptr0 = passArrayF32ToWasm0(samples, wasm.__wbindgen_export2);
        const len0 = WASM_VECTOR_LEN;
        wasm.songstructureanalyzer_push(this.__wbg_ptr, ptr0, len0);
    }
}
if (Symbol.dispose) SongStructureAnalyzer.prototype[Symbol.dispose] = SongStructureAnalyzer.prototype.free;

/**
 * WASM-side state holder for the browser IPC runtime.
 *
 * It deliberately does not touch sockets, threads, files, CPAL, or Tauri.
 * Browser code calls `sendMessageJson`, applies returned effects to the Web
 * output host, and feeds media callbacks back via the `apply*` methods so
 * events stay in the same shape as the native backend.
 */
export class WasmAudioBackend {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmAudioBackendFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmaudiobackend_free(ptr, 0);
    }
    /**
     * @param {string} error
     * @returns {string}
     */
    applyLoadError(error) {
        let deferred2_0;
        let deferred2_1;
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            const ptr0 = passStringToWasm0(error, wasm.__wbindgen_export2, wasm.__wbindgen_export3);
            const len0 = WASM_VECTOR_LEN;
            wasm.wasmaudiobackend_applyLoadError(retptr, this.__wbg_ptr, ptr0, len0);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred2_0 = r0;
            deferred2_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export(deferred2_0, deferred2_1, 1);
        }
    }
    /**
     * Feed browser metadata once the HTML media element has loaded.
     * @param {number} duration
     * @param {number} sample_rate
     * @param {number} channels
     * @param {number} bitrate
     * @returns {string}
     */
    applyLoadedTrack(duration, sample_rate, channels, bitrate) {
        let deferred1_0;
        let deferred1_1;
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.wasmaudiobackend_applyLoadedTrack(retptr, this.__wbg_ptr, duration, sample_rate, channels, bitrate);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred1_0 = r0;
            deferred1_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * @param {string} error
     * @returns {string}
     */
    applyPlayError(error) {
        let deferred2_0;
        let deferred2_1;
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            const ptr0 = passStringToWasm0(error, wasm.__wbindgen_export2, wasm.__wbindgen_export3);
            const len0 = WASM_VECTOR_LEN;
            wasm.wasmaudiobackend_applyPlayError(retptr, this.__wbg_ptr, ptr0, len0);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred2_0 = r0;
            deferred2_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export(deferred2_0, deferred2_1, 1);
        }
    }
    /**
     * @param {number} position
     * @returns {string}
     */
    applyPlayPosition(position) {
        let deferred1_0;
        let deferred1_1;
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.wasmaudiobackend_applyPlayPosition(retptr, this.__wbg_ptr, position);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred1_0 = r0;
            deferred1_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * @returns {string}
     */
    applyPlaybackFinished() {
        let deferred1_0;
        let deferred1_1;
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.wasmaudiobackend_applyPlaybackFinished(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred1_0 = r0;
            deferred1_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * @param {boolean} is_playing
     * @returns {string}
     */
    applyPlaybackState(is_playing) {
        let deferred1_0;
        let deferred1_1;
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.wasmaudiobackend_applyPlaybackState(retptr, this.__wbg_ptr, is_playing);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred1_0 = r0;
            deferred1_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * @param {number} volume
     * @returns {string}
     */
    applyVolume(volume) {
        let deferred1_0;
        let deferred1_1;
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.wasmaudiobackend_applyVolume(retptr, this.__wbg_ptr, volume);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred1_0 = r0;
            deferred1_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * Decode browser-fetched audio bytes into mono PCM for offline AutoMix analysis.
     *
     * This is intentionally state-independent: AutoMix analysis must not mutate
     * the playback backend's playlist/current-track state.
     * @param {Uint8Array | number[]} bytes
     * @param {string} extension
     * @returns {DecodedAudioJs}
     */
    decodeAudioBytes(bytes, extension) {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            let ptr0, len0, ptr1, len1;
            try {
                ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_export2);
                len0 = WASM_VECTOR_LEN;
                ptr1 = passStringToWasm0(extension, wasm.__wbindgen_export2, wasm.__wbindgen_export3);
                len1 = WASM_VECTOR_LEN;
            } catch (e) {
                if (ptr1) { wasm.__wbindgen_export(ptr1, len1 * 1, 1); }
                if (ptr0) { wasm.__wbindgen_export(ptr0, len0 * 1, 1); }
                throw e;
            }
            wasm.wasmaudiobackend_decodeAudioBytes(retptr, this.__wbg_ptr, ptr0, len0, ptr1, len1);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
            if (r2) {
                throw takeFromExternrefTable0(r1);
            }
            return DecodedAudioJs.__wrap(r0);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * Decode browser-fetched audio bytes for the WASM analysis path.
     *
     * Playback remains owned by the browser media host; this sidechain feeds
     * the same Rust `audio-analysis` processor used by native playback.
     * @param {Uint8Array | number[]} bytes
     * @param {string} extension
     * @param {string} music_id
     * @returns {string}
     */
    loadAnalysisBytes(bytes, extension, music_id) {
        let deferred4_0;
        let deferred4_1;
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            let ptr0, len0, ptr1, len1, ptr2, len2;
            try {
                ptr0 = passArray8ToWasm0(bytes, wasm.__wbindgen_export2);
                len0 = WASM_VECTOR_LEN;
                ptr1 = passStringToWasm0(extension, wasm.__wbindgen_export2, wasm.__wbindgen_export3);
                len1 = WASM_VECTOR_LEN;
                ptr2 = passStringToWasm0(music_id, wasm.__wbindgen_export2, wasm.__wbindgen_export3);
                len2 = WASM_VECTOR_LEN;
            } catch (e) {
                if (ptr2) { wasm.__wbindgen_export(ptr2, len2 * 1, 1); }
                if (ptr1) { wasm.__wbindgen_export(ptr1, len1 * 1, 1); }
                if (ptr0) { wasm.__wbindgen_export(ptr0, len0 * 1, 1); }
                throw e;
            }
            wasm.wasmaudiobackend_loadAnalysisBytes(retptr, this.__wbg_ptr, ptr0, len0, ptr1, len1, ptr2, len2);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred4_0 = r0;
            deferred4_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export(deferred4_0, deferred4_1, 1);
        }
    }
    /**
     * As `loadAnalysisBytes` for a track whose sound comes with `processAnalysisSamples`: the
     * first bytes of the file are enough to tell its format.
     * @param {Uint8Array | number[]} head
     * @param {string} extension
     * @param {string} music_id
     * @param {number} duration
     * @returns {string}
     */
    loadAnalysisStream(head, extension, music_id, duration) {
        let deferred5_0;
        let deferred5_1;
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            const val4 = +duration;
            let ptr0, len0, ptr1, len1, ptr2, len2;
            try {
                ptr0 = passArray8ToWasm0(head, wasm.__wbindgen_export2);
                len0 = WASM_VECTOR_LEN;
                ptr1 = passStringToWasm0(extension, wasm.__wbindgen_export2, wasm.__wbindgen_export3);
                len1 = WASM_VECTOR_LEN;
                ptr2 = passStringToWasm0(music_id, wasm.__wbindgen_export2, wasm.__wbindgen_export3);
                len2 = WASM_VECTOR_LEN;
            } catch (e) {
                if (ptr2) { wasm.__wbindgen_export(ptr2, len2 * 1, 1); }
                if (ptr1) { wasm.__wbindgen_export(ptr1, len1 * 1, 1); }
                if (ptr0) { wasm.__wbindgen_export(ptr0, len0 * 1, 1); }
                throw e;
            }
            wasm.wasmaudiobackend_loadAnalysisStream(retptr, this.__wbg_ptr, ptr0, len0, ptr1, len1, ptr2, len2, val4);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred5_0 = r0;
            deferred5_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export(deferred5_0, deferred5_1, 1);
        }
    }
    constructor() {
        const ret = wasm.wasmaudiobackend_new();
        this.__wbg_ptr = ret;
        WasmAudioBackendFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * The frame at `position`: the two raw low bins, then the display spectrum when one is due.
     * Empty without news. Numbers rather than an event, since it answers sixty times a second.
     * @param {number} position
     * @param {number} delta_ms
     * @returns {Float32Array}
     */
    processAnalysisFrame(position, delta_ms) {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.wasmaudiobackend_processAnalysisFrame(retptr, this.__wbg_ptr, position, delta_ms);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v1 = getArrayF32FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export(r0, r1 * 4, 4);
            return v1;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * As `processAnalysisFrame`, with the sound itself: the latest mono samples of the element.
     * @param {Float32Array | number[]} samples
     * @param {number} sample_rate
     * @param {number} delta_ms
     * @returns {Float32Array}
     */
    processAnalysisSamples(samples, sample_rate, delta_ms) {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            const val2 = +sample_rate;
            const val3 = +delta_ms;
            const ptr0 = passArrayF32ToWasm0(samples, wasm.__wbindgen_export2);
            const len0 = WASM_VECTOR_LEN;
            wasm.wasmaudiobackend_processAnalysisSamples(retptr, this.__wbg_ptr, ptr0, len0, val2, val3);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v4 = getArrayF32FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export(r0, r1 * 4, 4);
            return v4;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * Process a `CommandEnvelope` JSON string.
     *
     * Returns `{ events, effects }` as JSON. Parse failures are returned as a
     * `loadError` event instead of panicking across the WASM boundary.
     * @param {string} envelope_json
     * @returns {string}
     */
    sendMessageJson(envelope_json) {
        let deferred2_0;
        let deferred2_1;
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            const ptr0 = passStringToWasm0(envelope_json, wasm.__wbindgen_export2, wasm.__wbindgen_export3);
            const len0 = WASM_VECTOR_LEN;
            wasm.wasmaudiobackend_sendMessageJson(retptr, this.__wbg_ptr, ptr0, len0);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred2_0 = r0;
            deferred2_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export(deferred2_0, deferred2_1, 1);
        }
    }
    /**
     * @returns {string}
     */
    stateJson() {
        let deferred1_0;
        let deferred1_1;
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.wasmaudiobackend_stateJson(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred1_0 = r0;
            deferred1_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * @returns {string}
     */
    syncStatusJson() {
        let deferred1_0;
        let deferred1_1;
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.wasmaudiobackend_syncStatusJson(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred1_0 = r0;
            deferred1_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export(deferred1_0, deferred1_1, 1);
        }
    }
}
if (Symbol.dispose) WasmAudioBackend.prototype[Symbol.dispose] = WasmAudioBackend.prototype.free;

export class WasmAudioProcessor {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        WasmAudioProcessorFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_wasmaudioprocessor_free(ptr, 0);
    }
    /**
     * Clear PCM queue and reset all state (e.g. on seek).
     */
    clear() {
        wasm.wasmaudioprocessor_clear(this.__wbg_ptr);
    }
    /**
     * Release all heap allocations.
     */
    free() {
        wasm.wasmaudioprocessor_free(this.__wbg_ptr);
    }
    /**
     * Get current low-frequency analyzer configuration.
     * @returns {LFOptionsJs}
     */
    getLFOptions() {
        const ret = wasm.wasmaudioprocessor_getLFOptions(this.__wbg_ptr);
        return LFOptionsJs.__wrap(ret);
    }
    /**
     * Get the cached low-frequency volume (0-1) from the last `processFrame` call.
     * @returns {number}
     */
    getLowFreq() {
        const ret = wasm.wasmaudioprocessor_getLowFreq(this.__wbg_ptr);
        return ret;
    }
    /**
     * Get raw FFT magnitudes aggregated into `count` groups (128-group AMLL resolution).
     * Returns a new Float32Array of aggregated raw magnitudes, or empty if not available.
     * @param {number} count
     * @returns {Float32Array}
     */
    getRawBins(count) {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.wasmaudioprocessor_getRawBins(retptr, this.__wbg_ptr, count);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v1 = getArrayF32FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export(r0, r1 * 4, 4);
            return v1;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * Get the cached normalized spectrum (0-255) from the last `processFrame` call.
     * @returns {Float32Array}
     */
    getSpectrum() {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.wasmaudioprocessor_getSpectrum(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v1 = getArrayF32FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export(r0, r1 * 4, 4);
            return v1;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * Check if the processor is ready (always true — no WASM init failure possible).
     * @returns {boolean}
     */
    isReady() {
        const ret = wasm.wasmaudioprocessor_isReady(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * Create a new unified audio processor.
     *
     * Parameters match TypeScript defaults:
     * - `output_size`: spectrum output size (default 2048 desktop, 1024 mobile)
     * - `freq_min`: min frequency in Hz (default 80)
     * - `freq_max`: max frequency in Hz (default 2000)
     * - `bin_count`: raw FFT bins for lowFreq analysis (default 2)
     * - `window_size`: gradient sliding window size (default 10)
     * - `gradient_threshold`: gradient trigger threshold (default 0.35 desktop, 0.1 mobile)
     * @param {number} output_size
     * @param {number} freq_min
     * @param {number} freq_max
     * @param {number} bin_count
     * @param {number} window_size
     * @param {number} gradient_threshold
     */
    constructor(output_size, freq_min, freq_max, bin_count, window_size, gradient_threshold) {
        const ret = wasm.wasmaudioprocessor_new(output_size, freq_min, freq_max, bin_count, window_size, gradient_threshold);
        this.__wbg_ptr = ret;
        WasmAudioProcessorFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * Single WASM call per RAF frame (~60 fps).
     *
     * Runs FFT (if ≥2048 PCM queued), normalizes to 0-255, computes raw bins,
     * runs gradient + smoothing. Fills `spectrum` (Float32Array) with normalized
     * spectrum values (0-255).
     *
     * `delta_ms`: milliseconds since last frame (from `performance.now()` diff).
     *
     * Returns smoothed low-frequency volume (0-1 range).
     * @param {number} delta_ms
     * @param {Float32Array} spectrum
     * @returns {number}
     */
    processFrame(delta_ms, spectrum) {
        const val2 = +delta_ms;
        var ptr0 = passArrayF32ToWasm0(spectrum, wasm.__wbindgen_export2);
        var len0 = WASM_VECTOR_LEN;
        const ret = wasm.wasmaudioprocessor_processFrame(this.__wbg_ptr, val2, ptr0, len0, spectrum);
        return ret;
    }
    /**
     * Push mono PCM samples from AudioWorklet.
     * Called ~86 times/sec (every ~512 samples at 44.1kHz).
     *
     * `sample_rate`: AudioContext sample rate (e.g. 44100, 48000)
     * `samples`: Float32Array of mono PCM
     * @param {number} sample_rate
     * @param {Float32Array | number[]} samples
     */
    pushPCM(sample_rate, samples) {
        const val2 = +sample_rate;
        const ptr0 = passArrayF32ToWasm0(samples, wasm.__wbindgen_export2);
        const len0 = WASM_VECTOR_LEN;
        wasm.wasmaudioprocessor_pushPCM(this.__wbg_ptr, val2, ptr0, len0);
    }
    /**
     * Reset normalization, smoothing, and gradient state (e.g. on track change).
     * Does NOT clear the PCM queue.
     */
    reset() {
        wasm.wasmaudioprocessor_reset(this.__wbg_ptr);
    }
    /**
     * Update frequency range for FFT spectrum output at runtime.
     * @param {number} min
     * @param {number} max
     */
    setFreqRange(min, max) {
        wasm.wasmaudioprocessor_setFreqRange(this.__wbg_ptr, min, max);
    }
    /**
     * Update low-frequency analyzer options at runtime.
     * All parameters are optional — pass undefined/null to keep current value.
     * @param {number | null} [bin_count]
     * @param {number | null} [window_size]
     * @param {number | null} [gradient_threshold]
     */
    setLFOptions(bin_count, window_size, gradient_threshold) {
        wasm.wasmaudioprocessor_setLFOptions(this.__wbg_ptr, isLikeNone(bin_count) ? Number.MAX_SAFE_INTEGER : (bin_count) >>> 0, isLikeNone(window_size) ? Number.MAX_SAFE_INTEGER : (window_size) >>> 0, isLikeNone(gradient_threshold) ? Number.MAX_SAFE_INTEGER : Math.fround(gradient_threshold));
    }
}
if (Symbol.dispose) WasmAudioProcessor.prototype[Symbol.dispose] = WasmAudioProcessor.prototype.free;
export function __wbg___wbindgen_copy_to_typed_array_680b191e71920dc1(arg0, arg1, arg2) {
    new Uint8Array(arg2.buffer, arg2.byteOffset, arg2.byteLength).set(getArrayU8FromWasm0(arg0, arg1));
}
export function __wbg___wbindgen_throw_4c88d8bf264fd984(arg0, arg1) {
    throw new Error(getStringFromWasm0(arg0, arg1));
}
export function __wbindgen_generic_0000000000000001(arg0, arg1) {
    // Cast intrinsic for `Ref(String) -> Externref`.
    const ret = getStringFromWasm0(arg0, arg1);
    return ret;
}
export function __wbindgen_init_externref_table() {
    const table = wasm.__wbindgen_externrefs;
    table.set(0, undefined);
    table.set(1024, undefined);
    table.set(1025, null);
    table.set(1026, true);
    table.set(1027, false);
}
const DecodedAudioJsFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_decodedaudiojs_free(ptr, 1));
const LFOptionsJsFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_lfoptionsjs_free(ptr, 1));
const SongStructureAnalyzerFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_songstructureanalyzer_free(ptr, 1));
const WasmAudioBackendFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmaudiobackend_free(ptr, 1));
const WasmAudioProcessorFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_wasmaudioprocessor_free(ptr, 1));

function getArrayF32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getFloat32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

function getArrayU8FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
}

let cachedDataViewMemory0 = null;
function getDataViewMemory0() {
    if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || (cachedDataViewMemory0.buffer.detached === undefined && cachedDataViewMemory0.buffer !== wasm.memory.buffer)) {
        cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
    }
    return cachedDataViewMemory0;
}

let cachedFloat32ArrayMemory0 = null;
function getFloat32ArrayMemory0() {
    if (cachedFloat32ArrayMemory0 === null || cachedFloat32ArrayMemory0.byteLength === 0) {
        cachedFloat32ArrayMemory0 = new Float32Array(wasm.memory.buffer);
    }
    return cachedFloat32ArrayMemory0;
}

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return decodeText(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function isLikeNone(x) {
    return x === undefined || x === null;
}

function passArray8ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 1, 1) >>> 0;
    getUint8ArrayMemory0().set(arg, ptr / 1);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArrayF32ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 4, 4) >>> 0;
    getFloat32ArrayMemory0().set(arg, ptr / 4);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passStringToWasm0(arg, malloc, realloc) {
    if (realloc === undefined) {
        const buf = cachedTextEncoder.encode(arg);
        const ptr = malloc(buf.length, 1) >>> 0;
        getUint8ArrayMemory0().subarray(ptr, ptr + buf.length).set(buf);
        WASM_VECTOR_LEN = buf.length;
        return ptr;
    }

    let len = arg.length;
    let ptr = malloc(len, 1) >>> 0;

    const mem = getUint8ArrayMemory0();

    let offset = 0;

    for (; offset < len; offset++) {
        const code = arg.charCodeAt(offset);
        if (code > 0x7F) break;
        mem[ptr + offset] = code;
    }
    if (offset !== len) {
        if (offset !== 0) {
            arg = arg.slice(offset);
        }
        ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
        const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
        const ret = cachedTextEncoder.encodeInto(arg, view);

        offset += ret.written;
        ptr = realloc(ptr, len, offset, 1) >>> 0;
    }

    WASM_VECTOR_LEN = offset;
    return ptr;
}

function takeFromExternrefTable0(idx) {
    const value = wasm.__wbindgen_externrefs.get(idx);
    wasm.__wbindgen_export4(idx);
    return value;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(bytes) {
    numBytesDecoded += bytes.length;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
        cachedTextDecoder.decode();
        numBytesDecoded = bytes.length;
    }
    return cachedTextDecoder.decode(bytes);
}

const cachedTextEncoder = new TextEncoder();

if (!('encodeInto' in cachedTextEncoder)) {
    cachedTextEncoder.encodeInto = function (arg, view) {
        const buf = cachedTextEncoder.encode(arg);
        view.set(buf);
        return {
            read: arg.length,
            written: buf.length
        };
    };
}

let WASM_VECTOR_LEN = 0;


let wasm;
export function __wbg_set_wasm(val) {
    wasm = val;
}
