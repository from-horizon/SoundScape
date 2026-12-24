import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const bundledDecoder = path.join(project, 'vendor', 'ffmpeg', 'ffmpeg.exe')
// Resolve a bare command name against PATH so a system-installed ffmpeg (CI installs
// one via chocolatey while vendor/ is untracked) is treated as an available decoder.
function resolveCommand(command) {
  if (!command) return 'ffmpeg'
  if (path.isAbsolute(command) || /[\\/]/.test(command)) return command
  const extensions = process.platform === 'win32'
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : ['']
  for (const directory of (process.env.PATH || '').split(path.delimiter)) {
    if (!directory) continue
    for (const extension of extensions) {
      const name = extension && !command.toLowerCase().endsWith(extension.toLowerCase()) ? command + extension : command
      const candidate = path.join(directory, name)
      if (existsSync(candidate)) return candidate
    }
  }
  return command
}
const configuredDecoder = process.env.FFMPEG || (existsSync(bundledDecoder) ? bundledDecoder : 'ffmpeg')
export const decoderPath = resolveCommand(configuredDecoder)
export const decoderAvailable = existsSync(decoderPath)
export function needsAudioDecode(file, codec = '') {
  return /\.(alac|aif|aiff|ape|wv|wma|dsf|dff|aac|tta|iso)$/i.test(file) ||
    (/\.(m4a|mp4)$/i.test(file) && !/AAC/i.test(codec))
}
const within = (root, file) => {
  const relative = path.relative(root, file)
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`))
}

/** A local, bounded, regenerable PCM cache. Originals are never written. */
export class AudioCompatibility {
  constructor(dataDir, { executable = decoderPath, maxBytes = 2 * 1024 ** 3 } = {}) {
    this.directory = path.join(dataDir, 'audio-cache-v1')
    this.executable = executable
    this.maxBytes = maxBytes
    this.jobs = new Map()
    this.active = 0
    this.waiters = []
  }
  async prepare(descriptor) {
    // Repeat authorization for every request, including cache hits.
    const [source, root] = await Promise.all([fs.realpath(descriptor.path), fs.realpath(descriptor.allowedRoot)])
    if (!within(root, source)) throw Object.assign(new Error('歌曲已移出配置的音乐目录'), { status: 403 })
    const stat = await fs.stat(source)
    if (!stat.isFile()) throw Object.assign(new Error('音乐文件不存在'), { status: 404 })
    const key = createHash('sha256').update(JSON.stringify([source, stat.size, stat.mtimeMs, 'pcm-s32le-v1'])).digest('hex')
    const output = path.join(this.directory, `${key}.wav`)
    try {
      const entry=await fs.lstat(output);
      const [actual,cacheRoot]=await Promise.all([fs.realpath(output),fs.realpath(this.directory)]);
      if(!entry.isFile()||entry.isSymbolicLink()||!within(cacheRoot,actual))throw Error('无效音频缓存路径');
      const handle=await fs.open(actual,'r');
      try {
        const header=Buffer.alloc(12),read=await handle.read(header,0,12,0);
        if(entry.size<44||read.bytesRead!==12||header.toString('ascii',0,4)!=='RIFF'||header.toString('ascii',8,12)!=='WAVE'||header.readUInt32LE(4)<36||header.readUInt32LE(4)+8>entry.size)throw Error('兼容音频缓存不完整');
      } finally {await handle.close();}
      await fs.utimes(actual,new Date(),new Date());return this.file(actual);
    } catch {}
    if (!this.jobs.has(key)) {
      if (this.jobs.size >= 8) throw Object.assign(new Error('正在准备其他歌曲，请稍后重试'), { status: 503 })
      const job = this.decode(source, output).finally(() => this.jobs.delete(key))
      this.jobs.set(key, job)
    }
    await this.jobs.get(key)
    return this.file(output)
  }
  file(output) { return { path: output, allowedRoot: this.directory, mime: 'audio/wav' } }
  async decode(source, output) {
    if (this.active >= 1) await new Promise(resolve => this.waiters.push(resolve))
    else this.active++
    const temporary = output + '.partial'
    try {
      await fs.mkdir(this.directory, { recursive: true })
      await new Promise((resolve, reject) => {
        const child = spawn(this.executable, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
          '-protocol_whitelist', 'file,pipe', '-i', source, '-map', '0:a:0', '-vn', '-sn', '-dn',
          '-map_metadata', '-1', '-c:a', 'pcm_s32le', '-f', 'wav', '-fs', String(1024 ** 3), temporary],
          { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
        let detail = ''
        child.stderr.on('data', chunk => { detail = (detail + chunk).slice(-2048) })
        let timedOut = false
        const timer = setTimeout(() => { timedOut = true; child.kill() }, 120000)
        child.once('error', error => { clearTimeout(timer); reject(new Error(`本地音频解码器不可用：${error.code ?? error.message}`)) })
        child.once('close', code => {
          clearTimeout(timer)
          if (timedOut || code !== 0) reject(new Error(timedOut ? '歌曲解码超时，请重试' : `音乐无法解码，可能已损坏或有 DRM 保护：${detail.trim()}`))
          else resolve()
        })
      })
      const stat = await fs.stat(temporary)
      if (stat.size < 44 || stat.size >= 1024 ** 3) throw new Error('歌曲解码结果为空或超过单曲缓存上限')
      await this.prune(stat.size)
      await fs.rename(temporary, output)
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => {})
      const next = this.waiters.shift()
      if (next) next()
      else this.active--
    }
  }
  async prune(incoming) {
    const entries = await fs.readdir(this.directory)
    const files = await Promise.all(entries.filter(name => /^[a-f0-9]{64}\.wav$/.test(name)).map(async name => {
      const file = path.join(this.directory, name), stat = await fs.stat(file)
      return { file, size: stat.size, time: stat.mtimeMs }
    }))
    let size = files.reduce((sum, file) => sum + file.size, incoming)
    for (const file of files.sort((a, b) => a.time - b.time)) {
      if (size <= this.maxBytes) break
      try { await fs.unlink(file.file); size -= file.size } catch { /* A playing file can be locked on Windows. */ }
    }
    if (size > this.maxBytes) throw new Error('音频兼容缓存空间不足，请稍后重试')
  }
}
