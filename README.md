# Audibian

![Audibian mixer](docs/mixer.png)

**Audibian** is an open-source desktop audio management application for Linux, built with **Rust and Tauri 2** (WebKitGTK shell, React frontend).  
It provides a routing matrix, a full mixer with sends and returns, per-strip EQ, noise suppression, a soundboard, MIDI plugin hosting and persistent audio profiles — all on top of **PipeWire**.

Tested on **Debian 13 (Trixie)** with PipeWire ≥ 1.2.

## Table of contents

- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
  - [Matrix](#matrix) · [Mixer](#mixer) · [Soundboard](#soundboard) · [MIDI](#midi) · [Strip effects](#strip-effects-mixer) · [Denoiser plugin](#denoiser-plugin-vst3) · [Profiles](#profiles) · [Settings](#settings)
- [Configuration files](#configuration-files)
- [Architecture](#architecture)
- [Contributing](#contributing)
- [Changelog](#changelog)
- [License](#license)
- [Acknowledgements](#acknowledgements)

---

## Features

| Feature | Details |
|---|---|
| 🔀 **Routing Matrix** | Grid view of the PipeWire graph. Toggle a cell to create or destroy a link between any output and input port. |
| 🎚️ **Mixer** | Input strips, return buses and a master bus, each with fader, pan, mute, solo and stereo level meters. Input strips have a persistent Mono toggle; sends route inputs to returns or the master. |
| 🎛️ **Strip effects** | Click **FX** on an input strip with a hardware source for its device chain: RNNoise denoise → noise gate → parametric EQ → VST3 plugins, applied before the fader so master, sends and your headphones hear them. |
| 🔊 **Soundboard** | Trigger sound files into a dedicated `audibian_soundboard` strip. ffmpeg decodes playback to PCM and applies optional start/end trimming. |
| 🎹 **MIDI** | MIDI channel management with native, in-process VST3 plugin hosting (no external Carla dependency); each MIDI channel gets its own mixer strip with fader, pan, mute and solo; plugin GUIs open in their own window. |
| 💾 **Audio Profiles** | Save and restore complete audio states as TOML files under `~/.config/audibian/profiles/`. |
| ⚡ **Persistent Routing** | `audibian --apply-persistent` recreates the whole graph headlessly. Ship it as a systemd user unit and your routing is live from login, with or without the GUI. |
| 🚀 **Autostart** | One toggle creates an XDG autostart entry (`~/.config/autostart/audibian.desktop`) so Audibian launches with your desktop session. |

---

## Requirements

### Runtime

| Dependency | Minimum version | Debian package |
|---|---|---|
| PipeWire | 1.2 | `pipewire` |
| PipeWire PulseAudio layer | — | `pipewire-pulse` (`pactl` is used for module management) |
| WebKitGTK 4.1 | — | `libwebkit2gtk-4.1-0` |
| GTK 3 | — | `libgtk-3-0` |
| ffmpeg + ffprobe | — | `ffmpeg` (includes `ffprobe`; used for Soundboard playback and duration probing) |

> **Strip effects** run in-process (RNNoise via the `nnnoiseless` crate), so it needs no extra packages or plugins.

### Build

| Dependency | Minimum version | Debian package |
|---|---|---|
| Rust + Cargo | 1.77 | [rustup.rs](https://rustup.rs) |
| Node + pnpm | Node 20 | `nodejs`, then `npm i -g pnpm` |
| WebKitGTK dev headers | 4.1 | `libwebkit2gtk-4.1-dev` |
| GTK 3 dev headers | — | `libgtk-3-dev` |
| PipeWire dev headers | 1.2 | `libpipewire-0.3-dev`, `libspa-0.2-dev` |
| ALSA dev headers (MIDI I/O) | — | `libasound2-dev` |
| libclang (for bindgen) | — | `clang`, `libclang-dev` |
| AppIndicator dev headers | — | `libayatana-appindicator3-dev` |
| librsvg | — | `librsvg2-dev`, `librsvg2-bin` (icon generation) |
| pkg-config | — | `pkg-config` |

Install all build dependencies on Debian:

```bash
sudo apt install \
  build-essential pkg-config libssl-dev \
  libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev \
  librsvg2-dev librsvg2-bin \
  libpipewire-0.3-dev libspa-0.2-dev libasound2-dev \
  clang libclang-dev \
  nodejs npm && npm install -g pnpm
```

> The `pipewire` crate is built with the `v1_2_0` feature, so PipeWire headers
> **1.2 or newer** are mandatory. Debian 12 (Bookworm) ships 0.3 and will not
> build; use Debian 13 (Trixie) or newer.

---

## Installation

### Pre-built AppImage

Grab `Audibian-x86_64.AppImage` from the [latest release](https://github.com/Markox36/audibian/releases), make it executable and run it:

```bash
chmod +x Audibian-x86_64.AppImage
./Audibian-x86_64.AppImage
```

On systems without FUSE 2 (`sudo apt install libfuse2` fixes it permanently):

```bash
APPIMAGE_EXTRACT_AND_RUN=1 ./Audibian-x86_64.AppImage
```

### Build from source

```bash
git clone https://github.com/Markox36/audibian.git
cd audibian
make release
```

`make release` builds the React frontend with pnpm and then compiles the
binary with the `custom-protocol` feature, which is required outside
`cargo tauri dev` — without it Tauri loads the vite dev server and you get a
blank window. The binary lands at `target/release/audibian`.

### Install system-wide

```bash
sudo make install            # binary, desktop entry and icons under /usr/local
make install-autostart       # optional: launch with the desktop session
make install-systemd         # optional: rebuild the routing graph at login
```

`make install-systemd` installs a user unit that runs
`audibian --apply-persistent`, which recreates the virtual sinks, returns,
master bus and EQs headlessly. Enable it with:

```bash
systemctl --user enable --now audibian-apply.service
```

### Packaging

```bash
make appimage   # Audibian-x86_64.AppImage (downloads linuxdeploy on demand)
make deb        # requires cargo-deb
make rpm        # requires cargo-generate-rpm
make arch       # PKGBUILD under packaging/arch
```

---

## Usage

The left sidebar switches between **Matrix · Mixer · Soundboard · Perfiles · Ajustes**, and folds down to icons. MIDI channels and strip effects (denoise, gate, EQ, VST3) live inside the Mixer.

### Matrix

A grid of sources (apps and inputs, rows) against destinations (outputs, columns).
Each cell cycles **— → Stereo → Mono → —**; *Avanzado* on a row opens the
per-port crosspoints for exact wiring. Search and "only connected" filters, a
green bars icon marks nodes PipeWire reports as running (activity, not a level
meter), and *Guardar como perfil* snapshots the current state as a profile.

### Mixer

Input strips, return buses and the master bus. Each strip has a fader, pan,
mute, solo and a stereo level meter. Input strips also have a persistent Mono
toggle that centers the selected capture source. The strips are drawn as the
routing really works: ENTRADAS feed the master directly (each can be excluded)
and feed RETURNS through sends with their own level; returns are virtual
sources for apps and do not go to the master.

Strips are backed by real PipeWire null-sinks named `audibian_<name>`, so any
application can select them as its output device.

### Soundboard

Add sound files to the library and trigger them into the `audibian_soundboard`
strip. Audibian decodes all supported files through ffmpeg to raw PCM, with
optional start/end trimming applied on the fly. Sounds are pads with a colour
and an optional keyboard key (right-click / ⋯ to edit); `Esc` stops everything.
Keys only fire while the Soundboard tab is open — they are not global hotkeys.

### MIDI

Manage MIDI channels and host plugins. Loaded plugins receive live MIDI from
connected keyboards, and their GUI opens in its own window. Each channel is a
rack row with its plugin chain and an output meter. Only the first plugin of a
chain is hosted today; serial effect chains are not implemented yet.

Native Linux VST3 bundles (`~/.vst3`, `/usr/lib/vst3`, `/usr/local/lib/vst3`)
are picked up automatically. **Windows** VST3 plugins run through
[yabridge](https://github.com/robbert-vdh/yabridge) also work — yabridge's
bridged plugins are ordinary native `.vst3` bundles once synced (they land in
`~/.vst3/yabridge/`), so Audibian's scanner finds and loads them the same way.

> yabridge 5.1.1 only works reliably against **Wine ≤ 9.21** — Wine 10+
> (including current `wine-staging`) breaks its window-embedding hooks and the
> bridged plugin process will hang or crash on load. If your system's default
> `wine` is newer, don't downgrade it (that breaks everything else using
> Wine); instead drop a pinned Wine 9.21 build at
> `~/.local/share/audibian/wine-yabridge/` (i.e.
> `~/.local/share/audibian/wine-yabridge/bin/wine` exists) and Audibian will
> automatically point yabridge's `WINELOADER`/`WINEPREFIX` at it — and only
> at it; your system Wine is untouched. Fetch a compatible build without
> installing it system-wide, e.g. on Debian/Ubuntu with the WineHQ apt repo
> configured:
> ```bash
> mkdir -p /tmp/wine921 && cd /tmp/wine921
> apt-get download wine-devel=9.21~trixie-1 wine-devel-amd64=9.21~trixie-1 wine-devel-i386=9.21~trixie-1
> mkdir extract && for f in *.deb; do dpkg -x "$f" extract; done
> mkdir -p ~/.local/share/audibian
> mv extract/opt/wine-devel ~/.local/share/audibian/wine-yabridge
> ```
> No `sudo`/root needed — `.deb` files are just extracted, not installed.

### Strip effects (Mixer)

In the Mixer, press **FX** on an input strip that has a hardware source (the
selector in the strip's third row) and its device chain opens at the bottom,
like Ableton Live's detail view. Each device has its own power button and
changes apply live:

1. **Denoise** — RNNoise, tuned for voice against fans, keyboards and hiss.
2. **Gate** — threshold, reduction, attack, hold and release. The gate starts
   closed, so set the threshold between your noise floor and your voice.
3. **EQ** — 5-band parametric EQ (drag the nodes, wheel = Q).
4. **VST3 plugins** — any effect from your VST3 folders (such as the Audibian
   Denoiser below), in order, each with bypass and its own editor window. A mono
   strip is fed to both plugin channels. Plugin state is saved per slot under
   `~/.config/audibian/fx_plugins/` when you close its editor, remove it or the
   app quits.

The chain replaces the plain loopback between the source and the strip's sink,
so it sits **before the fader** and everything downstream (meter, sends,
master, the headphones fed by the master) hears the processed signal. The
chain is stored in `mixer.toml` with the strip and is only run while at least
one device is on; with all of them off the strip keeps its plain loopback.

Limits: strips without a hardware source (apps such as Spotify) have no FX.
The chain runs inside the GUI process, so it needs Audibian open;
`--apply-persistent` alone restores the plain loopback. Measured at a 256-sample
quantum, the chain alone takes about 11 ms; RNNoise adds about 15 ms and each
plugin adds its own latency, which matters if you monitor yourself. The chain's
streams ask PipeWire for a 256-sample buffer, so if your graph runs at a larger
quantum it will drop to 256 while the chain is on.

### Denoiser plugin (VST3)

`plugins/denoiser/` is a standalone VST3 effect, **Audibian Denoiser**, for any VST3
host (Reaper, Ardour, Bitwig…). Mono or stereo, with its own editor.

1. **Learn noise** — play only the background noise (fan, hiss, room tone)
   and press *Learn* for a few seconds, then press it again. The profile is
   saved with the project.
2. **Spectral subtraction** against that profile: *Reduction* is the maximum
   attenuation, *Sensitivity* how far above the noise a sound must be to
   survive, *Release* how slowly the gate closes.
3. Optional **RNNoise** on top (*RNNoise* switch and amount; only at 48 kHz, skipped otherwise).
4. *Mix*, and *Listen to removed noise* to hear what is being taken away.

Latency is reported to the host and depends on two settings: *Quality* **Fast**
(512-sample FFT, 11 ms, the default) or **Precise** (1024, 21 ms), plus 20 ms if
**RNNoise** is switched on (it is off by default). Fast with RNNoise off is the
choice for live monitoring. A noise profile learned in one mode works in the other.

```bash
make install-denoiser    # builds and copies Audibian_Denoiser.vst3 to ~/.vst3
```

Building it needs the X11/XCB dev headers on top of the app's:
`libx11-xcb-dev libxcb-icccm4-dev libxcb-dri2-0-dev libxcb-xfixes0-dev
libxcb-shape0-dev libxcb-xkb-dev libxcb-keysyms1-dev libxcb-util-dev libgl-dev`.

### Profiles

Profiles are a row of scene cards: click one to apply it, and use the hover
actions to mark it as the startup profile, update it with the current state,
rename, duplicate or delete it.

### Settings

The Ajustes section has a menu: General (UI scale), Audio (low-latency PipeWire
drop-in), Arranque (autostart, which writes `~/.config/autostart/audibian.desktop`,
and the startup profile), Atajos and Acerca de. The foot of the
sidebar shows the PipeWire connection, the active profile, node/link counts
and the quantum.

---

## Configuration files

| Path | Purpose |
|---|---|
| `~/.config/audibian/config.toml` | App settings (default profile, autostart, low latency) |
| `~/.config/audibian/mixer.toml` | Mixer layout: inputs, returns, sends, master |
| `~/.config/audibian/matrix.toml` | Routing matrix state |
| `~/.config/audibian/soundboard.toml` | Soundboard library |
| `~/.config/audibian/midi/` | MIDI channel and plugin configuration |
| `~/.config/audibian/profiles/*.toml` | Saved audio profiles |
| `/tmp/audibian-eq-*.conf` | Ephemeral EQ filter-chain configs (cleaned up on start) |
| `~/.config/autostart/audibian.desktop` | XDG autostart entry (created by the app) |
| `~/.config/systemd/user/audibian-apply.service` | Optional unit that rebuilds the graph at login |

---

## Architecture

```
src/
├── main.rs                  # Entry point, Tauri setup, PW event pump
├── commands.rs              # #[tauri::command] surface exposed to the frontend
├── state.rs                 # AppState shared with every command
├── proc.rs                  # Detached subprocess spawning (reaps its children)
├── persistent.rs            # Headless graph restoration (--apply-persistent)
├── meter.rs                 # Stereo RMS level sampling per strip
├── matrix_config.rs         # Routing matrix persistence
├── soundboard.rs            # Sound library + playback
├── config_io.rs             # Atomic TOML config reads/writes
├── audio/
│   ├── graph.rs             # Audio graph model (nodes, ports, links)
│   ├── pw_thread.rs         # PipeWire registry listener thread
│   ├── eq.rs                # EQ bands → PipeWire filter-chain graph
│   ├── effects.rs           # EQ filter-chain subprocess management
│   ├── strip_fx.rs          # Strip FX chain: RNNoise, gate, EQ, plugins in-process over PW streams
│   └── fx_plugins.rs        # VST3 plugins hosted inside a strip FX chain
├── midi/
│   ├── host.rs               # In-process VST3 plugin hosting (vst3-host)
│   ├── stream.rs             # PipeWire audio-out stream driving the plugin process callback
│   └── input.rs              # MIDI input routing into hosted plugins
├── mixer/
│   ├── config.rs            # Inputs, returns, sends, master
│   └── snapshot.rs          # Fader/mute/pan snapshot serialisation
└── profiles/
    ├── model.rs             # AudioProfile serde model
    ├── store.rs             # TOML read/write under ~/.config/audibian/profiles/
    ├── apply.rs             # Profile apply & snapshot logic
    └── config.rs            # App settings (default profile, autostart)

plugins/denoiser/            # Audibian Denoiser VST3 (nih-plug): dsp.rs + plugin wrapper

ui/                          # React frontend (vite + Tailwind)
└── src/components/          # Matrix, Mixer (strips, FX/plugin footers),
                             # Soundboard, Profiles, Settings, StatusBar
```

**Event flow:** PipeWire registry events arrive on a background thread
(`audio/pw_thread.rs`) and are forwarded over an `async_channel` to the Tauri
main thread, which mutates the `AudioGraph` behind an `Arc<Mutex<…>>` and emits
events to the React frontend. The frontend never talks to PipeWire directly; it
calls `#[tauri::command]` functions.

**Graph mutation** happens through `pw-link`, `pactl` and `pw-cli`
subprocesses rather than the PipeWire API. Those are launched via
`proc::CommandExt::spawn_detached`, which parks each child in a registry and
reaps it on the next call — `std::process::Child` does not reap on drop, so a
plain `let _ = Command::spawn()` would leak a zombie per routing change.

---

## Contributing

Contributions are welcome! Please open an issue before starting large features.

1. Fork the repository
2. Create a feature branch (`git checkout -b feat/my-feature`)
3. Commit your changes
4. Open a Pull Request

Every push and pull request runs the CI workflow (build, clippy and tests in a
Debian trixie container). Pushing a `v*` tag additionally builds the AppImage
and publishes it as a GitHub Release.

### Working on the UI

```bash
cd ui && pnpm dev:mock     # http://127.0.0.1:5199/?tab=mixer
```

This serves the frontend in a plain browser with `@tauri-apps/api` swapped for
the fixtures in `ui/src/dev/`, so the mixer renders with a realistic set of
channels and animated meters. Resize the window freely to check the responsive
bounds.

Prefer it to `cargo tauri dev` while an Audibian instance is already running:
a second real instance competes for the PipeWire graph and leaves duplicate
`pactl` modules behind. The mock never touches PipeWire.

`?tab=<id>` opens a specific tab — handy for screenshots.

### Code style

- Run `cargo clippy` before submitting.
- No panics in production paths — use `Option`/`Result` and log errors.
- Never `let _ = Command::spawn()`. Use `proc::CommandExt::spawn_detached` for
  fire-and-forget subprocesses, or keep the `Child` and reap it yourself —
  dropping it leaks a zombie.

---

## Changelog

### v0.3.0

- **New interface**: foldable sidebar instead of the top tabs and status bar,
  new palette, and every screen restyled.
- **Per-channel effects**: noise suppression, gate, parametric EQ and VST3
  plugins in one chain per strip. Built-in effects can be added and removed.
- **Audibian Denoiser**: separate VST3 plugin that learns the background noise
  (built from source with `make denoiser-vst3`, not in the AppImage).
- Matrix: applications by outputs, with a per-port advanced view, search and
  an option to show virtual nodes.
- Mixer: a level knob per send, collapsible channels, pinned master and meters
  down to -60 dB.
- Profiles: rename, duplicate and update; the startup profile is now applied.
- Soundboard: pad colours, keyboard keys and progress bar.
- Settings: forced PipeWire quantum and sample rate, and autostart.
- GPU rendering and lighter metering.
- Fixes: EQ and noise suppression now load, soundboard playback no longer
  starts muted, configuration is saved atomically, and quitting cleans up its
  audio processes.

### v0.2.0

- **Native VST3 hosting**: MIDI plugins now run in-process via the `vst3-host`
  crate instead of being driven through an external Carla subprocess over OSC.
  Removes the Carla runtime dependency and the `rosc` crate.
- MIDI channels are now full mixer strips (fader, pan, mute, solo, level
  metering) alongside inputs and returns, with per-channel plugin GUI controls
  in the mixer footer.
- Plugin GUI windows are shown/hidden directly through the new host handle.
- App-wide UI pass reusing the mixer's visual language across Matrix,
  Soundboard, Effects, Profiles and Settings.

### v0.1.0

- Initial public release: routing matrix, mixer with sends/returns, per-strip
  EQ, noise suppression, soundboard, MIDI/Carla plugin hosting, audio
  profiles, persistent routing and autostart.

---

## License

This project is licensed under the **GNU General Public License v3.0**.  
See [LICENSE](LICENSE) for details.

---

## Acknowledgements

- [Helvum](https://gitlab.freedesktop.org/pipewire/helvum) — inspiration for the routing matrix concept.
- [PipeWire](https://pipewire.org/) — the audio/video server powering this app.
- [pipewire-rs](https://gitlab.freedesktop.org/pipewire/pipewire-rs) — Rust bindings for PipeWire.
- [Tauri](https://tauri.app/) — the desktop shell.
- [linuxdeploy](https://github.com/linuxdeploy/linuxdeploy) — AppImage packaging.
