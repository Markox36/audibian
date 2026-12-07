//! Audibian Denoiser: VST3 noise reduction for voice and general audio.
//!
//! Two stages (see [`dsp`]): spectral subtraction against a noise profile the
//! user learns from a stretch of room tone, then RNNoise.

pub mod dsp;

use std::num::NonZeroU32;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use nih_plug::prelude::*;
use nih_plug_egui::{create_egui_editor, egui, widgets, EguiState};

use dsp::{Channel, Config, Settings};

/// Spectral resolution. The FFT length is also the latency of that stage.
#[derive(Enum, PartialEq, Clone, Copy)]
enum Quality {
    #[id = "fast"]
    #[name = "Fast (11 ms)"]
    Fast,
    #[id = "precise"]
    #[name = "Precise (21 ms)"]
    Precise,
}

pub struct Denoiser {
    params: Arc<DenoiserParams>,
    channels: Vec<Channel>,
    cfg: Config,
    sample_rate: u32,
    /// Shared with the editor to show whether a profile exists.
    has_profile: Arc<AtomicBool>,
}

#[derive(Params)]
struct DenoiserParams {
    #[persist = "editor-state"]
    editor_state: Arc<EguiState>,

    /// Noise power spectrum per channel, saved with the project.
    #[persist = "noise-profile"]
    profile: Arc<Mutex<Vec<Vec<f32>>>>,

    #[id = "learn"]
    learn: BoolParam,
    #[id = "quality"]
    quality: EnumParam<Quality>,
    /// Adds 20 ms of latency, so it is opt-in.
    #[id = "rnnoise_on"]
    rnnoise_on: BoolParam,
    #[id = "reduction"]
    reduction: FloatParam,
    #[id = "sensitivity"]
    sensitivity: FloatParam,
    #[id = "release"]
    release: FloatParam,
    #[id = "rnnoise"]
    rnnoise: FloatParam,
    #[id = "mix"]
    mix: FloatParam,
    #[id = "residual"]
    residual: BoolParam,
}

impl Default for Denoiser {
    fn default() -> Self {
        Self {
            params: Arc::new(DenoiserParams::default()),
            channels: Vec::new(),
            cfg: Config { fft: 512, rnnoise: false },
            sample_rate: 48_000,
            has_profile: Arc::new(AtomicBool::new(false)),
        }
    }
}

impl Default for DenoiserParams {
    fn default() -> Self {
        let percent = |name, default| {
            FloatParam::new(name, default, FloatRange::Linear { min: 0.0, max: 1.0 })
                .with_smoother(SmoothingStyle::Linear(20.0))
                .with_unit(" %")
                .with_value_to_string(formatters::v2s_f32_percentage(0))
                .with_string_to_value(formatters::s2v_f32_percentage())
        };
        Self {
            editor_state: EguiState::from_size(420, 330),
            profile: Arc::new(Mutex::new(Vec::new())),
            learn: BoolParam::new("Learn Noise", false),
            quality: EnumParam::new("Quality", Quality::Fast),
            rnnoise_on: BoolParam::new("RNNoise", false),
            reduction: FloatParam::new("Reduction", 24.0, FloatRange::Linear { min: 0.0, max: 60.0 })
                .with_unit(" dB")
                .with_step_size(0.5),
            sensitivity: FloatParam::new("Sensitivity", 2.5, FloatRange::Linear { min: 0.5, max: 6.0 })
                .with_step_size(0.1),
            release: FloatParam::new(
                "Release",
                80.0,
                FloatRange::Skewed { min: 10.0, max: 500.0, factor: FloatRange::skew_factor(-1.5) },
            )
            .with_unit(" ms")
            .with_step_size(1.0),
            rnnoise: percent("RNNoise Amount", 1.0),
            mix: percent("Mix", 1.0),
            residual: BoolParam::new("Listen to Removed Noise", false),
        }
    }
}

impl Denoiser {
    fn config(&self) -> Config {
        let fft = match self.params.quality.value() {
            Quality::Fast => 512,
            Quality::Precise => 1024,
        };
        Config { fft, rnnoise: self.params.rnnoise_on.value() }
    }

    /// Fresh channels for the current config, loaded with the saved noise profile.
    fn build_channels(&mut self, count: usize) {
        self.channels = (0..count).map(|_| Channel::new(self.sample_rate, self.cfg)).collect();
        let saved = self.params.profile.lock().unwrap();
        for (ch, noise) in self.channels.iter_mut().zip(saved.iter()) {
            ch.set_profile(noise);
        }
        self.has_profile.store(self.channels.first().is_some_and(Channel::has_profile), Ordering::Relaxed);
    }
}

impl Plugin for Denoiser {
    const NAME: &'static str = "Audibian Denoiser";
    const VENDOR: &'static str = "Audibian";
    const URL: &'static str = "https://github.com/Markox36/audibian";
    const EMAIL: &'static str = "kenabotai@outlook.com";
    const VERSION: &'static str = env!("CARGO_PKG_VERSION");

    const AUDIO_IO_LAYOUTS: &'static [AudioIOLayout] = &[
        AudioIOLayout {
            main_input_channels: NonZeroU32::new(2),
            main_output_channels: NonZeroU32::new(2),
            ..AudioIOLayout::const_default()
        },
        AudioIOLayout {
            main_input_channels: NonZeroU32::new(1),
            main_output_channels: NonZeroU32::new(1),
            ..AudioIOLayout::const_default()
        },
    ];

    type SysExMessage = ();
    type BackgroundTask = ();

    fn params(&self) -> Arc<dyn Params> {
        self.params.clone()
    }

    fn editor(&mut self, _async_executor: AsyncExecutor<Self>) -> Option<Box<dyn Editor>> {
        let params = self.params.clone();
        let has_profile = self.has_profile.clone();
        create_egui_editor(
            self.params.editor_state.clone(),
            (),
            |_, _| {},
            move |ctx, setter, _| {
                egui::CentralPanel::default().show(ctx, |ui| {
                    let learning = params.learn.value();
                    let label = if learning { "● Learning… click to finish" } else { "Learn noise" };
                    if ui.add_sized([ui.available_width(), 32.0], egui::SelectableLabel::new(learning, label)).clicked() {
                        setter.begin_set_parameter(&params.learn);
                        setter.set_parameter(&params.learn, !learning);
                        setter.end_set_parameter(&params.learn);
                    }
                    ui.small(if has_profile.load(Ordering::Relaxed) {
                        "Noise profile: learned"
                    } else {
                        "No noise profile. Play only the background noise, press Learn for a few seconds, then press it again."
                    });
                    ui.separator();

                    egui::Grid::new("params").num_columns(2).spacing([12.0, 8.0]).show(ui, |ui| {
                        let mut row = |name: &str, w: &mut dyn FnMut(&mut egui::Ui)| {
                            ui.label(name);
                            w(ui);
                            ui.end_row();
                        };
                        row("Quality", &mut |ui| { ui.add(widgets::ParamSlider::for_param(&params.quality, setter)); });
                        row("Reduction", &mut |ui| { ui.add(widgets::ParamSlider::for_param(&params.reduction, setter)); });
                        row("Sensitivity", &mut |ui| { ui.add(widgets::ParamSlider::for_param(&params.sensitivity, setter)); });
                        row("Release", &mut |ui| { ui.add(widgets::ParamSlider::for_param(&params.release, setter)); });
                        row("RNNoise amount", &mut |ui| { ui.add(widgets::ParamSlider::for_param(&params.rnnoise, setter)); });
                        row("Mix", &mut |ui| { ui.add(widgets::ParamSlider::for_param(&params.mix, setter)); });
                    });
                    ui.separator();

                    let rn_on = params.rnnoise_on.value();
                    if ui.selectable_label(rn_on, if rn_on { "RNNoise on (+20 ms latency)" } else { "RNNoise off" }).clicked() {
                        setter.begin_set_parameter(&params.rnnoise_on);
                        setter.set_parameter(&params.rnnoise_on, !rn_on);
                        setter.end_set_parameter(&params.rnnoise_on);
                    }

                    let residual = params.residual.value();
                    if ui.selectable_label(residual, "Listen to removed noise").clicked() {
                        setter.begin_set_parameter(&params.residual);
                        setter.set_parameter(&params.residual, !residual);
                        setter.end_set_parameter(&params.residual);
                    }
                });
            },
        )
    }

    fn initialize(
        &mut self,
        layout: &AudioIOLayout,
        buffer_config: &BufferConfig,
        context: &mut impl InitContext<Self>,
    ) -> bool {
        self.sample_rate = buffer_config.sample_rate as u32;
        let count = layout.main_output_channels.map_or(0, NonZeroU32::get) as usize;
        self.cfg = self.config();
        self.build_channels(count);
        context.set_latency_samples(dsp::latency(self.sample_rate, self.cfg) as u32);
        true
    }

    fn reset(&mut self) {
        self.build_channels(self.channels.len());
    }

    fn process(
        &mut self,
        buffer: &mut Buffer,
        _aux: &mut AuxiliaryBuffers,
        context: &mut impl ProcessContext<Self>,
    ) -> ProcessStatus {
        let cfg = self.config();
        if cfg != self.cfg {
            // Resolution or RNNoise changed: rebuild (allocates, but only on a
            // user action) and tell the host the new latency.
            self.cfg = cfg;
            self.build_channels(self.channels.len());
            context.set_latency_samples(dsp::latency(self.sample_rate, cfg) as u32);
        }

        let p = &self.params;
        let mut settings = Settings {
            reduction_db: p.reduction.value(),
            sensitivity: p.sensitivity.value(),
            release_ms: p.release.value(),
            learning: p.learn.value(),
            rnnoise: 0.0,
            mix: 0.0,
            residual: p.residual.value(),
        };

        for samples in buffer.iter_samples() {
            settings.rnnoise = p.rnnoise.smoothed.next();
            settings.mix = p.mix.smoothed.next();
            for (sample, ch) in samples.into_iter().zip(self.channels.iter_mut()) {
                *sample = ch.process(*sample, &settings);
            }
        }

        // A learning pass that just ended: store it with the project. try_lock
        // so the audio thread never waits on the host's state save.
        if !self.channels.is_empty() && self.channels.iter().all(Channel::has_learned) {
            if let Ok(mut saved) = p.profile.try_lock() {
                *saved = self.channels.iter_mut().filter_map(Channel::take_learned).collect();
                self.has_profile.store(true, Ordering::Relaxed);
            }
        }
        ProcessStatus::Normal
    }
}

impl Vst3Plugin for Denoiser {
    const VST3_CLASS_ID: [u8; 16] = *b"AudibianDenoiser";
    const VST3_SUBCATEGORIES: &'static [Vst3SubCategory] = &[Vst3SubCategory::Fx, Vst3SubCategory::Restoration];
}

nih_export_vst3!(Denoiser);
