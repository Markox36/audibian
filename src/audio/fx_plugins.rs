//! VST3 effects hosted inside a strip chain.
//!
//! Plugins are loaded and torn down on the command thread. The chain's audio
//! callback only reads the shared [`FxList`], so loading never happens in
//! real time. Each slot has a stable `id` chosen by the UI; it keys the
//! plugin's saved state (`~/.config/audibian/fx_plugins/<id>.vst3state`).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use log::{info, warn};
use serde::{Deserialize, Serialize};
use vst3_host::{plugin::Plugin, window::PluginWindow};

/// Plugins always get blocks of this size (vst3-host fixes it at setup). It
/// divides RNNoise's 480-sample frame and is small enough (3.3 ms) not to
/// dominate the chain's latency when RNNoise is off.
pub const BLOCK: usize = 160;
pub const SAMPLE_RATE: f64 = 48_000.0;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PluginSlot {
    pub id: u32,
    /// Path of the `.vst3` bundle.
    pub path: String,
    #[serde(default)]
    pub bypass: bool,
}

/// What the audio callback sees: plugins in processing order.
pub struct Fx {
    pub plugin: Arc<Mutex<Plugin>>,
    pub bypass: bool,
}

pub type FxList = Arc<Mutex<Vec<Fx>>>;

struct Loaded {
    path: String,
    plugin: Arc<Mutex<Plugin>>,
    window: Option<PluginWindow>,
}

pub struct FxHost {
    list: FxList,
    loaded: HashMap<u32, Loaded>,
}

fn state_path(id: u32) -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_else(|_| "/tmp".into());
    PathBuf::from(home).join(".config/audibian/fx_plugins").join(format!("{id}.vst3state"))
}

fn load(path: &Path, id: u32) -> vst3_host::Result<Plugin> {
    // Stereo in/out: a mono mic is fed to both channels and the result averaged.
    let mut host = vst3_host::Vst3Host::builder()
        .sample_rate(SAMPLE_RATE)
        .block_size(BLOCK)
        .input_channels(2)
        .output_channels(2)
        .build()?;
    let mut plugin = host.load_plugin(path)?;
    if let Ok(bytes) = std::fs::read(state_path(id)) {
        let _ = plugin.load_state(&bytes);
    }
    // Some plugins (nih-plug ones) refuse to activate before an explicit setup.
    plugin.reconfigure(SAMPLE_RATE, BLOCK)?;
    plugin.start_processing()?;
    Ok(plugin)
}

fn save_state(id: u32, plugin: &Mutex<Plugin>) {
    let Ok(bytes) = plugin.lock().map(|p| p.save_state()) else { return };
    let Ok(bytes) = bytes else { return };
    let path = state_path(id);
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(path, bytes);
}

impl FxHost {
    pub fn new() -> Self {
        Self { list: Arc::new(Mutex::new(Vec::new())), loaded: HashMap::new() }
    }

    pub fn list(&self) -> FxList {
        self.list.clone()
    }

    /// Make the loaded set match `slots`: reuse plugins whose id is already
    /// loaded, load new ones, drop the rest. Returns the ids that failed to
    /// load; they stay out of the audio path.
    pub fn apply(&mut self, slots: &[PluginSlot]) -> Vec<u32> {
        let wanted: Vec<u32> = slots.iter().map(|s| s.id).collect();
        let gone: Vec<u32> = self.loaded.keys().filter(|id| !wanted.contains(id)).copied().collect();
        let mut failed = Vec::new();

        let mut list = Vec::with_capacity(slots.len());
        for slot in slots {
            // A slot whose path changed under the same id is a different plugin.
            if self.loaded.get(&slot.id).is_some_and(|l| l.path != slot.path) {
                self.unload(slot.id, true);
            }
            if !self.loaded.contains_key(&slot.id) {
                match load(Path::new(&slot.path), slot.id) {
                    Ok(plugin) => {
                        info!("Strip chain plugin loaded: {}", slot.path);
                        self.loaded.insert(slot.id, Loaded { path: slot.path.clone(), plugin: Arc::new(Mutex::new(plugin)), window: None });
                    }
                    Err(e) => {
                        warn!("Cannot load strip chain plugin {}: {e}", slot.path);
                        failed.push(slot.id);
                        continue;
                    }
                }
            }
            list.push(Fx { plugin: self.loaded[&slot.id].plugin.clone(), bypass: slot.bypass });
        }

        // Swap the list before unloading so the audio thread never holds a plugin we tear down.
        *self.list.lock().unwrap() = list;
        for id in gone {
            self.unload(id, false);
        }
        failed
    }

    /// Close the editor and release the plugin. `keep_state` is false when the
    /// user removed it, so its state file goes too.
    fn unload(&mut self, id: u32, keep_state: bool) {
        if let Some(mut l) = self.loaded.remove(&id) {
            if let Some(mut w) = l.window.take() {
                w.close();
            }
            if keep_state {
                save_state(id, &l.plugin);
            } else {
                let _ = std::fs::remove_file(state_path(id));
            }
        }
    }

    pub fn show_gui(&mut self, id: u32) -> bool {
        let Some(l) = self.loaded.get_mut(&id) else { return false };
        if l.window.as_ref().is_some_and(|w| w.is_open()) {
            return true;
        }
        let mut window = PluginWindow::new(l.plugin.clone());
        match window.open() {
            Ok(()) => {
                l.window = Some(window);
                true
            }
            Err(e) => {
                warn!("Cannot open editor for {}: {e}", l.path);
                false
            }
        }
    }

    pub fn hide_gui(&mut self, id: u32) {
        if let Some(l) = self.loaded.get_mut(&id) {
            if let Some(mut w) = l.window.take() {
                w.close();
            }
            save_state(id, &l.plugin);
        }
    }

    /// Save every plugin's state and close editors. Called when the chain stops.
    pub fn shutdown(&mut self) {
        self.list.lock().unwrap().clear();
        let ids: Vec<u32> = self.loaded.keys().copied().collect();
        for id in ids {
            self.unload(id, true);
        }
    }
}
