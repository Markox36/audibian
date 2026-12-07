/// Persistent application settings (separate from audio profiles).
///
/// Stored as TOML at `~/.config/audibian/config.toml`.
use std::fs;
use std::path::PathBuf;

use log::{error, info, warn};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppConfig {
    /// Profile name to apply automatically on startup (if any).
    #[serde(default)]
    pub default_profile: Option<String>,

    /// Whether Audibian should start with the desktop session.
    #[serde(default)]
    pub autostart: bool,

    /// Global UI zoom factor (1.0 = 100%, 1.5 = 150%, etc.)
    #[serde(default = "default_ui_scale")]
    pub ui_scale: f32,

    /// Low-latency PipeWire quantum (smaller buffer, more CPU).
    /// When true, Audibian writes a pipewire.conf.d snippet bumping
    /// `default.clock.quantum` down to 256 samples (~5ms @ 48k).
    #[serde(default)]
    pub low_latency: bool,

    /// PipeWire quantum forced while Audibian runs, in samples (0 = automatic).
    #[serde(default)]
    pub quantum: u32,

    /// PipeWire sample rate forced while Audibian runs, in Hz (0 = automatic).
    #[serde(default)]
    pub sample_rate: u32,
}

fn default_ui_scale() -> f32 { 1.0 }

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            default_profile: None,
            autostart: false,
            ui_scale: 1.0,
            low_latency: false,
            quantum: 0,
            sample_rate: 0,
        }
    }
}

impl AppConfig {
    /// Load from `~/.config/audibian/config.toml`, returning defaults on error.
    pub fn load() -> Self {
        crate::config_io::load_toml(&config_path()).unwrap_or_default()
    }

    /// Persist to `~/.config/audibian/config.toml`.
    pub fn save(&self) -> bool {
        let path = config_path();
        if !crate::config_io::save_toml(&path, self) {
            return false;
        }
        info!("App config saved to {path:?}");
        true
    }

    /// Write or remove the XDG autostart `.desktop` file so the desktop
    /// environment launches Audibian when the user logs in.
    pub fn apply_autostart(&self) {
        let desktop_path = autostart_desktop_path();

        if self.autostart {
            // Inside an AppImage current_exe() is /tmp/.mount_XXXX/usr/bin/audibian,
            // a path that disappears when the app quits. $APPIMAGE is the real file.
            let exe = std::env::var_os("APPIMAGE")
                .map(PathBuf::from)
                .or_else(|| std::env::current_exe().ok())
                .unwrap_or_else(|| PathBuf::from("audibian"));

            let content = format!(
                "[Desktop Entry]\n\
                 Type=Application\n\
                 Name=Audibian\n\
                 Comment=Gestor de audio PipeWire\n\
                 Exec={exe}\n\
                 Hidden=false\n\
                 X-GNOME-Autostart-enabled=true\n",
                exe = exe.display()
            );

            if let Some(parent) = desktop_path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            match fs::write(&desktop_path, content) {
                Ok(_) => info!("Autostart enabled: {desktop_path:?}"),
                Err(e) => error!("Cannot write autostart file: {e}"),
            }
        } else {
            match fs::remove_file(&desktop_path) {
                Ok(_) => info!("Autostart disabled"),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => warn!("Cannot remove autostart file: {e}"),
            }
        }
    }
}

fn config_path() -> PathBuf {
    home_dir().join(".config").join("audibian").join("config.toml")
}

fn autostart_desktop_path() -> PathBuf {
    home_dir()
        .join(".config")
        .join("autostart")
        .join("audibian.desktop")
}

fn home_dir() -> PathBuf {
    std::env::var("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("/tmp"))
}
