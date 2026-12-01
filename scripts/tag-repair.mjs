// 标签纠错：修补乱码文本，并在歌手缺失时从目录名/专辑名推导。
import path from 'node:path';

const PLACEHOLDER = /^(?:未知艺术家|未知歌手|未知专辑|unknown\s*artist|unknown|various\s*artists|various|多位艺人|群星|artist|va)$/i

export function isPlaceholderArtist(value) {
  const compact = String(value ?? '').replace(/[\s.。·]/g, '')
  if (!compact) return true
  return PLACEHOLDER.test(compact) || /^(?:variousartists|unknownartist|未知艺术?家?|未知歌手|多位艺人|群星)$/i.test(compact)
}

// 目录/专辑名完全看不出歌手时的少量人工核对结果（已核实过的专辑）。
const KNOWN_ALBUMS = [
  [/^POP VIRUS$/i, '宇多田ヒカル'],
  [/^hotel california$/i, 'Eagles'],
  [/^Bottom Bracket/i, 'Bottom Bracket'],
  [/forellenquintett.*Brendel/i, 'Alfred Brendel'],
  [/^滚石香港黄金十年系列.*张震岳/i, '张震岳'],
  [/Shostakovich/i, 'Shostakovich'],
];

/** 专辑名对应的已知歌手，仅覆盖核实过的少数专辑。 */
export function artistFromKnownAlbum(...names) {
  for (const name of names) {
    const text = String(name ?? '').trim()
    if (!text) continue
    for (const [pattern, artist] of KNOWN_ALBUMS) if (pattern.test(text)) return artist
  }
  return ''
}

/** 曲名被写成“歌手 - 歌名”时拆出歌手，例如“告五人 - 带我去找夜生活”。 */
export function artistFromTrackTitle(title) {
  const match = String(title ?? '').match(/^(.{2,40}?)\s+[-–—]\s+(.{1,200})$/)
  if (!match) return ''
  const [, left, right] = match
  if (isPlaceholderArtist(left) || /^曲目\s*\d+$/i.test(left) || /\.(?:flac|ape|wav|mp3|m4a)$/i.test(left)) return ''
  // 左侧带文件/压缩包痕迹时多半不是歌手。
  if (/[\\/]|\.\[|\.\(/.test(left)) return ''
  return right.trim() ? repairTagText(left) : ''
}

const decoders = ['euc-jp', 'shift_jis', 'gb18030'].map((name) => {
  try { return new TextDecoder(name, {fatal: false}); } catch { return null; }
}).filter(Boolean);
// 全角字母（U+FF01–U+FF5E）、假名、汉字与全角空格都算“读出来了”。
const readable = (text) => text && !/\uFFFD/.test(text) && /[\u3000-\u30ff\u3400-\u9fff\uff01-\uff5e]/.test(text);
// 单字节误解后仍会残留少量坏字节（“£ ）”位置），允许少量替换符，只要没把正文吃掉。
const mostlyReadable = (text) => {
  const bad = (text.match(/\uFFFD/g) || []).length;
  const good = (text.match(/[\u3000-\u30ff\u3400-\u9fff\uff01-\uff5e]/g) || []).length;
  return good >= 2 && bad <= Math.max(1, Math.round(text.length * 0.1));
};

/**
 * 判断标签文本是“编码被误解”的乱码（GBK/EUC-JP 双字节被当 Latin-1 读入、UTF-8 被当 Latin-1 读入，
 * 或解码失败留下替换符）。用于在曲名不可信时改从文件名取值。
 */
export function isGarbledTagText(value) {
  const text = String(value ?? '');
  if (!text.trim()) return false;
  // “??”“���”这类标签等于没有信息，交给文件名兜底。
  if (/^[?\uFFFD]{2,}$/.test(text.trim())) return true;
  if (/\uFFFD/.test(text)) return true;
  const chars = [...text].filter((ch) => !/\s/.test(ch));
  if (chars.length < 2) return false;
  const high = chars.filter((ch) => { const code = ch.codePointAt(0); return code >= 0x80 && code <= 0xff; }).length;
  // 两三个字时要求几乎全是高位字节（“»¨”＝GBK“花”），更长时允许一半（“£å£ö…”）。
  return high / chars.length >= (chars.length <= 3 ? 0.99 : 0.5);
}

/** 把 Latin-1 区间字符还原成字节；组合符号（NFD 残留）先去掉，避免多出伪字节。 */
function latin1Bytes(text) {
  const chars = [...text.normalize('NFC')].filter((ch) => !/\p{Mn}/u.test(ch));
  if (!chars.length) return null;
  const bytes = new Uint8Array(chars.length);
  for (let i = 0; i < chars.length; i++) {
    const code = chars[i].codePointAt(0);
    if (code > 0xff) return null;
    bytes[i] = code;
  }
  return bytes;
}

/**
 * 修掉常见的两种乱码：
 * 1) EUC-JP / Shift-JIS 被当成单字节读入（“£å£ö£å£ò…” 这类全角字母串）；
 * 2) UTF-8 被当成 Latin-1 读入（“Ã¤Â¸Â…”）。
 * 另外去掉解码失败留下的替换符，避免把控制字符带进界面。
 */
export function repairTagText(value) {
  let text = String(value ?? '');
  if (!text) return '';
  let repaired = false;
  // 双字节编码（GBK 全角字母、EUC-JP/Shift-JIS 假名）被逐字节当 Latin-1 读入：
  // “£å£ö£å£ò…”（＝ｅｖｅｒ…）这类，整串几乎都在 U+00A1–U+00FF。
  if (isGarbledTagText(text)) {
    const bytes = latin1Bytes(text);
    for (const decoder of decoders) {
      if (!bytes) break;
      const decoded = decoder.decode(bytes);
      if (readable(decoded) || mostlyReadable(decoded)) { text = decoded; repaired = true; break; }
    }
  }
  // UTF-8 误解成 Latin-1。
  if (/[ÃÂ][\u0080-\u00BF]/.test(text)) {
    const decoded = Buffer.from(text, 'latin1').toString('utf8');
    if (decoded && !/\uFFFD/.test(decoded)) { text = decoded; repaired = true; }
  }
  // 只在确实修复过时才做全角归一，避免把日文/中文的全角标点改掉。
  if (repaired) text = text.normalize('NFKC').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ').replace(/\s+/g, ' ');
  // “Symphony N� 1”这类是单字节损坏，按作品编号惯例补回 No.。
  return text
    .replace(/\bN\uFFFD\s*(?=\d)/g, 'No. ')
    .replace(/\uFFFD/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** 从目录名推导歌手：“Yo-Yo Ma - Classic Yo-Yo (2001) [SACD]” → “Yo-Yo Ma”。 */
export function artistFromFolder(folder) {
  let base = path.basename(String(folder ?? ''));
  // 去掉年份、格式、厂牌等括注，可能有多组。
  for (let i = 0; i < 3; i++) base = base.replace(/[（(\[【][^）)\]】]*[）)\]】]\s*$/, '').trim();
  // 目录名只是碟号时向上一层取。
  if (/^(?:cd|disc|disk|dvd)\s*\d+$/i.test(base)) {
    base = path.basename(path.dirname(String(folder ?? '')));
    for (let i = 0; i < 3; i++) base = base.replace(/[（(\[【][^）)\]】]*[）)\]】]\s*$/, '').trim();
  }
  const parts = base.split(/\s+[-–—]\s+|——|--/).map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 2 && parts[0].length >= 2 && parts[0].length <= 60) return repairTagText(parts[0]);
  return '';
}

/** 专辑名里带歌手前缀时取前半段：“Aimer - BEST SELECTION _blanc_” → “Aimer”。 */
export function artistFromTitle(title) {
  const parts = String(title ?? '').split(/\s+[-–—]\s+|——|--/).map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 2 && parts[0].length >= 2 && parts[0].length <= 60) return repairTagText(parts[0]);
  return '';
}

// 这些是曲库分类目录，不是歌手名，不能当成兜底。
const CATEGORY_FOLDER = /^(?:无损|有损|音乐|music|华语|國語|国语|粤语|粵語|欧美|日韩|日韓|古典|纯音|純音|原声|原聲|动画|動畫|游戏|遊戲|影视|影視|吉他指弹|指弹|轻音乐|轻音乐|new\s*age|ost|soundtrack|cd|disc|disk|dvd|flac|ape|wav|mp3|未知|其他|其它|杂|合集)$/i

/** 实在判断不出歌手时，退回用歌曲所在文件夹名（去掉年份/格式括注）。 */
export function artistFromFolderName(folder) {
  let base = path.basename(String(folder ?? ''))
  for (let i = 0; i < 3; i++) base = base.replace(/[（(\[【][^）)\]】]*[）)\]】]\s*$/, '').trim()
  if (!base || CATEGORY_FOLDER.test(base)) return ''
  if (base.length < 2 || base.length > 60) return ''
  // “曲目 01”“Track 05”这类没有信息量。
  if (/^(?:track|曲目|音轨)\s*\d+$/i.test(base)) return ''
  return repairTagText(base)
}
