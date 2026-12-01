import { readdir, readFile, writeFile, unlink, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const projectRoot=dirname(dirname(fileURLToPath(import.meta.url)));
const root=resolve(projectRoot,'dist');
const appVersion=JSON.parse(await readFile(resolve(projectRoot,'version.json'),'utf8')).version;
// Retain only font weights and runtime assets actually used in production. Source files remain intact.
const builtAssets=await readdir(resolve(root,'assets'));
const css=(await Promise.all(builtAssets.filter(f=>f.endsWith('.css')).map(f=>readFile(resolve(root,'assets',f),'utf8')))).join('\n');
for(const font of ['MiSans-Bold.woff2','MiSans-Demibold.woff2','MiSans-Light.woff2']){
 if(!css.includes(font))await unlink(resolve(root,'fonts',font)).catch(error=>{if(error.code!=='ENOENT')throw error;});
}
// Remove retired BGM audio, 533KB raster-in-SVG favicon, and unreferenced duplicate brand assets from dist.
await rm(resolve(root,'audio'),{recursive:true,force:true});
await rm(resolve(root,'favicon.svg'),{force:true});
await rm(resolve(root,'assets','brand'),{recursive:true,force:true});
const all=await readdir(root,{recursive:true});
const files=all.map(path=>path.replaceAll('\\','/')).filter(path=>
  path==='index.html'||path==='manifest.webmanifest'||
  /^(assets|fonts|icons|archives|licenses)\/.+\.[^/]+$/.test(path)
).sort();
if(!files.some(path=>/^assets\/index-.*\.js$/.test(path)))throw Error('Build the application before generating the offline cache.');
const worker=await readFile(resolve(projectRoot,'scripts/pwa-worker.js'),'utf8');
const hash=createHash('sha256').update(worker);let bytes=0;
for(const file of files){const content=await readFile(resolve(root,file));hash.update(file).update(content);bytes+=content.length}
const contentHash=hash.digest('hex').slice(0,16);
const cacheVersion=`${appVersion}-${contentHash}`;
await writeFile(resolve(root,'sw.js'),worker.replace('__CACHE_VERSION__',JSON.stringify(cacheVersion)).replace('__PRECACHE_FILES__',JSON.stringify(files)));
await writeFile(resolve(root,'pwa-build.json'),JSON.stringify({appVersion,version:cacheVersion,contentHash,bytes,files},null,2));
console.log(`Offline release ${cacheVersion}: ${files.length} files, ${(bytes/1024/1024).toFixed(1)} MiB.`);
