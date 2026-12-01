export interface TerrainProfile {
  version: 1;
  trackId: string;
  source: "audio-analysis" | "fallback";
  geometry: number[];
  envelope: number[];
  hopSeconds: number;
  durationSeconds: number;
  reason?: string;
}
export function normalize(values: number[]): number[] {
  const a = values.map((v) => (Number.isFinite(v) ? Math.max(0, v) : 0)),
    sorted = [...a].sort((a, b) => a - b),
    top = sorted[Math.floor(sorted.length * 0.95)] || 1;
  return a.map((v) => Math.min(1, v / top));
}
export function geometry(envelope: number[], count = 96): number[] {
  const e = normalize(envelope);
  if (!e.length)
    return Array.from(
      { length: count },
      (_, i) =>
        0.22 +
        0.36 * Math.exp(-1 * ((i / count - 0.57) / 0.19) ** 2) +
        0.12 * Math.exp(-1 * ((i / count - 0.27) / 0.1) ** 2),
    );
  return Array.from({ length: count }, (_, i) => {
    const c = (i / (count - 1)) * (e.length - 1),
      radius = Math.max(1, e.length / 14);
    let sum = 0,
      weight = 0;
    for (
      let k = Math.max(0, Math.floor(c - radius));
      k < Math.min(e.length, c + radius + 1);
      k++
    ) {
      const w = Math.exp(-1 * ((k - c) / radius) ** 2 * 4);
      sum += e[k] * w;
      weight += w;
    }
    return (
      0.12 +
      (sum / (weight || 1)) *
        (0.08 + 0.72 * Math.sin((Math.PI * i) / (count - 1)) ** 2)
    );
  });
}
export function envelopeAt(p: TerrainProfile, time: number) {
  if (!p.envelope.length) return 0;
  const x = Math.max(
      0,
      Math.min(p.envelope.length - 1, time / Math.max(0.001, p.hopSeconds)),
    ),
    i = Math.floor(x);
  return (
    p.envelope[i] * (1 - (x - i)) +
    (p.envelope[Math.min(i + 1, p.envelope.length - 1)] || 0) * (x - i)
  );
}
