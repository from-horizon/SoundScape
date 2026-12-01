export interface LyricLine {
  time: number;
  text: string;
  translation?: string;
}

const MAX_LYRIC_LINES = 20_000;
const TIMESTAMP = /\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]/g;
const OFFSET = /^\s*\[offset\s*:\s*([+-]?\d+)\s*\]\s*$/i;

function fractionalSeconds(value: string | undefined): number {
  if (!value) return 0;
  return Number(value) / 10 ** value.length;
}

/** Parse common LRC timestamps without ever treating lyric text as markup. */
export function parseLrc(source: string): LyricLine[] {
  if (/^\s*纯音乐\s*[,，]?\s*请欣赏\s*$/.test(source.replace(/^\uFEFF/, ""))) return [{time:0,text:source.trim()}];
  const lines = source.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  let offsetMs = 0;
  for (const line of lines) {
    const match = OFFSET.exec(line);
    if (match) {
      const value = Number(match[1]);
      if (Number.isSafeInteger(value)) offsetMs = value;
    }
  }
  const output: Array<LyricLine & { order: number }> = [];
  let order = 0;
  for (const line of lines) {
    if (OFFSET.test(line)) continue;
    const times: number[] = [];
    TIMESTAMP.lastIndex = 0;
    for (const match of line.matchAll(TIMESTAMP)) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const fraction = fractionalSeconds(match[3]);
      times.push(minutes * 60 + seconds + fraction);
    }
    if (!times.length) continue;
    const lyric = line.replace(TIMESTAMP, "").replace(/\[[^\]]*\]/g, "").trim();
    if (!lyric) continue;
    for (const time of times) {
      output.push({ time: Math.max(0, time + offsetMs / 1000), text: lyric, order: order++ });
      if (output.length >= MAX_LYRIC_LINES) break;
    }
    if (output.length >= MAX_LYRIC_LINES) break;
  }
  if (!output.length && !/\[\d{1,3}:[0-5]\d/.test(source)) {
    return lines.map(line=>line.replace(/\[[^\]]*\]/g, "").trim()).filter(Boolean).slice(0,MAX_LYRIC_LINES).map(text=>({time:0,text}));
  }
  output.sort((a, b) => a.time - b.time || a.order - b.order);
  return output.map(({ time, text }) => ({ time, text }));
}

/** Return the last lyric line whose timestamp is at or before playback time. */
export function activeLyricIndex(lines: readonly LyricLine[], currentTime: number): number {
  if(lines.length>1&&lines.every(line=>line.time===0))return -1;
  if (!Number.isFinite(currentTime) || !lines.length || currentTime < lines[0].time) return -1;
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (lines[middle].time <= currentTime) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/** Attach only timestamp-aligned Chinese text; never shift the original clock. */
export function parseBilingualLrc(original: string, chinese = ""): LyricLine[] {
  const lines = parseLrc(original), translated = parseLrc(chinese);
  const han = (text: string) => /\p{Script=Han}/u.test(text);
  const foreign = (text: string) => /[A-Za-z\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}]/u.test(text);
  const hasClock = (text: string) => /\[\d{1,3}:[0-5]\d(?:[.:]\d{1,3})?\]/.test(text);
  // Plain lyrics all have time zero; matching them by time would repeat the final translation.
  if (!hasClock(original)) {
    const byLine = !hasClock(chinese) && translated.length === lines.length;
    return lines.map((line, index) => ({...line,
      ...(byLine && han(translated[index].text) && foreign(line.text) && translated[index].text !== line.text
        ? {translation: translated[index].text} : {})}));
  }
  const output: LyricLine[] = [];
  for (const line of lines) {
    const previous = output.at(-1);
    // Common bilingual LRC stores the original and translation at one timestamp.
    if (previous && previous.time === line.time && foreign(previous.text) && han(line.text) && !/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(line.text)) {
      previous.translation = line.text;
    } else output.push({ ...line });
  }
  if (!hasClock(chinese)) return output;
  let cursor = 0;
  for (const line of output) {
    while (cursor + 1 < translated.length && translated[cursor + 1].time <= line.time) cursor++;
    const choices = [translated[cursor], translated[cursor + 1]].filter((item): item is LyricLine => !!item && Math.abs(item.time - line.time) <= .35 && han(item.text));
    const match = choices.sort((a, b) => Math.abs(a.time - line.time) - Math.abs(b.time - line.time))[0];
    if (match && match.text !== line.text && foreign(line.text)) line.translation = match.text.replace(/^\s*\/\/\s*/, "");
  }
  return output;
}
