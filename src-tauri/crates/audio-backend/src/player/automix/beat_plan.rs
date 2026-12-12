//! Paired plans counted in bars. A leaves on a downbeat, preferably at a
//! four-bar phrase from its outro; B enters on its own first downbeat (or one
//! overlap before its first line); the handoff waits for A's last vocal line
//! and lands on a bar line. Matched tempos beat-mix with a bass swap at the
//! handoff; tempos too far apart to stretch blend at their own speeds from the
//! same bar lines, as MeloX does. The planning follows HyPlayer-Nextgen's
//! `AutoMixPlanner` (GPL-3.0), re-derived for our pulse grids, which know the bar
//! only when the low band accents one beat.

use super::plan::{score_pair_candidate, vocal_runs, CrossfadePlan, PairScore, Ride};
use crate::automix::{BeatRegion, TrackAnalysis};
use crate::decoder::tempo::{glide_time, RATE_RANGE};
use crate::player::mixer::{BassSwap, FadeStyle};
use crate::types::CrossfadeCurve;
use tracing::info;

const MAX_OVERLAP: f64 = 40.0;
/// Shortest overlap a beat-mix aims for, however short the crossfade setting.
const MIN_TARGET: f64 = 8.0;
const BEAT_MIX_BARS: [usize; 5] = [16, 8, 4, 3, 2];
/// Without a tempo match the overlap stays short: nothing holds the two together.
const BLEND_BARS: [usize; 3] = [8, 4, 2];
/// Seconds of both sides singing at once that a plan may contain.
const MAX_VOCAL_CLASH: f64 = 1.0;
/// How far before the content end an exit may be.
pub(super) const EXIT_WINDOW: f64 = 45.0;
/// The swap reads as a step; this only keeps the shelf change from clicking.
pub(super) const SWAP_RAMP_SECONDS: f64 = 0.03;

pub(super) fn align(
    baseline: &CrossfadePlan,
    outgoing: &TrackAnalysis,
    incoming: &TrackAnalysis,
    effective_end: f64,
    allow_tempo: bool,
    crossfade_duration: f64,
    placed: Option<(f64, f64)>,
) -> Option<CrossfadePlan> {
    let Some(a) = outgoing.bpm.as_ref().and_then(|bpm| bpm.tail.as_ref()) else {
        info!(
            "AutoMix beat plan: none, candidates=0, accepted=0, score=none, refused=outgoing_tail_grid_missing"
        );
        return None;
    };
    let Some(b) = incoming.bpm.as_ref().and_then(|bpm| bpm.head.as_ref()) else {
        info!(
            "AutoMix beat plan: none, candidates=0, accepted=0, score=none, refused=incoming_head_grid_missing"
        );
        return None;
    };
    let grids = format!(
        "A {:.1} BPM (stability {:.2}), B {:.1} BPM (stability {:.2})",
        60.0 / a.period,
        a.stability,
        60.0 / b.period,
        b.stability
    );
    let stability = a.stability.min(b.stability);
    if stability < PLACE_STABILITY || a.period <= 0.0 || b.period <= 0.0 {
        info!(
            "AutoMix beat plan: none, candidates=0, accepted=0, score=none, refused=grid_unsteady, {grids}"
        );
        return None;
    }
    let (a_period, b_period) = (f64::from(a.period), f64::from(b.period));
    let rate = [0.5, 1.0, 2.0]
        .into_iter()
        .map(|fold| a_period / (b_period * fold))
        .min_by(|left, right| left.ln().abs().total_cmp(&right.ln().abs()))?;
    // Within `RATE_RANGE` the decks glide to each other's tempo in step; otherwise a near-exact
    // match plays as it is, and the rest cannot share a beat.
    let (rate, synced) = if allow_tempo && RATE_RANGE.contains(&rate) {
        (rate, true)
    } else {
        (1.0, (rate - 1.0).abs() <= 0.001 + 1e-6)
    };
    if synced && stability < MIX_STABILITY {
        info!(
            "AutoMix beat plan: none, candidates=0, accepted=0, score=none, refused=beat_grid_stability, {grids}"
        );
        return None;
    }
    let bar_counts: &[usize] = if synced { &BEAT_MIX_BARS } else { &BLEND_BARS };
    let Some(a_last) = a.beats.last() else {
        info!(
            "AutoMix beat plan: none, candidates=0, accepted=0, score=none, refused=outgoing_grid_empty, {grids}"
        );
        return None;
    };
    let Some(b_last) = b.beats.last() else {
        info!(
            "AutoMix beat plan: none, candidates=0, accepted=0, score=none, refused=incoming_grid_empty, {grids}"
        );
        return None;
    };
    let a_end = (f64::from(*a_last) + a_period * 0.5).min(effective_end);
    let b_end = f64::from(*b_last) + b_period * 0.5;
    let a_downbeats = downbeats(a);
    let b_downbeats = downbeats(b);
    let phrase = phrase_anchor(outgoing, &a_downbeats, a.downbeat.is_some());
    let a_vocals = vocal_runs(outgoing, 0.8);
    let b_vocals = vocal_runs(incoming, 0.4);
    // A plays `4 * bars` of its beats over the overlap and B as many of its (folded) ones, both
    // easing by source position (`tempo::ease`) from A's tempo to B's, so their beats meet
    // throughout. Output seconds per A beat, on average over the glide.
    let beat = a_period * glide_time(1.0, rate, 0.0, 1.0);
    let bar = 4.0 * beat;
    let last_line = a_vocals
        .iter()
        .rev()
        .map(|run| run.1.min(effective_end))
        .find(|end| *end > effective_end - 60.0);
    let Some(first_b) = b_downbeats.first().copied() else {
        info!(
            "AutoMix beat plan: none, candidates=0, accepted=0, score=none, refused=incoming_downbeat_missing, {grids}"
        );
        return None;
    };
    let first_line_b = b_vocals
        .iter()
        .map(|run| run.0)
        .find(|start| *start >= first_b - 0.5);
    let tolerance = a_period.min(0.8);
    // Bar counts nearest twice the crossfade setting first (fewer bars on a tie): a club-length
    // 16 bars at 128 BPM is a 30 s overlap, far longer than a listener asked for. Over a measured
    // placement (where A's full level stops, the longest fade) the overlap is capped there and
    // must reach that point, and A holds until a bar before it: B's beats come in under A's last
    // bars and A's level still follows the measurement. Fitting the overlap *inside* the decay
    // instead made a beat-mix impossible whenever the decay was under two bars, since A's pulse
    // ends where it starts.
    let target = (crossfade_duration * 2.0)
        .clamp(MIN_TARGET, MAX_OVERLAP)
        .min(placed.map_or(MAX_OVERLAP, |(_, cap)| cap));
    let target_start = baseline
        .section_cue
        .unwrap_or_else(|| (effective_end - target).max(0.0));
    let mut order = [0usize; BEAT_MIX_BARS.len()];
    let order = &mut order[..bar_counts.len()];
    order.copy_from_slice(bar_counts);
    order.sort_unstable_by(|x, y| {
        let off = |bars: usize| (bars as f64 * bar - target).abs();
        off(*x).total_cmp(&off(*y)).then(x.cmp(y))
    });

    // Why each bar count was refused, for the log when none fits.
    let mut refused = Vec::with_capacity(order.len());
    let mut candidates = 0usize;
    let mut accepted = 0usize;
    let mut best: Option<(CrossfadePlan, PairScore, usize)> = None;
    for &bars in order.iter() {
        candidates += 1;
        let duration = bars as f64 * bar;
        if !(2.0..=MAX_OVERLAP).contains(&duration)
            || placed.is_some_and(|(_, cap)| duration > cap + 1e-6)
        {
            refused.push((bars, "overlap length"));
            continue;
        }
        // Source seconds each side plays over the overlap.
        let span = bars as f64 * 4.0 * a_period;
        let b_span = if synced { span / rate } else { duration };
        // Where A's release may start, a bar before its level drops.
        let hold = placed.map(|(drop, _)| drop - bar);
        let entry = choose_entry(&b_downbeats, first_line_b, duration, bar, incoming.duration);
        if entry + b_span > b_end {
            refused.push((bars, "past B's grid"));
            continue;
        }
        let Some(exit) = choose_exit(
            &a_downbeats,
            phrase,
            baseline,
            effective_end,
            hold.map_or(0.0, |hold| hold - span),
            a_end - span,
            bar,
        ) else {
            refused.push((bars, "no exit bar"));
            continue;
        };
        // A still singing after the overlap would be cut off mid-line.
        if last_line.is_some_and(|end| end > exit + span + tolerance) {
            refused.push((bars, "A sings past it"));
            continue;
        }
        let a_ride = ((rate - 1.0).abs() > 1e-6).then_some(Ride {
            from: exit,
            to: exit + span,
            start: 1.0,
            rate,
        });
        let b_ride = a_ride.map(|_| Ride {
            from: entry,
            to: entry + b_span,
            start: 1.0 / rate,
            rate: 1.0,
        });
        // A measured hold is a floor of its own, not rounded to a bar: rounding could release A
        // before it. Both are shares of A's source span; the fade runs on output time, whose bar
        // lines the glide spaces unevenly.
        let handoff = handoff(last_line, exit, span, bars);
        let handoff = hold.map_or(handoff, |hold| handoff.max((hold - exit) / span).min(0.95));
        let handoff = Ride::played(a_ride.as_ref(), exit, exit + handoff * span) / duration;
        let audible = duration * (handoff + 0.7 * (1.0 - handoff));
        let a_at = |tau| Ride::source_after(a_ride.as_ref(), exit, tau);
        let b_at = |tau| Ride::source_after(b_ride.as_ref(), entry, tau);
        let vocal_clash_seconds = vocal_clash(&a_vocals, &b_vocals, a_at, b_at, audible);
        if vocal_clash_seconds > MAX_VOCAL_CLASH {
            refused.push((bars, "vocal clash"));
            continue;
        }
        let mut plan = baseline.clone();
        plan.start_time = exit;
        plan.duration = duration;
        plan.outgoing_rate = rate;
        plan.tempo_ramp = a_ride.map(|ride| (ride.from, ride.to));
        plan.incoming_rate = b_ride.map_or(1.0, |ride| ride.start);
        plan.incoming_start = entry;
        plan.in_shape = 1.0;
        plan.out_shape = 1.0;
        if synced {
            plan.beat_synced = true;
            plan.style = FadeStyle::BeatMix(handoff as f32);
            let ramp = SWAP_RAMP_SECONDS / duration;
            plan.bass_swap = Some(BassSwap {
                start: (handoff - ramp) as f32,
                end: handoff as f32,
            });
        } else {
            // MeloX's way across a tempo gap: both at their own speed, equal power, the low band
            // changing hands mid-fade.
            plan.beat_synced = false;
            plan.style = FadeStyle::Blend;
            plan.curve = CrossfadeCurve::EqualPower;
            plan.bass_swap = Some(BassSwap::MIDDLE);
        }
        accepted += 1;
        let score = score_pair_candidate(
            &plan,
            outgoing,
            incoming,
            a,
            b,
            target_start,
            vocal_clash_seconds,
        );
        let replace = best
            .as_ref()
            .is_none_or(|(_, previous, _)| score.total < previous.total);
        if replace {
            best = Some((plan, score, bars));
        }
    }
    let Some((plan, score, bars)) = best else {
        info!(
            "AutoMix beat plan: none, candidates={candidates}, accepted={accepted}, score=none, {grids}, rate {rate:.4} ({}), refused {refused:?}",
            if synced { "beat-mix" } else { "blend" }
        );
        return None;
    };
    info!(
        "AutoMix beat plan: {} over {bars} bars at rate {rate:.4}, candidates={candidates}, accepted={accepted}, score={:.3}, components=timing:{:.2},phrase:{:.2},boundary:{:.2},contour:{:.2},quiet:{:.2},vocal:{:.2},low:{:.2},spectral:{:.2},rhythm:{:.2},energy:{:.2},loudness:{:.2},tempo:{:.2}, refused {refused:?}, {grids}",
        if synced { "beat-mix" } else { "blend" },
        score.total,
        score.timing,
        score.phrase,
        score.boundary,
        score.contour,
        score.quiet,
        score.vocal,
        score.low,
        score.spectral,
        score.rhythm,
        score.energy,
        score.loudness,
        score.tempo,
    );
    Some(plan)
}

/// Bar starts when the grid knows them, otherwise every pulse.
fn downbeats(grid: &BeatRegion) -> Vec<f64> {
    let (first, step) = grid.downbeat.map_or((0, 1), |d| (usize::from(d), 4));
    grid.beats
        .iter()
        .skip(first)
        .step_by(step)
        .map(|t| f64::from(*t))
        .collect()
}

/// Index of the first bar at or after the outro, from which phrases count.
fn phrase_anchor(track: &TrackAnalysis, downbeats: &[f64], bars_known: bool) -> Option<usize> {
    if !bars_known {
        return None;
    }
    let outro = track
        .outro
        .as_ref()
        .and_then(|outro| outro.outro_section_start)
        .map(f64::from)
        .or_else(|| {
            (track.energy.outro_start_offset > 0.0)
                .then(|| f64::from(track.duration - track.energy.outro_start_offset))
        })?;
    downbeats.iter().position(|t| *t >= outro - 0.05)
}

/// The latest bar that leaves room for the overlap, on a phrase if one fits.
/// An emotional section cue has already chosen the moment; stay within a bar.
fn choose_exit(
    downbeats: &[f64],
    phrase: Option<usize>,
    baseline: &CrossfadePlan,
    effective_end: f64,
    floor: f64,
    latest: f64,
    bar: f64,
) -> Option<f64> {
    let earliest = (effective_end - EXIT_WINDOW).max(floor).max(0.0);
    let candidates = downbeats
        .iter()
        .copied()
        .enumerate()
        .filter(|(_, t)| *t <= latest + 0.05);
    if let Some(cue) = baseline.section_cue {
        return candidates
            .map(|(_, t)| t)
            .filter(|t| (t - cue).abs() <= bar)
            .min_by(|a, b| (a - cue).abs().total_cmp(&(b - cue).abs()));
    }
    let candidates: Vec<(usize, f64)> = candidates.filter(|(_, t)| *t >= earliest).collect();
    phrase
        .and_then(|p| {
            candidates
                .iter()
                .rev()
                .find(|(i, _)| (*i as isize - p as isize).rem_euclid(4) == 0)
        })
        .or(candidates.last())
        .map(|(_, t)| *t)
}

/// B's first downbeat, or later when its first line is far off: then the
/// overlap ends as B starts singing, instead of laying a long intro under A.
fn choose_entry(
    downbeats: &[f64],
    first_line: Option<f64>,
    duration: f64,
    bar: f64,
    track_duration: f32,
) -> f64 {
    let first = downbeats[0];
    let Some(line) = first_line.filter(|line| line - first >= duration + 2.0 * bar) else {
        return first;
    };
    downbeats
        .iter()
        .rev()
        .copied()
        .find(|t| *t <= line - duration + 0.25 * bar && *t > first + bar)
        .filter(|t| *t <= 0.4 * f64::from(track_duration))
        .unwrap_or(first)
}

/// Where A lets go: after its last line, on a bar line, mid-fade by default.
fn handoff(last_line: Option<f64>, exit: f64, span: f64, bars: usize) -> f64 {
    let wanted = last_line
        .filter(|end| *end > exit)
        .map_or(0.5, |end| ((end - exit) / span).clamp(0.5, 0.9));
    let bars = bars as f64;
    let latest = (bars - 1.0) / bars;
    ((wanted * bars).ceil() / bars)
        .min(latest)
        .max(0.5_f64.min(latest))
}

/// Seconds, in output time, during which both sides are singing; `a_at`/`b_at` give each side's
/// source second that far into the fade.
fn vocal_clash(
    a: &[(f64, f64)],
    b: &[(f64, f64)],
    a_at: impl Fn(f64) -> f64,
    b_at: impl Fn(f64) -> f64,
    audible: f64,
) -> f64 {
    const STEP: f64 = 0.1;
    let sings = |runs: &[(f64, f64)], t: f64| runs.iter().any(|(from, to)| t >= *from && t < *to);
    (0..(audible / STEP) as usize)
        .map(|i| i as f64 * STEP)
        .filter(|tau| sings(a, a_at(*tau)) && sings(b, b_at(*tau)))
        .count() as f64
        * STEP
}

/// Share of a grid's beats that must land on its fitted line to beat-mix over it: two grids read
/// a little off drift audibly against each other.
const MIX_STABILITY: f32 = 0.9;
/// The same for a blend across a tempo gap, which only needs where A leaves and B enters: off, it
/// starts a little off the beat, and the two never share one anyway.
const PLACE_STABILITY: f32 = 0.7;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::automix::{BPMResult, VocalActivityAnalysis};

    fn grid(period: f32, first: f32, count: usize, downbeat: Option<u8>) -> BeatRegion {
        BeatRegion {
            phase: first,
            period,
            stability: 1.0,
            coverage: count as f32 * period,
            confidence: 1.0,
            meter_confidence: downbeat.map(|_| 1.0).unwrap_or(0.0),
            beats: (0..count).map(|i| first + i as f32 * period).collect(),
            downbeat,
        }
    }

    /// A 100 s song whose last 40 s carry `a_period` pulses, and a B whose first
    /// 40 s carry `b_period` pulses starting at `b_first`.
    fn pair(a_period: f32, b_period: f32, b_first: f32) -> (TrackAnalysis, TrackAnalysis) {
        let base = crate::automix::analyze_mono_samples(&vec![0.1; 48_000], 48_000, 1.0, false);
        let (mut a, mut b) = (base.clone(), base);
        a.duration = 100.0;
        b.duration = 200.0;
        let a_count = (40.0 / a_period) as usize;
        let tail = grid(
            a_period,
            100.0 - a_count as f32 * a_period,
            a_count,
            Some(0),
        );
        let head = grid(
            b_period,
            b_first,
            ((40.0 - b_first) / b_period) as usize,
            Some(0),
        );
        a.bpm = Some(BPMResult {
            bpm: 60.0 / a_period,
            confidence: 1.0,
            beat_grid: Vec::new(),
            analysis_offset: 0.0,
            tempo_candidates: Vec::new(),
            head: None,
            tail: Some(tail),
        });
        b.bpm = Some(BPMResult {
            bpm: 60.0 / b_period,
            confidence: 1.0,
            beat_grid: Vec::new(),
            analysis_offset: 0.0,
            tempo_candidates: Vec::new(),
            head: Some(head),
            tail: None,
        });
        (a, b)
    }

    fn sings(track: &mut TrackAnalysis, runs: &[(f32, f32)]) {
        let windows = (track.duration / 0.25) as usize;
        let risk = (0..windows)
            .map(|i| {
                let t = i as f32 * 0.25;
                if runs.iter().any(|(from, to)| t >= *from && t < *to) {
                    0.9
                } else {
                    0.0
                }
            })
            .collect();
        track.vocal_activity = Some(VocalActivityAnalysis {
            window_duration: 0.25,
            risk,
            confidence: 0.8,
            method: "test".into(),
        });
    }

    fn baseline() -> CrossfadePlan {
        super::super::plan::build_time_based_plan(&crate::types::AutoMixConfig::default(), 100.0)
    }

    #[test]
    fn matched_tempos_beat_mix_eight_bars_from_bs_first_downbeat() {
        let (a, b) = pair(0.469, 0.48, 1.7);
        let plan = align(&baseline(), &a, &b, 100.0, true, 8.0, None).unwrap();
        // Half way through A's source bars: its fourth bar line, in output time under the glide.
        let FadeStyle::BeatMix(handoff) = plan.style else {
            panic!("{:?}", plan.style)
        };
        let fourth = beat_at(&plan, 'a', 0.469, 16.0) / plan.duration;
        assert!(
            (f64::from(handoff) - fourth).abs() < 1e-4,
            "{handoff} vs {fourth}"
        );
        assert!(plan.beat_synced);
        let rate = 0.469 / 0.48;
        assert!((plan.outgoing_rate - rate).abs() < 1e-6);
        assert!((plan.incoming_rate - 1.0 / rate).abs() < 1e-6);
        // A glides over all eight of its bars; its beats then last a log-mean of the two tempos.
        let (from, to) = plan.tempo_ramp.unwrap();
        assert!((from - plan.start_time).abs() < 1e-9 && (to - from - 32.0 * 0.469).abs() < 1e-6);
        let beat = 0.469 * glide_time(1.0, rate, 0.0, 1.0);
        // At 125 BPM and the default 8 s setting: 8 bars (15 s), not a club-length 16.
        assert!((plan.duration - 8.0 * 4.0 * beat).abs() < 1e-3);
        // A long setting earns the long mix.
        let long = align(&baseline(), &a, &b, 100.0, true, 16.0, None).unwrap();
        assert!((long.duration - 16.0 * 4.0 * beat).abs() < 1e-3);
        assert!(
            (plan.incoming_start - 1.7).abs() < 1e-6,
            "B enters on its first downbeat"
        );
        // A leaves on one of its bar starts and the overlap stays inside its grid.
        let a_grid = a.bpm.as_ref().unwrap().tail.as_ref().unwrap();
        let bars_in = (plan.start_time - f64::from(a_grid.beats[0])) / (4.0 * 0.469);
        assert!((bars_in - bars_in.round()).abs() < 1e-3);
        assert!(plan.outgoing_end() <= 100.0 + 1e-6);
        let swap = plan.bass_swap.unwrap();
        assert!((swap.end - 0.5).abs() < 0.01, "{}", swap.end);
    }

    #[test]
    fn a_late_last_line_moves_the_handoff_onto_a_later_bar() {
        let (mut a, b) = pair(0.5, 0.5, 0.0);
        let free = align(&baseline(), &a, &b, 100.0, true, 8.0, None).unwrap();
        // A sings until three quarters into where the free plan would overlap.
        let end = free.start_time + free.duration * 0.72;
        sings(&mut a, &[(40.0, end as f32)]);
        let plan = align(&baseline(), &a, &b, 100.0, true, 8.0, None).unwrap();
        let FadeStyle::BeatMix(handoff) = plan.style else {
            panic!("{:?}", plan.style)
        };
        let reached = (end - plan.start_time) / plan.duration;
        assert!(
            f64::from(handoff) >= reached,
            "A keeps its line: {handoff} < {reached}"
        );
        let bars = plan.duration / 2.0;
        assert!(
            (f64::from(handoff) * bars).fract().abs() < 1e-6,
            "on a bar line"
        );
    }

    #[test]
    fn two_singers_shorten_the_overlap_until_they_barely_meet() {
        let (mut a, mut b) = pair(0.5, 0.5, 0.0);
        sings(&mut a, &[(40.0, 92.0)]);
        sings(&mut b, &[(4.0, 60.0)]);
        let plan = align(&baseline(), &a, &b, 100.0, true, 8.0, None).unwrap();
        let a_runs = vocal_runs(&a, 0.8);
        let b_runs = vocal_runs(&b, 0.4);
        let FadeStyle::BeatMix(handoff) = plan.style else {
            panic!()
        };
        let audible = plan.duration * (f64::from(handoff) + 0.7 * (1.0 - f64::from(handoff)));
        let clash = vocal_clash(
            &a_runs,
            &b_runs,
            |tau| plan.start_time + tau,
            |tau| plan.incoming_start + tau,
            audible,
        );
        assert!(clash <= MAX_VOCAL_CLASH, "clash={clash}");
        assert!(
            plan.duration < 8.0 * 2.0,
            "shorter than the eight bars it aims for"
        );
    }

    #[test]
    fn a_long_instrumental_intro_enters_one_overlap_before_bs_first_line() {
        let (a, mut b) = pair(0.5, 0.5, 0.0);
        sings(&mut b, &[(36.0, 60.0)]);
        let plan = align(&baseline(), &a, &b, 100.0, true, 8.0, None).unwrap();
        assert!(plan.incoming_start > 0.0);
        assert!(plan.incoming_start + plan.duration <= 36.0 + 0.5 + 1e-6);
    }

    /// Output second of a side's `k`-th beat (folded onto A's) into the fade.
    fn beat_at(plan: &CrossfadePlan, side: char, period: f64, k: f64) -> f64 {
        let (ride, from) = match side {
            'a' => (plan.outgoing_ride(), plan.start_time),
            _ => (
                plan.tempo_ramp.map(|_| Ride {
                    from: plan.incoming_start,
                    to: plan.incoming_start + plan.incoming_span(),
                    start: plan.incoming_rate,
                    rate: 1.0,
                }),
                plan.incoming_start,
            ),
        };
        Ride::played(ride.as_ref(), from, from + k * period)
    }

    #[test]
    fn a_wide_gap_glides_both_decks_in_step_and_hands_over_on_a_bar() {
        // 120 against 128 BPM, 6% apart: A speeds up while B starts slowed down to A's tempo.
        let (a, b) = pair(0.5, 0.47, 0.0);
        let plan = align(&baseline(), &a, &b, 100.0, true, 8.0, None).unwrap();
        assert!(plan.beat_synced && matches!(plan.style, FadeStyle::BeatMix(_)));
        let rate = 0.5 / f64::from(0.47f32);
        assert!((plan.outgoing_rate - rate).abs() < 1e-6);
        assert!((plan.incoming_rate - 1.0 / rate).abs() < 1e-6);
        let bars = (plan.duration / (4.0 * 0.5 * glide_time(1.0, rate, 0.0, 1.0))).round();
        // Every beat of the overlap falls together on both decks.
        let b_beat = f64::from(0.47f32);
        for k in 0..=(4.0 * bars) as usize {
            let at_a = beat_at(&plan, 'a', 0.5, k as f64);
            let at_b = beat_at(&plan, 'b', b_beat, k as f64);
            assert!((at_a - at_b).abs() < 1e-3, "beat {k}: {at_a} vs {at_b}");
        }
        // B ends the overlap at its own speed, A at B's tempo, both exactly when the fade does.
        assert!((beat_at(&plan, 'b', b_beat, 4.0 * bars) - plan.duration).abs() < 1e-3);
        // The handoff (and the bass swap) sits on one of A's bar lines in output time.
        let FadeStyle::BeatMix(handoff) = plan.style else {
            panic!()
        };
        let at = f64::from(handoff) * plan.duration;
        assert!(
            (1..bars as usize)
                .any(|m| (beat_at(&plan, 'a', 0.5, 4.0 * m as f64) - at).abs() < 1e-3),
            "handoff {at} off the bar lines"
        );
    }

    #[test]
    fn speedcore_into_half_time_artcore_folds_into_a_glide() {
        // 180 BPM into 95: B doubled is 190, 5% off, so the pair beat-mixes with B in half time.
        let (a, b) = pair(60.0 / 180.0, 60.0 / 95.0, 1.0);
        let plan = align(&baseline(), &a, &b, 100.0, true, 8.0, None).unwrap();
        assert!(plan.beat_synced, "{:?}", plan.style);
        let rate = (60.0f32 / 180.0) as f64 / ((60.0f32 / 95.0) as f64 * 0.5);
        assert!(
            (plan.outgoing_rate - rate).abs() < 1e-6,
            "{}",
            plan.outgoing_rate
        );
        assert!((plan.incoming_rate - 1.0 / rate).abs() < 1e-6);
        // Each of B's beats meets every other one of A's.
        let b_beat = (60.0f32 / 95.0) as f64;
        for k in 0..8 {
            let at_a = beat_at(&plan, 'a', (60.0f32 / 180.0) as f64, 2.0 * k as f64);
            let at_b = beat_at(&plan, 'b', b_beat, k as f64);
            assert!((at_a - at_b).abs() < 1e-3, "beat {k}: {at_a} vs {at_b}");
        }
    }

    #[test]
    fn tempos_beyond_the_range_blend_at_their_own_speeds_from_a_bar() {
        // 128 against 100 BPM: no fold brings them within 8%.
        let (a, b) = pair(0.469, 0.6, 0.0);
        let plan = align(&baseline(), &a, &b, 100.0, true, 8.0, None).unwrap();
        assert_eq!(plan.style, FadeStyle::Blend);
        assert_eq!(plan.curve, CrossfadeCurve::EqualPower);
        assert_eq!((plan.outgoing_rate, plan.incoming_rate), (1.0, 1.0));
        assert!(!plan.beat_synced && plan.tempo_ramp.is_none());
        assert_eq!(plan.bass_swap, Some(BassSwap::MIDDLE));
        // A leaves on one of its bar starts, inside its grid, over at most eight of its bars; B
        // enters on its first downbeat.
        let a_grid = a.bpm.as_ref().unwrap().tail.as_ref().unwrap();
        let bars_in = (plan.start_time - f64::from(a_grid.beats[0])) / (4.0 * 0.469);
        assert!((bars_in - bars_in.round()).abs() < 1e-3);
        assert!(plan.duration <= 8.0 * 4.0 * f64::from(0.469f32) + 1e-6);
        assert!(plan.outgoing_end() <= 100.0 + 1e-6);
        assert_eq!(plan.incoming_start, 0.0);

        // Grids too unsteady to beat-mix over still say where to leave and enter, down to 0.7.
        let unsteady = |track: &mut TrackAnalysis, value: f32| {
            let bpm = track.bpm.as_mut().unwrap();
            for region in [bpm.head.as_mut(), bpm.tail.as_mut()].into_iter().flatten() {
                region.stability = value;
            }
        };
        let mut shaky = b.clone();
        unsteady(&mut shaky, 0.78);
        let placed = align(&baseline(), &a, &shaky, 100.0, true, 8.0, None).unwrap();
        assert_eq!(
            (placed.start_time, placed.duration),
            (plan.start_time, plan.duration)
        );
        unsteady(&mut shaky, 0.65);
        assert!(align(&baseline(), &a, &shaky, 100.0, true, 8.0, None).is_none());
        // Within the range the same grids are too unsteady to glide, and nothing is planned.
        let (near_a, mut near_b) = pair(0.469, 0.48, 1.7);
        let free = near_b.clone();
        unsteady(&mut near_b, 0.78);
        assert!(align(&baseline(), &near_a, &near_b, 100.0, true, 8.0, None).is_none());
        // With BPM matching off, a near match is not stretched either.
        let unstretched = align(&baseline(), &near_a, &free, 100.0, false, 8.0, None).unwrap();
        assert_eq!(unstretched.style, FadeStyle::Blend);
        assert_eq!(unstretched.outgoing_rate, 1.0);
    }

    #[test]
    fn without_a_known_bar_every_pulse_may_anchor() {
        let (mut a, mut b) = pair(0.5, 0.5, 0.3);
        for grid in [
            a.bpm.as_mut().unwrap().tail.as_mut(),
            b.bpm.as_mut().unwrap().head.as_mut(),
        ] {
            grid.unwrap().downbeat = None;
        }
        let plan = align(&baseline(), &a, &b, 100.0, true, 8.0, None).unwrap();
        assert!((plan.incoming_start - 0.3).abs() < 1e-6);
        let phase = (plan.start_time - 60.0).rem_euclid(0.5);
        assert!(phase.min(0.5 - phase) < 1e-3);
    }

    #[test]
    fn a_measured_decay_bounds_the_beat_mix() {
        let (a, b) = pair(0.5, 0.5, 0.0);
        // Unplaced, the default setting aims at 8 bars (16 s); A's decay measured 10 s.
        let free = align(&baseline(), &a, &b, 100.0, true, 8.0, None).unwrap();
        assert!(free.start_time < 88.0);
        let plan = align(&baseline(), &a, &b, 100.0, true, 8.0, Some((90.0, 10.0))).unwrap();
        assert!(plan.start_time >= 90.0 - 2.0 - 1e-6, "{}", plan.start_time);
        assert!(plan.start_time + plan.duration * plan.outgoing_rate <= 100.0 + 1e-6);
        assert!(
            (plan.duration - 4.0 * 2.0).abs() < 1e-6,
            "{}",
            plan.duration
        );
    }

    #[test]
    fn a_short_measured_decay_still_beat_mixes_under_as_last_bars() {
        let (a, b) = pair(0.5, 0.5, 0.0);
        // A drops 1.2 s before its end, under a bar: the overlap runs through A's last bars instead.
        let plan = align(&baseline(), &a, &b, 100.0, true, 8.0, Some((98.8, 12.0))).unwrap();
        assert!(plan.beat_synced);
        assert!(plan.duration <= 12.0 + 1e-6, "{}", plan.duration);
        let end = plan.start_time + plan.duration * plan.outgoing_rate;
        assert!((98.8 - 2.0..=100.0 + 1e-6).contains(&end), "{end}");
        // A at full until a bar before its drop.
        let FadeStyle::BeatMix(handoff) = plan.style else {
            panic!("{:?}", plan.style)
        };
        let release = plan.start_time + f64::from(handoff) * plan.duration;
        assert!(release >= 98.8 - 2.0 - 1e-6, "{release}");
        // Nothing fits under a cap shorter than two bars.
        assert!(align(&baseline(), &a, &b, 100.0, true, 8.0, Some((98.8, 3.0))).is_none());
    }
}
