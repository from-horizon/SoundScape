import fs from 'node:fs/promises';
import {parseFile} from 'music-metadata';

/** Extract the first embedded cover picture of a local audio file. ISO/SACD images are skipped. */
export async function embeddedAssetCover(store, id, parser = parseFile) {
  const record = store.trackPath(id);
  if (!record || /\.iso$/i.test(record.path)) return null;
  try {
    const stat = await fs.stat(record.path);
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024 * 1024) return null;
    const metadata = await parser(record.path, {duration: false, skipCovers: false});
    const picture = (metadata.common?.picture || []).find((p) => p.data?.length > 1024);
    return picture ? Buffer.from(picture.data) : null;
  } catch { return null; }
}
