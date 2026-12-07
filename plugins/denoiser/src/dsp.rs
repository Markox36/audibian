//! Denoiser DSP, one [`Channel`] per audio channel.
//!
//! Signal path: input → spectral subtraction against a learned noise profile
//! → RNNoise → dry/wet mix. The spectral stage runs first so the profile is
//! measured on the raw input; RNNoise then mops up what is left.

use std::sync::Arc;

use nnnoiseless::{DenoiseState, FRAME_SIZE};
use realfft::{num_complex::Complex, ComplexToReal, RealFftPlanner, RealToComplex};

/// Resolution a noise profile is stored at, whatever the running FFT size.
pub const CANON_FFT: usize = 1024;
/// RNNoise only works at 48 kHz; at other rates that stage is skipped.
const RN_RATE: u32 = 48_000;
/// RNNoise was trained on 16-bit-range samples.
const PCM_SCALE: f32 = 32768.0;
/// Delay RNNoise adds, measured by `rnnoise_latency_matches_constant`.
const RN_LATENCY: usize = 960;
/// Fewer learned frames than this (≈ 85 ms) are too noisy to be a profile.
const MIN_LEARN_FRAMES: u32 = 16;

#[derive(Clone, Copy)]
pub struct Settings {
    /// Maximum attenuation of the spectral stage, in dB (positive).
    pub reduction_db: f32,
    /// How far above the learned noise level a bin must be to survive.
    pub sensitivity: f32,
    pub release_ms: f32,
    /// While true the profile is measured and audio passes through.
    pub learning: bool,
    /// 0 = spectral stage only, 1 = full RNNoise.
    pub rnnoise: f32,
    /// 0 = dry, 1 = processed.
    pub mix: f32,
    /// Output what was removed instead of what is left.
    pub residual: bool,
}

/// Latency-relevant setup. A smaller FFT answers faster but resolves frequencies
/// more coarsely; RNNoise costs another 20 ms.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Config {
    pub fft: usize,
    pub rnnoise: bool,
}

pub fn latency(sample_rate: u32, cfg: Config) -> usize {
    cfg.fft + if cfg.rnnoise && sample_rate == RN_RATE { RN_LATENCY } else { 0 }
}

/// Re-sample a noise power profile to another FFT size. Power per bin grows
/// with the FFT length, so the level is rescaled too.
fn convert_profile(p: &[f32], from_fft: usize, to_fft: usize) -> Vec<f32> {
    if from_fft == to_fft {
        return p.to_vec();
    }
    let to_bins = to_fft / 2 + 1;
    let scale = to_fft as f32 / from_fft as f32;
    (0..to_bins)
        .map(|k| {
            let pos = k as f32 * (p.len() - 1) as f32 / (to_bins - 1) as f32;
            let (i, frac) = (pos.floor() as usize, pos.fract());
            let next = p[(i + 1).min(p.len() - 1)];
            (p[i] * (1.0 - frac) + next * frac) * scale
        })
        .collect()
}

struct Delay {
    buf: Vec<f32>,
    pos: usize,
}

impl Delay {
    fn new(len: usize) -> Self {
        Self { buf: vec![0.0; len], pos: 0 }
    }

    #[inline]
    fn process(&mut self, x: f32) -> f32 {
        if self.buf.is_empty() {
            return x;
        }
        let y = std::mem::replace(&mut self.buf[self.pos], x);
        self.pos = (self.pos + 1) % self.buf.len();
        y
    }
}

struct Spectral {
    fwd: Arc<dyn RealToComplex<f32>>,
    inv: Arc<dyn ComplexToReal<f32>>,
    /// Square-root Hann: analysis × synthesis = Hann, which sums to 2 at 75 % overlap.
    window: Vec<f32>,
    fft_len: usize,
    hop: usize,
    bins: usize,
    hist: Vec<f32>,
    ola: Vec<f32>,
    out: Vec<f32>,
    pos: usize,
    time: Vec<f32>,
    spec: Vec<Complex<f32>>,
    scratch_fwd: Vec<Complex<f32>>,
    scratch_inv: Vec<Complex<f32>>,
    /// Power spectrum smoothed over time, then across bins (see `frame`).
    power: Vec<f32>,
    power_freq: Vec<f32>,
    gain: Vec<f32>,
    target: Vec<f32>,
    profile: Option<Vec<f32>>,
    learn_sum: Vec<f32>,
    learn_frames: u32,
    was_learning: bool,
    learned: Option<Vec<f32>>,
    sample_rate: f32,
}

impl Spectral {
    fn new(sample_rate: u32, fft: usize) -> Self {
        let (hop, bins) = (fft / 4, fft / 2 + 1);
        let mut planner = RealFftPlanner::<f32>::new();
        let fwd = planner.plan_fft_forward(fft);
        let inv = planner.plan_fft_inverse(fft);
        let window = (0..fft)
            .map(|i| (0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / fft as f32).cos()).sqrt())
            .collect();
        Self {
            scratch_fwd: fwd.make_scratch_vec(),
            scratch_inv: inv.make_scratch_vec(),
            fwd,
            inv,
            window,
            fft_len: fft,
            hop,
            bins,
            hist: vec![0.0; fft],
            ola: vec![0.0; fft],
            out: vec![0.0; hop],
            pos: 0,
            time: vec![0.0; fft],
            spec: vec![Complex::new(0.0, 0.0); bins],
            power: vec![0.0; bins],
            power_freq: vec![0.0; bins],
            gain: vec![1.0; bins],
            target: vec![1.0; bins],
            profile: None,
            learn_sum: vec![0.0; bins],
            learn_frames: 0,
            was_learning: false,
            learned: None,
            sample_rate: sample_rate as f32,
        }
    }

    #[inline]
    fn process(&mut self, x: f32, s: &Settings) -> f32 {
        let y = self.out[self.pos];
        self.hist[self.fft_len - self.hop + self.pos] = x;
        self.pos += 1;
        if self.pos == self.hop {
            self.pos = 0;
            self.frame(s);
        }
        y
    }

    fn frame(&mut self, s: &Settings) {
        for ((t, h), w) in self.time.iter_mut().zip(&self.hist).zip(&self.window) {
            *t = h * w;
        }
        self.fwd.process_with_scratch(&mut self.time, &mut self.spec, &mut self.scratch_fwd).expect("fft size");

        if s.learning {
            if !self.was_learning {
                self.learn_sum.fill(0.0);
                self.learn_frames = 0;
            }
            for (sum, c) in self.learn_sum.iter_mut().zip(&self.spec) {
                *sum += c.norm_sqr();
            }
            self.learn_frames += 1;
        } else if self.was_learning && self.learn_frames >= MIN_LEARN_FRAMES {
            let n = self.learn_frames as f32;
            let profile: Vec<f32> = self.learn_sum.iter().map(|v| v / n).collect();
            self.learned = Some(profile.clone());
            self.profile = Some(profile);
        }
        self.was_learning = s.learning;

        // A single bin's power fluctuates wildly even for steady noise, so the
        // gain is decided on a smoothed estimate (about 10 ms and 5 bins);
        // comparing raw bins would let noise spikes through.
        for (p, c) in self.power.iter_mut().zip(&self.spec) {
            *p = 0.6 * *p + 0.4 * c.norm_sqr();
        }
        let bins = self.bins;
        for k in 0..bins {
            let at = |d: isize| self.power[(k as isize + d).clamp(0, bins as isize - 1) as usize];
            self.power_freq[k] = (at(-2) + 2.0 * at(-1) + 3.0 * at(0) + 2.0 * at(1) + at(2)) / 9.0;
        }

        match (&self.profile, s.learning) {
            (Some(noise), false) => {
                let floor = 10f32.powf(-s.reduction_db.max(0.0) / 20.0);
                for ((t, p), n) in self.target.iter_mut().zip(&self.power_freq).zip(noise) {
                    let power = p.max(1e-20);
                    *t = (((power - s.sensitivity * n).max(0.0) / power).sqrt()).max(floor);
                }
            }
            _ => self.target.fill(1.0),
        }

        // Smoothing across bins hides the isolated bins that cause "musical noise";
        // across frames, opening is instant and closing follows the release time.
        let release = (-(self.hop as f32) / (self.sample_rate * s.release_ms.max(1.0) * 0.001)).exp();
        for k in 0..bins {
            let (lo, hi) = (self.target[k.saturating_sub(1)], self.target[(k + 1).min(bins - 1)]);
            let g = 0.25 * lo + 0.5 * self.target[k] + 0.25 * hi;
            self.gain[k] = if g > self.gain[k] { g } else { g + (self.gain[k] - g) * release };
            self.spec[k] *= self.gain[k];
        }

        self.inv.process_with_scratch(&mut self.spec, &mut self.time, &mut self.scratch_inv).expect("fft size");
        let scale = 1.0 / (self.fft_len as f32 * 2.0);
        for ((o, t), w) in self.ola.iter_mut().zip(&self.time).zip(&self.window) {
            *o += t * w * scale;
        }
        let hop = self.hop;
        self.out.copy_from_slice(&self.ola[..hop]);
        self.ola.copy_within(hop.., 0);
        let fft = self.fft_len;
        self.ola[fft - hop..].fill(0.0);
        self.hist.copy_within(hop.., 0);
    }
}

struct Rnnoise {
    state: Box<DenoiseState<'static>>,
    input: [f32; FRAME_SIZE],
    output: [f32; FRAME_SIZE],
    pos: usize,
}

impl Rnnoise {
    #[inline]
    fn process(&mut self, x: f32) -> f32 {
        let y = self.output[self.pos];
        self.input[self.pos] = x * PCM_SCALE;
        self.pos += 1;
        if self.pos == FRAME_SIZE {
            self.pos = 0;
            self.state.process_frame(&mut self.output, &self.input);
            for o in self.output.iter_mut() {
                *o /= PCM_SCALE;
            }
        }
        y
    }
}

pub struct Channel {
    spectral: Spectral,
    rnnoise: Option<Rnnoise>,
    /// Spectral output delayed to line up with RNNoise's, for the RNNoise blend.
    rn_dry: Delay,
    /// Input delayed by the whole chain, for the dry/wet mix and residual.
    dry: Delay,
    fft: usize,
}

impl Channel {
    pub fn new(sample_rate: u32, cfg: Config) -> Self {
        let rn = cfg.rnnoise && sample_rate == RN_RATE;
        Self {
            spectral: Spectral::new(sample_rate, cfg.fft),
            rnnoise: rn.then(|| Rnnoise {
                state: DenoiseState::new(),
                input: [0.0; FRAME_SIZE],
                output: [0.0; FRAME_SIZE],
                pos: 0,
            }),
            rn_dry: Delay::new(if rn { RN_LATENCY } else { 0 }),
            dry: Delay::new(latency(sample_rate, cfg)),
            fft: cfg.fft,
        }
    }

    /// Takes a profile at [`CANON_FFT`] resolution.
    pub fn set_profile(&mut self, noise: &[f32]) {
        let ok = noise.len() == CANON_FFT / 2 + 1;
        self.spectral.profile = ok.then(|| convert_profile(noise, CANON_FFT, self.fft));
    }

    pub fn has_profile(&self) -> bool {
        self.spectral.profile.is_some()
    }

    pub fn has_learned(&self) -> bool {
        self.spectral.learned.is_some()
    }

    /// The profile finished by the last learning pass, once.
    pub fn take_learned(&mut self) -> Option<Vec<f32>> {
        self.spectral.learned.take().map(|p| convert_profile(&p, self.fft, CANON_FFT))
    }

    #[inline]
    pub fn process(&mut self, x: f32, s: &Settings) -> f32 {
        let spectral = self.spectral.process(x, s);
        let wet = match self.rnnoise.as_mut() {
            Some(rn) => {
                let cleaned = rn.process(spectral);
                let aligned = self.rn_dry.process(spectral);
                aligned + s.rnnoise * (cleaned - aligned)
            }
            None => spectral,
        };
        let dry = self.dry.process(x);
        if s.residual {
            dry - wet
        } else {
            dry + s.mix * (wet - dry)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: u32 = 48_000;
    const FULL: Config = Config { fft: 1024, rnnoise: true };
    const FAST: Config = Config { fft: 512, rnnoise: false };

    fn settings() -> Settings {
        Settings { reduction_db: 30.0, sensitivity: 2.0, release_ms: 80.0, learning: false, rnnoise: 0.0, mix: 1.0, residual: false }
    }

    struct Lcg(u32);
    impl Lcg {
        fn next(&mut self, amp: f32) -> f32 {
            self.0 = self.0.wrapping_mul(1664525).wrapping_add(1013904223);
            ((self.0 >> 8) as f32 / (1 << 24) as f32 - 0.5) * 2.0 * amp
        }
    }

    fn tone(f: f32, amp: f32, n: usize) -> Vec<f32> {
        (0..n).map(|i| amp * (2.0 * std::f32::consts::PI * f * i as f32 / SR as f32).sin()).collect()
    }

    fn rms(x: &[f32]) -> f32 {
        (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt()
    }

    fn run(ch: &mut Channel, x: &[f32], s: &Settings) -> Vec<f32> {
        x.iter().map(|&v| ch.process(v, s)).collect()
    }

    #[test]
    fn untouched_signal_is_delayed_by_reported_latency() {
        for cfg in [FAST, Config { fft: 1024, rnnoise: false }] {
            let mut ch = Channel::new(SR, cfg);
            let x = tone(1000.0, 0.5, 20_000);
            let y = run(&mut ch, &x, &settings());
            let l = latency(SR, cfg);
            let err = (l + 2000..x.len()).map(|i| (y[i] - x[i - l]).abs()).fold(0.0, f32::max);
            assert!(err < 1e-3, "{cfg:?}: max error {err}");
        }
    }

    #[test]
    fn latency_drops_with_smaller_fft_and_without_rnnoise() {
        assert_eq!(latency(SR, FAST), 512);
        assert_eq!(latency(SR, FULL), 1984);
        // RNNoise cannot run at other rates, so it adds nothing there.
        assert_eq!(latency(44_100, FULL), 1024);
    }

    #[test]
    fn learned_noise_is_removed_and_signal_kept() {
        for cfg in [FAST, FULL] {
            let mut ch = Channel::new(SR, cfg);
            let mut rng = Lcg(7);
            let noise = |rng: &mut Lcg, n| (0..n).map(|_| rng.next(0.03)).collect::<Vec<f32>>();

            let learn = Settings { learning: true, ..settings() };
            run(&mut ch, &noise(&mut rng, SR as usize), &learn);
            run(&mut ch, &[0.0; 2 * 512], &settings()); // learning ends on the next frame
            assert!(ch.has_profile() && ch.has_learned());

            let n = noise(&mut rng, SR as usize);
            let out = run(&mut ch, &n, &settings());
            let skip = cfg.fft * 8;
            let gain_db = 20.0 * (rms(&out[skip..]) / rms(&n[skip..])).log10();
            assert!(gain_db < -15.0, "{cfg:?}: noise only reduced by {gain_db:.1} dB");

            let voice = tone(500.0, 0.3, SR as usize);
            let mixed: Vec<f32> = voice.iter().zip(noise(&mut rng, voice.len())).map(|(v, n)| v + n).collect();
            let out = run(&mut ch, &mixed, &settings());
            let l = latency(SR, cfg);
            let kept = rms(&out[l + skip..]) / rms(&voice[skip..out.len() - l]);
            assert!((0.9..1.1).contains(&kept), "{cfg:?}: tone level changed by {kept}");
        }
    }

    #[test]
    fn profile_survives_a_change_of_fft_size() {
        let mut rng = Lcg(3);
        let noise: Vec<f32> = (0..SR as usize).map(|_| rng.next(0.03)).collect();
        let mut learner = Channel::new(SR, FAST);
        run(&mut learner, &noise, &Settings { learning: true, ..settings() });
        run(&mut learner, &[0.0; 1024], &settings());
        let canonical = learner.take_learned().expect("profile learned");
        assert_eq!(canonical.len(), CANON_FFT / 2 + 1);

        // A profile learned at 512 must still work when loaded at 1024.
        let mut ch = Channel::new(SR, Config { fft: 1024, rnnoise: false });
        ch.set_profile(&canonical);
        let out = run(&mut ch, &noise, &settings());
        let gain_db = 20.0 * (rms(&out[8192..]) / rms(&noise[8192..])).log10();
        assert!(gain_db < -15.0, "converted profile only reduced noise by {gain_db:.1} dB");
    }

    #[test]
    fn short_learning_pass_is_ignored() {
        let mut ch = Channel::new(SR, FAST);
        let learn = Settings { learning: true, ..settings() };
        run(&mut ch, &[0.01; 128 * 4], &learn);
        run(&mut ch, &[0.0; 128 * 2], &settings());
        assert!(!ch.has_profile());
    }

    #[test]
    fn residual_plus_wet_equals_delayed_input() {
        let x = tone(300.0, 0.4, 20_000);
        let s = Settings { rnnoise: 1.0, ..settings() };
        let wet = run(&mut Channel::new(SR, FULL), &x, &s);
        let res = run(&mut Channel::new(SR, FULL), &x, &Settings { residual: true, ..s });
        let l = latency(SR, FULL);
        let err = (l..x.len()).map(|i| (wet[i] + res[i] - x[i - l]).abs()).fold(0.0, f32::max);
        assert!(err < 1e-4, "max error {err}");
    }

    #[test]
    fn rnnoise_latency_matches_constant() {
        // A tone is kept by RNNoise, so its onset marks the stage's delay.
        let mut rn = Channel::new(SR, FULL).rnnoise.take().unwrap();
        let x: Vec<f32> = std::iter::repeat(0.0).take(4800).chain(tone(1000.0, 0.5, 9600)).collect();
        let y: Vec<f32> = x.iter().map(|&v| rn.process(v)).collect();
        let onset = y.iter().position(|v| v.abs() > 0.1).unwrap() - 4800;
        assert!((onset as i64 - RN_LATENCY as i64).abs() <= 4, "RNNoise onset at {onset}");
    }
}
