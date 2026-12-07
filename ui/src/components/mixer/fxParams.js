import { DEFAULT_BANDS } from '../eq'

export const DEFAULT_FX = {
  denoise: false,
  gate: { enabled: false, threshold_db: -45, attack_ms: 2, hold_ms: 150, release_ms: 120, range_db: -60 },
  eq_enabled: false,
  bands: DEFAULT_BANDS,
  plugins: [],
}

// Mirrors `FxParams::is_active` in the backend: an inactive chain is not run.
export const isFxActive = (fx) =>
  !!fx && (fx.denoise || fx.gate?.enabled || fx.eq_enabled || fx.plugins?.some(p => !p.bypass))
