//! Reusable, fixed-size FFT frames for bounded AutoMix analysis.
//!
//! AutoMix consumes a window at a time. Keeping the transform, window and
//! scratch storage together prevents each bounded analysis call from
//! rebuilding the same allocation-heavy state.

use std::sync::{Arc, OnceLock};

use rustfft::{num_complex::Complex, Fft, FftPlanner};

pub(crate) struct BoundedFft {
    fft: Arc<dyn Fft<f32>>,
    scratch: Vec<Complex<f32>>,
    buffer: Vec<Complex<f32>>,
    window: Arc<[f32]>,
}

static HANN_1024_FFT: OnceLock<Arc<dyn Fft<f32>>> = OnceLock::new();
static HANN_1024_WINDOW: OnceLock<Arc<[f32]>> = OnceLock::new();

impl BoundedFft {
    pub(crate) fn hann(size: usize) -> Self {
        assert!(
            size.is_power_of_two(),
            "bounded FFT size must be a power of two"
        );
        let fft = if size == 1024 {
            HANN_1024_FFT
                .get_or_init(|| FftPlanner::new().plan_fft_forward(size))
                .clone()
        } else {
            FftPlanner::new().plan_fft_forward(size)
        };
        let window = if size == 1024 {
            HANN_1024_WINDOW
                .get_or_init(|| {
                    (0..size)
                        .map(|index| {
                            0.5 - 0.5 * (std::f32::consts::TAU * index as f32 / size as f32).cos()
                        })
                        .collect()
                })
                .clone()
        } else {
            (0..size)
                .map(|index| 0.5 - 0.5 * (std::f32::consts::TAU * index as f32 / size as f32).cos())
                .collect()
        };
        let scratch = vec![Complex::default(); fft.get_inplace_scratch_len()];

        Self {
            fft,
            scratch,
            buffer: vec![Complex::default(); size],
            window,
        }
    }

    pub(crate) fn size(&self) -> usize {
        self.buffer.len()
    }

    pub(crate) fn process(&mut self, samples: &[f32]) -> &[Complex<f32>] {
        debug_assert!(samples.len() <= self.size());
        for (index, slot) in self.buffer.iter_mut().enumerate() {
            let sample = samples.get(index).copied().unwrap_or(0.0);
            *slot = Complex::new(sample * self.window[index], 0.0);
        }
        self.fft
            .process_with_scratch(&mut self.buffer, &mut self.scratch);
        &self.buffer
    }
}

#[cfg(test)]
mod tests {
    use super::BoundedFft;
    use rustfft::{num_complex::Complex, FftPlanner};

    #[test]
    fn process_reuses_bounded_frame_storage() {
        let mut fft = BoundedFft::hann(1024);
        let pointer = fft.process(&[]).as_ptr();
        assert_eq!(fft.size(), 1024);
        assert_eq!(fft.process(&[1.0; 1024]).as_ptr(), pointer);
    }

    #[test]
    fn common_beat_plan_and_window_are_shared() {
        let first = BoundedFft::hann(1024);
        let second = BoundedFft::hann(1024);
        assert!(std::sync::Arc::ptr_eq(&first.fft, &second.fft));
        assert!(std::sync::Arc::ptr_eq(&first.window, &second.window));
    }

    #[test]
    fn short_input_is_zero_padded_inside_the_bound() {
        let mut fft = BoundedFft::hann(8);
        let short = fft.process(&[1.0, 0.0]);
        let mut full = BoundedFft::hann(8);
        let padded = full.process(&[1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
        for (left, right) in short.iter().zip(padded) {
            assert!((left - right).norm() < 1e-6);
        }
    }

    #[test]
    fn output_matches_the_direct_hann_reference() {
        let samples: Vec<f32> = (0..16).map(|index| (index as f32 * 0.37).sin()).collect();
        let mut bounded = BoundedFft::hann(samples.len());
        let actual = bounded.process(&samples).to_vec();

        let mut reference = samples
            .iter()
            .enumerate()
            .map(|(index, sample)| {
                Complex::new(
                    *sample
                        * (0.5
                            - 0.5
                                * (std::f32::consts::TAU * index as f32 / samples.len() as f32)
                                    .cos()),
                    0.0,
                )
            })
            .collect::<Vec<_>>();
        let mut planner = FftPlanner::new();
        planner
            .plan_fft_forward(samples.len())
            .process(&mut reference);

        for (actual, expected) in actual.iter().zip(reference) {
            assert!((actual - expected).norm() < 1e-6);
        }
    }
}
