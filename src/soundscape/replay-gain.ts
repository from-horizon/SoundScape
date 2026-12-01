import type { TrackReplayGain } from "../music-types";

export type ReplayGainMode = "off" | "album" | "track";
export const REPLAY_GAIN_MODES: readonly ReplayGainMode[] = ["off", "album", "track"];

export function normalizeReplayGainMode(value: unknown): ReplayGainMode {
  if (value === "album" || value === "track" || value === "off") return value;
  return "off";
}

export function computeReplayGainLinear(
  replayGain: TrackReplayGain | undefined,
  mode: ReplayGainMode,
): number {
  if (!replayGain || mode === "off") return 1;
  const db = mode === "album"
    ? (replayGain.albumGainDb ?? replayGain.trackGainDb)
    : (replayGain.trackGainDb ?? replayGain.albumGainDb);
  if (!Number.isFinite(db)) return 1;
  const clampedDb = Math.max(-24, Math.min(12, db!));
  let linear = 10 ** (clampedDb / 20);
  const peak = mode === "album"
    ? (replayGain.albumPeak ?? replayGain.trackPeak)
    : (replayGain.trackPeak ?? replayGain.albumPeak);
  if (Number.isFinite(peak) && peak! > 0) {
    linear = Math.min(linear, 1 / peak!);
  }
  return Math.max(0.05, Math.min(4, linear));
}

export function formatGainDb(db?: number): string {
  if (!Number.isFinite(db)) return "未记录";
  const rounded = Math.round(db! * 100) / 100;
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(2)} dB`;
}
