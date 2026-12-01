export type ThemeFrames = {archive: HTMLImageElement; detail: HTMLImageElement};
const decoded = new Map<string, Promise<ThemeFrames>>();
async function image(src: string) {
  const value = new Image(); value.decoding = "async";
  await new Promise<void>((resolve, reject) => { value.onload = () => resolve(); value.onerror = () => reject(Error(`画面无法读取：${src}`)); value.src = src; });
  await value.decode(); return value;
}
/** Six stills, shared across rebuilds; theme changes never create video probes. */
export function themeFrames(base: string, theme: string, aspect: string): Promise<ThemeFrames> {
  const key = `${base}/${theme}-${aspect}`;
  const existing = decoded.get(key); if (existing) return existing;
  const pending = Promise.all([image(`${key}/archive-still.png`), image(`${key}/detail-still.png`)]).then(([archive, detail]) => ({archive, detail}));
  decoded.set(key, pending); void pending.catch(() => { if (decoded.get(key) === pending) decoded.delete(key); });
  return pending;
}
