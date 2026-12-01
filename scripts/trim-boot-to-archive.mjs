import fs from'node:fs/promises';import path from'node:path';import{spawn}from'node:child_process';import{createHash}from'node:crypto';import{fileURLToPath}from'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const [source,still,out]=process.argv.slice(2);if(!source||!still||!out)throw Error('Usage: node scripts/trim-boot-to-archive.mjs <original-38.5s-boot.mp4> <archive-still.png> <new-output.mp4>');
if(path.resolve(source)===path.resolve(out))throw Error('Keep the original movie; output must be a different path');
try{await fs.access(out);throw Error('Output already exists')}catch(e){if(e.code!=='ENOENT')throw e}
const args=['-hide_banner','-loglevel','error','-i',source,'-loop','1','-framerate','60','-i',still,'-filter_complex','[0:v]trim=duration=27.133333333,setpts=PTS-STARTPTS[boot];[boot][1:v]xfade=transition=fade:duration=0.3:offset=26.8,trim=duration=27.133333333[v]','-map','[v]','-c:v','libopenh264','-b:v','24M','-g','60','-pix_fmt','yuv420p','-r','60','-an','-movflags','+faststart',out];
await new Promise((resolve,reject)=>{const p=spawn(path.join(root,'vendor/ffmpeg/ffmpeg.exe'),args,{stdio:'inherit',windowsHide:true});p.on('error',reject);p.on('exit',code=>code===0?resolve():reject(Error('Encoder exit '+code)))});
const hash=async f=>createHash('sha256').update(await fs.readFile(f)).digest('hex');
console.log(JSON.stringify({duration:1628/60,frames:1628,sourceSHA256:await hash(source),archiveSHA256:await hash(still),outputSHA256:await hash(out)},null,2));
