// Explicit support command. Requires --apply and --data / --output. Never scans or modifies audio tags.
import fs from 'node:fs/promises';import path from 'node:path';
import {MusicLibraryStore} from './music-library.mjs';import {MusicSidecar} from './music-sidecar.mjs';
import {QQMetadata} from './qq-metadata.mjs';import {NeteaseMetadata} from './netease-metadata.mjs';import {MetadataProviders} from './metadata-providers.mjs';
import {inspectTrackMetadata} from './metadata-review.mjs';import {acquireMetadata} from './acquire-metadata.mjs';import {restoreAssetArchives} from './restore-asset-archives.mjs';import {decodeLocalText} from './text-decoding.mjs';
const args=process.argv.slice(2),option=n=>args[args.indexOf(n)+1];
if(!args.includes('--apply')||!args.includes('--data')||!args.includes('--output'))throw Error('需要明确 --apply --data 应用数据目录 --output 运行报告目录');
const data=path.resolve(option('--data')),output=path.resolve(option('--output'));await fs.mkdir(output,{recursive:true});
const store=new MusicLibraryStore({dataDir:output});store.metadataReadDirs=[data];store.index=JSON.parse(await fs.readFile(path.join(data,'library-index.json'),'utf8'));store.config=JSON.parse(await fs.readFile(path.join(data,'config.json'),'utf8'));
const sidecar=new MusicSidecar(store),qq=new QQMetadata(path.join(data,'qq-cache-v1'),{sidecar,interval:200,retries:0}),ne=new NeteaseMetadata(path.join(output,'unused'),{sidecar,interval:200,retries:0}),providers=new MetadataProviders(qq,ne);
if(args.includes('--known-only')){qq.search=ne.search=async()=>[];}
// Explicit global limiter: at most five requests/sec, retry cooldown still applies per source.
let tail=Promise.resolve(),last=0;const limited=fetch;const fetcher=(...args)=>{const task=tail.then(async()=>{const wait=last+200-Date.now();if(wait>0)await new Promise(r=>setTimeout(r,wait));last=Date.now();return limited(...args)});tail=task.then(()=>{},()=>{});return task};qq.fetcher=ne.fetcher=fetcher;
const report={started:new Date().toISOString(),restored:null,total:0,completed:0,lyrics:0,covers:0,instrumental:0,kept:0,remaining:[],failures:[]};
const checkpoint=async()=>fs.writeFile(path.join(output,'progress.json'),JSON.stringify(report,null,2));
report.restored=await restoreAssetArchives(store,sidecar,data);console.log('RESTORED',JSON.stringify(report.restored));
const tracks=store.index.albums.flatMap(a=>a.tracks.map(t=>({...t,albumTitle:a.title})));report.total=tracks.length;
async function readLocal(s,id){const t=store.trackRecord(id).track,loc=await sidecar.paths(t);const text=await fs.readFile(loc.lyrics).then(decodeLocalText).catch(()=>'');return {found:!!text.trim(),text};}
const inspect=id=>inspectTrackMetadata(store,qq,id,readLocal);
// All tracks are inspected. Two workers overlap disk parsing with the bounded request stream.
let cursor=0;async function worker(){while(cursor<tracks.length){const t=tracks[cursor++];try{
 let local=await inspect(t.id);const fields=[];if(local.cover?.status!=='present')fields.push('cover');if(local.status==='missing')fields.push('lyrics');
 if(!fields.length)report.kept++;
 for(const field of fields){local=await acquireMetadata(store,providers,t.id,field,inspect);if(local.auto?.written?.lyrics)report.lyrics++;if(local.auto?.written?.cover)report.covers++;if(local.status==='instrumental')report.instrumental++;if(!['filled','complete'].includes(local.auto?.state))report.remaining.push({id:t.id,title:t.title,artist:t.artist,path:t._path,field,reason:local.auto?.reason||local.reason});}
 }catch(error){report.failures.push({id:t.id,path:t._path,error:error.message});}
 report.completed++;if(report.completed%10===0){await checkpoint();console.log(`PROGRESS ${report.completed}/${report.total} lyrics=${report.lyrics} covers=${report.covers} remaining=${report.remaining.length}`);}
}}
await Promise.all([worker(),worker()]);report.finished=new Date().toISOString();await checkpoint();console.log('DONE',JSON.stringify({...report,remaining:report.remaining.length,failures:report.failures.length}));
