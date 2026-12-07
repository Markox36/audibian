//! Effect chain for an input strip: RNNoise denoise → noise gate → parametric
//! EQ → VST3 plugins.
//!
//! PipeWire's builtin filter-chain has no gate and no neural denoiser, so the
//! chain runs in-process. A capture stream reads the strip's hardware source,
//! [`Dsp`] processes it in 10 ms frames and a playback stream feeds the result
//! into the strip's sink. It replaces the plain `module-loopback` that normally
//! carries the source into the strip, so everything downstream of the sink
//! (fader, meters, sends, master, headphones) hears the processed signal.

use std::cell::RefCell;
use std::collections::VecDeque;
use std::rc::Rc;
use std::sync::{Arc, Mutex};

use log::{debug, info};
use nnnoiseless::{DenoiseState, FRAME_SIZE};
use pipewire::{
    channel,
    context::ContextRc,
    main_loop::MainLoopRc,
    properties::properties,
    spa,
    stream::{StreamBox, StreamFlags},
};
use serde::{Deserialize, Serialize};
use spa::{
    param::audio::{AudioFormat, AudioInfoRaw},
    pod::Pod,
    utils::Direction,
};
use vst3_host::audio::AudioBuffers;

use super::eq::{EqBand, FilterTypeSerial};
use super::fx_plugins::{FxHost, FxList, PluginSlot, BLOCK};

const SAMPLE_RATE: u32 = 48_000;
/// RNNoise was trained on 16-bit-range samples.
const PCM_SCALE: f32 = 32768.0;
/// Buffer size both streams ask PipeWire for. Without it they default to a
/// much larger one (measured: 32-43 ms through the chain instead of ~11 ms).
/// If another client asks for less, the whole graph follows it.
const STREAM_LATENCY: &str = "256/48000";
/// Upper bound on processed audio waiting for the output stream (~200 ms,
/// stereo-interleaved). It only fills while nothing consumes the strip.
const MAX_QUEUED: usize = SAMPLE_RATE as usize / 5 * 2;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct GateParams {
    pub enabled: bool,
    /// Level above which the gate opens.
    pub threshold_db: f32,
    pub attack_ms: f32,
    /// Time the gate stays open after the level drops below the threshold.
    pub hold_ms: f32,
    pub release_ms: f32,
    /// Attenuation applied while closed (0 dB = no gating, -80 = near mute).
    pub range_db: f32,
}

impl Default for GateParams {
    fn default() -> Self {
        Self { enabled: false, threshold_db: -45.0, attack_ms: 2.0, hold_ms: 150.0, release_ms: 120.0, range_db: -60.0 }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct FxParams {
    pub denoise: bool,
    pub gate: GateParams,
    pub eq_enabled: bool,
    pub bands: Vec<EqBand>,
    /// VST3 effects run after the EQ, in order.
    pub plugins: Vec<PluginSlot>,
}

impl Default for FxParams {
    fn default() -> Self {
        Self { denoise: false, gate: GateParams::default(), eq_enabled: false, bands: Vec::new(), plugins: Vec::new() }
    }
}

impl FxParams {
    /// Whether the chain would change the signal. An inactive chain is not
    /// run at all: the strip keeps its plain loopback.
    pub fn is_active(&self) -> bool {
        self.denoise || self.gate.enabled || self.eq_enabled || self.plugins.iter().any(|p| !p.bypass)
    }
}

// ---------------------------------------------------------------------------
// DSP
// ---------------------------------------------------------------------------

/// RBJ cookbook biquad, transposed direct form II.
#[derive(Clone, Default)]
struct Biquad {
    b0: f32, b1: f32, b2: f32, a1: f32, a2: f32,
    z1: f32, z2: f32,
}

impl Biquad {
    fn new(band: &EqBand, fs: f32) -> Self {
        let f0 = (band.frequency as f32).clamp(20.0, fs / 2.0 - 1.0);
        let q = (band.q as f32).max(0.1);
        let a = 10f32.powf((band.gain_db as f32).clamp(-24.0, 24.0) / 40.0);
        let w0 = 2.0 * std::f32::consts::PI * f0 / fs;
        let (sin, cos) = w0.sin_cos();
        let alpha = sin / (2.0 * q);
        let sa = 2.0 * a.sqrt() * alpha;
        let (b0, b1, b2, a0, a1, a2) = match band.filter_type {
            FilterTypeSerial::Peak => (1.0 + alpha * a, -2.0 * cos, 1.0 - alpha * a, 1.0 + alpha / a, -2.0 * cos, 1.0 - alpha / a),
            FilterTypeSerial::LowShelf => (
                a * ((a + 1.0) - (a - 1.0) * cos + sa),
                2.0 * a * ((a - 1.0) - (a + 1.0) * cos),
                a * ((a + 1.0) - (a - 1.0) * cos - sa),
                (a + 1.0) + (a - 1.0) * cos + sa,
                -2.0 * ((a - 1.0) + (a + 1.0) * cos),
                (a + 1.0) + (a - 1.0) * cos - sa,
            ),
            FilterTypeSerial::HighShelf => (
                a * ((a + 1.0) + (a - 1.0) * cos + sa),
                -2.0 * a * ((a - 1.0) + (a + 1.0) * cos),
                a * ((a + 1.0) + (a - 1.0) * cos - sa),
                (a + 1.0) - (a - 1.0) * cos + sa,
                2.0 * ((a - 1.0) - (a + 1.0) * cos),
                (a + 1.0) - (a - 1.0) * cos - sa,
            ),
            FilterTypeSerial::LowPass => ((1.0 - cos) / 2.0, 1.0 - cos, (1.0 - cos) / 2.0, 1.0 + alpha, -2.0 * cos, 1.0 - alpha),
            FilterTypeSerial::HighPass => ((1.0 + cos) / 2.0, -(1.0 + cos), (1.0 + cos) / 2.0, 1.0 + alpha, -2.0 * cos, 1.0 - alpha),
            FilterTypeSerial::Notch => (1.0, -2.0 * cos, 1.0, 1.0 + alpha, -2.0 * cos, 1.0 - alpha),
        };
        Self { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0, z1: 0.0, z2: 0.0 }
    }

    #[inline]
    fn process(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

/// One-pole smoothing coefficient for a time constant in milliseconds.
fn smoothing(ms: f32, fs: f32) -> f32 {
    (-1.0 / (ms.max(0.05) * 0.001 * fs)).exp()
}

struct Gate {
    open_lin: f32,
    close_lin: f32,
    floor: f32,
    attack: f32,
    release: f32,
    env_release: f32,
    hold_samples: u32,
    env: f32,
    gain: f32,
    hold_left: u32,
    open: bool,
}

impl Gate {
    fn new(p: &GateParams, fs: f32, prev: Option<&Gate>) -> Self {
        let open_lin = 10f32.powf(p.threshold_db / 20.0);
        let floor = 10f32.powf(p.range_db.min(0.0) / 20.0);
        Self {
            open_lin,
            // 4 dB of hysteresis stops chatter around the threshold.
            close_lin: open_lin * 0.63,
            floor,
            attack: smoothing(p.attack_ms, fs),
            release: smoothing(p.release_ms, fs),
            env_release: smoothing(20.0, fs),
            hold_samples: (p.hold_ms.max(0.0) * 0.001 * fs) as u32,
            env: prev.map_or(0.0, |g| g.env),
            // A fresh gate starts closed, so it never lets a burst through on enable.
            gain: prev.map_or(floor, |g| g.gain),
            hold_left: prev.map_or(0, |g| g.hold_left),
            open: prev.is_some_and(|g| g.open),
        }
    }

    #[inline]
    fn process(&mut self, x: f32) -> f32 {
        self.env = x.abs().max(self.env * self.env_release);
        if self.env >= self.open_lin {
            self.open = true;
            self.hold_left = self.hold_samples;
        } else if self.open && self.env < self.close_lin {
            if self.hold_left > 0 {
                self.hold_left -= 1;
            } else {
                self.open = false;
            }
        }
        let (target, coef) = if self.open { (1.0, self.attack) } else { (self.floor, self.release) };
        self.gain = target + (self.gain - target) * coef;
        x * self.gain
    }
}

/// One audio channel's denoise → gate → EQ.
struct Lane {
    denoise: Box<DenoiseState<'static>>,
    gate: Option<Gate>,
    eq: Vec<Biquad>,
    pending: Vec<f32>,
}

impl Lane {
    fn new() -> Self {
        Self { denoise: DenoiseState::new(), gate: None, eq: Vec::new(), pending: Vec::with_capacity(FRAME_SIZE * 4) }
    }

    /// Filter and gate state is carried over so moving a slider does not click.
    fn set_params(&mut self, p: &FxParams, fs: f32) {
        self.gate = p.gate.enabled.then(|| Gate::new(&p.gate, fs, self.gate.as_ref()));
        let old = std::mem::take(&mut self.eq);
        let bands = p.bands.iter().filter(|b| p.eq_enabled && b.enabled);
        self.eq = bands
            .enumerate()
            .map(|(i, b)| {
                let mut bq = Biquad::new(b, fs);
                if let Some(o) = old.get(i) {
                    bq.z1 = o.z1;
                    bq.z2 = o.z2;
                }
                bq
            })
            .collect();
    }

    /// Process the `out.len()` samples of `pending` starting at `start`.
    /// RNNoise needs exactly one [`FRAME_SIZE`] frame.
    fn process_frame(&mut self, start: usize, denoise_on: bool, out: &mut [f32]) {
        let input = &self.pending[start..start + out.len()];
        if denoise_on {
            debug_assert_eq!(out.len(), FRAME_SIZE);
            let mut scaled = [0f32; FRAME_SIZE];
            for (s, x) in scaled.iter_mut().zip(input) {
                *s = x * PCM_SCALE;
            }
            self.denoise.process_frame(out, &scaled);
            for o in out.iter_mut() {
                *o /= PCM_SCALE;
            }
        } else {
            out.copy_from_slice(input);
        }
        for s in out.iter_mut() {
            if let Some(g) = self.gate.as_mut() {
                *s = g.process(*s);
            }
            for bq in self.eq.iter_mut() {
                *s = bq.process(*s);
            }
        }
    }
}

/// Frame-based processor over 1 or 2 channels. `push` takes interleaved
/// samples of that many channels; `pull` returns interleaved **stereo**,
/// one RNNoise frame (10 ms) later. A mono strip is duplicated to both sides
/// before the plugins, so a stereo plugin sees a centred signal.
pub struct Dsp {
    lanes: Vec<Lane>,
    denoise_on: bool,
    /// Output of the lane stage waiting for a full plugin block, per channel.
    stage: [Vec<f32>; 2],
    ready: VecDeque<f32>,
    fs: f32,
    fx: FxList,
    fx_buf: AudioBuffers,
}

impl Dsp {
    pub fn new(channels: usize, params: &FxParams, fx: FxList) -> Self {
        let mut d = Self {
            lanes: (0..channels.clamp(1, 2)).map(|_| Lane::new()).collect(),
            denoise_on: false,
            stage: [Vec::with_capacity(FRAME_SIZE * 2), Vec::with_capacity(FRAME_SIZE * 2)],
            ready: VecDeque::with_capacity(MAX_QUEUED),
            fs: SAMPLE_RATE as f32,
            fx,
            fx_buf: AudioBuffers::new(2, 2, BLOCK, SAMPLE_RATE as f64),
        };
        d.set_params(params);
        d
    }

    /// Takes effect on the next frame.
    pub fn set_params(&mut self, p: &FxParams) {
        self.denoise_on = p.denoise;
        for lane in self.lanes.iter_mut() {
            lane.set_params(p, self.fs);
        }
    }

    /// Run the hosted VST3 effects over one stereo block. A plugin that
    /// errors is skipped for that block.
    fn run_fx(&mut self, block: &mut [[f32; BLOCK]; 2]) {
        let fx = self.fx.clone();
        let Ok(list) = fx.lock() else { return };
        for f in list.iter().filter(|f| !f.bypass) {
            let b = &mut self.fx_buf;
            b.inputs[0].copy_from_slice(&block[0]);
            b.inputs[1].copy_from_slice(&block[1]);
            b.outputs.iter_mut().for_each(|o| o.fill(0.0));
            let Ok(mut plugin) = f.plugin.lock() else { continue };
            if plugin.process_audio(b).is_ok() {
                block[0].copy_from_slice(&b.outputs[0]);
                block[1].copy_from_slice(&b.outputs[1]);
            }
        }
    }

    pub fn push(&mut self, input: &[f32]) {
        let n = self.lanes.len();
        for samples in input.chunks_exact(n) {
            for (lane, s) in self.lanes.iter_mut().zip(samples) {
                lane.pending.push(*s);
            }
        }

        // RNNoise only works on whole 10 ms frames; without it the lanes can
        // follow the plugin block size, which keeps latency low.
        let step = if self.denoise_on { FRAME_SIZE } else { BLOCK };
        let mut consumed = 0;
        let mut chunk = [[0f32; FRAME_SIZE]; 2];
        while self.lanes[0].pending.len() - consumed >= step {
            for (lane, out) in self.lanes.iter_mut().zip(chunk.iter_mut()) {
                lane.process_frame(consumed, self.denoise_on, &mut out[..step]);
            }
            if n == 1 {
                chunk[1] = chunk[0];
            }
            for (stage, out) in self.stage.iter_mut().zip(&chunk) {
                stage.extend_from_slice(&out[..step]);
            }
            consumed += step;
        }
        for lane in self.lanes.iter_mut() {
            lane.pending.drain(..consumed);
        }

        let mut block = [[0f32; BLOCK]; 2];
        while self.stage[0].len() >= BLOCK {
            for (b, stage) in block.iter_mut().zip(self.stage.iter_mut()) {
                b.copy_from_slice(&stage[..BLOCK]);
                stage.drain(..BLOCK);
            }
            self.run_fx(&mut block);
            for i in 0..BLOCK {
                self.ready.push_back(block[0][i]);
                self.ready.push_back(block[1][i]);
            }
        }
        // Nobody is reading: keep the newest audio, never grow without bound.
        if self.ready.len() > MAX_QUEUED {
            self.ready.drain(..self.ready.len() - MAX_QUEUED);
        }
    }

    /// Fill `out` (interleaved stereo) completely or not at all (silence).
    /// Whole-buffer silence lets the queue refill instead of stuttering on
    /// partial reads.
    pub fn pull(&mut self, out: &mut [f32]) {
        if self.ready.len() < out.len() {
            out.fill(0.0);
            return;
        }
        let n = out.len();
        for (o, s) in out.iter_mut().zip(self.ready.drain(..n)) {
            *o = s;
        }
    }
}

// ---------------------------------------------------------------------------
// PipeWire plumbing
// ---------------------------------------------------------------------------

/// Running chain for one strip. Dropping it stops the PipeWire loop and
/// removes both streams.
pub struct StripFx {
    pub params: FxParams,
    /// Plugin ids that could not be loaded by the last start/update.
    pub failed_plugins: Vec<u32>,
    fx: FxHost,
    pending: Arc<Mutex<Option<FxParams>>>,
    quit: channel::Sender<()>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl StripFx {
    /// Carry `source` (a hardware source node) into `sink` through the chain.
    /// `mono` mixes the source down to one channel before processing.
    pub fn start(source: &str, sink: &str, mono: bool, params: FxParams) -> Option<Self> {
        let pending = Arc::new(Mutex::new(None));
        let initial = params.clone();
        let mut fx = FxHost::new();
        let failed_plugins = fx.apply(&params.plugins);
        let fx_list = fx.list();
        let (quit, quit_rx) = channel::channel::<()>();
        let (ready_tx, ready_rx) = std::sync::mpsc::channel::<bool>();
        let io = Io { source: source.to_string(), sink: sink.to_string(), channels: if mono { 1 } else { 2 } };
        let slot = pending.clone();
        let thread = std::thread::Builder::new()
            .name(format!("strip-fx-{sink}"))
            .spawn(move || {
                if run(io, params, fx_list, slot, quit_rx, &ready_tx).is_none() {
                    let _ = ready_tx.send(false);
                }
            })
            .ok()?;
        // `run` reports once the streams are connected, so a failure reaches
        // the caller, which then falls back to a plain loopback.
        if ready_rx.recv().unwrap_or(false) {
            info!("Strip FX started: {source} → {sink}");
            Some(Self { params: initial, failed_plugins, fx, pending, quit, thread: Some(thread) })
        } else {
            let _ = thread.join();
            fx.shutdown();
            None
        }
    }

    pub fn update(&mut self, params: FxParams) {
        self.failed_plugins = self.fx.apply(&params.plugins);
        self.params = params.clone();
        *self.pending.lock().unwrap() = Some(params);
    }

    pub fn show_plugin_gui(&mut self, id: u32) -> bool {
        self.fx.show_gui(id)
    }

    pub fn hide_plugin_gui(&mut self, id: u32) {
        self.fx.hide_gui(id)
    }
}

impl Drop for StripFx {
    fn drop(&mut self) {
        let _ = self.quit.send(());
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
        // After the join: nothing is processing, so plugins can be torn down.
        self.fx.shutdown();
    }
}

struct Io {
    source: String,
    sink: String,
    /// Channels captured and processed: 1 (mono mixdown) or 2.
    channels: u32,
}

struct CaptureState {
    dsp: Rc<RefCell<Dsp>>,
    pending: Arc<Mutex<Option<FxParams>>>,
    samples: Vec<f32>,
}

struct PlaybackState {
    dsp: Rc<RefCell<Dsp>>,
    samples: Vec<f32>,
}

fn format_params(channels: u32) -> Vec<u8> {
    let mut info = AudioInfoRaw::new();
    info.set_format(AudioFormat::F32LE);
    info.set_rate(SAMPLE_RATE);
    info.set_channels(channels);
    let obj = spa::pod::Object {
        type_: spa::utils::SpaTypes::ObjectParamFormat.as_raw(),
        id: spa::param::ParamType::EnumFormat.as_raw(),
        properties: info.into(),
    };
    spa::pod::serialize::PodSerializer::serialize(std::io::Cursor::new(Vec::new()), &spa::pod::Value::Object(obj))
        .unwrap()
        .0
        .into_inner()
}

fn run(
    io: Io,
    params: FxParams,
    fx: FxList,
    pending: Arc<Mutex<Option<FxParams>>>,
    quit_rx: channel::Receiver<()>,
    ready_tx: &std::sync::mpsc::Sender<bool>,
) -> Option<()> {
    let main_loop = MainLoopRc::new(None).ok()?;
    let _quit = quit_rx.attach(main_loop.loop_(), {
        let ml = main_loop.clone();
        move |_| ml.quit()
    });
    let context = ContextRc::new(&main_loop, None).ok()?;
    let core = context.connect_rc(None).ok()?;

    let in_name = format!("audibian-fx-{}-in", io.sink);
    let out_name = format!("audibian-fx-{}", io.sink);
    let dsp = Rc::new(RefCell::new(Dsp::new(io.channels as usize, &params, fx)));

    let mut cprops = properties! {
            *pipewire::keys::MEDIA_TYPE     => "Audio",
            *pipewire::keys::MEDIA_CATEGORY => "Capture",
            *pipewire::keys::MEDIA_ROLE     => "Communication",
            *pipewire::keys::NODE_NAME      => in_name.as_str(),
            *pipewire::keys::APP_NAME       => "audibian-fx",
            *pipewire::keys::TARGET_OBJECT  => io.source.as_str(),
    };
    cprops.insert(*pipewire::keys::NODE_LATENCY, STREAM_LATENCY);
    let capture = StreamBox::new(&core, &in_name, cprops).ok()?;
    let _capture_listener = capture
        .add_local_listener_with_user_data(CaptureState { dsp: dsp.clone(), pending, samples: Vec::new() })
        .process(|stream, st| {
            let Some(mut buf) = stream.dequeue_buffer() else { return };
            let Some(d) = buf.datas_mut().first_mut() else { return };
            let (offset, size) = (d.chunk().offset() as usize, d.chunk().size() as usize);
            let Some(bytes) = d.data() else { return };
            let Some(bytes) = bytes.get(offset..offset + size) else { return };
            st.samples.clear();
            st.samples.extend(bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])));
            let mut dsp = st.dsp.borrow_mut();
            // try_lock: the loop thread must never wait on the UI thread.
            if let Ok(mut slot) = st.pending.try_lock() {
                if let Some(p) = slot.take() {
                    dsp.set_params(&p);
                }
            }
            dsp.push(&st.samples);
        })
        .register()
        .ok()?;

    let mut pprops = properties! {
            *pipewire::keys::MEDIA_TYPE     => "Audio",
            *pipewire::keys::MEDIA_CATEGORY => "Playback",
            *pipewire::keys::MEDIA_ROLE     => "Communication",
            *pipewire::keys::NODE_NAME      => out_name.as_str(),
            *pipewire::keys::APP_NAME       => "audibian-fx",
            *pipewire::keys::TARGET_OBJECT  => io.sink.as_str(),
    };
    pprops.insert(*pipewire::keys::NODE_LATENCY, STREAM_LATENCY);
    let playback = StreamBox::new(&core, &out_name, pprops).ok()?;
    let _playback_listener = playback
        .add_local_listener_with_user_data(PlaybackState { dsp, samples: Vec::new() })
        .process(|stream, st| {
            let Some(mut buf) = stream.dequeue_buffer() else { return };
            let requested = buf.requested() as usize;
            let Some(d) = buf.datas_mut().first_mut() else { return };
            let Some(bytes) = d.data() else { return };
            let capacity = bytes.len() / 8;
            let frames = if requested > 0 { requested.min(capacity) } else { capacity };
            st.samples.resize(frames * 2, 0.0);
            st.dsp.borrow_mut().pull(&mut st.samples);
            for (b, s) in bytes.chunks_exact_mut(4).zip(&st.samples) {
                b.copy_from_slice(&s.to_le_bytes());
            }
            let chunk = d.chunk_mut();
            *chunk.offset_mut() = 0;
            *chunk.size_mut() = (frames * 8) as u32;
            *chunk.stride_mut() = 8;
        })
        .register()
        .ok()?;

    let flags = StreamFlags::AUTOCONNECT | StreamFlags::MAP_BUFFERS | StreamFlags::RT_PROCESS;
    let fmt_in = format_params(io.channels);
    capture.connect(Direction::Input, None, flags, &mut [Pod::from_bytes(&fmt_in)?]).ok()?;
    let fmt_out = format_params(2);
    playback.connect(Direction::Output, None, flags, &mut [Pod::from_bytes(&fmt_out)?]).ok()?;

    let _ = ready_tx.send(true);
    main_loop.run();
    debug!("strip fx for '{}' ended", io.sink);
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::audio::fx_plugins::{FxHost, PluginSlot};

    fn no_fx() -> FxList {
        Arc::new(Mutex::new(Vec::new()))
    }

    fn tone(freq: f32, amp: f32, n: usize) -> Vec<f32> {
        (0..n).map(|i| amp * (2.0 * std::f32::consts::PI * freq * i as f32 / SAMPLE_RATE as f32).sin()).collect()
    }

    fn rms(x: &[f32]) -> f32 {
        (x.iter().map(|s| s * s).sum::<f32>() / x.len() as f32).sqrt()
    }

    /// Run a mono signal through the chain; returns the left output.
    fn run_dsp(p: &FxParams, input: &[f32]) -> Vec<f32> {
        let mut d = Dsp::new(1, p, no_fx());
        let mut out = Vec::new();
        for chunk in input.chunks_exact(FRAME_SIZE) {
            d.push(chunk);
            let mut frame = [0.0; FRAME_SIZE * 2];
            d.pull(&mut frame);
            out.extend(frame.chunks_exact(2).map(|s| s[0]));
        }
        out
    }

    fn plain() -> FxParams {
        FxParams::default()
    }

    #[test]
    fn gate_mutes_below_threshold_and_passes_above() {
        let mut p = plain();
        p.gate = GateParams { enabled: true, threshold_db: -30.0, ..Default::default() };
        let quiet = run_dsp(&p, &tone(440.0, 0.005, 24000)); // ≈ -46 dBFS
        let loud = run_dsp(&p, &tone(440.0, 0.3, 24000)); // ≈ -10 dBFS
        assert!(rms(&quiet[12000..]) < 0.005 * 0.05, "quiet signal should be ≥26 dB down");
        assert!(rms(&loud[12000..]) > 0.3 * 0.7 * 0.95, "loud signal should pass untouched");
    }

    #[test]
    fn gate_holds_open_through_a_short_dip() {
        let mut p = plain();
        p.gate = GateParams { enabled: true, threshold_db: -30.0, hold_ms: 300.0, ..Default::default() };
        let mut x = tone(440.0, 0.3, 9600);
        x.extend(tone(440.0, 0.001, 4800)); // 100 ms dip, inside the hold
        let y = run_dsp(&p, &x);
        assert!(rms(&y[12000..13440]) > 0.0005, "gate closed during hold");
    }

    #[test]
    fn eq_boost_applies_at_band_frequency_only() {
        let mut p = plain();
        p.eq_enabled = true;
        p.bands = vec![EqBand { filter_type: FilterTypeSerial::Peak, frequency: 1000.0, gain_db: 12.0, q: 1.0, enabled: true }];
        let at = run_dsp(&p, &tone(1000.0, 0.05, 24000));
        let away = run_dsp(&p, &tone(100.0, 0.05, 24000));
        let gain_at = rms(&at[12000..]) / rms(&tone(1000.0, 0.05, 12000));
        let gain_away = rms(&away[12000..]) / rms(&tone(100.0, 0.05, 12000));
        assert!((gain_at - 4.0).abs() < 0.2, "expected ≈ +12 dB, got {gain_at}");
        assert!((gain_away - 1.0).abs() < 0.05, "expected flat away from the band, got {gain_away}");
    }

    #[test]
    fn denoise_reduces_stationary_noise() {
        // Deterministic white noise (LCG); RNNoise must attenuate it clearly.
        let mut s = 12345u32;
        let noise: Vec<f32> = (0..48000)
            .map(|_| {
                s = s.wrapping_mul(1664525).wrapping_add(1013904223);
                ((s >> 8) as f32 / (1 << 24) as f32 - 0.5) * 0.1
            })
            .collect();
        let y = run_dsp(&FxParams { denoise: true, ..plain() }, &noise);
        assert!(rms(&y[24000..]) < rms(&noise[24000..]) * 0.7, "in {} out {}", rms(&noise[24000..]), rms(&y[24000..]));
    }

    #[test]
    fn stereo_lanes_are_gated_independently() {
        let mut p = plain();
        p.gate = GateParams { enabled: true, threshold_db: -30.0, ..Default::default() };
        let mut d = Dsp::new(2, &p, no_fx());
        let (loud, quiet) = (tone(440.0, 0.3, 24000), tone(440.0, 0.005, 24000));
        let (mut l, mut r) = (Vec::new(), Vec::new());
        for (a, b) in loud.chunks_exact(FRAME_SIZE).zip(quiet.chunks_exact(FRAME_SIZE)) {
            let inter: Vec<f32> = a.iter().zip(b).flat_map(|(x, y)| [*x, *y]).collect();
            d.push(&inter);
            let mut frame = [0.0; FRAME_SIZE * 2];
            d.pull(&mut frame);
            l.extend(frame.chunks_exact(2).map(|s| s[0]));
            r.extend(frame.chunks_exact(2).map(|s| s[1]));
        }
        assert!(rms(&l[12000..]) > 0.15, "loud left channel was gated");
        assert!(rms(&r[12000..]) < 0.005 * 0.05, "quiet right channel was not gated");
    }

    #[test]
    fn pull_is_all_or_nothing() {
        let mut d = Dsp::new(1, &plain(), no_fx());
        d.push(&[0.5; BLOCK - 1]);
        let mut out = [1.0; 10];
        d.pull(&mut out);
        assert!(out.iter().all(|&s| s == 0.0), "no complete frame yet");
        d.push(&[0.5; 1]);
        d.pull(&mut out);
        assert!(out.iter().all(|&s| s == 0.5));
    }

    #[test]
    fn inactive_params_are_detected() {
        assert!(!plain().is_active());
        assert!(FxParams { denoise: true, ..plain() }.is_active());
        let bypassed = PluginSlot { id: 1, path: "x.vst3".into(), bypass: true };
        assert!(!FxParams { plugins: vec![bypassed], ..plain() }.is_active());
    }

    // Needs the denoiser bundle installed (`make install-denoiser`); run with
    // `cargo test -- --ignored hosted_vst3_plugin_processes_the_signal`.
    #[test]
    #[ignore]
    fn hosted_vst3_plugin_processes_the_signal() {
        let path = format!("{}/.vst3/Audibian_Denoiser.vst3", std::env::var("HOME").unwrap());
        let mut host = FxHost::new();
        let slot = |bypass| PluginSlot { id: 4_000_000_001, path: path.clone(), bypass };
        assert!(host.apply(&[slot(false)]).is_empty(), "plugin failed to load");

        let x = tone(1000.0, 0.3, SAMPLE_RATE as usize * 2);
        let through = |host: &FxHost| {
            let mut dsp = Dsp::new(1, &plain(), host.list());
            let mut y = Vec::new();
            for chunk in x.chunks_exact(FRAME_SIZE) {
                dsp.push(chunk);
                let mut out = [0.0; FRAME_SIZE * 2];
                dsp.pull(&mut out);
                y.extend(out.chunks_exact(2).map(|s| s[0]));
            }
            y
        };
        let y = through(&host);
        let kept = rms(&y[SAMPLE_RATE as usize..]) / rms(&x[SAMPLE_RATE as usize..]);
        assert!((0.8..1.2).contains(&kept), "tone through plugin changed by {kept}");

        // The plugin's own latency must show up: bypassed, the onset comes earlier.
        let onset = |v: &[f32]| v.iter().position(|s| s.abs() > 0.05).unwrap();
        host.apply(&[slot(true)]);
        let z = through(&host);
        assert!(onset(&y) > onset(&z) + 400, "plugin latency missing: {} vs {}", onset(&y), onset(&z));
        host.apply(&[]); // removing the slot also deletes its state file
    }
}


