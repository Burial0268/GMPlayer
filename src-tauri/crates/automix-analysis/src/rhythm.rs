//! Small, deterministic rhythm descriptors used by transition scoring.
//!
//! The descriptor deliberately keeps only a twelve-slot 4/4 phase pattern. It
//! is a comparison aid for nearby windows, not a beat detector or a source
//! separation result. Callers provide the already detected beat period and
//! phase, so this module stays independent from files and playback state.

use serde::Serialize;

const SLOTS: usize = 12;
const SUBDIVISIONS_PER_BEAT: f32 = 3.0;

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RhythmSignature {
    /// Normalized positive onset energy in three subdivisions of each beat.
    pub slots: [f32; SLOTS],
    /// Fraction of slots with enough observations to support the signature.
    pub confidence: f32,
}

/// Measures abrupt energy bumps and dips using a normalized second difference.
/// A constant or linear contour is close to zero. The result is bounded so it
/// can be used as one component of a pair score.
pub fn second_difference_risk(values: &[f32]) -> f32 {
    if values.len() < 3 {
        return 0.0;
    }

    let mean = values.iter().map(|value| value.abs()).sum::<f32>() / values.len() as f32;
    if mean <= f32::EPSILON {
        return 0.0;
    }

    let average = values
        .windows(3)
        .map(|window| (window[2] - 2.0 * window[1] + window[0]).abs())
        .sum::<f32>()
        / (values.len() - 2) as f32;
    (average / mean).clamp(0.0, 1.0)
}

/// Builds a 12-slot signature from a bounded onset or positive-rise series.
/// `origin_seconds` locates the first value in song time. `start_seconds` and
/// `end_seconds` define the overlap window, and `beat_period` supplies its
/// already selected local beat spacing.
pub fn signature(
    values: &[f32],
    frame_seconds: f32,
    origin_seconds: f32,
    start_seconds: f32,
    end_seconds: f32,
    beat_period: f32,
) -> Option<RhythmSignature> {
    if values.len() < SLOTS || frame_seconds <= 0.0 || beat_period <= 0.0 {
        return None;
    }
    let duration = end_seconds - start_seconds;
    if duration < beat_period * 4.0 {
        return None;
    }

    let first = ((start_seconds - origin_seconds) / frame_seconds)
        .floor()
        .max(0.0) as usize;
    let last = ((end_seconds - origin_seconds) / frame_seconds)
        .ceil()
        .min(values.len() as f32) as usize;
    if last <= first + 2 {
        return None;
    }

    let mut sums = [0.0f32; SLOTS];
    let mut counts = [0usize; SLOTS];
    for (index, value) in values[first..last].iter().enumerate() {
        let time = origin_seconds + (first + index) as f32 * frame_seconds;
        let phase = ((time - start_seconds) / beat_period).rem_euclid(4.0);
        let slot = (phase * SUBDIVISIONS_PER_BEAT).floor() as usize;
        let slot = slot.min(SLOTS - 1);
        sums[slot] += value.max(0.0);
        counts[slot] += 1;
    }

    let observed = counts.iter().filter(|count| **count > 0).count();
    if observed < 8 {
        return None;
    }

    let mut slots = [0.0f32; SLOTS];
    for index in 0..SLOTS {
        slots[index] = if counts[index] > 0 {
            sums[index] / counts[index] as f32
        } else {
            0.0
        };
    }
    let peak = slots.iter().copied().fold(0.0f32, f32::max);
    if peak <= f32::EPSILON {
        return Some(RhythmSignature {
            slots,
            confidence: observed as f32 / SLOTS as f32,
        });
    }
    for slot in &mut slots {
        *slot = (*slot / peak).clamp(0.0, 1.0);
    }

    Some(RhythmSignature {
        slots,
        confidence: observed as f32 / SLOTS as f32,
    })
}

/// Returns a bounded mismatch where zero means identical normalized patterns.
pub fn mismatch(left: &RhythmSignature, right: &RhythmSignature) -> f32 {
    let difference = left
        .slots
        .iter()
        .zip(right.slots)
        .map(|(left, right)| (left - right).abs())
        .sum::<f32>()
        / SLOTS as f32;
    (difference + (left.confidence - right.confidence).abs() * 0.25).clamp(0.0, 1.0)
}

#[cfg(test)]
mod tests {
    use super::{mismatch, second_difference_risk, signature};

    #[test]
    fn smooth_energy_has_less_second_difference_than_a_bump() {
        let smooth = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7];
        let bump = [0.2, 0.3, 1.0, 0.3, 0.6, 0.7];
        assert!(second_difference_risk(&smooth) < 1e-6);
        assert!(second_difference_risk(&bump) > 0.5);
    }

    #[test]
    fn twelve_slot_signature_is_phase_aligned_and_normalized() {
        let frame = 0.05;
        let period = 0.5;
        let mut values = vec![0.0; 320];
        for index in 0..values.len() {
            let phase = ((index as f32 * frame) / period).rem_euclid(4.0);
            let slot = (phase * 3.0).floor() as usize;
            if matches!(slot, 0 | 3 | 6 | 9) {
                values[index] = 1.0;
            }
        }
        let left = signature(&values, frame, 0.0, 0.0, 16.0, period).unwrap();
        let right = signature(&values, frame, 0.0, 0.1667, 16.0, period).unwrap();
        assert_eq!(left.slots.len(), 12);
        assert!(left.confidence > 0.99);
        assert!(mismatch(&left, &right) > 0.4);
    }
}
