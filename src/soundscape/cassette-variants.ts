import variants from "./cassette-manifest.json" with { type: "json" };
export { variants };
// Keep the automatic appearance of existing, uncustomized playlists stable.
const legacyVariants = variants.filter(v => /^[A-E]0[1-4]$/.test(v.id));
export function variantFor(id: string, selected?: string) {
  return variants.find(v => v.id === selected) || legacyVariants[Array.from(id).reduce((h,c) => ((h * 31 + c.charCodeAt(0)) >>> 0), 0) % legacyVariants.length];
}
