use super::plan::{build_analysis_backed_plan, build_time_based_plan, choose_morph, incoming_gain};
use super::*;
use crate::automix as automix_analysis;
use crate::automix::emotion::EmotionalArc;
use crate::automix::{
    EnergyAnalysis, SectionAnalysis, SongSection, SongSectionKind, SpectralFingerprint,
    TrackAnalysis, VolumeAnalysis,
};
use crate::player::mixer::FadeStyle;
use crate::types::CrossfadeCurve;
use std::path::Path;

fn section(kind: SongSectionKind, start: f32, end: f32, energy: f32) -> SongSection {
    SongSection {
        section_type: kind,
        start,
        end,
        index: 0,
        confidence: 0.7,
        energy,
        vocal_risk: 0.3,
        mix_suitability: 0.5,
    }
}

fn track(sections: Vec<SongSection>) -> TrackAnalysis {
    TrackAnalysis {
        volume: VolumeAnalysis {
            peak: 1.0,
            rms: 0.2,
            estimated_lufs: -14.0,
            gain_adjustment: 1.0,
        },
        energy: EnergyAnalysis {
            energy_per_second: vec![0.6; 200],
            outro_start_offset: 8.0,
            intro_end_offset: 2.0,
            average_energy: 0.6,
            trailing_silence: 0.0,
            is_fade_out: false,
        },
        bpm: None,
        fingerprint: SpectralFingerprint { bands: Vec::new() },
        outro: None,
        intro: None,
        phrases: None,
        sections: (!sections.is_empty()).then(|| SectionAnalysis {
            sections,
            confidence: 0.7,
            method: "noveltyRepetition".into(),
        }),
        vocal_activity: None,
        mix_candidates: None,
        duration: 200.0,
    }
}

fn outgoing() -> TrackAnalysis {
    track(vec![
        section(SongSectionKind::Intro, 0.0, 10.0, 0.3),
        section(SongSectionKind::Verse, 10.0, 100.0, 0.55),
        section(SongSectionKind::Chorus, 100.0, 180.0, 0.9),
        section(SongSectionKind::Outro, 180.0, 200.0, 0.35),
    ])
}

/// Opens straight on its chorus.
fn cold_open() -> TrackAnalysis {
    track(vec![
        section(SongSectionKind::Chorus, 0.0, 30.0, 0.9),
        section(SongSectionKind::Verse, 30.0, 200.0, 0.55),
    ])
}

fn config(emotional_transition: bool) -> AutoMixConfig {
    AutoMixConfig {
        enabled: true,
        emotional_transition,
        ..AutoMixConfig::default()
    }
}

#[test]
#[ignore = "set AUTOMIX_CURRENT_FILE and AUTOMIX_NEXT_FILE to inspect a real pair"]
fn inspect_real_pair() {
    let current =
        automix_analysis::analyze_audio_file(std::env::var("AUTOMIX_CURRENT_FILE").unwrap(), true)
            .unwrap();
    let next =
        automix_analysis::analyze_audio_file(std::env::var("AUTOMIX_NEXT_FILE").unwrap(), true)
            .unwrap();
    for (label, track) in [("current", &current), ("next", &next)] {
        println!(
            "{label}: duration={} trailing_silence={} outro={:?}",
            track.duration, track.energy.trailing_silence, track.outro
        );
        if let Ok(output) = std::env::var("AUTOMIX_PAIR_OUTPUT") {
            std::fs::write(
                Path::new(&output).join(format!("{label}.json")),
                serde_json::to_vec(track).unwrap(),
            )
            .unwrap();
        }
    }
    let duration = current.duration as f64;
    let plan =
        build_analysis_backed_plan(&config(true), duration, Some(&current), Some(&next), 1.0);
    println!("plan={plan:?}");
}

#[test]
fn reconfiguring_for_a_new_attempt_does_not_replay_the_previous_failure() {
    let mut manager = AutoMixManager::new();
    manager.configure(config(false), 0);
    manager.mark_failed("previous track's preparation failed".into(), 0);
    assert_eq!(manager.status(0).state, AutoMixNativeState::Failed);
    manager.configure(config(false), 1);
    assert_eq!(manager.status(1).state, AutoMixNativeState::Idle);
    assert!(manager.status(1).error.is_none());
}

#[test]
fn cancellation_identifies_the_retired_attempt_only_in_its_event() {
    let mut manager = AutoMixManager::new();
    manager.configure(config(false), 0);
    for state in [AutoMixNativeState::Preparing, AutoMixNativeState::Waiting] {
        manager.state = state;
        manager.active_transition_id = Some(21);
        let events = manager.cancel(0);
        let [AudioThreadEvent::AutomixStatus { status }] = events.as_slice() else {
            panic!("expected one cancellation status");
        };
        assert_eq!(status.state, AutoMixNativeState::Idle);
        assert_eq!(status.transition_id, Some(21));
        assert_eq!(status.next_index, None);
        assert_eq!(manager.status(0).transition_id, None);
    }
}

#[test]
fn without_emotional_transitions_sections_change_nothing() {
    let next = cold_open();
    let with_sections =
        build_analysis_backed_plan(&config(false), 200.0, Some(&outgoing()), Some(&next), 1.0);
    let without_sections = build_analysis_backed_plan(
        &config(false),
        200.0,
        Some(&track(vec![])),
        Some(&next),
        1.0,
    );

    assert_eq!(with_sections.start_time, without_sections.start_time);
    assert_eq!(with_sections.duration, without_sections.duration);
    assert_eq!(with_sections.curve, without_sections.curve);
    assert_eq!(
        with_sections.overlap_headroom_db,
        without_sections.overlap_headroom_db
    );
    assert_eq!(with_sections.section_cue, None);
    assert_eq!(with_sections.arc, EmotionalArc::Neutral);
    assert_eq!(
        (with_sections.in_shape, with_sections.out_shape),
        (1.0, 1.0)
    );
}

#[test]
fn the_overlap_finishes_before_trailing_silence() {
    for silence in [1.5, 11.4, 45.0] {
        let mut current = track(vec![]);
        current.energy.trailing_silence = silence;
        current.energy.outro_start_offset = silence + 8.0;
        let plan = build_analysis_backed_plan(&config(false), 200.0, Some(&current), None, 1.0);
        let content_end = 200.0 - f64::from(silence);
        assert!(plan.start_time > 0.0);
        assert!(plan.duration >= 2.0);
        assert!(plan.outgoing_end() <= content_end + 1e-5);
    }
}

#[test]
fn emotional_transitions_hand_over_after_the_last_chorus() {
    let plan = build_analysis_backed_plan(
        &config(true),
        200.0,
        Some(&outgoing()),
        Some(&cold_open()),
        1.0,
    );

    assert_eq!(plan.section_cue, Some(180.0));
    assert_eq!(plan.start_time, 180.0);
    // A quiet outro handing over to a song that opens on its chorus.
    assert_eq!(plan.arc, EmotionalArc::Lift);
    assert_eq!(plan.curve, CrossfadeCurve::EqualPower);
    assert!((plan.duration - 8.0 * 0.8).abs() < 1e-6);
    assert!((plan.in_shape - 1.2).abs() < 1e-6);
    assert!(plan.overlap_headroom_db <= -1.6);
}

#[test]
fn the_arc_never_stretches_past_the_configured_duration() {
    // Quiet outro into a quiet intro drifts, which wants a longer blend.
    let plan = build_analysis_backed_plan(
        &config(true),
        200.0,
        Some(&outgoing()),
        Some(&outgoing()),
        1.0,
    );

    assert_eq!(plan.arc, EmotionalArc::Drift);
    assert!(plan.duration <= AutoMixConfig::default().crossfade_duration);
}

#[test]
fn the_outro_starts_at_the_last_outro_section_then_the_classifier_then_the_energy() {
    use super::prepare::outro_start_of;
    // Sections first: the outgoing fixture's outro section starts at 180 s.
    assert_eq!(outro_start_of(&outgoing()), 180.0);
    // No sections: the energy drop, 8 s before the 200 s end.
    let mut plain = track(Vec::new());
    assert_eq!(outro_start_of(&plain), 192.0);
    // The classifier's distinct outro section outranks the energy.
    plain.outro = Some(automix_analysis::OutroAnalysis {
        outro_type: "musicalOutro".into(),
        outro_confidence: 0.7,
        musical_end_offset: 0.0,
        suggested_crossfade_start: 190.0,
        multiband_energy: automix_analysis::MultibandEnergy {
            low: Vec::new(),
            mid: Vec::new(),
            high: Vec::new(),
        },
        spectral_flux: Vec::new(),
        short_term_loudness: Vec::new(),
        deceleration_start: None,
        sustain_onset: None,
        outro_section_start: Some(170.0),
        loop_period: None,
    });
    assert_eq!(outro_start_of(&plain), 170.0);
}

#[test]
fn the_incoming_gain_matches_what_is_heard_now() {
    let cfg = config(false);
    let at = |lufs: f32, gain: f32| {
        let mut track = track(vec![]);
        track.volume.estimated_lufs = lufs;
        track.volume.gain_adjustment = gain;
        track
    };
    let close = |a: f64, b: f64| (a - b).abs() < 1e-3;
    let a = at(-14.0, 1.0);

    // Same loudness, A at unity: nothing to change.
    assert!(close(
        incoming_gain(&cfg, 1.0, Some(&a), Some(&at(-14.0, 1.0))),
        1.0
    ));
    // B 4 dB louder: turned down by 3/4 of the difference relative, 1/4 toward its own target.
    let louder = incoming_gain(&cfg, 1.0, Some(&a), Some(&at(-10.0, 0.631)));
    let expected = 10f64.powf(-4.0 / 20.0).powf(0.75) * 0.631f64.powf(0.25);
    assert!(close(louder, expected), "{louder} vs {expected}");
    // A is being played turned down: B is matched to what is heard, not to A's raw loudness.
    let matched = incoming_gain(&cfg, 0.6, Some(&a), Some(&at(-14.0, 1.0)));
    assert!(close(matched, 0.6f64.powf(0.75)), "{matched}");
    // Nothing known about A: B's own target, clamped as the Web clamps it.
    assert!(close(
        incoming_gain(&cfg, 1.0, None, Some(&at(-6.0, 0.3))),
        0.55
    ));
    // Nothing known about B: the applied gain carries over instead of stepping to unity.
    assert_eq!(incoming_gain(&cfg, 0.6, Some(&a), None), 0.6);
    // Normalisation off: unity, as before.
    let off = AutoMixConfig {
        volume_norm: false,
        ..cfg.clone()
    };
    assert_eq!(
        incoming_gain(&off, 0.6, Some(&a), Some(&at(-6.0, 0.3))),
        1.0
    );
}

#[test]
fn the_band_morph_carries_tone_not_loudness() {
    let banded = |[low, mid, high]: [f32; 3], ending: bool| {
        let mut track = track(vec![]);
        let bands = automix_analysis::MultibandEnergy {
            low: vec![low; 240],
            mid: vec![mid; 240],
            high: vec![high; 240],
        };
        if ending {
            track.outro = Some(automix_analysis::OutroAnalysis {
                outro_type: "musicalOutro".into(),
                outro_confidence: 0.7,
                musical_end_offset: 0.0,
                suggested_crossfade_start: 190.0,
                multiband_energy: bands,
                spectral_flux: Vec::new(),
                short_term_loudness: Vec::new(),
                deceleration_start: None,
                sustain_onset: None,
                outro_section_start: None,
                loop_period: None,
            });
        } else {
            track.intro = Some(automix_analysis::IntroAnalysis {
                quiet_intro_duration: 0.0,
                energy_build_duration: 0.0,
                intro_energy_ratio: 1.0,
                multiband_energy: Some(bands),
            });
        }
        track
    };
    let mut plan = build_time_based_plan(&config(false), 200.0);
    let a = banded([0.1; 3], true);

    // B only louder: that is the gain's business, not the morph's.
    assert!(choose_morph(&plan, &a, &banded([0.4; 3], false)).is_none());

    // B brighter: its highs lead, the other bands give way by the same common offset.
    let morph = choose_morph(&plan, &a, &banded([0.1, 0.1, 0.4], false)).unwrap();
    let highs = 10.0 * 4f32.log10();
    let expected = [-highs / 3.0, -highs / 3.0, highs * 2.0 / 3.0];
    for (got, want) in morph.db.iter().zip(expected) {
        assert!((got - want).abs() < 0.01, "{:?} vs {expected:?}", morph.db);
    }

    // With a bass swap running, the low band is the swap's - and so is its difference: B's bass
    // alone leaves nothing for the mids and highs to lean.
    plan.bass_swap = Some(crate::player::mixer::BassSwap::MIDDLE);
    let morph = choose_morph(&plan, &a, &banded([0.1, 0.1, 0.4], false)).unwrap();
    assert_eq!(morph.db[0], 0.0);
    assert!(
        (morph.db[2] - morph.db[1] - highs).abs() < 0.01,
        "{:?}",
        morph.db
    );
    assert!(choose_morph(&plan, &a, &banded([0.4, 0.1, 0.1], false)).is_none());
}

/// An outro whose 250 ms short-term loudness windows are `runs` of (LUFS, seconds), ending at the
/// content end.
fn with_loudness(outro_type: &str, runs: &[(f32, f32)]) -> TrackAnalysis {
    let mut track = track(vec![]);
    let loudness = runs
        .iter()
        .flat_map(|(lufs, seconds)| std::iter::repeat_n(*lufs, (seconds * 4.0) as usize))
        .collect();
    track.outro = Some(automix_analysis::OutroAnalysis {
        outro_type: outro_type.into(),
        outro_confidence: 0.7,
        musical_end_offset: 0.0,
        suggested_crossfade_start: 190.0,
        multiband_energy: automix_analysis::MultibandEnergy {
            low: Vec::new(),
            mid: Vec::new(),
            high: Vec::new(),
        },
        spectral_flux: Vec::new(),
        short_term_loudness: loudness,
        deceleration_start: None,
        sustain_onset: None,
        outro_section_start: None,
        loop_period: None,
    });
    track
}

fn opening(quiet_intro_duration: f32) -> TrackAnalysis {
    let mut track = track(vec![]);
    track.intro = Some(automix_analysis::IntroAnalysis {
        quiet_intro_duration,
        energy_build_duration: 0.0,
        intro_energy_ratio: 1.0,
        multiband_energy: None,
    });
    track
}

fn placed(current: &TrackAnalysis, next: &TrackAnalysis) -> (f64, f64) {
    let plan = build_analysis_backed_plan(&config(false), 200.0, Some(current), Some(next), 1.0);
    (plan.start_time, plan.duration)
}

fn near(got: (f64, f64), want: (f64, f64)) -> bool {
    (got.0 - want.0).abs() < 0.01 && (got.1 - want.1).abs() < 0.01
}

#[test]
fn the_fade_covers_the_tail_where_the_outgoing_song_decays() {
    let next = opening(4.0);
    // Steady, then 8 LU down for its last 10 s: B arrives as the decay starts.
    let decaying = with_loudness("fadeOut", &[(-10.0, 40.0), (-25.0, 10.0)]);
    assert!(near(placed(&decaying, &next), (190.0, 10.0)));
    // An 8 LU tail longer than 15 s starts too early; the 20 LU point is the real end.
    let long_tail = with_loudness("fadeOut", &[(-10.0, 25.0), (-22.0, 20.0), (-40.0, 5.0)]);
    assert!(near(placed(&long_tail, &next), (195.0, 5.0)));
    // A tail longer than the overlap budget keeps its end and gives up its start.
    let capped = with_loudness("fadeOut", &[(-10.0, 36.0), (-25.0, 14.0)]);
    assert!(near(placed(&capped, &next), (188.0, 12.0)));
    // An emotional arc may shorten it, but the fade still ends where A does.
    for current in [&decaying, &long_tail, &capped] {
        let plan =
            build_analysis_backed_plan(&config(true), 200.0, Some(current), Some(&next), 1.0);
        assert!(
            (plan.start_time + plan.duration - 200.0).abs() < 0.01,
            "{} + {}",
            plan.start_time,
            plan.duration
        );
    }
}

#[test]
fn a_hard_ending_keeps_its_short_fade() {
    let next = opening(4.0);
    let hard = with_loudness("hard", &[(-10.0, 40.0), (-25.0, 10.0)]);
    let unmeasured = with_loudness("hard", &[]);
    assert_eq!(placed(&hard, &next), placed(&unmeasured, &next));
}

#[test]
fn two_loud_ends_barely_overlap() {
    let loud_to_the_end = with_loudness("musicalOutro", &[(-10.0, 50.0)]);
    let (start, duration) = placed(&loud_to_the_end, &opening(0.0));
    assert!(duration <= 4.0 + 1e-9, "{duration}");
    assert!((start + duration - 200.0).abs() < 0.01);
    // B opening quietly can be laid under A as before.
    let unmeasured = with_loudness("musicalOutro", &[]);
    assert_eq!(
        placed(&loud_to_the_end, &opening(4.0)),
        placed(&unmeasured, &opening(4.0))
    );
}

#[test]
fn an_echo_out_carries_a_hard_ending_out() {
    let mut plan = build_time_based_plan(&config(false), 200.0);
    let current = with_loudness("hard", &[]);
    let mut effects = config(false);
    effects.transition_effects = true;
    let echo = |config: &AutoMixConfig, plan: &CrossfadePlan| {
        super::plan::choose_echo(config, &current, plan)
    };
    // A blend over an ordinary length needs none.
    plan.duration = 8.0;
    assert!(echo(&effects, &plan).is_none());
    // A hard ending's short fade does.
    plan.duration = 3.0;
    let thrown = echo(&effects, &plan).unwrap();
    assert!(
        (thrown.delay - 0.32).abs() < 1e-6,
        "no tempo: the Web's default"
    );
    assert!((thrown.duration - 1.65).abs() < 1e-6);
    // Not without transition effects, nor on a calm arc.
    let mut without = effects.clone();
    without.transition_effects = false;
    assert!(echo(&without, &plan).is_none());
    plan.arc = EmotionalArc::Drift;
    assert!(echo(&effects, &plan).is_none());
}

/// Band RMS per 250 ms window: `runs` of (level, seconds).
fn bands(runs: &[(f32, f32)]) -> automix_analysis::MultibandEnergy {
    let level: Vec<f32> = runs
        .iter()
        .flat_map(|(level, seconds)| std::iter::repeat_n(*level, (seconds * 4.0) as usize))
        .collect();
    automix_analysis::MultibandEnergy {
        low: level.clone(),
        mid: level.clone(),
        high: level,
    }
}

fn pulses(first: f32, last: f32) -> automix_analysis::BeatRegion {
    automix_analysis::BeatRegion {
        beats: (0..)
            .map(|i| first + i as f32 * 0.5)
            .take_while(|t| *t <= last + 1e-3)
            .collect(),
        phase: first,
        period: 0.5,
        stability: 1.0,
        coverage: (last - first).max(0.0),
        confidence: 1.0,
        meter_confidence: 0.0,
        downbeat: None,
    }
}

#[test]
fn a_ring_out_swaps_the_bass_over_at_least_one_of_bs_beats() {
    // Drop on B's first beat (a collapsed window) and a drop well ahead of it.
    let beat = 0.5 / 6.0;
    let collapsed = super::plan::arrival_swap(0.4, 0.4, beat);
    assert!((collapsed.start - (0.4 - 0.5 * beat as f32)).abs() < 1e-6);
    assert!((collapsed.end - (0.4 + 0.5 * beat as f32)).abs() < 1e-6);
    let wide = super::plan::arrival_swap(0.2, 0.4, beat);
    assert_eq!((wide.start, wide.end), (0.2, 0.4));
    // Never outside the fade.
    let late = super::plan::arrival_swap(0.99, 0.99, beat);
    assert_eq!(late.end, 1.0);
}

#[test]
fn a_quiet_lead_in_lands_bs_first_beat_where_a_lets_go() {
    // A is loud until 196 s, its pulse ending at 195.8; B leads in quietly and hits at 2.6 s.
    let mut current = with_loudness("musicalOutro", &[]);
    let outro = current.outro.as_mut().unwrap();
    outro.outro_confidence = 0.3;
    outro.multiband_energy = bands(&[(0.3, 40.0), (0.005, 4.0)]);
    let mut next = opening(2.0);
    next.intro.as_mut().unwrap().multiband_energy = Some(bands(&[(0.001, 2.5), (0.3, 17.5)]));
    let grid = |head, tail| automix_analysis::BPMResult {
        bpm: 120.0,
        confidence: 1.0,
        beat_grid: Vec::new(),
        analysis_offset: 0.0,
        tempo_candidates: Vec::new(),
        head,
        tail,
    };
    current.bpm = Some(grid(None, Some(pulses(176.3, 195.8))));
    // Too unsteady to beat-mix, so the ordinary fade plans it, but its first beat still counts.
    let mut head = pulses(2.6, 19.6);
    head.stability = 0.8;
    next.bpm = Some(grid(Some(head), None));

    let plan = build_analysis_backed_plan(&config(false), 200.0, Some(&current), Some(&next), 1.0);
    // B's first beat on the beat after A's last pulse; A's tail rings out to its end under B.
    assert!(
        (plan.start_time - (196.3 - 2.6)).abs() < 1e-3,
        "{}",
        plan.start_time
    );
    assert!((plan.duration - 6.3).abs() < 1e-3, "{}", plan.duration);
    assert_eq!(plan.incoming_start, 0.0);
    // A holds until its drop. Drop to first beat is 0.3 s, under one of B's beats, so the bass
    // changes hands over one beat centred on B's first beat instead of in a step.
    let FadeStyle::RingOut { handoff, landed } = plan.style else {
        panic!("{:?}", plan.style)
    };
    let at = |share: f32| plan.start_time + f64::from(share) * plan.duration;
    assert!((at(handoff) - 196.0).abs() < 1e-3, "{}", at(handoff));
    let swap = plan.bass_swap.unwrap();
    assert!(
        (at(swap.start) - 196.05).abs() < 1e-3 && (at(swap.end) - 196.55).abs() < 1e-3,
        "{} {}",
        at(swap.start),
        at(swap.end)
    );
    // B is at full by its first beat.
    assert!((at(landed) - 196.3).abs() < 1e-3);

    // An echo-out of A's last beat opens on B's first beat and repeats on B's beats.
    let echo = plan.echo.unwrap();
    assert!((echo.delay - 0.5).abs() < 1e-6);
    assert!((plan.start_time + f64::from(echo.start + echo.attack) - 196.3).abs() < 1e-3);
    let mut plain = config(false);
    plain.transition_effects = false;
    let without = build_analysis_backed_plan(&plain, 200.0, Some(&current), Some(&next), 1.0);
    assert!(without.echo.is_none());

    // A long decay after the drop is faded over, not cut under B.
    let mut fading = current.clone();
    fading.outro.as_mut().unwrap().multiband_energy = bands(&[(0.3, 34.0), (0.005, 10.0)]);
    let faded = build_analysis_backed_plan(&config(false), 200.0, Some(&fading), Some(&next), 1.0);
    assert!(!matches!(faded.style, FadeStyle::RingOut { .. }));

    // Without B's opening measured, the plan is the ordinary one.
    next.intro.as_mut().unwrap().multiband_energy = None;
    let ordinary =
        build_analysis_backed_plan(&config(false), 200.0, Some(&current), Some(&next), 1.0);
    assert!(!matches!(ordinary.style, FadeStyle::RingOut { .. }));
}

#[test]
fn a_faster_a_rides_into_bs_tempo_before_bs_first_beat() {
    // As above, but A pulses every 0.47 s against B's 0.5 s: A slows into B's beat over its last
    // bars, so its last beats already fall at B's spacing and B's first beat continues them.
    let mut current = with_loudness("musicalOutro", &[]);
    let outro = current.outro.as_mut().unwrap();
    outro.outro_confidence = 0.3;
    outro.multiband_energy = bands(&[(0.3, 40.0), (0.005, 4.0)]);
    let mut next = opening(2.0);
    next.intro.as_mut().unwrap().multiband_energy = Some(bands(&[(0.001, 2.5), (0.3, 17.5)]));
    let grid = |head, tail| automix_analysis::BPMResult {
        bpm: 120.0,
        confidence: 1.0,
        beat_grid: Vec::new(),
        analysis_offset: 0.0,
        tempo_candidates: Vec::new(),
        head,
        tail,
    };
    let tail = automix_analysis::BeatRegion {
        beats: (0..40).rev().map(|i| 195.8 - i as f32 * 0.47).collect(),
        phase: 195.8,
        period: 0.47,
        stability: 1.0,
        coverage: 40.0 * 0.47,
        confidence: 1.0,
        meter_confidence: 0.0,
        downbeat: None,
    };
    current.bpm = Some(grid(None, Some(tail)));
    let mut head = pulses(2.6, 19.6);
    head.stability = 0.8;
    next.bpm = Some(grid(Some(head), None));

    let plan = build_analysis_backed_plan(&config(false), 200.0, Some(&current), Some(&next), 1.0);
    let rate = f64::from(0.47f32) / 0.5;
    assert!(
        (plan.outgoing_rate - rate).abs() < 1e-6,
        "{}",
        plan.outgoing_rate
    );
    let (from, to) = plan.tempo_ramp.unwrap();
    // A 6% gap is ridden at most 0.5% a bar where the eased ramp is steepest: nineteen bars.
    assert!((from - (195.8 - 76.0 * 0.47)).abs() < 1e-3 && (to - 195.8).abs() < 1e-3);

    // Output seconds A takes over its source `start..end`, integrated independently of the plan.
    let played = |start: f64, end: f64| {
        let steps = 200_000;
        let ds = (end - start) / f64::from(steps);
        (0..steps)
            .map(|i| {
                let s = start + (f64::from(i) + 0.5) * ds;
                let x = ((s - from) / (to - from)).clamp(0.0, 1.0);
                ds / (1.0 + (rate - 1.0) * x * x * (3.0 - 2.0 * x))
            })
            .sum::<f64>()
    };
    // B's first beat (2.6 s into the fade) one of B's beats after A's last pulse.
    let last = played(plan.start_time, to);
    assert!((last + 0.5 - 2.6).abs() < 1e-3, "{last}");
    assert!((plan.duration - played(plan.start_time, 200.0)).abs() < 1e-3);
    // One of B's beats, centred on its first beat.
    let swap = plan.bass_swap.unwrap();
    let (from_s, to_s) = (
        f64::from(swap.start) * plan.duration,
        f64::from(swap.end) * plan.duration,
    );
    assert!(
        (from_s - 2.35).abs() < 1e-3 && (to_s - 2.85).abs() < 1e-3,
        "{from_s} {to_s}"
    );
    let FadeStyle::RingOut { handoff, landed } = plan.style else {
        panic!("{:?}", plan.style)
    };
    let drop = played(plan.start_time, 196.0);
    assert!((f64::from(handoff) * plan.duration - drop).abs() < 1e-3);
    assert!((f64::from(landed) * plan.duration - 2.6).abs() < 1e-3);
    // Repeats of A's last beat, now at B's spacing, still fall on B's beats.
    assert!((plan.echo.unwrap().delay - 0.5).abs() < 1e-6);

    // B in half time (a beat a second) folds onto the same ride.
    let mut half = next.clone();
    let head = half.bpm.as_mut().unwrap().head.as_mut().unwrap();
    head.beats = head.beats.iter().step_by(2).copied().collect();
    head.period = 1.0;
    let folded =
        build_analysis_backed_plan(&config(false), 200.0, Some(&current), Some(&half), 1.0);
    assert!(
        (folded.outgoing_rate - rate).abs() < 1e-6,
        "{}",
        folded.outgoing_rate
    );
    assert_eq!(folded.tempo_ramp, plan.tempo_ramp);
}
